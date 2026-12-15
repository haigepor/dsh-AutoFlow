/** Source transforms and protected-region checks run without image decoding. */
import type { WallpaperFramingDiagnostics, WallpaperItem, WallpaperObjectRole, WallpaperPlan, WallpaperSettings } from './wallpaper.ts'
import { wallpaperObjectFrameEdges } from './wallpaper.ts'
import { wallpaperDailyAcceptance, wallpaperExpansionReview, wallpaperGenerativeRepair, wallpaperReviewNeedsSubjectEdit, wallpaperPracticalAcceptance, wallpaperUsesLocalSourceExtrema } from './wallpaper-policy.ts'
import { CuratorError } from './errors.ts'

/** Explicit new-task layout requirements; omission preserves frozen historical geometry rules. */
export type WallpaperSourceLayout = NonNullable<WallpaperSettings['sourceIntentPolicy']> & {
  /** Planned output bounds for position and optional matched focus for size measurement. */
  expectedSubjects?: readonly { entityId: string; rect: Rect; focus?: Rect; wholeRect?: Rect; hasAccessory?: true; attachedFoliage?: true }[]
  /** The original has two complete, vertically separated primary subjects with overlapping horizontal spans. */
  stackedSubjects?: true
  /** Source-projected bounds of action parts independently checked in the final canvas. */
  expectedActionParts?: readonly { entityId: string; name: string; rect: Rect }[]
  /** Confirmed original frame cuts that must touch the corresponding output edge. */
  expectedFrameContacts?: ReturnType<typeof wallpaperSourceFrameContacts>
  /** Acceptance checks use the complete visible subjects from the positioned reference. */
  reviewWholeSubjects?: true
}

type Rect = WallpaperPlan['regions'][number]['rect']
type SourceObservation = Pick<WallpaperPlan, 'mode' | 'regions' | 'objectRoles' | 'composition'>

/** @param plan Frozen original roles and complete visible framing. @param regions Subject regions expressed in the same coordinate space. @returns The two original subjects in upper-to-lower order when they form a fully visible vertical stack. */
export function wallpaperStackedSubjects<T extends Pick<WallpaperPlan['regions'][number], 'role' | 'rect'>>(plan: Pick<WallpaperPlan, 'mode' | 'objectRoles'>, regions: readonly T[]): readonly [T, T] | undefined {
  const roles = plan.objectRoles?.filter(object => object.role !== 'supporting')
  if (plan.mode !== 'group' || roles?.length !== 2 || roles.some(object => object.role !== 'primary' || object.safetyClass !== 'general'
    || object.sourceEdges.length || object.sourceIntent?.framing !== 'whole' || object.sourceIntent.visibility !== 'visible' || object.sourceIntent.layoutFocus || object.sourceIntent.visibleAccessoryExtent)) return undefined
  const [upper, lower, extra] = regions.filter(region => region.role !== 'anchor').sort((a, b) => a.rect.y - b.rect.y)
  if (!upper || !lower || extra || upper.role !== 'subject' || lower.role !== 'subject' || upper.rect.y + upper.rect.height > lower.rect.y
    || Math.min(upper.rect.x + upper.rect.width, lower.rect.x + lower.rect.width) <= Math.max(upper.rect.x, lower.rect.x)) return undefined
  return [upper, lower]
}

/** @param rects Boxes within one coordinate space. @returns Their smallest enclosing box, if any. */
export function wallpaperEnclosingRect(rects: readonly Rect[]): Rect | undefined {
  if (!rects.length) return undefined
  const x = Math.min(...rects.map(rect => rect.x)), y = Math.min(...rects.map(rect => rect.y))
  return { x, y, width: Math.max(...rects.map(rect => rect.x + rect.width)) - x, height: Math.max(...rects.map(rect => rect.y + rect.height)) - y }
}

function subjectFillLimits(source: { width: number; height: number }, plan: SourceObservation, settings: WallpaperSettings, sourceLayout?: WallpaperSourceLayout, released: readonly SourceEdge[] = []) {
  if (sourceLayout?.alignment !== 'subject-fill-v1' || plan.mode !== 'single' && plan.mode !== 'group') return undefined
  const objects = plan.objectRoles?.filter(object => object.role !== 'supporting') ?? []
  // A clipped or unverified foreground cannot authorize removing any of the original surround unless only vertical foliage tips were verified and released.
  const verticalReleased: readonly SourceEdge[] = released.filter(edge => edge === 'top' || edge === 'bottom')
  if (!objects.some(object => object.role === 'primary') || objects.some(({ sourceIntent, sourceEdges, rect }) => {
    const unreleased = sourceEdges.filter(edge => !verticalReleased.includes(edge))
    const allowedVisibility = sourceIntent?.visibility === 'visible' || sourceIntent?.visibility === 'occluded'
      || sourceIntent?.visibility === 'frame-cropped' && sourceEdges.length > 0 && unreleased.length === 0
    return unreleased.length > 0 || sourceIntent?.framing === 'uncertain' || !allowedVisibility
      || rect.x === 0
      || (!verticalReleased.includes('top') && rect.y === 0)
      || rect.x + rect.width >= 1
      || (!verticalReleased.includes('bottom') && rect.y + rect.height >= 1)
  })) return undefined
  const rect = wallpaperEnclosingRect([...objects.map(object => object.rect), ...plan.regions.map(region => region.rect)])
  if (!rect) return undefined
  const bounds = wallpaperSubjectBounds(settings, objects.every(object => object.safetyClass === 'automobile') ? 'automobile' : 'general')
  const inset = settings.processing?.layoutInsetPixels ?? 0
  const safeScale = Math.min((bounds.right - bounds.left - 2 * inset) / (source.width * rect.width),
    (bounds.bottom - bounds.top - 2 * inset) / (source.height * rect.height))
  const retain = sourceLayout.fill.minimumRetainedAxis
  const contextScale = sourceLayout.fill.relativeLayout
    ? Math.min(Math.floor(settings.width / retain) / source.width, Math.floor(settings.height / retain) / source.height)
    : Math.min(settings.width / (source.width * retain), settings.height / (source.height * retain))
  const occupancy = settings.processing?.subjectSafety?.version === 'fixed-safe-v1'
    ? 1
    : settings.compositionPolicy && objects.some(object => object.safetyClass !== 'automobile')
      ? plan.composition?.fillRatio ?? settings.compositionPolicy.generalFillRatio : sourceLayout.fill.safeOccupancy
  return { rect, retain, maximum: Math.min(safeScale, contextScale), preferred: Math.min(safeScale * occupancy, contextScale) }
}

/** Use the same protected content and retained-background limits as automatic placement.
 * @param source Oriented source dimensions. @param plan Current original observation and draft.
 * @param settings Frozen output and cropping policy.
 * @returns The scale ceiling and protected group center for proportional adjustment.
 */
export function wallpaperPlacementScaleOptions(source: { width: number; height: number }, plan: SourceObservation, settings: WallpaperSettings) {
  const fit = settings.sourceIntentPolicy?.version === 'source-intent-v2' || wallpaperDailyAcceptance(settings)
    ? Math.max(settings.width / source.width, settings.height / source.height) * (wallpaperDailyAcceptance(settings) ? 1.4 : 1)
    : 1
  if (wallpaperDailyAcceptance(settings)) return { maximum: Math.max(1, fit) }
  const sourceFit = settings.sourceIntentPolicy?.version === 'source-intent-v2' ? Math.min(settings.width / source.width, settings.height / source.height) : 1
  const fill = subjectFillLimits(source, plan, settings, settings.sourceIntentPolicy)
  const policy = settings.sourceIntentPolicy
  return fill && (fill.maximum > sourceFit || policy?.alignment === 'subject-fill-v1' && policy.fill.relativeLayout) ? {
    maximum: fill.maximum,
    center: { x: fill.rect.x + fill.rect.width / 2, y: fill.rect.y + fill.rect.height / 2 },
  } : { maximum: sourceFit }
}

/** Derive layout focus without changing complete source entities used for preservation review.
 * @param plan Original protected rectangles and frozen source entities.
 * @param sourceLayout Explicit source-intent policy; omission returns original rectangles unchanged.
 * @param wholeSubjects Use complete subject rectangles for both fitting and acceptance checks.
 * @returns Layout rectangles, retaining complete automobile and indispensable-part protection.
 */
export function wallpaperLayoutRegions(plan: Pick<WallpaperPlan, 'regions' | 'objectRoles'>, sourceLayout?: WallpaperSourceLayout, wholeSubjects = false): WallpaperPlan['regions'] {
  if (!sourceLayout) return plan.regions
  return plan.regions.map(region => {
    const object = plan.objectRoles?.find(object => object.entityId === region.entityId)
    const focus = wholeSubjects ? object?.rect : object?.sourceIntent?.layoutFocus
    return region.role === 'subject' && region.safetyClass !== 'automobile' && focus ? { ...region, rect: focus } : region
  })
}

function sourceContinuationObjects(observed: Pick<WallpaperPlan, 'truncations' | 'regions' | 'objectRoles'> & Partial<Pick<WallpaperPlan, 'placement'>>, settings: WallpaperSettings, sourceLayout?: WallpaperSourceLayout, includePortraitShoulder = false) {
  const repair = wallpaperGenerativeRepair(settings), naturalSupporting = settings.processing?.supportingContinuation === 'interior-structure-v2'
  if ((!repair && !naturalSupporting) || !settings.sourceFrameRepair?.enabled) return []
  if (observed.objectRoles?.length) return observed.objectRoles.flatMap(object => {
    const damagedWhole = object.sourceIntent?.framing === 'whole' && object.sourceIntent.visibility === 'damaged'
    if (settings.processing?.supportingContinuation && object.role === 'supporting') {
      return object.sourceEdges.length > 0 && (repair && damagedWhole || object.sourceIntent?.visibility === 'frame-cropped' && (naturalSupporting || object.sourceIntent.framing !== 'uncertain'))
        ? [{ entityId: object.entityId, name: object.name, role: object.role, rect: object.rect, edges: object.sourceEdges.map(edge => ({ edge, detail: undefined as AdaptedSourceEdge['detail'] | undefined })) }] : []
    }
    const edges = !sourceLayout || damagedWhole
      ? object.sourceEdges.map(edge => ({ edge, detail: undefined as AdaptedSourceEdge['detail'] | undefined }))
      : observed.placement?.adaptedSourceEdges?.filter(edge => edge.entityId === object.entityId && (edge.detail === 'foliage-tip' || includePortraitShoulder && edge.detail === 'portrait-shoulder-edge' && (edge.edge === 'left' || edge.edge === 'right'))).map(edge => ({ edge: edge.edge, detail: edge.detail })) ?? []
    return repair && edges.length ? [{ entityId: object.entityId, name: object.name, role: object.role, rect: object.rect, edges }] : []
  })
  if (!repair || sourceLayout || !observed.truncations.length) return []
  const regions = observed.regions.filter(region => region.role !== 'anchor')
  const edges = (['left', 'top', 'right', 'bottom'] as const).filter(edge => regions.some(({ rect }) => edge === 'left' ? rect.x === 0 : edge === 'top' ? rect.y === 0 : edge === 'right' ? rect.x + rect.width >= 1 : rect.y + rect.height >= 1))
  return edges.map(edge => ({ entityId: `source-${edge}`, name: `Source ${edge} edge`, role: 'primary' as const, rect: undefined, edges: [{ edge, detail: undefined as AdaptedSourceEdge['detail'] | undefined }] }))
}

/** Locate source-frame contacts that need bounded continuation after placing a cropped object inside the canvas.
 * @param observed Source truncations and protected rectangles; background crops alone grant no subject edits.
 * @param settings Frozen generated-repair and frame-continuation authorization.
 * @param sourceLayout New tasks reserve layout room only for confirmed damaged main objects; supporting continuation does not enlarge these layout limits. Omission retains historical edge handling.
 * @returns Source edges requiring layout room, or none when continuation is disabled or no authorized main object touches the frame.
 */
export function wallpaperSourceExtensionEdges(observed: Pick<WallpaperPlan, 'truncations' | 'regions' | 'objectRoles'> & Partial<Pick<WallpaperPlan, 'placement'>>, settings: WallpaperSettings, sourceLayout?: WallpaperSourceLayout): ('left' | 'top' | 'right' | 'bottom')[] {
  const objects = sourceContinuationObjects(observed, settings, sourceLayout)
  return (['left', 'top', 'right', 'bottom'] as const).filter(edge => objects.some(object => (!sourceLayout || object.role !== 'supporting') && object.edges.some(item => item.edge === edge)))
}

type SourceEdge = 'left' | 'top' | 'right' | 'bottom'
type AdaptedSourceEdge = NonNullable<WallpaperPlan['placement']['adaptedSourceEdges']>[number]

/** A source-only planning hold preserves the limiting constraints before any image production. */
export class WallpaperFramingConflictError extends CuratorError {
  /** @param diagnostics Exact source and safety constraints that have no common placement. */
  constructor(readonly diagnostics: WallpaperFramingDiagnostics) {
    super('source-framing-conflict', 'wallpaper-layout', 'The original framing and safe area have no common placement. Inspect the source boundaries before generating an image.')
  }
}

type PlacementBound = { offset: number; fraction: number; kind: 'canvas' | 'safe' | 'frame'; edge: SourceEdge; name?: string }

/** @param plan Frozen original roles. @param sourceLayout Current source-intent policy. @returns Per-object intentional frame contacts, independent of the view label. */
export function wallpaperSourceFrameContacts(plan: Pick<WallpaperPlan, 'objectRoles'> & Partial<Pick<WallpaperPlan, 'placement'>>, sourceLayout?: WallpaperSourceLayout) {
  if (sourceLayout?.version !== 'source-intent-v2') return []
  const adapted = sourceLayout.alignment === 'subject-fill-v1' && sourceLayout.peripheralFrameAdaptation ? plan.placement?.adaptedSourceEdges : undefined
  return (plan.objectRoles ?? []).flatMap(object => object.role !== 'supporting' && (object.sourceIntent?.visibility === 'frame-cropped'
    || object.sourceIntent?.visibility === 'visible' && (object.sourceIntent.framing === 'partial' || object.sourceIntent.framing === 'close-up'))
    ? object.sourceEdges.filter(edge => !adapted?.some(row => row.entityId === object.entityId && row.edge === edge)).map(edge => ({ entityId: object.entityId, name: object.name, role: object.role === 'primary' ? 'subject' as const : 'critical' as const, edge }))
    : [])
}

/** @param plan Original frame contacts and previously verified adaptations. @param settings Frozen output and area thresholds. @param sourceLayout Source framing policy. @param released Contacts released by the current verified fit. @returns Conflicting frame and safe-area limits when even the best possible whole-object rectangle fails. */
export function wallpaperFrameSafetyConflict(plan: Pick<WallpaperPlan, 'objectRoles'> & Partial<Pick<WallpaperPlan, 'placement'>>, settings: WallpaperSettings, sourceLayout?: WallpaperSourceLayout, released: readonly SourceEdge[] = []): WallpaperFramingDiagnostics | undefined {
  const policy = wallpaperPracticalAcceptance(settings)
  if (policy?.version !== 'practical-v2' || sourceLayout?.alignment !== 'subject-fill-v1' || !sourceLayout.wholeSubjectSafety) return
  const contacts = wallpaperSourceFrameContacts(plan, sourceLayout).filter(contact => !released.includes(contact.edge))
  const bounds = wallpaperProtectedBounds(settings)
  for (const object of plan.objectRoles ?? []) {
    const edges = contacts.filter(contact => contact.entityId === object.entityId).map(contact => contact.edge)
    const hardEdges = settings.compositionPolicy && object.safetyClass !== 'automobile' ? edges.filter(edge => edge === 'top') : edges
    if (!hardEdges.length) continue
    const safeWidth = bounds.critical.right - bounds.critical.left, safeHeight = bounds.critical.bottom - bounds.top
    const horizontal = safeWidth / (safeWidth + (hardEdges.includes('left') ? bounds.critical.left : 0) + (hardEdges.includes('right') ? settings.width - bounds.critical.right : 0))
    const vertical = safeHeight / (safeHeight + (hardEdges.includes('top') ? bounds.top : 0) + (hardEdges.includes('bottom') ? settings.height - bounds.critical.bottom : 0))
    if (horizontal * vertical >= (object.role === 'primary' && object.safetyClass !== 'automobile' ? policy.minimumCoreInsideRatio : 1)) continue
    return { version: 'source-framing-conflict-v1', edges, minimumScale: 0, limits: hardEdges.slice(0, 3).map(edge => ({
      axis: edge === 'left' || edge === 'right' ? 'horizontal' : 'vertical', kind: 'offset',
      lower: { kind: 'frame', edge, name: object.name }, upper: { kind: 'safe', edge, name: object.name },
    })) }
  }
}

function sourceFrameContacts(plan: Pick<WallpaperPlan, 'objectRoles'> & Partial<Pick<WallpaperPlan, 'placement'>>, sourceLayout?: WallpaperSourceLayout): SourceEdge[] {
  return [...new Set(wallpaperSourceFrameContacts(plan, sourceLayout).map(contact => contact.edge))]
}

function sourceAccessory(object: WallpaperObjectRole) {
  return object.role === 'primary' && object.safetyClass === 'general' ? object.sourceIntent?.visibleAccessoryExtent : undefined
}

function sourceCanvasBounds(object: WallpaperObjectRole) {
  const { rect } = object
  const accessory = sourceAccessory(object)
  return {
    left: accessory ? Math.min(rect.x, accessory.x) : rect.x,
    top: accessory ? Math.min(rect.y, accessory.y) : rect.y,
    right: accessory ? Math.max(rect.x + rect.width, accessory.x + accessory.width) : rect.x + rect.width,
    bottom: accessory ? Math.max(rect.y + rect.height, accessory.y + accessory.height) : rect.y + rect.height,
  }
}

function frameBackgroundTrim(plan: SourceObservation, sourceLayout?: WallpaperSourceLayout) {
  if (sourceLayout?.alignment !== 'subject-fill-v1' || !sourceLayout.fill.relativeLayout || plan.mode !== 'single' && plan.mode !== 'group') return undefined
  const contacts = sourceFrameContacts(plan, sourceLayout)
  const edge = contacts[0]
  if (!edge || contacts.length !== 1 || plan.objectRoles?.some(object => object.role !== 'supporting' &&
    (object.sourceIntent?.framing === 'uncertain' || !object.sourceIntent ||
      (object.sourceIntent.visibility === 'frame-cropped' ? object.sourceEdges.length === 0 : object.sourceEdges.length > 0 || object.sourceIntent.visibility !== 'visible' && object.sourceIntent.visibility !== 'occluded')))) return undefined
  return { edge, retain: sourceLayout.fill.minimumRetainedAxis }
}

/** One source-frame contact after placement; only contacts inside the delivered frame need a new visible ending. */
export interface WallpaperSourceContinuationTarget {
  readonly entityId: string
  readonly name: string
  readonly edge: SourceEdge
  readonly disposition: 'interior' | 'final-frame-crop'
  readonly rect?: WallpaperPlan['regions'][number]['rect']
  readonly detail?: AdaptedSourceEdge['detail']
  readonly gapWidthRatio?: number
}

/** Classify each observed source-frame contact against the actual output frame.
 * @param plan Frozen source observation and placement. @param settings Output frame and frozen repair and supporting-continuation policy. @param source Oriented source pixels used by the placement.
 * @param sourceLayout Main-object source-intent authorization; omission retains historical primary handling.
 * @returns Per-object contacts, including final-frame crops that must not be reconstructed inside the source.
 */
export function wallpaperSourceContinuationTargets(plan: WallpaperPlan, settings: WallpaperSettings, source: { width: number; height: number }, sourceLayout?: WallpaperSourceLayout): WallpaperSourceContinuationTarget[] {
  const objects = sourceContinuationObjects(plan, settings, sourceLayout, true)
  if (!objects.length) return []
  const width = Math.max(1, Math.round(source.width * plan.placement.scale)), height = Math.max(1, Math.round(source.height * plan.placement.scale))
  const positions = { left: plan.placement.left, top: plan.placement.top, right: plan.placement.left + width, bottom: plan.placement.top + height }
  const inside = (edge: SourceEdge, rect?: WallpaperPlan['regions'][number]['rect']) => {
    const contactInside = edge === 'left' || edge === 'right'
      ? positions[edge] > 0 && positions[edge] < settings.width
      : positions[edge] > 0 && positions[edge] < settings.height
    if (!contactInside || !rect) return contactInside
    return edge === 'left' || edge === 'right'
      ? plan.placement.top + (rect.y + rect.height) * height > 0 && plan.placement.top + rect.y * height < settings.height
      : plan.placement.left + (rect.x + rect.width) * width > 0 && plan.placement.left + rect.x * width < settings.width
  }
  return objects.flatMap(object => object.edges.map(({ edge, detail }) => {
    const disposition = inside(edge, object.rect) ? 'interior' as const : 'final-frame-crop' as const
    const gapWidthRatio = detail === 'portrait-shoulder-edge' && disposition === 'interior' && (edge === 'left' || edge === 'right')
      ? (edge === 'left' ? Math.max(0, positions.left) : Math.max(0, settings.width - positions.right)) / settings.width
      : undefined
    return {
      entityId: object.entityId, name: object.name, edge, disposition,
      ...(object.rect ? { rect: object.rect } : {}),
      ...(detail ? { detail } : {}),
      ...(gapWidthRatio !== undefined ? { gapWidthRatio } : {}),
    }
  }))
}

/** @param plan Frozen placement. @param settings Output policy. @param source Reference dimensions. @param sourceLayout New-task edit permission; omission keeps historical targets. @returns Model-visible per-object edit permission without treating final-frame crops as interior defects. */
export function wallpaperSourceContinuationContext(plan: WallpaperPlan, settings: WallpaperSettings, source: { width: number; height: number }, sourceLayout?: WallpaperSourceLayout) {
  return { targets: wallpaperSourceContinuationTargets(plan, settings, source, sourceLayout), marginPixels: settings.sourceFrameRepair?.marginPixels ?? 0,
    ...(plan.placement.adaptedSourceEdges ? { adaptedSourceEdges: plan.placement.adaptedSourceEdges } : {}) }
}

/** Map each internal source cut to a full-output crop for the independent native review.
 * @param plan Frozen placement and source object rectangles. @param settings Output frame. @param source Oriented source dimensions.
 * @param sourceLayout New-task edit permission; omission retains historical review regions.
 * @returns Local views including generated pixels beyond the old cut and the adjacent source object.
 */
export function wallpaperSourceContinuationReviewRegions(plan: WallpaperPlan, settings: WallpaperSettings, source: { width: number; height: number }, sourceLayout?: WallpaperSourceLayout) {
  const width = Math.round(source.width * plan.placement.scale), height = Math.round(source.height * plan.placement.scale)
  const clamp = (value: number) => Math.max(0, Math.min(1, value))
  return wallpaperSourceContinuationTargets(plan, settings, source, sourceLayout).filter(target => target.disposition === 'interior' && target.rect).map(target => {
    const object = target.rect!
    const left = (plan.placement.left + object.x * width) / settings.width
    const top = (plan.placement.top + object.y * height) / settings.height
    const right = (plan.placement.left + (object.x + object.width) * width) / settings.width
    const bottom = (plan.placement.top + (object.y + object.height) * height) / settings.height
    const x0 = clamp(left - (target.edge === 'left' ? 0.08 : 0.03))
    const y0 = clamp(top - (target.edge === 'top' ? 0.08 : 0.03))
    const x1 = clamp(right + (target.edge === 'right' ? 0.08 : 0.03))
    const y1 = clamp(bottom + (target.edge === 'bottom' ? 0.08 : 0.03))
    return { entityId: target.entityId, name: target.name, edge: target.edge, rect: { x: x0, y: y0, width: x1 - x0, height: y1 - y0 } }
  }).filter(target => target.rect.width > 0 && target.rect.height > 0)
}

/** Protect the whole observed object with strict core bounds when no smaller critical rectangle was identified.
 * @param plan Observed object mode and source rectangles.
 * @param settings Frozen acceptance; omitted policy retains historical whole-object protection.
 * @returns Original rectangles under practical acceptance, otherwise complete-object core protection when needed.
 */
export function wallpaperObjectProtectionRegions(plan: Pick<WallpaperPlan, 'mode' | 'regions'>, settings?: WallpaperSettings): WallpaperPlan['regions'] {
  if (settings && (wallpaperPracticalAcceptance(settings) || wallpaperDailyAcceptance(settings))) return plan.regions
  if (!['single', 'group'].includes(plan.mode) || plan.regions.some(region => region.role === 'critical')) return plan.regions
  return [...plan.regions, ...plan.regions.filter(region => region.role === 'subject').map(region => ({ ...region, name: `${region.name} · complete-object core protection`, role: 'critical' as const }))]
}

/** Keep model instructions consistent with frozen object roles; Host-only core copies still constrain rendering.
 * @param plan Saved source observations and internal protection rectangles.
 * @returns Model-facing plan without critical copies of frozen primary subjects; the saved plan is unchanged.
 */
export function wallpaperModelPlan(plan: WallpaperPlan): WallpaperPlan {
  const objects = plan.objectRoles
  if (!objects) return plan
  return { ...plan, regions: plan.regions.filter(region => region.role !== 'critical' || !objects.some(object => object.role === 'primary' && object.entityId === region.entityId)) }
}

/** Fit an independently complete saved scene before extending newly exposed canvas.
 * @param prior Saved candidate and its actual output review.
 * @param settings Frozen repair authorization and safety bounds.
 * @param sourceLayout New-task focus and size policy; omission retains historical candidate geometry.
 * @returns Uniform candidate placement for layout or clock-background defects, or absence when subject, structure or image quality still needs repair.
 */
export function wallpaperCandidatePlacement(prior: Pick<WallpaperItem['attempts'][number], 'plan' | 'review' | 'outputId' | 'compositionMode'>, settings: WallpaperSettings, sourceLayout?: WallpaperSourceLayout): WallpaperPlan | undefined {
  const review = prior.review
  if (!wallpaperGenerativeRepair(settings) || prior.compositionMode !== 'generated-canvas-v1' || !prior.outputId || !review || !('reviewVersion' in review) || review.reviewVersion !== 'wallpaper-review-source-v4') return undefined
  if (Object.values(review.checks).some(check => check.result === 'unknown') || review.sourceRepair.result === 'unknown' || review.subjectIntegrity.task.result === 'unknown') return undefined
  if (review.subjectIntegrity.output.extent !== 'complete' || review.sourceCorrespondence.result !== 'satisfied' || wallpaperReviewNeedsSubjectEdit(review)) return undefined
  const issues = review.modelIssues.length ? review.modelIssues : review.issues
  const layoutDefect = review.layoutChecks.length > 0 || issues.some(issue => issue.kind === 'layout') || review.issues.some(issue => issue.kind === 'layout')
  if (review.checks.background.result === 'unknown') return undefined
  if (!issues.length || issues.some(issue => !['layout', 'readability', 'background'].includes(issue.kind))) return undefined
  if (Object.entries(review.checks).some(([key, check]) => !['subject', 'composition', 'protection', 'clock', 'readability', 'background'].includes(key) && check.result !== 'satisfied')) return undefined
  if ((review.subjectIntegrity.task.result !== 'satisfied' || review.sourceRepair.result !== 'satisfied') && !layoutDefect) return undefined
  if (review.actualLayout.regions.some(region => region.role === 'anchor' || region.role === 'critical' && region.scope !== 'core')) return undefined
  const region = ({ name, entityId, role, rect, safetyClass }: typeof review.actualLayout.regions[number]) => ({ name, ...(entityId ? { entityId } : {}), ...(safetyClass ? { safetyClass } : {}), role, rect: { ...rect } })
  const core = review.actualLayout.regions.filter(region => region.scope === 'core').map(region)
  if (!core.some(region => region.role === 'subject')) return undefined
  if (review.checks.background.result === 'violated') {
    const defects = review.modelIssues.filter(issue => issue.check === 'background')
    if (!defects.length || defects.some(issue => !issue.evidence || issue.evidence.kind !== 'background-artifact' || issue.evidence.imageVersionId !== review.actualLayout.imageVersionId)) return undefined
  }
  const regions = [...wallpaperObjectProtectionRegions({ mode: 'group', regions: core }, settings), ...(wallpaperPracticalAcceptance(settings) ? [] : review.actualLayout.regions.filter(region => region.scope === 'peripheral').map(region))]
  const observed = { ...prior.plan, imageVersionId: prior.outputId, mode: 'group' as const, evidence: review.sourceCorrespondence.reason, regions, objectRoles: prior.plan.objectRoles?.map(object => {
    const actual = sourceLayout && object.role !== 'supporting' ? review.actualLayout.regions.find(region => region.entityId === object.entityId && region.scope === 'core' && region.role === (object.role === 'primary' ? 'subject' : 'critical')) : undefined
    return { ...object, ...(actual ? { rect: actual.rect, ...(object.sourceIntent ? { sourceIntent: { ...object.sourceIntent, layoutFocus: actual.layoutFocus } } : {}) } : {}), sourceEdges: [] }
  }), truncations: [], uncertainties: [],
    editPrompt: `保持已保存完整候选的对象、结构、取景、纹理和内部相对位置。按本轮参考画布提供的等比缩放定位要求，${review.checks.background.result === 'violated' ? '保护已验收主体和必要结构，仅修复已定位的背景缺陷并补全新露出的背景' : '只补新露出的外围背景'}${settings.processing?.clockContrast ? '，并按显式时钟规则改善顶部白色时间背景对比' : ''}；不要把中间画面放大铺满，不重画主体。`,
    reason: 'Uniform placement derived from independently reviewed candidate regions; subject and image quality remain subject to final review.' }
  const placement = layoutDefect ? fitWallpaperPlacement(settings, observed, settings, 'subject-first-v2', [], sourceLayout) : { scale: 1, left: 0, top: 0 }
  if (layoutDefect && placement.scale === 1 && placement.left === 0 && placement.top === 0) return undefined
  const plan = { ...observed, placement }
  return wallpaperGeometry(settings, plan, settings, sourceLayout).checks.length ? undefined : plan
}

/** Refit the original, never a rejected generated canvas, after a source-intent layout failure.
 * @param prior Source observations and the completed candidate review.
 * @param source Oriented original dimensions used by rendering.
 * @param settings Frozen source-framing and safety requirements.
 * @returns Original-image plan with measured protection and a newly solved placement. Frozen reviews without original measurement evidence retain their plan. Infeasible framing throws WallpaperFramingConflictError before generation.
 */
export function wallpaperSourceRetryPlan(prior: WallpaperItem['attempts'][number], source: { width: number; height: number }, settings: WallpaperSettings): WallpaperPlan {
  const review = prior.review
  if (!review || !('reviewVersion' in review) || review.reviewVersion !== 'wallpaper-review-source-v4') return prior.plan
  const measurements = review.practicalReview?.sourceMeasurements
  if (!measurements) return prior.plan
  const width = Math.round(source.width * prior.plan.placement.scale), height = Math.round(source.height * prior.plan.placement.scale)
  const extraMargins = { left: 0, top: 0, right: 0, bottom: 0 }
  const objectRoles = prior.plan.objectRoles?.map(object => {
    if (object.role === 'supporting') return object
    const measured = measurements?.sourceImageVersionId === prior.plan.imageVersionId ? measurements.measurements.find(row => row.entityId === object.entityId && row.result === 'measured') : undefined
    const rects = [object.rect, ...(measured?.result === 'measured' ? [measured.rect] : [])]
    const actual = review.actualLayout.regions.find(region => region.entityId === object.entityId && region.scope === 'core'
      && review.layoutChecks.some(check => check.endsWith(`:${region.name}`)))
    if (actual) {
      const pixels = { left: actual.rect.x * settings.width, top: actual.rect.y * settings.height,
        right: (actual.rect.x + actual.rect.width) * settings.width, bottom: (actual.rect.y + actual.rect.height) * settings.height }
      const bounds = wallpaperSubjectBounds(settings, object.safetyClass)
      if (pixels.left < bounds.left) extraMargins.left = Math.max(extraMargins.left, Math.ceil(prior.plan.placement.left - pixels.left))
      if (pixels.top < bounds.top) extraMargins.top = Math.max(extraMargins.top, Math.ceil(prior.plan.placement.top - pixels.top))
      if (pixels.right > bounds.right) extraMargins.right = Math.max(extraMargins.right, Math.ceil(pixels.right - prior.plan.placement.left - width))
      if (pixels.bottom > bounds.bottom) extraMargins.bottom = Math.max(extraMargins.bottom, Math.ceil(pixels.bottom - prior.plan.placement.top - height))
      const left = Math.max(0, Math.min(1, (pixels.left - prior.plan.placement.left) / width))
      const top = Math.max(0, Math.min(1, (pixels.top - prior.plan.placement.top) / height))
      const right = Math.max(0, Math.min(1, (pixels.right - prior.plan.placement.left) / width))
      const bottom = Math.max(0, Math.min(1, (pixels.bottom - prior.plan.placement.top) / height))
      if (right > left && bottom > top) rects.push({ x: left, y: top, width: right - left, height: bottom - top })
    }
    const left = Math.min(...rects.map(rect => rect.x)), top = Math.min(...rects.map(rect => rect.y))
    return { ...object, rect: { x: left, y: top, width: Math.max(...rects.map(rect => rect.x + rect.width)) - left, height: Math.max(...rects.map(rect => rect.y + rect.height)) - top } }
  })
  const observed = { ...prior.plan, objectRoles, regions: prior.plan.regions.map(region => {
    const object = objectRoles?.find(object => object.entityId === region.entityId && object.role !== 'supporting')
    return object ? { ...region, rect: object.rect } : region
  }) }
  const placement = fitWallpaperPlacement(source, observed, settings, 'subject-first-v2', [], settings.sourceIntentPolicy, undefined, extraMargins)
  const ineffective = (['left', 'top', 'right', 'bottom'] as const).filter(edge => extraMargins[edge] > 0 && (edge === 'left' ? placement.left <= prior.plan.placement.left
    : edge === 'top' ? placement.top <= prior.plan.placement.top
    : edge === 'right' ? placement.left + Math.round(source.width * placement.scale) >= prior.plan.placement.left + width
    : placement.top + Math.round(source.height * placement.scale) >= prior.plan.placement.top + height))
  if (ineffective.length) throw new WallpaperFramingConflictError({ version: 'source-framing-conflict-v1', edges: ineffective, minimumScale: placement.scale, limits: [] })
  return { ...observed, placement }
}

/** @param settings Frozen output and allowed noncritical overflow. @returns Exact protected limits used by geometry checks and model input. */
export function wallpaperProtectedBounds(settings: WallpaperSettings) {
  const { safe } = settings
  return { top: safe.top + (settings.processing?.clockContrast ? settings.topBuffer : 0), clockBottom: safe.top,
    critical: { left: safe.left, right: safe.left + safe.width, bottom: safe.top + safe.height },
    subject: { left: safe.left - settings.sideOverflow, right: safe.left + safe.width + settings.sideOverflow, bottom: safe.top + safe.height + settings.bottomOverflow } }
}

/** @param settings Frozen canvas and protection policy. @returns Pixel and normalized bounds in the complete output coordinate system, independent of reference attachment resizing. */
export function wallpaperLayoutCoordinates(settings: WallpaperSettings) {
  const bounds = wallpaperProtectedBounds(settings)
  return { ...(settings.compositionPolicy ? { subjectSafety: { version: settings.compositionPolicy.version,
    automobile: wallpaperSubjectBounds(settings, 'automobile'), general: wallpaperSubjectBounds(settings, 'general'), softGuideEdges: settings.processing?.subjectSafety?.version === 'fixed-safe-v1' ? [] : ['left', 'right', 'bottom'] } } : {}),
    coordinateSystem: 'whole-output-top-left', canvas: { width: settings.width, height: settings.height },
    protectedPixels: { left: bounds.critical.left, top: bounds.top, right: bounds.critical.right, bottom: bounds.critical.bottom },
    protectedNormalized: { left: bounds.critical.left / settings.width, top: bounds.top / settings.height, right: bounds.critical.right / settings.width, bottom: bounds.critical.bottom / settings.height } }
}

/** Resolve hard subject limits independently of the four-sided composition guide.
 * @param settings Frozen output and category policy. @param safetyClass Source-confirmed vehicle classification.
 * @returns Strict top and full-canvas limits for general subjects in current tasks; all four safe edges for vehicles and historical tasks.
 */
export function wallpaperSubjectBounds(settings: WallpaperSettings, safetyClass?: 'general' | 'automobile') {
  const bounds = wallpaperProtectedBounds(settings)
  return settings.processing?.subjectSafety?.version !== 'fixed-safe-v1' && settings.compositionPolicy && safetyClass !== 'automobile'
    ? { left: 0, top: bounds.top, right: settings.width, bottom: settings.height }
    : { ...bounds.critical, top: bounds.top }
}

/** Measure daily-crop safe-area compliance: strict top clock boundary with flexible side and bottom tolerance.
 * @param region Positioned subject rectangle in output pixels.
 * @param settings Frozen daily acceptance and safe rectangle.
 * @returns Blocking failures and non-blocking margin warnings, or absence for non-daily tasks.
 */
export function wallpaperDailyRegionBoundary(region: Pick<WallpaperPlan['regions'][number], 'name' | 'role'> & { left: number; top: number; width: number; height: number }, settings: WallpaperSettings): { hard: string[]; warnings: string[] } | undefined {
  const daily = wallpaperDailyAcceptance(settings)
  if (!daily) return undefined
  const bounds = wallpaperProtectedBounds(settings)
  const precision = Number.EPSILON * Math.max(settings.width, settings.height) * 4
  const right = region.left + region.width, bottom = region.top + region.height
  const hard: string[] = [], warnings: string[] = []
  if (region.left < -precision || region.top < -precision || right > settings.width + precision || bottom > settings.height + precision) {
    hard.push(`clipped:${region.name}`)
  }
  const topOverflow = Math.max(0, bounds.top - region.top)
  if (topOverflow > precision) {
    hard.push(`safe-top-overlap:${region.name}`)
  }
  const leftOverflow = Math.max(0, bounds.critical.left - region.left)
  const rightOverflow = Math.max(0, right - bounds.critical.right)
  const bottomOverflow = Math.max(0, bottom - bounds.critical.bottom)
  const insideWidth = Math.max(0, Math.min(right, bounds.critical.right) - Math.max(region.left, bounds.critical.left))
  const insideHeight = Math.max(0, Math.min(bottom, bounds.critical.bottom) - Math.max(region.top, bounds.top))
  const area = region.width * region.height
  const insideRatio = area > 0 ? insideWidth * insideHeight / area : 1
  const withinMargin = leftOverflow <= daily.sideOverflowPixels + precision
    && rightOverflow <= daily.sideOverflowPixels + precision
    && bottomOverflow <= daily.bottomOverflowPixels + precision
  if (!withinMargin || insideRatio + 1e-6 < daily.minimumCoreInsideRatio) {
    hard.push(`subject-overflow:${region.name}`)
  } else if (!hard.length && (leftOverflow > precision || rightOverflow > precision || bottomOverflow > precision)) {
    warnings.push(`daily-safe-margin:${region.name}`)
  }
  return { hard, warnings }
}

/** Fit an original for daily cropping: preserve full composition first, then minimal pure crop, then minimal outpaint.
 * @param source Oriented original dimensions.
 * @param observed Subject observation without pixel placement.
 * @param settings Frozen output size, safe area and daily tolerance.
 * @returns Placement minimizing framing loss while keeping the top clock zone clear and subjects in the safe area.
 */
export function fitDailyWallpaperPlacement(source: { width: number; height: number }, observed: Omit<WallpaperPlan, 'placement'> & Partial<Pick<WallpaperPlan, 'placement'>>, settings: WallpaperSettings): WallpaperPlan['placement'] {
  const daily = wallpaperDailyAcceptance(settings)
  const bounds = wallpaperProtectedBounds(settings)
  const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, Math.round(value)))
  const coverScale = Math.max(settings.width / source.width, settings.height / source.height)
  const centeredAt = (scale: number): WallpaperPlan['placement'] => {
    const width = Math.max(1, Math.round(source.width * scale)), height = Math.max(1, Math.round(source.height * scale))
    return { scale, left: Math.round((settings.width - width) / 2), top: Math.round((settings.height - height) / 2) }
  }
  const subjectRegions = observed.regions.filter(region => region.role !== 'anchor')
  if (!subjectRegions.length || observed.mode === 'scene' || observed.mode === 'abstract') return centeredAt(coverScale)
  const checkPlacement = (placement: WallpaperPlan['placement']) => {
    const { placement: _ignored, ...rest } = observed
    return wallpaperGeometry(source, { ...rest, placement }, settings).checks.length === 0
  }
  // 1. Preserve the original framing whenever the centered cover-fit already satisfies daily safety.
  const centeredCover = centeredAt(coverScale)
  if (checkPlacement(centeredCover)) return centeredCover

  const solveIntervals = (scale: number, limits: { left: number; top: number; right: number; bottom: number }, requireCover: boolean) => {
    const width = Math.max(1, Math.round(source.width * scale)), height = Math.max(1, Math.round(source.height * scale))
    let minLeft = requireCover ? settings.width - width : 1 - width
    let maxLeft = requireCover ? 0 : settings.width - 1
    let minTop = requireCover ? settings.height - height : 1 - height
    let maxTop = requireCover ? 0 : settings.height - 1
    for (const region of subjectRegions) {
      minLeft = Math.max(minLeft, Math.ceil(limits.left - region.rect.x * width))
      maxLeft = Math.min(maxLeft, Math.floor(limits.right - (region.rect.x + region.rect.width) * width))
      minTop = Math.max(minTop, Math.ceil(limits.top - region.rect.y * height))
      maxTop = Math.min(maxTop, Math.floor(limits.bottom - (region.rect.y + region.rect.height) * height))
    }
    return { width, height, minLeft, maxLeft, minTop, maxTop, feasible: minLeft <= maxLeft && minTop <= maxTop }
  }

  const strictLimits = { left: bounds.critical.left, top: bounds.top, right: bounds.critical.right, bottom: bounds.critical.bottom }
  const relaxedLimits = {
    left: Math.max(0, bounds.critical.left - (daily?.sideOverflowPixels ?? 0)),
    top: bounds.top,
    right: Math.min(settings.width, bounds.critical.right + (daily?.sideOverflowPixels ?? 0)),
    bottom: Math.min(settings.height, bounds.critical.bottom + (daily?.bottomOverflowPixels ?? 0)),
  }

  // 2. Try pure cover-scale pan with zero zoom-in (strict safe box first, then daily relaxed margin).
  for (const box of [strictLimits, relaxedLimits]) {
    const pan = solveIntervals(coverScale, box, true)
    if (!pan.feasible) continue
    const candidate: WallpaperPlan['placement'] = {
      scale: coverScale,
      left: clamp(centeredCover.left, pan.minLeft, pan.maxLeft),
      top: clamp(centeredCover.top, pan.minTop, pan.maxTop),
    }
    if (checkPlacement(candidate)) return candidate
  }

  // 3. Try minimal-zoom pure crop (up to 1.4x coverScale) to bring the subject into the safe area without outpainting.
  const maxPureCropScale = coverScale * 1.4
  const findMinimalPureCrop = (box: { left: number; top: number; right: number; bottom: number }) => {
    const horizontalLower: { offset: number; frac: number }[] = [{ offset: settings.width, frac: -1 }]
    const horizontalUpper: { offset: number; frac: number }[] = [{ offset: 0, frac: 0 }]
    const verticalLower: { offset: number; frac: number }[] = [{ offset: settings.height, frac: -1 }]
    const verticalUpper: { offset: number; frac: number }[] = [{ offset: 0, frac: 0 }]
    for (const region of subjectRegions) {
      horizontalLower.push({ offset: box.left, frac: -region.rect.x })
      horizontalUpper.push({ offset: box.right, frac: -(region.rect.x + region.rect.width) })
      verticalLower.push({ offset: box.top, frac: -region.rect.y })
      verticalUpper.push({ offset: box.bottom, frac: -(region.rect.y + region.rect.height) })
    }
    let minScale = coverScale, maxScale = maxPureCropScale
    for (const [lowerList, upperList, length] of [[horizontalLower, horizontalUpper, source.width], [verticalLower, verticalUpper, source.height]] as const) {
      for (const lower of lowerList) for (const upper of upperList) {
        const slope = (lower.frac - upper.frac) * length
        const offset = upper.offset - lower.offset
        if (slope > 0) maxScale = Math.min(maxScale, offset / slope)
        else if (slope < 0) minScale = Math.max(minScale, offset / slope)
        else if (offset < 0) return undefined
      }
    }
    if (minScale > maxScale) return undefined
    for (const step of [0, 0.002, 0.005, 0.01]) {
      const scale = Math.min(maxScale, minScale * (1 + step))
      const pan = solveIntervals(scale, box, true)
      if (!pan.feasible) continue
      const candidate: WallpaperPlan['placement'] = {
        scale,
        left: clamp((settings.width - pan.width) / 2, pan.minLeft, pan.maxLeft),
        top: clamp((settings.height - pan.height) / 2, pan.minTop, pan.maxTop),
      }
      if (checkPlacement(candidate)) return candidate
    }
    return undefined
  }
  const pureCrop = findMinimalPureCrop(strictLimits) ?? findMinimalPureCrop(relaxedLimits)
  if (pureCrop) return pureCrop

  // 4. Outpaint fallback: fit every subject cleanly inside the safe area while minimizing uncovered canvas.
  const enclosing = wallpaperEnclosingRect(subjectRegions.map(region => region.rect))!
  const subjectCenterX = enclosing.x + enclosing.width / 2
  const subjectCenterY = enclosing.y + enclosing.height / 2
  const inset = settings.processing?.layoutInsetPixels ?? 16
  for (const pad of [inset, 0]) {
    const safeWidth = bounds.critical.right - bounds.critical.left - 2 * pad
    const safeHeight = bounds.critical.bottom - bounds.top - 2 * pad
    const maxSubjectScale = Math.min(safeWidth / (source.width * enclosing.width), safeHeight / (source.height * enclosing.height))
    if (!Number.isFinite(maxSubjectScale) || maxSubjectScale <= 0) continue
    // Prefer matching canvas width for landscape/square images so only vertical background needs outpainting when feasible.
    const widthFit = settings.width / source.width
    const preferredScale = source.width / source.height > settings.width / settings.height
      ? Math.min(maxSubjectScale, widthFit)
      : Math.min(maxSubjectScale, coverScale)
    const box = { left: bounds.critical.left + pad, top: bounds.top + pad, right: bounds.critical.right - pad, bottom: bounds.critical.bottom - pad }
    let scale = preferredScale
    let pan = solveIntervals(scale, box, false)
    while (!pan.feasible && scale > 0) {
      const next = Math.max(pan.width > 1 ? (pan.width - 0.5) / source.width : 0, pan.height > 1 ? (pan.height - 0.5) / source.height : 0)
      if (next <= 0 || next >= scale) break
      scale = next * (1 - 2 * Number.EPSILON)
      pan = solveIntervals(scale, box, false)
    }
    if (!pan.feasible) continue
    const centerX = bounds.critical.left + (bounds.critical.right - bounds.critical.left) / 2
    const centerY = bounds.top + (bounds.critical.bottom - bounds.top) / 2
    const idealLeft = pan.width >= settings.width ? (settings.width - pan.width) / 2 : centerX - subjectCenterX * pan.width
    const idealTop = centerY - subjectCenterY * pan.height
    let left = clamp(idealLeft, pan.minLeft, pan.maxLeft)
    if (pan.width >= settings.width) {
      const coverMin = Math.max(pan.minLeft, settings.width - pan.width), coverMax = Math.min(pan.maxLeft, 0)
      if (coverMin <= coverMax) left = clamp(idealLeft, coverMin, coverMax)
    } else {
      const insideMin = Math.max(pan.minLeft, 0), insideMax = Math.min(pan.maxLeft, settings.width - pan.width)
      if (insideMin <= insideMax) left = clamp((settings.width - pan.width) / 2, insideMin, insideMax)
    }
    let top = clamp(idealTop, pan.minTop, pan.maxTop)
    if (pan.height >= settings.height) {
      const coverMin = Math.max(pan.minTop, settings.height - pan.height), coverMax = Math.min(pan.maxTop, 0)
      if (coverMin <= coverMax) top = clamp(idealTop, coverMin, coverMax)
    } else {
      const insideMin = Math.max(pan.minTop, 0), insideMax = Math.min(pan.maxTop, settings.height - pan.height)
      if (insideMin <= insideMax) top = clamp(idealTop, insideMin, insideMax)
    }
    const candidate: WallpaperPlan['placement'] = { scale, left, top }
    if (checkPlacement(candidate)) return candidate
  }
  throw new CuratorError('constraint-conflict', 'wallpaper-layout', 'The protected regions cannot fit the frozen safe area.')
}

/** Measure approximate subject placement without treating inferred rectangles as segmentation masks.
 * @param region Positioned subject core or indispensable detail in output pixels.
 * @param settings Frozen practical acceptance and exact safe rectangle.
 * @returns Blocking excess, nonblocking warnings and the eligible edge for remeasurement when applicable. A remeasurement candidate still fails the current estimate. Strict policy has no result.
 */
export function wallpaperPracticalRegionBoundary(region: Pick<WallpaperPlan['regions'][number], 'name' | 'role' | 'safetyClass'> & { left: number; top: number; width: number; height: number }, settings: WallpaperSettings): { hard: string[]; warnings: string[]; borderline?: { edge: SourceEdge; overflowPixels: number; insideRatio: number } } | undefined {
  const policy = wallpaperPracticalAcceptance(settings)
  if (!policy) return undefined
  const fixedSafety = settings.processing?.subjectSafety
  const bounds = wallpaperProtectedBounds(settings), tolerance = fixedSafety ? fixedSafety.coordinateTolerancePixels : policy.version === 'practical-v1' ? policy.coordinateTolerancePixels : 0
  const right = region.left + region.width, bottom = region.top + region.height
  const overflow = { left: Math.max(0, bounds.critical.left - region.left), top: Math.max(0, bounds.top - region.top), right: Math.max(0, right - bounds.critical.right), bottom: Math.max(0, bottom - bounds.critical.bottom) }
  // Converting normalized edges back to pixels and adding their extents can leave a few floating-point units on an exact line.
  const precision = policy.version === 'practical-v2' ? Number.EPSILON * Math.max(settings.width, settings.height) * 4 : 0
  const overflowingEdges = (['left', 'right', 'top', 'bottom'] as const).filter(edge => overflow[edge] > precision)
  const clipTolerance = tolerance + precision
  const hard: string[] = [], warnings: string[] = []
  if (region.left < -clipTolerance || region.top < -clipTolerance || right > settings.width + clipTolerance || bottom > settings.height + clipTolerance) hard.push(`clipped:${region.name}`)
  if (fixedSafety) {
    if (overflowingEdges.some(edge => overflow[edge] > clipTolerance)) hard.push(`fixed-safe-outside:${region.name}`)
    return { hard, warnings }
  }
  if (settings.compositionPolicy && region.safetyClass !== 'automobile') {
    if (overflow.top > precision) hard.push(`safe-top-overlap:${region.name}`)
    if (!hard.length && overflowingEdges.length) warnings.push(`composition-guide-outside:${region.name}`)
    if (!hard.length && settings.compositionPolicy.version === 'category-aware-v2' && bottom > bounds.critical.bottom + settings.bottomOverflow) warnings.push(`composition-bottom-low:${region.name}`)
    return { hard, warnings }
  }
  if (policy.version === 'practical-v2' && region.safetyClass === 'automobile') {
    if (overflowingEdges.length) hard.push(`automobile-outside:${region.name}`)
  } else if (region.role !== 'subject') {
    if (overflowingEdges.some(edge => overflow[edge] > clipTolerance)) hard.push(`critical-outside:${region.name}`)
  } else {
    const insideWidth = Math.max(0, Math.min(right, bounds.critical.right + tolerance) - Math.max(region.left, bounds.critical.left - tolerance))
    const insideHeight = Math.max(0, Math.min(bottom, bounds.critical.bottom + tolerance) - Math.max(region.top, bounds.top - tolerance))
    const insideRatio = insideWidth * insideHeight / (region.width * region.height)
    const edgeRatio = Math.max(Math.max(0, overflow.left - tolerance) / region.width, Math.max(0, overflow.right - tolerance) / region.width, Math.max(0, overflow.top - tolerance) / region.height, Math.max(0, overflow.bottom - tolerance) / region.height)
    if (insideRatio < policy.minimumCoreInsideRatio || policy.version === 'practical-v1' && edgeRatio > policy.maximumCoreEdgeOverflowRatio) {
      hard.push(`subject-overflow:${region.name}`)
      const recheck = policy.version === 'practical-v2' && policy.nearBoundaryRecheck
      const [edge] = overflowingEdges
      if (recheck && region.safetyClass === 'general' && hard.length === 1 && edge && overflowingEdges.length === 1 && insideRatio >= recheck.minimumInsideRatio) {
        const span = edge === 'left' || edge === 'right' ? settings.safe.width : bounds.critical.bottom - bounds.top
        const limit = Math.min(span * recheck.maximumSafeAxisRatio, Math.min(settings.width, settings.height) * recheck.maximumOutputShortSideRatio)
        if (overflow[edge] <= limit) return { hard, warnings, borderline: { edge, overflowPixels: overflow[edge], insideRatio } }
      }
    }
  }
  if (!hard.length && overflowingEdges.length) warnings.push(`core-outside:${region.name}`)
  return { hard, warnings }
}

/** Describe only positioned output regions; frozen object identities do not carry source rectangles into output coordinates.
 * @param plan Effective original or complete-candidate placement. @param source Effective reference dimensions. @param settings Frozen output geometry.
 * @param sourceLayout New-task focus policy; omission positions complete historical rectangles.
 * @returns Output-normalized protection regions and semantic object roles, with the applied source transform explicitly identified.
 */
export function wallpaperPositionedLayout(plan: WallpaperPlan, source: { width: number; height: number }, settings: WallpaperSettings, sourceLayout?: WallpaperSourceLayout) {
  const geometry = wallpaperGeometry(source, wallpaperModelPlan(plan), settings, sourceLayout)
  return { ...wallpaperLayoutCoordinates(settings), sourceImageVersionId: plan.imageVersionId, referenceTransformAlreadyApplied: true,
    ...(geometry.backgroundCrop ? { backgroundCrop: true as const } : {}),
    appliedSourceTransform: plan.placement,
    positionedRegions: geometry.regions.map(region => ({ name: region.name, entityId: region.entityId, role: region.role, ...(region.safetyClass ? { safetyClass: region.safetyClass } : {}),
      rect: { x: region.left / settings.width, y: region.top / settings.height, width: region.width / settings.width, height: region.height / settings.height } })),
    objectRoles: plan.objectRoles?.map(({ entityId, name, role, safetyClass }) => ({ entityId, name, role, ...(safetyClass ? { safetyClass } : {}) })) }
}

/** Fit all inferred protected regions with the same rounded source geometry used by rendering.
 * @param source Oriented original dimensions. @param observed Model observations without pixel placement. @param settings Frozen safe area and output size. @param policy V2 centers protected objects; V3 minimizes new pixels for a full-size healthy source.
 * @param extensionEdges Confirmed source edges requiring new pixels; omission reserves no additional space.
 * @param sourceLayout New-task focus and edge authorization. A saved expansion inset applies when the original leaves a gap in the canvas.
 * @param adaptations Peripheral original contacts verified with local pixels. Only used for generated-canvas framing recovery.
 * @param extraMargins Additional inward output-pixel clearance for generated content outside the source; omission adds no clearance.
 * @returns V2 references retain intentional frame contacts and prefer the configured subject center before scale; historical layouts never enlarge the original.
 */
export function fitWallpaperPlacement(source: { width: number; height: number }, observed: Omit<WallpaperPlan, 'placement'> & Partial<Pick<WallpaperPlan, 'placement'>>, settings: WallpaperSettings, policy: 'crop-first-v1' | 'subject-first-v2' | 'source-preserving-v3' = 'crop-first-v1', extensionEdges: readonly SourceEdge[] = [], sourceLayout?: WallpaperSourceLayout, adaptations?: readonly AdaptedSourceEdge[], extraMargins?: Partial<Record<SourceEdge, number>>): WallpaperPlan['placement'] {
  const { placement: _previousPlacement, ...observations } = observed
  // The current refit must save any frame releases it actually uses.
  const sourcePlan = wallpaperUsesLocalSourceExtrema(sourceLayout) ? observations : observed
  const inset = settings.processing?.layoutInsetPixels ?? 0
  const expansionInset = sourceLayout?.alignment === 'subject-fill-v1' ? sourceLayout.criticalExpansionInsetPixels : undefined
  const accessoryMargin = sourceLayout && observed.objectRoles?.some(sourceAccessory) ? settings.sourceFrameRepair?.marginPixels ?? 0 : 0
  const margins = { left: 0, top: 0, right: 0, bottom: 0, ...extraMargins }
  const fitBounds = (padding: number, trim?: ReturnType<typeof frameBackgroundTrim>, released?: readonly SourceEdge[]) => {
    const foliageEdges = wallpaperGenerativeRepair(settings) && settings.sourceFrameRepair?.enabled
      ? adaptations?.filter(edge => edge.detail === 'foliage-tip' && released?.includes(edge.edge)).map(edge => edge.edge) ?? [] : []
    const completionEdges = [...new Set([...extensionEdges, ...foliageEdges])]
    const solve = (clearance: number) => {
      const topFoliageExtra = foliageEdges.includes('top') && (settings.sourceFrameRepair?.marginPixels ?? 0) > 0
        ? Math.max((settings.sourceFrameRepair?.marginPixels ?? 0) * 2, 256) : undefined
      const attempt = (topMarginOverride?: number) => {
        if (accessoryMargin > 0) {
          try { return fitWallpaperPlacementBounds(source, sourcePlan, settings, policy, completionEdges, sourceLayout, margins, padding, trim, released, accessoryMargin, clearance, foliageEdges, topMarginOverride) }
          catch (error) { if (!(error instanceof WallpaperFramingConflictError)) throw error }
        }
        return fitWallpaperPlacementBounds(source, sourcePlan, settings, policy, completionEdges, sourceLayout, margins, padding, trim, released, 0, clearance, foliageEdges, topMarginOverride)
      }
      if (topFoliageExtra !== undefined) {
        try { return attempt(topFoliageExtra) }
        catch (error) { if (!(error instanceof WallpaperFramingConflictError)) throw error }
      }
      return attempt()
    }
    const placement = solve(0)
    if (!expansionInset || (placement.left <= 0 && placement.top <= 0
      && placement.left + Math.round(source.width * placement.scale) >= settings.width
      && placement.top + Math.round(source.height * placement.scale) >= settings.height)) return placement
    return solve(expansionInset)
  }
  try {
    return fitBounds(inset)
  } catch (error) {
    if (!(error instanceof WallpaperFramingConflictError)) throw error
    const trim = frameBackgroundTrim(sourcePlan, sourceLayout)
    const fit = (trim?: ReturnType<typeof frameBackgroundTrim>, released?: readonly SourceEdge[]) => {
      let lower = 0, upper = inset, placement: WallpaperPlan['placement'] | undefined
      // Keep the greatest feasible planning inset; the actual safe-area limits still apply at zero inset.
      while (lower <= upper) {
        const padding = Math.floor((lower + upper) / 2)
        try {
          placement = fitBounds(padding, trim, released)
          lower = padding + 1
        } catch (failure) {
          if (!(failure instanceof WallpaperFramingConflictError)) throw failure
          upper = padding - 1
        }
      }
      return placement
    }
    const backgroundTrim = trim && fit(trim)
    if (backgroundTrim) return backgroundTrim
    const preserved = fit()
    if (preserved) return preserved
    if (sourceLayout?.alignment !== 'subject-fill-v1' || !sourceLayout.peripheralFrameAdaptation || !adaptations) throw error
    const contacts = wallpaperSourceFrameContacts(sourcePlan, sourceLayout)
    const releasable = [...new Set(adaptations.map(row => row.edge))].filter(edge =>
      contacts.filter(contact => contact.edge === edge).every(contact => adaptations.some(row => row.entityId === contact.entityId && row.edge === edge)))
    // There are only four frame edges. Prefer preserving every independently feasible original contact.
    const possibilities = releasable.reduce<SourceEdge[][]>((sets, edge) => [...sets, ...sets.map(set => [...set, edge])], [[]])
    const focusRegions = wallpaperLayoutRegions(sourcePlan, sourceLayout).filter(region => region.role === 'subject')
    const focus = focusRegions.length ? wallpaperEnclosingRect(focusRegions.map(region => region.rect)) : undefined
    const preferCenter = settings.compositionPolicy?.version === 'category-aware-v2' && sourceLayout.peripheralFrameAdaptation === 'verified-v4' && focus
    const shoulderLimits = sourceLayout.portraitShoulderOutpaint ?? { maxSingleSideWidthRatio: 0.1, maxTotalWidthRatio: 0.2 }
    const withinPortraitShoulderBounds = (candidate: WallpaperPlan['placement']) => {
      const shoulderEdges = candidate.adaptedSourceEdges?.filter(row => row.detail === 'portrait-shoulder-edge') ?? []
      if (!shoulderEdges.length) return true
      if (shoulderEdges.some(row => row.edge !== 'left' && row.edge !== 'right')) return false
      const scaledWidth = source.width * candidate.scale
      const leftRatio = shoulderEdges.some(row => row.edge === 'left') ? Math.max(0, candidate.left) / settings.width : 0
      const rightRatio = shoulderEdges.some(row => row.edge === 'right') ? Math.max(0, settings.width - (candidate.left + scaledWidth)) / settings.width : 0
      return leftRatio <= shoulderLimits.maxSingleSideWidthRatio + 1e-6
        && rightRatio <= shoulderLimits.maxSingleSideWidthRatio + 1e-6
        && leftRatio + rightRatio <= shoulderLimits.maxTotalWidthRatio + 1e-6
    }
    let best: { placement: WallpaperPlan['placement']; distance: number } | undefined
    for (const released of possibilities.slice(1).sort((first, second) => first.length - second.length)) {
      const placement = fit(undefined, released)
      if (!placement) continue
      const candidate = { ...placement, adaptedSourceEdges: adaptations.filter(row => released.includes(row.edge)) }
      if (!withinPortraitShoulderBounds(candidate)) continue
      if (!preferCenter) return candidate
      const width = Math.round(source.width * placement.scale), height = Math.round(source.height * placement.scale)
      const dx = Math.max(0, Math.abs(placement.left + (focus.x + focus.width / 2) * width - (settings.safe.left + settings.safe.width / 2)) - 1) / settings.safe.width
      const dy = Math.max(0, Math.abs(placement.top + (focus.y + focus.height / 2) * height - (settings.safe.top + settings.safe.height / 2)) - 1) / settings.safe.height
      const distance = dx * dx + dy * dy
      if (!best || distance < best.distance - 1e-9 || Math.abs(distance - best.distance) <= 1e-9 && candidate.scale > best.placement.scale) best = { placement: candidate, distance }
      if (distance === 0) return candidate
    }
    if (best) return best.placement
    throw error
  }
}

function fitWallpaperPlacementBounds(source: { width: number; height: number }, observed: Omit<WallpaperPlan, 'placement'>, settings: WallpaperSettings, policy: 'crop-first-v1' | 'subject-first-v2' | 'source-preserving-v3', extensionEdges: readonly SourceEdge[], sourceLayout: WallpaperSourceLayout | undefined, extraMargins: Record<SourceEdge, number>, padding: number, trim?: NonNullable<ReturnType<typeof frameBackgroundTrim>>, released: readonly SourceEdge[] = [], accessoryMargin = 0, clearance = 0, foliageEdges: readonly SourceEdge[] = [], topMarginOverride?: number): WallpaperPlan['placement'] {
  const bounds = wallpaperProtectedBounds(settings)
  const conflict = wallpaperFrameSafetyConflict(observed, settings, sourceLayout, released)
  if (conflict) throw new WallpaperFramingConflictError(conflict)
  const margin = settings.sourceFrameRepair?.marginPixels ?? 0
  const inset = Math.max(padding, clearance)
  const allowedEdges = [...new Set([...wallpaperSourceExtensionEdges(observed, settings, sourceLayout), ...foliageEdges])]
  const edges = extensionEdges.length ? sourceLayout ? extensionEdges.filter(edge => allowedEdges.includes(edge)) : extensionEdges : allowedEdges
  const fillLimits = subjectFillLimits(source, observed, settings, sourceLayout, released)
  const fill = fillLimits && (settings.compositionPolicy && observed.objectRoles?.some(object => object.role !== 'supporting' && object.safetyClass !== 'automobile')
    || fillLimits.preferred > Math.min(settings.width / source.width, settings.height / source.height)) ? fillLimits : undefined
  const completeOutline = wallpaperUsesLocalSourceExtrema(sourceLayout)
  const layoutRegions = wallpaperLayoutRegions(observed, sourceLayout, !!fill || completeOutline)
  const visibleObjects = sourceLayout ? observed.objectRoles?.filter(object => object.role !== 'supporting') ?? [] : []
  const frameContacts = sourceFrameContacts(observed, sourceLayout).filter(edge => !released.includes(edge))
  const centered = sourceLayout?.alignment !== undefined && (observed.mode === 'single' || observed.mode === 'group')
  const relativeLayout = sourceLayout?.alignment === 'subject-fill-v1' && sourceLayout.fill.relativeLayout
  const primaries = visibleObjects.filter(object => object.role === 'primary')
  const partials = primaries.filter(object => object.sourceIntent?.layoutFocus)
  const explicitFocus = settings.compositionPolicy?.version === 'category-aware-v2' && partials.length > 0
  const joined = explicitFocus ? undefined : fill?.rect ?? (centered && relativeLayout && !frameContacts.length && visibleObjects.length && visibleObjects.every(object =>
    object.sourceIntent?.visibility === 'visible' || object.sourceIntent?.visibility === 'occluded')
    ? wallpaperEnclosingRect([...visibleObjects.map(object => object.rect), ...observed.regions.map(region => region.rect)]) : undefined)
  const leads = partials.length ? partials : primaries
  const focus = joined ? [joined] : centered ? leads.map(object => explicitFocus || object.sourceIntent?.visibility === 'frame-cropped' ? object.sourceIntent?.layoutFocus ?? object.rect : object.rect) : layoutRegions.filter(region => region.role === 'subject').map(region => region.rect)
  const horizontalFocus = joined ? [joined] : (explicitFocus || completeOutline) && centered ? focus : leads.map(object => object.rect)
  const sourceCenterX = centered && horizontalFocus.length ? (Math.min(...horizontalFocus.map(rect => rect.x)) + Math.max(...horizontalFocus.map(rect => rect.x + rect.width))) / 2 : 0.5
  const sourceCenterY = focus.length ? (Math.min(...focus.map(rect => rect.y)) + Math.max(...focus.map(rect => rect.y + rect.height))) / 2 : 0.5
  const generalComposition = settings.compositionPolicy && primaries.some(object => object.safetyClass !== 'automobile')
  const centerX = settings.safe.left + settings.safe.width / 2, centerY = (bounds.top + (generalComposition && settings.compositionPolicy?.version !== 'category-aware-v2' ? settings.height : bounds.critical.bottom)) / 2
  const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, Math.round(value)))
  const horizontal: { lower: PlacementBound[]; upper: PlacementBound[] } = { lower: [{ offset: 1, fraction: -1, kind: 'canvas', edge: 'right' }], upper: [{ offset: settings.width - 1, fraction: 0, kind: 'canvas', edge: 'left' }] }
  const vertical: { lower: PlacementBound[]; upper: PlacementBound[] } = { lower: [{ offset: 1, fraction: -1, kind: 'canvas', edge: 'bottom' }], upper: [{ offset: settings.height - 1, fraction: 0, kind: 'canvas', edge: 'top' }] }
  const protectedRegions = joined && !settings.compositionPolicy ? [{ name: 'Protected content', role: 'critical' as const, rect: joined }] : layoutRegions
  for (const region of protectedRegions) {
    const general = settings.compositionPolicy && region.safetyClass !== 'automobile'
    const base = settings.compositionPolicy ? wallpaperSubjectBounds(settings, region.safetyClass)
      : clearance || wallpaperPracticalAcceptance(settings) || region.role !== 'subject' ? bounds.critical : bounds.subject
    const regionInset = general ? padding : inset
    const preferredBottom = general && settings.compositionPolicy?.version === 'category-aware-v2' && !frameContacts.includes('bottom')
      ? Math.min(base.bottom, bounds.critical.bottom + settings.bottomOverflow) : base.bottom
    const shiftBottomInsetToTop = general && settings.compositionPolicy?.version === 'category-aware-v2'
      && !frameContacts.includes('top') && !frameContacts.includes('bottom') && preferredBottom < base.bottom
    const leftInset = frameContacts.includes('left') && base.left <= 0 ? 0 : regionInset
    const rightInset = frameContacts.includes('right') && base.right >= settings.width ? 0 : regionInset
    const topInset = shiftBottomInsetToTop ? regionInset * 2 : regionInset
    const bottomInset = frameContacts.includes('bottom') && preferredBottom >= settings.height || shiftBottomInsetToTop ? 0 : regionInset
    const topExtensionMargin = edges.includes('top') ? (topMarginOverride ?? margin) : 0
    horizontal.lower.push({ offset: Math.max(0, base.left + leftInset + (edges.includes('left') ? margin : 0) + extraMargins.left), fraction: -region.rect.x, kind: 'safe', edge: 'left', name: region.name })
    horizontal.upper.push({ offset: Math.min(settings.width, base.right - rightInset - (edges.includes('right') ? margin : 0) - extraMargins.right), fraction: -(region.rect.x + region.rect.width), kind: 'safe', edge: 'right', name: region.name })
    vertical.lower.push({ offset: bounds.top + topInset + topExtensionMargin + extraMargins.top, fraction: -region.rect.y, kind: 'safe', edge: 'top', name: region.name })
    vertical.upper.push({ offset: Math.min(settings.height, preferredBottom - bottomInset - (edges.includes('bottom') ? margin : 0) - extraMargins.bottom), fraction: -(region.rect.y + region.rect.height), kind: 'safe', edge: 'bottom', name: region.name })
  }
  for (const object of visibleObjects) {
    const canvas = sourceCanvasBounds(object)
    const canvasLimits = settings.compositionPolicy ? wallpaperSubjectBounds(settings, object.safetyClass) : { left: 0, top: 0, right: settings.width, bottom: settings.height }
    // Only an attachment's protruding sides benefit from measurement slack at the outer frame.
    horizontal.lower.push({ offset: canvasLimits.left + (canvas.left < object.rect.x ? accessoryMargin : 0), fraction: -canvas.left, kind: 'canvas', edge: 'left', name: object.name })
    horizontal.upper.push({ offset: canvasLimits.right - (canvas.right > object.rect.x + object.rect.width ? accessoryMargin : 0), fraction: -canvas.right, kind: 'canvas', edge: 'right', name: object.name })
    vertical.lower.push({ offset: canvasLimits.top + (canvas.top < object.rect.y ? accessoryMargin : 0), fraction: -canvas.top, kind: 'canvas', edge: 'top', name: object.name })
    vertical.upper.push({ offset: canvasLimits.bottom - (canvas.bottom > object.rect.y + object.rect.height ? accessoryMargin : 0), fraction: -canvas.bottom, kind: 'canvas', edge: 'bottom', name: object.name })
  }
  if (fill) {
    horizontal.lower.push({ offset: 0, fraction: fill.retain - 1, kind: 'canvas', edge: 'left' }); horizontal.upper.push({ offset: settings.width, fraction: -fill.retain, kind: 'canvas', edge: 'right' })
    vertical.lower.push({ offset: 0, fraction: fill.retain - 1, kind: 'canvas', edge: 'top' }); vertical.upper.push({ offset: settings.height, fraction: -fill.retain, kind: 'canvas', edge: 'bottom' })
  } else if (trim) {
    const horizontalTrim = trim.edge === 'left' || trim.edge === 'right'
    const axis = horizontalTrim ? horizontal : vertical, perpendicular = horizontalTrim ? vertical : horizontal
    const extent = horizontalTrim ? settings.width : settings.height
    const leading = horizontalTrim ? 'left' : 'top', trailing = horizontalTrim ? 'right' : 'bottom'
    perpendicular.lower.push({ offset: 0, fraction: 0, kind: 'canvas', edge: horizontalTrim ? 'top' : 'left' })
    perpendicular.upper.push({ offset: horizontalTrim ? settings.height : settings.width, fraction: -1, kind: 'canvas', edge: horizontalTrim ? 'bottom' : 'right' })
    if (trim.edge === leading) {
      axis.lower.push({ offset: extent + 1, fraction: -1, kind: 'canvas', edge: trailing })
      axis.upper.push({ offset: extent, fraction: -trim.retain, kind: 'canvas', edge: trailing })
    } else {
      axis.lower.push({ offset: 0, fraction: trim.retain - 1, kind: 'canvas', edge: leading })
      axis.upper.push({ offset: -1, fraction: 0, kind: 'canvas', edge: leading })
    }
  } else if (sourceLayout?.version === 'source-intent-v2') {
    horizontal.lower.push({ offset: 0, fraction: 0, kind: 'canvas', edge: 'left' }); horizontal.upper.push({ offset: settings.width, fraction: -1, kind: 'canvas', edge: 'right' })
    vertical.lower.push({ offset: 0, fraction: 0, kind: 'canvas', edge: 'top' }); vertical.upper.push({ offset: settings.height, fraction: -1, kind: 'canvas', edge: 'bottom' })
  }
  for (const edge of frameContacts) {
    const axis = edge === 'left' || edge === 'right' ? horizontal : vertical
    const constraint: PlacementBound = edge === 'left' || edge === 'top' ? { offset: 0, fraction: 0, kind: 'frame', edge } : { offset: edge === 'right' ? settings.width : settings.height, fraction: -1, kind: 'frame', edge }
    axis.lower.push(constraint); axis.upper.push(constraint)
  }
  const intervals = (scale: number) => {
    const width = Math.max(1, Math.round(source.width * scale)), height = Math.max(1, Math.round(source.height * scale))
    const keep = fill ?? trim
    const retainedWidth = keep && relativeLayout ? retainedPixels(width, keep.retain) : 0
    const retainedHeight = keep && relativeLayout ? retainedPixels(height, keep.retain) : 0
    const left = Math.max(retainedWidth - width, ...horizontal.lower.map(bound => Math.ceil(bound.offset + bound.fraction * width)))
    const right = Math.min(settings.width - retainedWidth, ...horizontal.upper.map(bound => Math.floor(bound.offset + bound.fraction * width)))
    const top = Math.max(retainedHeight - height, ...vertical.lower.map(bound => Math.ceil(bound.offset + bound.fraction * height)))
    const bottom = Math.min(settings.height - retainedHeight, ...vertical.upper.map(bound => Math.floor(bound.offset + bound.fraction * height)))
    return { width, height, left, right, top, bottom, feasible: left <= right && top <= bottom && retainedWidth <= settings.width && retainedHeight <= settings.height }
  }
  const cropScale = Math.min(1, Math.max(settings.width / source.width, settings.height / source.height))
  const crop = intervals(cropScale)
  const canCrop = crop.feasible && crop.width >= settings.width && crop.height >= settings.height && Math.max(crop.left, settings.width - crop.width) <= Math.min(crop.right, 0) && Math.max(crop.top, settings.height - crop.height) <= Math.min(crop.bottom, 0)
  let scale = policy !== 'crop-first-v1' && (observed.mode === 'single' || observed.mode === 'group') && !canCrop ? 1 : cropScale, limits = intervals(scale)
  const sceneContacts = observed.mode === 'scene' ? sourceFrameContacts({ objectRoles: primaries }, sourceLayout) : []
  const fixedSceneExtent = sceneContacts.includes('left') && sceneContacts.includes('right') || sceneContacts.includes('top') && sceneContacts.includes('bottom')
  if (sourceLayout?.version === 'source-intent-v2' && (observed.mode === 'single' || observed.mode === 'group' || fixedSceneExtent)) {
    let minimum = 0, maximum = Infinity
    let minimumLimit: WallpaperFramingDiagnostics['limits'][number] | undefined, maximumLimit: WallpaperFramingDiagnostics['limits'][number] | undefined
    const describe = ({ kind, edge, name }: PlacementBound) => ({ kind, edge, ...(name ? { name } : {}) })
    const conflict = (limit?: WallpaperFramingDiagnostics['limits'][number]): never => { throw new WallpaperFramingConflictError({ version: 'source-framing-conflict-v1', edges: frameContacts, minimumScale: minimum, ...(Number.isFinite(maximum) ? { maximumScale: maximum } : {}), limits: [minimumLimit, maximumLimit, limit].filter((row): row is NonNullable<typeof row> => row !== undefined) }) }
    for (const [axis, length] of [[horizontal, source.width], [vertical, source.height]] as const) for (const lower of axis.lower) for (const upper of axis.upper) {
      const slope = (lower.fraction - upper.fraction) * length, offset = upper.offset - lower.offset
      const pair = { axis: axis === horizontal ? 'horizontal' as const : 'vertical' as const, lower: describe(lower), upper: describe(upper) }
      if (slope > 0 && offset / slope < maximum) { maximum = offset / slope; maximumLimit = { ...pair, kind: 'maximum', scale: maximum } }
      else if (slope < 0 && offset / slope > minimum) { minimum = offset / slope; minimumLimit = { ...pair, kind: 'minimum', scale: minimum } }
      else if (slope === 0 && offset < 0) conflict({ ...pair, kind: 'offset' })
    }
    if (maximum <= 0 || maximum < minimum) conflict()
    scale = Math.min(maximum, fill?.preferred ?? maximum); limits = intervals(scale)
    // Descending raster transitions resolve integer rounding without assuming anchored layouts fit at zero scale.
    while (!limits.feasible && scale >= minimum) {
      const next = Math.max(limits.width > 1 ? (limits.width - 0.5) / source.width : 0, limits.height > 1 ? (limits.height - 0.5) / source.height : 0)
      if (next === 0) conflict()
      // Division and multiplication can each round back to an exact half pixel.
      const nextScale = Math.min(scale, next) * (1 - 2 * Number.EPSILON)
      const nextLimits = intervals(nextScale)
      if (nextScale >= scale || nextLimits.width === limits.width && nextLimits.height === limits.height) conflict()
      scale = nextScale; limits = nextLimits
    }
    if (scale < minimum) conflict()
    // Current composition keeps subject size and clamps translation instead of shrinking for exact centering.
    if (centered && (settings.compositionPolicy?.version !== 'category-aware-v2' || explicitFocus)) {
      const distance = (candidate: number) => {
        const box = intervals(candidate)
        if (!box.feasible) return Infinity
        const x = clamp(centerX - sourceCenterX * box.width, box.left, box.right) + sourceCenterX * box.width
        const y = clamp(centerY - sourceCenterY * box.height, box.top, box.bottom) + sourceCenterY * box.height
        // Half-pixel center differences are raster rounding; equal centers retain the larger subject.
        // When top foliage clearance intentionally pushes the bouquet downward, do not shrink the subject to pull Y back upward.
        const dy = foliageEdges.includes('top') ? 0 : Math.max(0, Math.abs(y - centerY) - 0.5) / settings.safe.height
        return (Math.max(0, Math.abs(x - centerX) - 0.5) / settings.safe.width) ** 2 + dy ** 2
      }
      let lower = minimum, upper = scale
      for (let i = 0; i < 40; i++) {
        const first = lower + (upper - lower) / 3, second = upper - (upper - lower) / 3
        if (distance(first) < distance(second)) upper = second
        else lower = first
      }
      scale = [lower, upper, (lower + upper) / 2].reduce((best, candidate) => distance(candidate) < distance(best) || distance(candidate) === distance(best) && candidate > best ? candidate : best, scale)
      limits = intervals(scale)
    }
  } else if (!limits.feasible) {
    let lower = 0, upper = scale
    // Rounded dimensions make feasibility monotonic; the final interval is checked again by wallpaperGeometry.
    for (let i = 0; i < 40; i++) { const middle = (lower + upper) / 2; if (intervals(middle).feasible) lower = middle; else upper = middle }
    scale = lower; limits = intervals(scale)
  }
  if (!scale || !limits.feasible) throw new CuratorError('constraint-conflict', 'wallpaper-layout', 'The protected regions cannot fit the frozen safe area.')
  const cropLeft = Math.max(limits.left, settings.width - limits.width), cropRight = Math.min(limits.right, 0)
  const cropTop = Math.max(limits.top, settings.height - limits.height), cropBottom = Math.min(limits.bottom, 0)
  if (!centered && limits.width >= settings.width && limits.height >= settings.height && cropLeft <= cropRight && cropTop <= cropBottom) return { scale, left: clamp((settings.width - limits.width) / 2, cropLeft, cropRight), top: clamp((settings.height - limits.height) / 2, cropTop, cropBottom) }
  if (policy === 'source-preserving-v3' && source.width === settings.width && source.height === settings.height && scale === 1) return { scale, left: clamp(0, limits.left, limits.right), top: clamp(0, limits.top, limits.bottom) }
  const verticalFocus = focus.length ? sourceCenterY : layoutRegions.length ? (Math.min(...layoutRegions.map(region => region.rect.y)) + Math.max(...layoutRegions.map(region => region.rect.y + region.rect.height))) / 2 : 0.5
  const rawLeft = centered ? centerX - sourceCenterX * limits.width : (settings.width - limits.width) / 2
  let left = clamp(rawLeft, limits.left, limits.right)
  if (!explicitFocus) {
    if (limits.width >= settings.width && cropLeft <= cropRight) {
      left = clamp(rawLeft, cropLeft, cropRight)
    } else if (limits.width < settings.width) {
      const noCropLeft = Math.max(limits.left, 0), noCropRight = Math.min(limits.right, settings.width - limits.width)
      if (noCropLeft <= noCropRight) {
        left = clamp(rawLeft, noCropLeft, noCropRight)
        if (centered && settings.compositionPolicy?.version === 'category-aware-v2') {
          const slack = settings.width - limits.width
          const maxDrift = sourceLayout?.alignment === 'subject-fill-v1' ? sourceLayout.fill.maximumCenterDrift * settings.width : settings.safe.width * 0.08
          const photoCenterLeft = slack / 2
          const primaryMinX = horizontalFocus.length ? Math.min(...horizontalFocus.map(rect => rect.x)) : 0
          const primaryMaxX = horizontalFocus.length ? Math.max(...horizontalFocus.map(rect => rect.x + rect.width)) : 1
          const safeKeepMin = Math.ceil(settings.safe.left - primaryMinX * limits.width)
          const safeKeepMax = Math.floor(settings.safe.left + settings.safe.width - primaryMaxX * limits.width)
          const keepInSafe = safeKeepMin <= safeKeepMax && left >= safeKeepMin - 1 && left <= safeKeepMax + 1
          const balancedMin = Math.max(noCropLeft, Math.round(rawLeft - maxDrift), keepInSafe ? safeKeepMin : noCropLeft)
          const balancedMax = Math.min(noCropRight, Math.round(rawLeft + maxDrift), keepInSafe ? safeKeepMax : noCropRight)
          if (balancedMin <= balancedMax) left = clamp(photoCenterLeft, balancedMin, balancedMax)
          if (slack <= settings.safe.left) {
            const supporting = observed.objectRoles?.filter(object => object.role === 'supporting' && object.sourceIntent?.visibility === 'frame-cropped') ?? []
            const cropSupportsLeft = supporting.some(object => object.sourceEdges.includes('left'))
            const cropSupportsRight = supporting.some(object => object.sourceEdges.includes('right'))
            if (cropSupportsLeft && !cropSupportsRight && noCropLeft === 0 && Math.abs(sourceCenterX * limits.width - centerX) <= maxDrift) {
              left = 0
            } else if (cropSupportsRight && !cropSupportsLeft && noCropRight === slack && Math.abs(noCropRight + sourceCenterX * limits.width - centerX) <= maxDrift) {
              left = noCropRight
            }
          }
        }
      }
    }
  }
  let top = clamp(centerY - verticalFocus * limits.height, limits.top, limits.bottom)
  if (centered && settings.compositionPolicy?.version === 'category-aware-v2' && !explicitFocus && !frameContacts.includes('top') && limits.bottom > top) {
    const protectedTopMinY = protectedRegions.length ? Math.min(...protectedRegions.map(region => region.rect.y)) : 0
    const topCushion = Math.max(padding, Math.round(settings.height * 0.03))
    const cushionedTop = Math.ceil(bounds.top + topCushion - protectedTopMinY * limits.height)
    if (cushionedTop > top) top = Math.min(limits.bottom, cushionedTop)
  }
  const cropSupportsBottom = observed.objectRoles?.some(object => object.role === 'supporting' && object.sourceIntent?.visibility === 'frame-cropped' && object.sourceEdges.includes('bottom')) ?? false
  if (cropSupportsBottom && !explicitFocus && !frameContacts.includes('top')) {
    const flushBottomTop = settings.height - limits.height
    if (flushBottomTop > top && flushBottomTop >= limits.top && flushBottomTop <= limits.bottom) {
      top = flushBottomTop
    }
  }
  return { scale, left, top }
}

function retainedPixels(extent: number, ratio: number): number { return Math.ceil(extent * ratio) }

/** Measure the source transform and check the model's inferred regions.
 * @param source Oriented source dimensions.
 * @param plan Saved inferred layout.
 * @param settings Frozen output template.
 * @param sourceLayout New-task focus and per-subject output targets; omission retains the historical aggregate-size gate.
 * @param subjectMeasurements Comparable focus rectangles in the source coordinate space when containment uses complete visible rectangles.
 * @returns Measured canvas intersection, transformed regions and constraint failures.
 */
export function wallpaperGeometry(source: { width: number; height: number }, plan: WallpaperPlan, settings: WallpaperSettings, sourceLayout?: WallpaperSourceLayout, subjectMeasurements?: WallpaperPlan['regions']) {
  const width = Math.max(1, Math.round(source.width * plan.placement.scale)), height = Math.max(1, Math.round(source.height * plan.placement.scale))
  const { left, top } = plan.placement, bounds = wallpaperProtectedBounds(settings)
  const target = { left: Math.max(0, left), top: Math.max(0, top), width: Math.min(settings.width, left + width) - Math.max(0, left), height: Math.min(settings.height, top + height) - Math.max(0, top) }
  if (target.width <= 0 || target.height <= 0) throw new CuratorError('invalid-input', 'wallpaper-layout', 'The source does not intersect the output canvas.')
  const needsOutpaint = target.width * target.height < settings.width * settings.height
  const expansionInset = needsOutpaint && sourceLayout?.alignment === 'subject-fill-v1' ? sourceLayout.criticalExpansionInsetPixels : undefined
  const cropped = sourceLayout?.alignment === 'subject-fill-v1' && (plan.mode === 'single' || plan.mode === 'group') && (target.width < width || target.height < height)
  const releasedEdges = plan.placement.adaptedSourceEdges?.map(edge => edge.edge) ?? []
  const fill = cropped ? subjectFillLimits(source, plan, settings, sourceLayout, releasedEdges) : undefined
  const contacts = { left, top, right: left + width - settings.width, bottom: top + height - settings.height }
  const trim = cropped && !fill ? frameBackgroundTrim(plan, sourceLayout) : undefined
  const oneSideTrim = trim && contacts[trim.edge] === 0 &&
    (trim.edge === 'left' || trim.edge === 'right' ? height === target.height : width === target.width)
  const reviewWholeSubjects = !!fill || wallpaperUsesLocalSourceExtrema(sourceLayout)
  const layoutRegions = wallpaperLayoutRegions(plan, sourceLayout, reviewWholeSubjects)
  const regions = layoutRegions.map(region => ({ ...region, left: left + region.rect.x * width, top: top + region.rect.y * height, width: region.rect.width * width, height: region.rect.height * height }))
  const checks: string[] = [], warnings: string[] = []
  const precision = Number.EPSILON * Math.max(settings.width, settings.height) * 4
  if (cropped && !fill && !oneSideTrim) checks.push('source-background-crop-unavailable')
  if (oneSideTrim && (target.width < retainedPixels(width, trim.retain) || target.height < retainedPixels(height, trim.retain))) checks.push('source-background-context')
  if (fill) {
    if (target.width < retainedPixels(width, fill.retain) || target.height < retainedPixels(height, fill.retain)) checks.push('source-background-context')
    const { rect } = fill
    if (!settings.compositionPolicy && (left + rect.x * width < bounds.critical.left || left + (rect.x + rect.width) * width > bounds.critical.right ||
        top + rect.y * height < bounds.top || top + (rect.y + rect.height) * height > bounds.critical.bottom)) checks.push('source-crop-protected-outside')
  }
  if (plan.placement.scale > 1 && sourceLayout?.version !== 'source-intent-v2' && !wallpaperDailyAcceptance(settings)) checks.push('source-upscale-not-enabled')
  for (const edge of sourceFrameContacts(plan, sourceLayout)) if (contacts[edge] !== 0) checks.push(`source-framing:${edge}`)
  if (sourceLayout) for (const object of plan.objectRoles?.filter(object => object.role !== 'supporting') ?? []) {
    const canvas = sourceCanvasBounds(object)
    if (settings.compositionPolicy && top + canvas.top * height < bounds.top) checks.push(`safe-top-overlap:${object.name}`)
    if (settings.compositionPolicy && object.safetyClass === 'automobile' && (left + canvas.left * width < bounds.critical.left || left + canvas.right * width > bounds.critical.right || top + canvas.bottom * height > bounds.critical.bottom)) checks.push(`automobile-outside:${object.name}`)
    if (left + canvas.left * width < 0 || top + canvas.top * height < 0 || left + canvas.right * width > settings.width || top + canvas.bottom * height > settings.height) checks.push(`source-clipped:${object.name}`)
  }
  if (plan.mode === 'uncertain' || plan.uncertainties.length && !wallpaperGenerativeRepair(settings) || !regions.length && (plan.mode === 'single' || plan.mode === 'group')) checks.push('uncertain-subject')
  const acceptance = wallpaperPracticalAcceptance(settings), dailyAcceptance = wallpaperDailyAcceptance(settings)
  if ((plan.mode === 'single' || plan.mode === 'group') && (!regions.some(region => region.role === 'subject') || !acceptance && !dailyAcceptance && !regions.some(region => region.role === 'critical'))) checks.push('missing-protected-regions')
  if (sourceLayout?.expectedSubjects) {
    const expansion = wallpaperExpansionReview(settings)
    for (const expected of sourceLayout.expectedSubjects) {
      const actual = (subjectMeasurements ?? layoutRegions).find(region => region.role === 'subject' && region.entityId === expected.entityId)
      if (!actual) checks.push(`missing-subject-layout:${expected.entityId}`)
      else {
        const target = expected.focus ?? expected.rect
        const actualWidth = actual.rect.width * width, actualHeight = actual.rect.height * height
        const expectedSpan = Math.max(target.width * settings.width, target.height * settings.height)
        const retainedScale = sourceLayout.version === 'source-intent-v2'
          ? Math.max(actualWidth, actualHeight) / expectedSpan
          : Math.min(actualWidth / (target.width * settings.width), actualHeight / (target.height * settings.height))
        if (retainedScale < sourceLayout.minimumSubjectScaleRatio) {
          const measurementAllowance = expansion?.version === 'expansion-first-v2' && sourceLayout.version === 'source-intent-v2'
            ? (settings.processing?.layoutInsetPixels ?? 0) / expectedSpan : 0
          const results = expansion && retainedScale + measurementAllowance >= expansion.minimumPlannedScaleRatio ? warnings : checks
          results.push(`subject-too-small:${actual.name}`)
        }
      }
    }
  } else if (!sourceLayout && acceptance && (plan.mode === 'single' || plan.mode === 'group')) {
    const subjects = regions.filter(region => region.role === 'subject')
    const safeArea = settings.safe.width * (bounds.critical.bottom - bounds.top)
    const subjectArea = subjects.reduce((area, region) => area + region.width * region.height, 0)
    if (subjects.length && Math.min(subjectArea, safeArea) < safeArea * acceptance.minimumCoreSafeAreaRatio) checks.push('subject-too-small')
  }
  for (const region of regions) {
    const right = region.left + region.width, bottom = region.top + region.height
    if (expansionInset && region.role !== 'anchor' && (!settings.compositionPolicy || region.safetyClass === 'automobile')) {
      if (region.left + precision < bounds.critical.left + expansionInset || region.top + precision < bounds.top + expansionInset ||
          right - precision > bounds.critical.right - expansionInset || bottom - precision > bounds.critical.bottom - expansionInset) checks.push(`critical-expansion-clearance:${region.name}`)
    }
    const daily = wallpaperDailyRegionBoundary(region, settings)
    if (daily) { checks.push(...daily.hard); warnings.push(...daily.warnings); continue }
    const practical = wallpaperPracticalRegionBoundary(region, settings)
    if (practical) { checks.push(...practical.hard); warnings.push(...practical.warnings); continue }
    if (region.left < 0 || region.top < 0 || right > settings.width || bottom > settings.height) checks.push(`clipped:${region.name}`)
    if (region.top < bounds.clockBottom) checks.push(`${settings.processing?.clockContrast ? 'clock-overlap' : 'safe-top-overlap'}:${region.name}`)
    else if (region.top < bounds.top) checks.push(`top-buffer-overlap:${region.name}`)
    const critical = region.role === 'critical' || region.role === 'anchor'
    if (critical && (region.left < bounds.critical.left || right > bounds.critical.right || bottom > bounds.critical.bottom)) checks.push(`critical-outside:${region.name}`)
    if (!critical && (region.left < bounds.subject.left || right > bounds.subject.right || bottom > bounds.subject.bottom)) checks.push(`subject-overflow:${region.name}`)
  }
  return { width, height, left, top, target, regions, backgroundCrop: !!(fill || oneSideTrim), reviewWholeSubjects, checks: [...new Set(checks)], warnings: [...new Set(warnings)], needsOutpaint }
}
