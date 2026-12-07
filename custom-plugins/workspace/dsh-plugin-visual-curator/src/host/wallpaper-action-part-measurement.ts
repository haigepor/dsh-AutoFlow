/** Matched local measurements separate action-part size from conservative protection bounds. */
import * as z from 'zod'
import type { VisionInput } from '../media/index.ts'
import { MediaError } from '../media/errors.ts'
import { normalizedRectSchema } from '../shared/model.ts'
import { wallpaperStoredSourceReviewV4Schema, type WallpaperPlan, type WallpaperSettings } from '../shared/wallpaper.ts'
import type { WallpaperPracticalReview } from '../shared/wallpaper-practical.ts'
import type { WallpaperSourceLayout } from '../shared/wallpaper-geometry.ts'
import { applyWallpaperSourceReview } from './wallpaper-review.ts'
import type { WallpaperSourceMeasurementContext } from './wallpaper-source-measurement.ts'

type Review = z.infer<typeof wallpaperStoredSourceReviewV4Schema>
type Practical = Extract<WallpaperPracticalReview, { protocol: 'practical-v2' }>
type Rect = z.infer<typeof normalizedRectSchema>
type Target = { entityId: string; name: string; evidence: string; preserve: string[]; relationships: string[]; sourceRect: Rect; outputRect: Rect }
type Crop = { imageVersionId: string; rect: Rect }
type Pair = { entityId: string; source: Crop; output: Crop }
const measuredFrame = z.strictObject({ cropImageVersionId: z.string(), rect: normalizedRectSchema, complete: z.literal(true), unrelatedExcluded: z.literal(true) })
const observation = z.discriminatedUnion('result', [
  z.strictObject({ entityId: z.string(), result: z.literal('measured'), source: measuredFrame, output: measuredFrame, reason: z.string().trim().min(1).max(4096) }),
  z.strictObject({ entityId: z.string(), result: z.literal('unknown'), reason: z.string().trim().min(1).max(4096) }),
])
const response = z.strictObject({ version: z.literal('paired-action-parts-v1'), measurements: z.array(observation) })

/** Frozen entity names and preservation requirements define one scope for both images. */
export const wallpaperActionPartMeasurementInstruction = '只校准动作部位的可见尺寸，不重新规划、不补画、不重新评价风格。每个entityId在原图与成品必须采用完全相同的范围，依据targets中的name、evidence、preserve和relationships识别。若实体是握手机的手，范围包括手指、手掌、到腕横纹为止的手腕，以及其直接握持且属于该动作实体的手机；排除头部、面部、腕横纹之外的前臂和背景。若冻结实体仅是手机或其他手持物，只量物件本身，排除持物的手。不能把保守保护框直接当作紧致尺寸框，也不能把原图框复制到成品。逐一在绑定的source/output裁片上独立找紧贴可见像素的框，rect只使用对应裁片左上角为原点的0到1坐标。两边均完整覆盖同一实体，且排除无关部分时才返回measured；部位出裁片、范围不一致、遮挡无法确认或看不清边界时返回unknown。完整画面仅供确认身份，不提供裁片坐标。'

/** @param plan Frozen original entities and placement. @param review Independent full-image review. @param source Original pixel dimensions. @param settings Existing canvas and source-context limits. @returns Matched context crops only for isolated action-part size failures. */
export function wallpaperActionPartMeasurementTargets(plan: WallpaperPlan, review: Review, source: { width: number; height: number }, settings: WallpaperSettings): Target[] | undefined {
  if (!review.layoutChecks.length || review.layoutChecks.some(check => !check.startsWith('action-part-too-small:')) || review.modelIssues.length
    || Object.entries(review.checks).some(([key, check]) => key !== 'protection' && check.result !== 'satisfied')
    || review.modelProtectionCheck.result !== 'satisfied' || review.sourceCorrespondence.result !== 'satisfied' || review.sourceRepair.result !== 'satisfied'
    || review.practicalReview?.uncertainties.length || !review.practicalReview?.sourcePreservation) return undefined
  const sourceWidth = Math.round(source.width * plan.placement.scale), sourceHeight = Math.round(source.height * plan.placement.scale)
  const margin = settings.processing?.sourceInspection?.version === 'risk-guided-v2' ? settings.processing.sourceInspection.edgeMarginPixels : settings.processing?.layoutInsetPixels ?? 0
  return (plan.objectRoles ?? []).flatMap(object => {
    const actual = review.actualLayout.regions.find(region => region.entityId === object.entityId && region.role === 'critical' && region.scope === 'core')
    const preserved = review.practicalReview?.sourcePreservation?.find(row => row.entityId === object.entityId)
    if (object.role !== 'critical-part' || !plan.actionPartIds?.includes(object.entityId) || !actual
      || !review.layoutChecks.includes(`action-part-too-small:${actual.name}`) || !preserved
      || [preserved.framing, preserved.appearance, preserved.relationships].some(check => check.result !== 'satisfied')) return []
    const x = Math.max(0, object.rect.x - margin / source.width), y = Math.max(0, object.rect.y - margin / source.height)
    const sourceRect = { x, y, width: Math.min(1, object.rect.x + object.rect.width + margin / source.width) - x, height: Math.min(1, object.rect.y + object.rect.height + margin / source.height) - y }
    const projected = { x: (plan.placement.left + sourceRect.x * sourceWidth) / settings.width, y: (plan.placement.top + sourceRect.y * sourceHeight) / settings.height, width: sourceRect.width * sourceWidth / settings.width, height: sourceRect.height * sourceHeight / settings.height }
    const left = Math.max(0, Math.min(projected.x, actual.rect.x - margin / settings.width)), top = Math.max(0, Math.min(projected.y, actual.rect.y - margin / settings.height))
    const outputRect = { x: left, y: top, width: Math.min(1, Math.max(projected.x + projected.width, actual.rect.x + actual.rect.width + margin / settings.width)) - left, height: Math.min(1, Math.max(projected.y + projected.height, actual.rect.y + actual.rect.height + margin / settings.height)) - top }
    return [{ entityId: object.entityId, name: object.name, evidence: object.evidence, preserve: object.sourceIntent?.preserve ?? [], relationships: object.sourceIntent?.relationships ?? [], sourceRect, outputRect }]
  })
}

/** @param prepared Persisted full images and generated local views. @param targets Frozen pair order. @param sourceId Authorized original. @param outputId Actual reviewed output. @returns Crop-bound response schema and canonical transforms; missing attachments fail before model dispatch. */
export function wallpaperActionPartMeasurementSchema(prepared: VisionInput, targets: readonly Target[], sourceId: string, outputId: string) {
  const usage = z.object({ imageRepresentations: z.array(z.object({ imageVersionId: z.string(), sourceImageVersionId: z.string().optional(), sourceRect: normalizedRectSchema.optional() })), identicalImageAliases: z.record(z.string(), z.string()).optional() }).parse(prepared.usage)
  const sourceViews = usage.imageRepresentations.filter(view => view.sourceImageVersionId === sourceId && view.sourceRect)
  const outputViews = usage.imageRepresentations.filter(view => view.sourceImageVersionId === outputId && view.sourceRect)
  const bind = (view: typeof sourceViews[number] | undefined): Crop => {
    const imageVersionId = view && (usage.identicalImageAliases?.[view.imageVersionId] ?? view.imageVersionId)
    if (!view?.sourceRect || !imageVersionId || !prepared.images.some(image => image.imageVersionId === imageVersionId)) throw new MediaError('vision-detail-unavailable', 'wallpaper-review', false, 'Paired measurement requires both saved local views.', 'Retain the candidate until both views are available.')
    return { imageVersionId, rect: view.sourceRect }
  }
  const pairs = targets.map((target, index) => ({ entityId: target.entityId, source: bind(sourceViews[index]), output: bind(outputViews[index]) }))
  const schema = response.safeExtend({ measurements: response.shape.measurements.length(pairs.length) }).describe(`One frozen scope per pair: ${JSON.stringify(pairs.map(pair => ({ entityId: pair.entityId, sourceCropImageVersionId: pair.source.imageVersionId, outputCropImageVersionId: pair.output.imageVersionId })))}`).superRefine((value, ctx) => {
    for (const [index, pair] of pairs.entries()) {
      const row = value.measurements[index]
      if (row?.entityId !== pair.entityId) ctx.addIssue({ code: 'custom', path: ['measurements', index, 'entityId'], message: 'Use each frozen entity exactly once in the listed pair order.' })
      if (row?.result === 'measured' && (row.source.cropImageVersionId !== pair.source.imageVersionId || row.output.cropImageVersionId !== pair.output.imageVersionId)) ctx.addIssue({ code: 'custom', path: ['measurements', index], message: 'Bind original and output rectangles to their own attached local images.' })
    }
  })
  return { schema, pairs }
}

/** @param original Independent practical review, including all non-layout findings. @param evidence Crop-bound local observations. @param pairs Saved transforms for these same images. @param settings Frozen acceptance limits. @param layout Frozen safety and placement policy. @param context Original comparison measurements, independent of generation protection. @param repairAuthorized Existing source-repair permission. @param requestId Logged calibration request. @returns Recomputed review using the same measured scope, or no result when the pair remains unresolved. */
export function applyWallpaperActionPartMeasurements(original: Practical, evidence: z.infer<typeof response>, pairs: readonly Pair[], settings: WallpaperSettings, layout: WallpaperSourceLayout, context: WallpaperSourceMeasurementContext, repairAuthorized: boolean, requestId: string): Review | undefined {
  const prior = context.verifiedSourceMeasurements ?? original.sourceMeasurements
  if (!prior || evidence.measurements.some(row => row.result === 'unknown')) return undefined
  const sourceRects = new Map<string, { rect: Rect; reason: string }>(), outputRects = new Map<string, Rect>()
  for (const [index, pair] of pairs.entries()) {
    const row = evidence.measurements[index]
    if (!row || row.result !== 'measured') return undefined
    // An entity touching a local cut has no complete size evidence, even when the model claims completeness.
    if ([row.source.rect, row.output.rect].some(rect => rect.x <= 0 || rect.y <= 0 || rect.x + rect.width >= 1 || rect.y + rect.height >= 1)) return undefined
    const source = row.source.rect, output = row.output.rect
    sourceRects.set(pair.entityId, { rect: { x: pair.source.rect.x + source.x * pair.source.rect.width, y: pair.source.rect.y + source.y * pair.source.rect.height, width: source.width * pair.source.rect.width, height: source.height * pair.source.rect.height }, reason: row.reason })
    outputRects.set(pair.entityId, { x: pair.output.rect.x + output.x * pair.output.rect.width, y: pair.output.rect.y + output.y * pair.output.rect.height, width: output.width * pair.output.rect.width, height: output.height * pair.output.rect.height })
  }
  const sourceMeasurements = { ...prior, measurements: prior.measurements.map(row => { const measured = sourceRects.get(row.entityId); return measured ? { entityId: row.entityId, result: 'measured' as const, ...measured } : row }) }
  const actualLayout = { regions: original.actualLayout.regions.map(region => { const rect = outputRects.get(region.entityId); return rect ? { ...region, rect } : region }) }
  const review = wallpaperStoredSourceReviewV4Schema.parse(applyWallpaperSourceReview({ ...original, sourceMeasurements, actualLayout }, repairAuthorized, settings, layout, undefined, { ...context, verifiedSourceMeasurements: sourceMeasurements }))
  return { ...review, criticalDetail: { requestId, examinedChecks: ['protection'], resolvedChecks: review.checks.protection.result === 'unknown' ? [] : ['protection'] } }
}
