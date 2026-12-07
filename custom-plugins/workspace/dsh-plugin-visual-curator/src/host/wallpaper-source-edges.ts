/** Local source measurements use the saved original's pixels and the same projected safety lines as planning. */
import * as z from 'zod'
import { MediaError } from '../media/index.ts'
import { wallpaperNativeDetails, type VisionInput } from '../media/vision.ts'
import { wallpaperLayoutCoordinates, wallpaperProtectedBounds, wallpaperSubjectBounds, type wallpaperGeometry } from '../shared/wallpaper-geometry.ts'
import { wallpaperPracticalAcceptance } from '../shared/wallpaper-policy.ts'
import type { WallpaperItem, WallpaperPlan, WallpaperSettings } from '../shared/wallpaper.ts'
import { wallpaperObjectFrameEdges } from '../shared/wallpaper.ts'

const edges = ['left', 'top', 'right', 'bottom'] as const
type Edge = typeof edges[number]
type Rect = WallpaperPlan['regions'][number]['rect']
type Geometry = ReturnType<typeof wallpaperGeometry>
type Target = NonNullable<WallpaperItem['attempts'][number]['pendingSourceEdges']>[number]
type SourceEdgeBatch = { targets: Target[]; rects: Rect[]; cropIndexes: number[] }

/** @param targets Ordered entity sides. @param maxDetails Available image slots after the original. @param deduplicate Whether equal source rectangles share a crop. @param options Frozen grouping; capacity-only ignores worker concurrency, while balanced grouping preserves its historical minimum group count. @returns Complete ordered batches with independent entity measurements and valid local crop indexes. */
export function wallpaperSourceEdgeBatches(targets: readonly Target[], maxDetails: number, deduplicate: boolean, options?: { grouping: 'balanced-workers-v1' | 'capacity-only-v2'; concurrency: number }): SourceEdgeBatch[] {
  if (maxDetails === 0 || targets.length === 0) return []
  let current: SourceEdgeBatch = { targets: [], rects: [], cropIndexes: [] }
  const batches = [current]
  for (const target of targets) {
    const index = deduplicate ? current.rects.findIndex(rect => rect.x === target.rect.x && rect.y === target.rect.y && rect.width === target.rect.width && rect.height === target.rect.height) : -1
    if (index >= 0) {
      current.targets.push(target); current.cropIndexes.push(index)
      continue
    }
    if (current.rects.length === maxDetails) {
      current = { targets: [], rects: [], cropIndexes: [] }; batches.push(current)
    }
    current.targets.push(target); current.cropIndexes.push(current.rects.length); current.rects.push(target.rect)
  }
  if (!options || options.grouping === 'capacity-only-v2') return batches
  for (let count = Math.min(targets.length, Math.max(options.concurrency, batches.length)); count < targets.length; count++) {
    const balanced: SourceEdgeBatch[] = []
    let offset = 0
    for (let group = 0; group < count; group++) {
      const size = Math.ceil((targets.length - offset) / (count - group))
      const candidate = wallpaperSourceEdgeBatches(targets.slice(offset, offset + size), maxDetails, deduplicate)
      if (candidate.length !== 1) break
      balanced.push(...candidate)
      offset += size
    }
    if (balanced.length === count) return balanced
  }
  return targets.map(target => ({ targets: [target], rects: [target.rect], cropIndexes: [0] }))
}
const measuredEdge = z.strictObject({ cropImageVersionId: z.string().min(1), edge: z.enum(edges) })
const measured = measuredEdge.extend({ status: z.literal('measured'), coordinate: z.number().min(0).max(1), part: z.string().min(1).max(240) })
const obstacle = z.strictObject({
  kind: z.enum(['blurred-pixels', 'ambiguous-owner', 'insufficient-crop']),
  part: z.string().trim().min(1).max(100),
  detail: z.string().trim().min(1).max(240),
})
const unknown = measuredEdge.extend({ status: z.literal('unknown'), reason: z.string().min(1).max(240) })
const boundUnknown = unknown.extend({ obstacle: obstacle.optional() })
const endpoint = z.discriminatedUnion('status', [measured, unknown])

const placeholderEndpointText = /^(?:placeholder|tbd|todo|pending|n\/a|none|unknown)?$|占位|待(?:像素)?(?:分析|观察|检查|测量|复测|核实|核验|核对|确认|补充|填写|更新|替换)|(?:随后|稍后|后续|待会|之后).{0,6}(?:替换|更新|补充|填写|修改)|\b(?:placeholder|to be determined|to be confirmed|to be replaced|replace later|fill later|initial draft)\b/i

/** A real `unknown` names the endpoint and the pixels that hide it; drafts announce later work instead. */
function isPlaceholderEndpointText(value: string): boolean { return placeholderEndpointText.test(value.trim()) }

/** Validate a fresh bound endpoint submission without changing the archived receipt decoder.
 * @param result Structurally valid measurements keyed by bound endpoint.
 * @param ctx Submission issues returned to the current worker before it commits evidence.
 */
export function validateFreshEndpointReasons(result: { measurements: Record<string, z.infer<typeof observation> & { obstacle?: z.infer<typeof obstacle> | undefined }> }, ctx: z.RefinementCtx) {
  for (const [key, row] of Object.entries(result.measurements)) {
    if (row.status !== 'unknown') continue
    if (isPlaceholderEndpointText(row.reason)) {
      ctx.addIssue({ code: 'custom', path: ['measurements', key, 'reason'], message: 'Identify the endpoint and the obscuring pixels or unclear connection in the bound detail.' })
    }
    if (row.obstacle !== undefined) for (const field of ['part', 'detail'] as const) {
      if (isPlaceholderEndpointText(row.obstacle[field])) ctx.addIssue({ code: 'custom', path: ['measurements', key, 'obstacle', field], message: 'Describe the visible part and concrete pixel obstacle in this crop.' })
    }
  }
}
const entity = { entityId: z.string().min(1) }
const observation = z.discriminatedUnion('status', [measured.extend(entity), unknown.extend(entity), measuredEdge.extend({ ...entity, status: z.literal('clear') })])

/** Instructions for measuring actual edges in the bound native source views. */
export const wallpaperSourceExtremaPrompt = {
  version: 'wallpaper-source-extrema-v1',
  text: '按 outputSchema 逐条复测原图中指定实体的一侧可见末端。完整原图用于识别实体和部件的连接，坐标只从对应 wallpaper-original-detail-only 局部图量。保留与该实体相连的枝叶、尾尖、手脚、杯脚、插在杯内的装饰和保险杠等完整可见结构。排除承托盘、餐盘、瓷碟、杯垫、桌布、底座、后景花瓶、相邻或堆叠的其他独立主体、影子和倒影。每条按给定顺序复制真实 cropImageVersionId 和 edge。只在能从局部像素判定该实体最外缘时填 measured，写可见部位 part 和局部坐标 coordinate。left/right 量从裁片左侧起的横向比例，top/bottom 量从裁片上侧起的纵向比例。端点超出裁片、连接关系不清楚或无法确认时填 unknown。以实际像素为准，不从原估计框或安全线抄坐标。',
} as const

/** Instructions for a crop that contains all discarded original pixels on its named side. */
export const wallpaperSourceCropBoundaryPrompt = {
  version: 'wallpaper-source-crop-boundary-v1',
  text: `${wallpaperSourceExtremaPrompt.text}\n逐条复制 entityId，同一裁片可能用于检查不同实体。cropBoundary 标明裁线在裁片内的轴向比例，left/top 查线外至左端或顶端，right/bottom 查线外至右端或底端。找到该实体的连接部件时量最外端并填 measured，确认裁线外整段没有该实体时填 clear，无法确认归属时填 unknown。无 cropBoundary 的裁片按可见末端复量。`,
} as const

const boundMeasurementInstructions = 'measurements必须是本次schema声明的对象，不是数组。每个必填键各提交一项，不能省略、合并或用另一裁片代替；逐键复制固定entityId、cropImageVersionId和edge。unknown也必须保留该键，reason直接说明该裁片中哪一处像素不足或连接关系不清，不提交空泛占位结论，不等候后续核验。观察结束后只调用一次structured_output提交完整对象，不返回普通正文。'

/** New endpoint requests bind every required result to one declared source entity and crop. */
export const wallpaperSourceExtremaPromptV2 = {
  version: 'wallpaper-source-extrema-v2',
  text: `${wallpaperSourceExtremaPrompt.text}\n${boundMeasurementInstructions}`,
} as const

/** New discarded-strip requests use required result keys and preserve each original crop boundary. */
export const wallpaperSourceCropBoundaryPromptV2 = {
  version: 'wallpaper-source-crop-boundary-v2',
  text: `${wallpaperSourceCropBoundaryPrompt.text}\n${boundMeasurementInstructions}`,
} as const

const verticalEdge = (edge: Edge) => edge === 'left' || edge === 'right'
const leadingEdge = (edge: Edge) => edge === 'left' || edge === 'top'
const boxEdges = (rect: Rect) => ({ left: rect.x, top: rect.y, right: rect.x + rect.width, bottom: rect.y + rect.height })

/** @param target Protected entity and side. @returns The saved planning check for missing evidence. */
export function wallpaperSourceEdgeCheck(target: Pick<Target, 'name' | 'edge'>): string {
  return `source-extremum-unconfirmed:${target.edge}:${target.name}`
}

type OutlinePlan = Pick<WallpaperPlan, 'objectRoles' | 'regions' | 'actionPartIds'>

/** @param plan Provisional source identities and boxes. @param wholeEstimatedEntity Keep the whole estimated entity in each side view; omitted retains historical midpoint views. @param context Source dimensions and pixel margin for entity-scoped views; omission retains full parallel-axis context. @returns Side views reaching the corresponding original frame edge, regardless of the provisional safety margin. */
export function wallpaperSourceOutlineTargets(plan: OutlinePlan, wholeEstimatedEntity = false, context?: { source: { width: number; height: number }; marginPixels: number; coverage?: 'full-strips-v1' }): Target[] {
  return (plan.objectRoles ?? []).flatMap(object => {
    if (object.role === 'supporting' && !plan.actionPartIds?.includes(object.entityId)) return []
    const middleX = object.rect.x + object.rect.width / 2
    const middleY = object.rect.y + object.rect.height / 2
    return edges.map(edge => {
      const vertical = verticalEdge(edge), leading = leadingEdge(edge)
      const near = vertical ? object.rect.x : object.rect.y
      const far = near + (vertical ? object.rect.width : object.rect.height)
      const cut = wholeEstimatedEntity ? leading ? far : near : vertical ? middleX : middleY
      const start = leading ? 0 : cut, end = leading ? cut : 1
      const parallelNear = context && !context.coverage ? Math.max(0, (vertical ? object.rect.y : object.rect.x) - context.marginPixels / (vertical ? context.source.height : context.source.width)) : 0
      const parallelFar = context && !context.coverage ? Math.min(1, (vertical ? object.rect.y + object.rect.height : object.rect.x + object.rect.width) + context.marginPixels / (vertical ? context.source.height : context.source.width)) : 1
      const rect = vertical ? { x: start, y: parallelNear, width: end - start, height: parallelFar - parallelNear } : { x: parallelNear, y: start, width: parallelFar - parallelNear, height: end - start }
      return { entityId: object.entityId, name: object.name, edge, rect, inspection: 'source-outline-v1' as const }
    })
  })
}

/**
 * @param plan Source identities and the original full-image observation.
 * @param targets Candidate source-side inspections; ordinary supporting objects have no primary safety obligation.
 * @param source Oriented source dimensions.
 * @param settings Frozen inspection policy and output canvas.
 * @param placement Fitted source transform; absence retains every protected candidate after a geometry conflict.
 * @returns Independent top and bottom checks, all indispensable sides and lateral risk checks; legacy policies retain their original candidates.
 */
export function wallpaperSourceRiskTargets(plan: OutlinePlan, targets: readonly Target[], source: { width: number; height: number }, settings: WallpaperSettings, placement?: WallpaperPlan['placement']): Target[] {
  const policy = settings.processing?.sourceInspection
  if (!policy) return [...targets]
  const width = placement ? Math.max(1, Math.round(source.width * placement.scale)) : 0
  const height = placement ? Math.max(1, Math.round(source.height * placement.scale)) : 0
  const bounds = wallpaperProtectedBounds(settings)
  const adaptiveVertical = policy.version === 'risk-guided-v2'
  return targets.filter(target => {
    const object = plan.objectRoles?.find(object => object.entityId === target.entityId)
    if (!object) return true
    const actionPart = plan.actionPartIds?.includes(object.entityId)
    if (object.role === 'supporting' && !actionPart) return false
    if (!placement || object.safetyClass === 'automobile' || (!adaptiveVertical && (object.role === 'critical-part' || actionPart))) return true
    if (!adaptiveVertical && (target.edge === 'top' || target.edge === 'bottom')) return true
    const framingUncertainContact = object.sourceIntent?.framing === 'uncertain' && (!adaptiveVertical || object.sourceEdges.length > 0 || object.sourceIntent.visibility === 'frame-cropped' || object.sourceIntent.visibility === 'damaged')
    if (object.sourceEdges.includes(target.edge) || framingUncertainContact || object.sourceIntent?.visibility === 'uncertain') return true
    const coordinate = boxEdges(object.rect)[target.edge], horizontal = verticalEdge(target.edge), leading = leadingEdge(target.edge)
    const sourcePolicy = settings.sourceIntentPolicy
    if (settings.processing?.sourceEdgeEvidenceReuse === 'confirmed-sides-v2' && sourcePolicy?.alignment === 'subject-fill-v1' && sourcePolicy.boundaryInspection) {
      const origin = horizontal ? placement.left : placement.top, size = horizontal ? width : height
      if (leading ? origin < 0 : origin + size > (horizontal ? settings.width : settings.height)) {
        // Under risk-guided-v2, only inspect a cropped source side when the subject sits near that canvas edge.
        const projectedEdge = origin + coordinate * size
        const distToCanvasEdge = leading ? projectedEdge : (horizontal ? settings.width : settings.height) - projectedEdge
        if (!adaptiveVertical || distToCanvasEdge <= policy.edgeMarginPixels) return true
      }
    }
    const accessory = object.sourceIntent?.visibleAccessoryExtent
    if (accessory && (leading ? boxEdges(accessory)[target.edge] < coordinate : boxEdges(accessory)[target.edge] > coordinate)) return true
    const sourceDistance = (leading ? coordinate : 1 - coordinate) * (horizontal ? source.width : source.height)
    const projected = (horizontal ? placement.left : placement.top) + coordinate * (horizontal ? width : height)
    const limit = target.edge === 'top' ? bounds.top : leading ? 0 : (horizontal ? settings.width : settings.height)
    const canvasDistance = leading ? projected - limit : limit - projected
    return sourceDistance <= policy.edgeMarginPixels || canvasDistance <= policy.edgeMarginPixels
  })
}

/** @param plan Provisional source outlines. @param expected Requested sides; legacy audits require all four per entity. @param evidence Bound local measurements, absent when pixels are unavailable. @param corroboration Independent native checks of disputed endpoints. @param mode V1 retains unrequested bounds and unions measurements; V2 also corrects inward, prop-overlapping or large outward-jump endpoints after corroboration. Omission retains the historical full-outline audit. @returns Atomically corrected entities, disputed edges, retry targets, explicit diagnostics and unreported frame contacts. */
export function applyWallpaperSourceOutline<T extends OutlinePlan>(plan: T, expected: readonly Target[], evidence?: Parameters<typeof applyWallpaperSourceEdges>[2], corroboration?: Parameters<typeof applyWallpaperSourceEdges>[2], mode?: 'risk-guided-v1' | 'risk-guided-v2'): { plan: T; unresolved: Target[]; disputes: Target[]; diagnostics: string[]; unreportedFrameEdges: { entityId: string; edge: Edge }[]; overreportedFrameEdges: { entityId: string; edge: Edge }[] } {
  const confirmed = new Map<string, { rect: Rect; layoutFocus?: Rect }>(), unresolved: Target[] = [], disputes: Target[] = [], diagnostics: string[] = [], unreportedFrameEdges: { entityId: string; edge: Edge }[] = [], overreportedFrameEdges: { entityId: string; edge: Edge }[] = []
  for (const entityId of new Set(expected.map(target => target.entityId))) {
    const targets = expected.filter(target => target.entityId === entityId)
    const object = plan.objectRoles?.find(row => row.entityId === entityId)
    if (!object) { unresolved.push(...targets); continue }
    const coordinates = new Map<Edge, number>()
    for (const target of targets) {
      const index = expected.indexOf(target), row = evidence?.measurements[index], crop = evidence?.bindings[index]
      if (row?.status !== 'measured' || !crop) continue
      const vertical = verticalEdge(target.edge), leading = leadingEdge(target.edge)
      const origin = vertical ? crop.rect.x : crop.rect.y, span = vertical ? crop.rect.width : crop.rect.height
      const position = Math.min(1, origin + row.coordinate * span)
      const interiorCut = leading ? row.coordinate === 0 && origin > 0 : row.coordinate === 1 && position < 1
      if (!interiorCut) coordinates.set(target.edge, position)
    }
    const prior = boxEdges(object.rect)
    const coordinate = (edge: Edge) => mode && !targets.some(target => target.edge === edge) ? prior[edge] : coordinates.get(edge)
    const left = coordinate('left'), top = coordinate('top'), right = coordinate('right'), bottom = coordinate('bottom')
    if (left === undefined || top === undefined || right === undefined || bottom === undefined) {
      unresolved.push(...targets)
      continue
    }
    const outline = mode === 'risk-guided-v1'
      ? { left: Math.min(prior.left, left), top: Math.min(prior.top, top), right: Math.max(prior.right, right), bottom: Math.max(prior.bottom, bottom) }
      : { left, top, right, bottom }
    if (outline.left >= outline.right || outline.top >= outline.bottom) { unresolved.push(...targets); continue }
    let disputed = false
    const moveEps = 1e-6
    for (const target of mode === 'risk-guided-v1' ? [] : targets) {
      const leading = leadingEdge(target.edge), position = outline[target.edge]
      const priorSpan = verticalEdge(target.edge) ? prior.right - prior.left : prior.bottom - prior.top
      const inwardDelta = leading ? position - prior[target.edge] : prior[target.edge] - position
      const inwardThreshold = mode === 'risk-guided-v2' ? Math.max(0.06, priorSpan * 0.30) : moveEps
      const inward = inwardDelta > inwardThreshold
      const outwardDelta = leading ? prior[target.edge] - position : position - prior[target.edge]
      const largeOutwardExpansion = mode === 'risk-guided-v2' && !inward && outwardDelta >= 0.12 && outwardDelta >= priorSpan * 0.35
      const competingObject = mode === 'risk-guided-v2' && !inward && outwardDelta >= 0.015 && plan.objectRoles?.some(other => {
        if (other.entityId === entityId) return false
        const bounds = boxEdges(other.rect)
        const sweepStart = leading ? position : prior[target.edge], sweepEnd = leading ? prior[target.edge] : position
        return verticalEdge(target.edge)
          ? sweepStart <= bounds.right && sweepEnd >= bounds.left && Math.max(top, bounds.top) < Math.min(bottom, bounds.bottom)
          : sweepStart <= bounds.bottom && sweepEnd >= bounds.top && Math.max(left, bounds.left) < Math.min(right, bounds.right)
      })
      if (!inward && !competingObject && !largeOutwardExpansion) continue
      const witnessIndex = corroboration?.bindings.findIndex(binding => binding.entityId === entityId && binding.edge === target.edge && binding.cropBoundary === position) ?? -1
      const witness = corroboration?.measurements[witnessIndex], crop = corroboration?.bindings[witnessIndex]
      if (witness?.status === 'clear' && crop && !competingObject && !largeOutwardExpansion) continue
      if (witness?.status === 'measured' && crop) {
        const vertical = verticalEdge(target.edge)
        const origin = vertical ? crop.rect.x : crop.rect.y, span = vertical ? crop.rect.width : crop.rect.height
        const endpoint = Math.min(1, origin + witness.coordinate * span)
        const interiorCut = leading ? witness.coordinate === 0 && origin > 0 : witness.coordinate === 1 && endpoint < 1
        if (mode === 'risk-guided-v2' && !interiorCut) {
          const opposite = target.edge === 'left' ? outline.right : target.edge === 'right' ? outline.left : target.edge === 'top' ? outline.bottom : outline.top
          const nextSpan = Math.abs(opposite - endpoint)
          const inwardEndpoint = leading ? endpoint > prior[target.edge] + moveEps : endpoint < prior[target.edge] - moveEps
          outline[target.edge] = inwardEndpoint && nextSpan < priorSpan * 0.55 ? prior[target.edge] : endpoint
          continue
        }
        if (!interiorCut && (leading ? endpoint <= position : endpoint >= position)) {
          // A visible connected part contradicts shrinking; retain the prior extent and include the measured endpoint.
          outline[target.edge] = leading ? Math.min(prior[target.edge], endpoint) : Math.max(prior[target.edge], endpoint)
          continue
        }
      }
      disputed = true
      disputes.push({ ...target, cropBoundary: position })
    }
    if (disputed) { unresolved.push(...targets); continue }
    if (outline.left >= outline.right || outline.top >= outline.bottom) { unresolved.push(...targets); continue }
    const rect = { x: outline.left, y: outline.top, width: outline.right - outline.left, height: outline.bottom - outline.top }
    const frameContactEdges = mode === 'risk-guided-v2'
      ? (['left', 'top', 'right', 'bottom'] as const).filter(edge => edge === 'left' ? rect.x <= 0.002 : edge === 'top' ? rect.y <= 0.002 : edge === 'right' ? rect.x + rect.width >= 0.998 : rect.y + rect.height >= 0.998)
      : wallpaperObjectFrameEdges(rect)
    const entityUnreportedFrameEdges = frameContactEdges.filter(edge => !object.sourceEdges.includes(edge))
    for (const edge of object.sourceEdges) if (targets.some(target => target.edge === edge) && !frameContactEdges.includes(edge)) overreportedFrameEdges.push({ entityId, edge })
    if (entityUnreportedFrameEdges.length) {
      diagnostics.push(`${object.name} 实测轮廓触及未在 sourceEdges 声明的原图画框边（${entityUnreportedFrameEdges.join('、')}）`)
      for (const edge of entityUnreportedFrameEdges) unreportedFrameEdges.push({ entityId, edge })
      unresolved.push(...targets)
      continue
    }
    let adjustedFocus: Rect | undefined
    const focus = object.sourceIntent?.layoutFocus
    if (focus && (focus.x < outline.left || focus.y < outline.top || focus.x + focus.width > outline.right || focus.y + focus.height > outline.bottom)) {
      const fx = Math.max(outline.left, focus.x), fy = Math.max(outline.top, focus.y)
      const fr = Math.min(outline.right, focus.x + focus.width), fb = Math.min(outline.bottom, focus.y + focus.height)
      if (fr > fx && fb > fy) {
        adjustedFocus = { x: fx, y: fy, width: fr - fx, height: fb - fy }
      } else {
        diagnostics.push(`${object.name} 的 layoutFocus 与实测轮廓无交集，无法对齐焦点框`)
        unresolved.push(...targets)
        continue
      }
    }
    confirmed.set(entityId, { rect, ...(adjustedFocus ? { layoutFocus: adjustedFocus } : {}) })
  }
  if (!confirmed.size) return { plan, unresolved, disputes, diagnostics, unreportedFrameEdges, overreportedFrameEdges }
  const corrected = <R extends { entityId?: string | undefined; rect: Rect }>(region: R): R => {
    const next = region.entityId ? confirmed.get(region.entityId) : undefined
    return next ? { ...region, rect: next.rect } : region
  }
  return { plan: { ...plan, objectRoles: plan.objectRoles?.map(object => {
    const entry = confirmed.get(object.entityId)
    if (!entry) return object
    const sourceIntent = entry.layoutFocus && object.sourceIntent ? { ...object.sourceIntent, layoutFocus: entry.layoutFocus } : object.sourceIntent
    return { ...object, rect: entry.rect, ...(sourceIntent ? { sourceIntent } : {}), sourceEdges: mode ? object.sourceEdges : wallpaperObjectFrameEdges(entry.rect) }
  }), regions: plan.regions.map(corrected) }, unresolved, disputes, diagnostics, unreportedFrameEdges, overreportedFrameEdges }
}

/** @param plan Source entities and their provisional placement. @param geometry Exact rounded rendering transform. @param settings Frozen inspection policy. @param retryChecks When supplied, reconstruct only the named unresolved sides of a saved plan. @param wholeEntityContext Include the estimated entity and its connections; false or omission preserves historical strips. @returns Native source crops, with discarded pixels prioritized. */
export function wallpaperSourceEdgeTargets(plan: WallpaperPlan, geometry: Geometry, settings: WallpaperSettings, retryChecks?: readonly string[], wholeEntityContext = false): Target[] {
  const safety = wallpaperPracticalAcceptance(settings)
  if (safety?.version !== 'practical-v2') return []
  const safe = wallpaperLayoutCoordinates(settings).protectedPixels
  const inset = settings.processing?.layoutInsetPixels ?? 0
  const inspection = safety.nearBoundaryRecheck
  const sourcePolicy = settings.sourceIntentPolicy?.alignment === 'subject-fill-v1' ? settings.sourceIntentPolicy : undefined
  const boundaryInspection = sourcePolicy?.boundaryInspection
  const expansionInset = boundaryInspection === 'original-edge-v2' && geometry.needsOutpaint ? sourcePolicy?.criticalExpansionInsetPixels ?? 0 : 0
  const window = (axis: number) => expansionInset + Math.max(inset, inspection ? Math.min(axis * inspection.maximumSafeAxisRatio,
    Math.min(settings.width, settings.height) * inspection.maximumOutputShortSideRatio) : 0)
  const margins = { x: window(safe.right - safe.left), y: window(safe.bottom - safe.top) }
  const padX = (margins.x + inset) / geometry.width, padY = (margins.y + inset) / geometry.height
  const source = { left: geometry.left, top: geometry.top, right: geometry.left + geometry.width, bottom: geometry.top + geometry.height }
  const canvas = { left: 0, top: 0, right: settings.width, bottom: settings.height }
  return (plan.objectRoles ?? []).flatMap(object => {
    if (object.role === 'supporting' && !plan.actionPartIds?.includes(object.entityId)) return []
    const outline = boxEdges(object.rect)
    const contextualRect = (rect: Rect): Rect => {
      if (!wholeEntityContext) return rect
      const x = Math.max(0, Math.min(rect.x, outline.left - padX)), y = Math.max(0, Math.min(rect.y, outline.top - padY))
      return { x, y, width: Math.min(1, Math.max(rect.x + rect.width, outline.right + padX)) - x,
        height: Math.min(1, Math.max(rect.y + rect.height, outline.bottom + padY)) - y }
    }
    const required = settings.compositionPolicy ? wallpaperSubjectBounds(settings, object.safetyClass) : safe
    const objectExpansionInset = settings.compositionPolicy && object.safetyClass !== 'automobile' ? 0 : expansionInset
    return edges.flatMap((edge): (Target & { distance: number })[] => {
      const target = { entityId: object.entityId, name: object.name, edge }
      if (retryChecks && !retryChecks.includes(wallpaperSourceEdgeCheck(target))) return []
      const vertical = verticalEdge(edge), leading = leadingEdge(edge), origin = vertical ? geometry.left : geometry.top
      const size = vertical ? geometry.width : geometry.height
      if (boundaryInspection && (leading ? source[edge] < canvas[edge] : source[edge] > canvas[edge])) {
        const cropBoundary = (canvas[edge] - origin) / size
        const distFromCanvas = (origin + outline[edge] * size - canvas[edge]) * (leading ? 1 : -1)
        const riskMargin = settings.processing?.sourceInspection?.version === 'risk-guided-v2' ? settings.processing.sourceInspection.edgeMarginPixels : undefined
        if (!retryChecks && riskMargin !== undefined && object.safetyClass !== 'automobile' && object.role === 'primary' && !plan.actionPartIds?.includes(object.entityId)
          && distFromCanvas > Math.max(vertical ? margins.x : margins.y, riskMargin)) {
          return []
        }
        const pad = vertical ? padX : padY
        const start = leading ? 0 : Math.max(0, cropBoundary - pad), end = leading ? Math.min(1, cropBoundary + pad) : 1
        const rect = vertical ? { x: start, y: 0, width: end - start, height: 1 } : { x: 0, y: start, width: 1, height: end - start }
        return [{ ...target, rect: contextualRect(rect), cropBoundary, distance: -size * (leading ? cropBoundary : 1 - cropBoundary) }]
      }
      const distance = (origin + outline[edge] * size - required[edge]) * (leading ? 1 : -1)
      // The source frame can skip a local check only if it fits inside the required expansion clearance.
      if (!retryChecks && (object.sourceEdges.includes(edge) || (source[edge] - required[edge]) * (leading ? 1 : -1) >= objectExpansionInset
        || distance > (vertical ? margins.x : margins.y))) return []
      if (boundaryInspection === 'original-edge-v2') {
        const pad = vertical ? padX : padY
        const start = leading ? 0 : Math.max(0, outline[edge] - pad)
        const end = leading ? Math.min(1, outline[edge] + pad) : 1
        const rect = vertical ? { x: start, y: 0, width: end - start, height: 1 } : { x: 0, y: start, width: 1, height: end - start }
        return [{ ...target, rect: contextualRect(rect), distance }]
      }
      const x = Math.max(0, (vertical ? outline[edge] : outline.left) - padX)
      const y = Math.max(0, (vertical ? outline.top : outline[edge]) - padY)
      const right = Math.min(1, (vertical ? outline[edge] : outline.right) + padX)
      const bottom = Math.min(1, (vertical ? outline.bottom : outline[edge]) + padY)
      if (right <= x || bottom <= y) return []
      return [{ ...target, rect: contextualRect({ x, y, width: right - x, height: bottom - y }), distance }]
    })
  }).sort((a, b) => a.distance - b.distance).map(({ distance: _distance, ...target }) => target)
}

/** @param prepared Native crops in request order. @param targets Requested source sides in response order. @param cropIndexes One prepared crop index per target. @returns Exact crop bindings, the historical array parser and required-key submission parser with an ordered decoder. */
export function wallpaperSourceEdgeEvidence(prepared: VisionInput, targets: readonly Target[], cropIndexes: readonly number[]) {
  const crops = wallpaperNativeDetails(prepared)
  const bindings = targets.map((target, index) => {
    const crop = crops.at(cropIndexes[index] ?? crops.length)
    if (!crop?.sourceRect) throw new MediaError('vision-detail-unavailable', 'wallpaper-plan', false, 'The original edge crop is unavailable.', 'Retry planning with the saved original.')
    return { ...target, rect: crop.sourceRect, cropImageVersionId: crop.imageVersionId }
  })
  const entityRows = bindings.some(binding => binding.cropBoundary !== undefined)
  const descriptions = bindings.map(({ entityId, edge, rect, cropBoundary, cropImageVersionId }) => {
      const axis = verticalEdge(edge)
      return { entityId, edge, cropImageVersionId, ...(cropBoundary === undefined ? {} : { cropBoundary: (cropBoundary - (axis ? rect.x : rect.y)) / (axis ? rect.width : rect.height) }) }
    })
  const schema = z.strictObject({ measurements: z.array(entityRows ? observation : endpoint).length(bindings.length)
    .describe(JSON.stringify(descriptions))
    .superRefine((rows, ctx) => {
      for (const [index, row] of rows.entries()) {
        const binding = bindings[index]
        if (binding && (row.cropImageVersionId !== binding.cropImageVersionId || row.edge !== binding.edge || 'entityId' in row && row.entityId !== binding.entityId)) {
          ctx.addIssue({ code: 'custom', path: [index], message: 'Use the declared crop ID, requested edge and entity for this measurement.' })
        }
        if (binding && row.status === 'clear' && binding.cropBoundary === undefined) ctx.addIssue({ code: 'custom', path: [index], message: 'Only a discarded source strip can be cleared.' })
      }
    }) })
  const entries = bindings.map((binding, index) => {
    const fixed = { entityId: z.literal(binding.entityId), cropImageVersionId: z.literal(binding.cropImageVersionId), edge: z.literal(binding.edge) }
    const measuredRow = measured.extend(fixed)
    const unknownRow = boundUnknown.extend({ ...fixed, reason: unknown.shape.reason.describe('Explain the specific obstacle, not a request for future inspection. Normal occlusion uses the last visible contact; a true original-frame contact is measured at 0 or 1.') })
    const clear = binding.cropBoundary === undefined ? [] : [measuredEdge.extend({ ...fixed, status: z.literal('clear') })]
    const archivedUnknown = unknownRow.omit({ obstacle: true }).extend({ reason: unknown.shape.reason.describe('Name the specific visible endpoint, obscuring pixels or unclear connection that prevents this measurement; do not submit a placeholder.') })
    return { key: `m${index + 1}`, archived: z.discriminatedUnion('status', [measuredRow, archivedUnknown, ...clear]), stored: z.discriminatedUnion('status', [measuredRow, unknownRow, ...clear]), fresh: z.discriminatedUnion('status', [measuredRow, unknownRow.required({ obstacle: true }), ...clear]) }
  })
  const description = JSON.stringify(descriptions.map((binding, index) => ({ key: `m${index + 1}`, ...binding })))
  const boundSchema = z.strictObject({ measurements: z.strictObject(Object.fromEntries(entries.map(row => [row.key, row.stored]))).describe(description) })
  const archivedSchema = z.strictObject({ measurements: z.strictObject(Object.fromEntries(entries.map(row => [row.key, row.archived]))).describe(description) })
  const freshSchema = z.strictObject({ measurements: z.strictObject(Object.fromEntries(entries.map(row => [row.key, row.fresh]))).describe(description) }).superRefine(validateFreshEndpointReasons)
  /** @param result Required-key results already accepted by boundSchema. @returns Existing array results in declared binding order, without filling missing evidence. */
  const decodeBound = (result: z.infer<typeof boundSchema>): z.infer<typeof schema> => decodeWallpaperBoundSourceEdges(result, bindings)
  return { bindings, schema, boundSchema, freshSchema, archivedSchema, decodeBound }
}

/** @param result Required-key results already accepted by the bound source schema. @param bindings Declared source crops, including any discarded-strip boundaries. @returns Existing array results in binding order; model rows are neither added nor inferred. */
export function decodeWallpaperBoundSourceEdges(result: { measurements: Record<string, z.infer<typeof observation>> }, bindings: readonly { cropBoundary?: number | undefined }[]) {
  const entityRows = bindings.some(binding => binding.cropBoundary !== undefined)
  return { measurements: Object.entries(result.measurements).sort(([left], [right]) => Number(left.slice(1)) - Number(right.slice(1))).map(([, row]) => {
    if (entityRows || row.status === 'clear') return row
    const { entityId: _entityId, ...endpoint } = row
    return endpoint
  }) }
}

/** @param plan Provisional source plan. @param expected All potentially unsafe source sides. @param evidence Crop-bound measurements in the requested order. @returns Expanded outlines, confirmed sides and sides lacking usable pixel evidence. */
export function applyWallpaperSourceEdges(plan: WallpaperPlan, expected: readonly Target[], evidence?: {
  bindings: ReturnType<typeof wallpaperSourceEdgeEvidence>['bindings']
  measurements: readonly z.infer<typeof observation | typeof endpoint>[]
}) {
  const expanded = new Map<string, ReturnType<typeof boxEdges>>()
  const unresolved: Target[] = [], resolved: Target[] = []
  for (const [index, target] of expected.entries()) {
    const row = evidence?.measurements[index], crop = evidence?.bindings[index]
    if (!crop || crop.entityId !== target.entityId || crop.edge !== target.edge) { unresolved.push(target); continue }
    if (row?.status === 'clear' && crop.cropBoundary !== undefined) { resolved.push(target); continue }
    if (row?.status === 'measured' && crop) {
      const { rect } = crop, vertical = verticalEdge(target.edge), leading = leadingEdge(target.edge)
      const origin = vertical ? rect.x : rect.y, span = vertical ? rect.width : rect.height
      const position = Math.min(1, origin + row.coordinate * span)
      const cutByCrop = leading ? row.coordinate === 0 && origin > 0 : row.coordinate === 1 && position < 1
      const object = plan.objectRoles?.find(role => role.entityId === target.entityId)
      if (!cutByCrop && object) {
        const outline = expanded.get(target.entityId) ?? boxEdges(object.rect)
        if (leading ? position < outline[target.edge] : position > outline[target.edge]) {
          outline[target.edge] = position
          expanded.set(target.entityId, outline)
        }
        resolved.push(target); continue
      }
    }
    unresolved.push(target)
  }
  const withExtrema = <T extends { entityId?: string | undefined; rect: Rect }>(region: T): T => {
    const rect = region.entityId ? expanded.get(region.entityId) : undefined
    return rect ? { ...region, rect: { x: rect.left, y: rect.top, width: rect.right - rect.left, height: rect.bottom - rect.top } } : region
  }
  return { plan: expanded.size ? { ...plan, objectRoles: plan.objectRoles?.map(withExtrema), regions: plan.regions.map(withExtrema) } : plan, unresolved, resolved }
}
