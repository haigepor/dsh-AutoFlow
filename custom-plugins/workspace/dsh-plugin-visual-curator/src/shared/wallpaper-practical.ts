/** Compact final-image observations keep practical quality decisions separate from stored review history. */
import * as z from 'zod'
import type { WallpaperSourceIntent } from './wallpaper-source-intent.ts'

/** Source-owned visual categories select the final subject safety requirement. */
export const wallpaperSafetyClassSchema = z.enum(['automobile', 'general'])
/** Frozen visual classification; final-image reviewers do not reclassify source subjects. */
export type WallpaperSafetyClass = z.infer<typeof wallpaperSafetyClassSchema>

const text = z.string().trim().min(1).max(240)
const id = z.string().min(1).max(1024)
const rect = z.strictObject({ x: z.number().finite().min(0).max(1), y: z.number().finite().min(0).max(1), width: z.number().finite().positive().max(1), height: z.number().finite().positive().max(1) }).refine(value => value.x + value.width <= 1 && value.y + value.height <= 1)
const region = z.strictObject({ name: text, entityId: id.optional(), role: z.enum(['subject', 'critical']), scope: z.enum(['core', 'peripheral']), rect, safetyClass: wallpaperSafetyClassSchema.optional().describe('Host-owned source classification; omit this field instead of reclassifying the source subject.') })
const defect = z.strictObject({ kind: z.enum(['layout', 'subject-damage', 'duplicate-subject', 'collage-seam', 'quality-loss', 'style-change']), severity: z.enum(['major', 'minor']), reason: text, outputRect: rect.optional(), entityId: id.optional().describe('The affected frozen primary identity, when the defect concerns a main subject.'), absent: z.literal(true).optional().describe('Only for an entirely missing frozen primary subject: major subject-damage with its entityId. Do not invent an output rectangle for an absent subject.') })
const inspectionRect = rect.refine(value => value.width * value.height <= 0.25 && value.width < 0.85 && value.height < 0.85, { message: 'A native-detail inspection must address a genuinely local region, at most one quarter of its full image.' })
/** Explicit source-grounded verdict; absence never means a successful preservation check. */
export const wallpaperSourcePreservationCheckSchema = z.strictObject({ result: z.enum(['satisfied', 'violated', 'unknown']), reason: text })
/** Original-only visible bounds calibrate size comparisons without changing frozen protection or placement. */
export const wallpaperSourceMeasurementsSchema = z.strictObject({
  sourceImageVersionId: id,
  measurements: z.array(z.discriminatedUnion('result', [
    z.strictObject({ entityId: id, result: z.literal('measured'), rect, reason: z.string().trim().min(1).max(4096) }),
    z.strictObject({ entityId: id, result: z.literal('unknown'), reason: z.string().trim().min(1).max(4096) }),
  ])).max(32),
})
/** Each frozen primary and indispensable structure receives independent preservation checks. */
export const wallpaperSourcePreservationSchema = z.array(z.strictObject({ entityId: id, framing: wallpaperSourcePreservationCheckSchema, appearance: wallpaperSourcePreservationCheckSchema, relationships: wallpaperSourcePreservationCheckSchema })).max(32).superRefine((checks, ctx) => {
  const ids = new Set<string>()
  for (const [index, check] of checks.entries()) {
    if (ids.has(check.entityId)) ctx.addIssue({ code: 'custom', path: [index, 'entityId'], message: 'Source preservation checks identify each frozen primary exactly once.' })
    ids.add(check.entityId)
  }
})
const extremum = z.strictObject({ part: text.describe('Name the visible physical part at this extreme, including attached foliage, tail, or vehicle trim.'), coordinate: z.number().min(0).max(1) })
const subjectExtrema = z.strictObject({ left: extremum, right: extremum, top: extremum, bottom: extremum }).refine(value => value.left.coordinate <= value.right.coordinate && value.top.coordinate <= value.bottom.coordinate, { message: 'Whole-output extrema must be ordered left to right and top to bottom.' }).describe('Inspect the entire delivered photo against the original. Independently identify the leftmost, rightmost, highest and lowest connected parts of the whole entity in whole-output coordinates. Trace stems, leaves, tails and bumpers before reporting. The frozen name identifies the entity, not its limits.')
/** Named visible edges in normalized full-image coordinates. */
export const wallpaperMeasuredExtremaSchema = subjectExtrema
  .refine(value => value.left.coordinate < value.right.coordinate && value.top.coordinate < value.bottom.coordinate, 'The measured outline must have positive width and height.')
  .describe('Independently locate all four actual visible edges of the complete entity in this image. Each part names the physical feature at that extreme. Use x for left/right and y for top/bottom, normalized to this entire image. Exclude unrelated props, background, reflections and shadows.')

/** @param extrema Measured edges on the same full image. @returns The rectangle used for placement, protection and display. */
export function wallpaperMeasuredSubjectRect(extrema: z.infer<typeof wallpaperMeasuredExtremaSchema>) {
  const x = extrema.left.coordinate, y = extrema.top.coordinate
  return { x, y, width: extrema.right.coordinate - x, height: extrema.bottom.coordinate - y }
}
const attachedFoliage = z.discriminatedUnion('status', [
  z.strictObject({ status: z.literal('located'), rect: rect.describe('Tight whole-output bounds of all source-connected visible foliage and stems, including out-of-focus leaves and tips. Trace their connection to this plant. Exclude detached background plants.') }),
  z.strictObject({ status: z.literal('not-applicable'), reason: text.describe('Only when the frozen entity is not a botanical plant/flower (for example, a drink or dessert cup with a decorative garnish leaf).') }),
  z.strictObject({ status: z.literal('unknown'), reason: text }),
])

const nonPlantSubjectPattern = /(?:杯|饮|茶|咖|奶昔|甜品|甜点|蛋糕|圣代|冰[淇沙]|慕斯|布丁|饼干|糕点|餐盘|瓷盘|托盘|瓷碟|碗|公仔|玩偶|毛绒|口红|香水|服饰|连衣裙|衣|鞋|包|汽车|轿车|跑车)|\b(?:glass|cup|drink|beverage|tea|coffee|latte|milkshake|smoothie|dessert|cake|parfait|sundae|pastry|cookie|plate|dish|bowl|plush|doll|toy|lipstick|perfume|dress|shirt|car|vehicle)\b/i
const garnishLeafOnlyPattern = /(?:薄荷叶|装饰叶|食用叶|\bmint\s+lea(?:f|ves)\b|\bgarnish\b)/i
const plantFoliageStructurePattern = /(?:茎|枝|藤|绿叶|叶片|\b(?:stems?|branch(?:es)?|foliage)\b)/i

/** @param subject Frozen source entity and its own preservation instructions. @returns Whether its visible attached foliage needs separate pixel evidence. */
export function wallpaperRequiresFoliage(subject: { name: string; sourceIntent?: WallpaperSourceIntent | undefined }): boolean {
  if (nonPlantSubjectPattern.test(subject.name)) return false
  return /花[束朵组丛枝头卉木苞瓣]|[盆鲜插兰菊荷莲梅]花|玫瑰|植[株物]|盆栽|树|藤|\b(?:flowers?|roses?|bouquets?|plants?|trees?|vines?)\b/i.test(subject.name)
    && !!subject.sourceIntent?.preserve.some(statement => /叶|\b(?:foliage|leaf|leaves)\b/i.test(statement)
      && !/^(?:背景|background\b)/i.test(statement)
      && (!garnishLeafOnlyPattern.test(statement) || plantFoliageStructurePattern.test(statement)))
}

const currentRegionFields = region.extend({ entityId: id, extrema: subjectExtrema.optional(), layoutFocus: rect.optional().describe('Actual output coordinates of the frozen source layout focus; retain the complete subject rect independently.') })
function validateLayoutFocus(value: z.infer<typeof currentRegionFields>, ctx: z.RefinementCtx, path: (string | number)[] = []) {
  const focus = value.layoutFocus
  if (focus && (focus.x < value.rect.x || focus.y < value.rect.y || focus.x + focus.width > value.rect.x + value.rect.width || focus.y + focus.height > value.rect.y + value.rect.height)) ctx.addIssue({ code: 'custom', path: [...path, 'layoutFocus'], message: 'The actual layout focus must remain inside the complete actual subject rectangle.' })
}
const currentRegion = currentRegionFields.superRefine(validateLayoutFocus)

/** A complete practical review reports visible defects rather than exhaustive object inventories or repeated passing reasons. */
const practicalBaseSchema = z.strictObject({
  reviewVersion: z.literal('wallpaper-review-source-v4'), protocol: z.enum(['practical-v1', 'practical-v2']),
  sourceImageVersionId: id, outputImageVersionId: id,
  mode: z.enum(['single', 'group', 'scene', 'abstract', 'uncertain']), subject: text,
  actualLayout: z.strictObject({ regions: z.array(region).max(32) }),
  defects: z.array(defect).max(12),
  uncertainties: z.array(z.string().trim().min(1).max(160)).max(4).describe('Only list genuine unresolved evidence gaps where you cannot determine whether a main subject is damaged, missing, or clipped. Leave [] for clearly observed minor background texture, brushstroke, or lighting variations.'),
  inspection: z.strictObject({ sourceRect: inspectionRect, outputRect: inspectionRect, question: text }).optional().describe('Omit inspection whenever uncertainties is empty. Near the safety line, report the actual extrema; the Host selects its own safety crops. Only request inspection for a separately stated unresolved content question requiring matched local source/output pixels. Each rectangle must use less than 85% of either dimension and at most 25% of the image area.'),
}).superRefine((review, ctx) => {
  if (review.sourceImageVersionId === review.outputImageVersionId) ctx.addIssue({ code: 'custom', path: ['outputImageVersionId'], message: 'The original and final output must have distinct identities.' })
  if ((review.mode === 'single' || review.mode === 'group') && !review.actualLayout.regions.some(value => value.role === 'subject' && value.scope === 'core') && !review.defects.some(value => value.kind === 'subject-damage' && value.severity === 'major' && value.absent && value.entityId)) ctx.addIssue({ code: 'custom', path: ['actualLayout', 'regions'], message: 'Locate the actual main subject in the complete output, or explicitly identify an entirely absent main subject.' })
  for (const [index, value] of review.actualLayout.regions.entries()) if (value.role === 'critical' && value.scope !== 'core') ctx.addIssue({ code: 'custom', path: ['actualLayout', 'regions', index, 'scope'], message: 'Indispensable subject structures use core scope.' })
  for (const [index, value] of review.defects.entries()) {
    if (value.absent && (value.kind !== 'subject-damage' || value.severity !== 'major' || !value.entityId)) ctx.addIssue({ code: 'custom', path: ['defects', index, 'absent'], message: 'Only major subject damage may identify an entirely absent frozen main subject, using its entityId.' })
    if (value.severity === 'major' && value.kind !== 'layout' && !value.absent && !value.outputRect) ctx.addIssue({ code: 'custom', path: ['defects', index, 'outputRect'], message: 'A major content defect requires its visible location in the complete final image.' })
  }
  if (review.inspection && !review.uncertainties.length) ctx.addIssue({ code: 'custom', path: ['inspection'], message: 'A local inspection requires an explicitly reported unresolved quality question.' })
})
const legacyReviewSchema = practicalBaseSchema.safeExtend({ protocol: z.literal('practical-v1') })
const currentReviewOutputSchema = practicalBaseSchema.safeExtend({ protocol: z.literal('practical-v2'), actualLayout: z.strictObject({ regions: z.array(currentRegionFields.extend({ attachedFoliage: attachedFoliage.optional() }).superRefine(validateLayoutFocus)).max(32) }), sourcePreservation: wallpaperSourcePreservationSchema, sourceStyle: wallpaperSourcePreservationCheckSchema }).superRefine((review, ctx) => {
  const observed = new Set(review.actualLayout.regions.filter(value => value.scope === 'core').map(value => value.entityId))
  for (const defect of review.defects) if (defect.absent && defect.entityId) observed.add(defect.entityId)
  for (const entityId of observed) if (!review.sourcePreservation.some(check => check.entityId === entityId)) ctx.addIssue({ code: 'custom', path: ['sourcePreservation'], message: `The source-preservation result for ${entityId} is required independently of the defect list.` })
})
const currentReviewSchema = currentReviewOutputSchema.safeExtend({ sourceMeasurements: wallpaperSourceMeasurementsSchema.optional() })
/** Historical compact responses remain readable; source-intent responses require explicit preservation evidence. */
export const wallpaperPracticalReviewSchema = z.discriminatedUnion('protocol', [legacyReviewSchema, currentReviewSchema])

/** Parsed practical observations before conversion to the existing stored review fields. */
export type WallpaperPracticalReview = z.infer<typeof wallpaperPracticalReviewSchema>

/** Bind a compact response to exact image identities and the original's frozen main subjects.
 * @param sourceImageVersionId Authorized original image identity.
 * @param outputImageVersionId Actual complete final-image identity.
 * @param primarySubjects Frozen identities and names; current preservation includes primary and critical-part roles, while historical compact responses include primaries only.
 * @param sourceMode Frozen original composition; object-focused originals cannot become scene reviews to evade subject checks.
 * @param sourceIntentPolicy Require the current protocol, source preservation and output focus measurements.
 * @param projectFrozenFocus Keep auxiliary output focus measurements only where the original defined them.
 * @param requireExtrema Require named edges. V2 and V3 derive the core rectangle from those edges, and V3 checks only the full outline.
 * @param requireSourceMeasurements Require one original visible measurement per frozen protected identity for new source-visible tasks.
 * @returns The compact wire schema requiring each frozen main subject once, without an inventory of supporting objects.
 */
export function wallpaperPracticalReviewOutputSchema(sourceImageVersionId: string, outputImageVersionId: string, primarySubjects?: readonly { entityId: string; name: string; role?: 'primary' | 'critical-part' | 'supporting' | undefined; safetyClass?: WallpaperSafetyClass | undefined; sourceIntent?: WallpaperSourceIntent | undefined; rect?: z.infer<typeof rect> | undefined }[], sourceMode?: WallpaperPracticalReview['mode'], sourceIntentPolicy = false, projectFrozenFocus = false, requireExtrema: boolean | 'extrema-v2' | 'extrema-v3' = false, requireSourceMeasurements = false) {
  const subjects = primarySubjects ?? (requireSourceMeasurements && (sourceMode === 'scene' || sourceMode === 'abstract') ? [] : undefined)
  if (requireSourceMeasurements && (!sourceIntentPolicy || !subjects || subjects.some(subject => !subject.rect))) throw new TypeError('Source-visible review requires frozen source identities and original protection rectangles.')
  const protocol = sourceIntentPolicy ? currentReviewOutputSchema : legacyReviewSchema
  const images = protocol.safeExtend({ sourceImageVersionId: z.literal(sourceImageVersionId), outputImageVersionId: z.literal(outputImageVersionId) })
  const identified = sourceMode && sourceMode !== 'uncertain' ? images.safeExtend({ mode: z.enum([sourceMode, 'uncertain']) }) : images
  if (!subjects) return identified
  const primaryIds = subjects.map(subject => subject.entityId)
  const classifications = new Map(subjects.map(subject => [subject.entityId, subject.safetyClass]))
  const focused = new Set(subjects.filter(subject => subject.sourceIntent?.layoutFocus).map(subject => subject.entityId))
  const completeOutline = requireExtrema === 'extrema-v3'
  const measuredBounds = requireExtrema === 'extrema-v2' || completeOutline
  const outputRegion = sourceIntentPolicy ? projectFrozenFocus || measuredBounds ? currentRegionFields.extend({
    layoutFocus: currentRegionFields.shape.layoutFocus.describe(completeOutline
      ? 'Omit. The complete visible outline is sufficient for review.'
      : 'Only for a primary with a frozen source layoutFocus. Measure that same focus in the output and independently report the complete visible subject in rect. Omit for other entities.'),
  }) : currentRegion : region
  const foliageIds = new Set(requireExtrema ? subjects.filter(subject => subject.role !== 'supporting' && wallpaperRequiresFoliage(subject)).map(subject => subject.entityId) : [])
  const wholeRegion = requireExtrema ? outputRegion.safeExtend({ extrema: measuredBounds ? wallpaperMeasuredExtremaSchema : subjectExtrema }) : outputRegion
  const measuredRegion = foliageIds.size ? wholeRegion.safeExtend({ attachedFoliage: attachedFoliage.optional().describe(`Required for each core plant listed here: ${[...foliageIds].join(', ')}. Measure the leaves and stems themselves even when all four flower-head extrema look safe. If the entity is not an actual plant (for example, a drink or dessert with a garnish leaf), report not-applicable with the reason; if it is a plant whose foliage attachment cannot be verified, report unknown with the reason.`) }) : wholeRegion
  const regions = primaryIds.length
    ? z.array(measuredRegion.safeExtend({ entityId: z.enum(primaryIds).describe(`Frozen primary identities and names: ${JSON.stringify(subjects)}. Locate each subject's own visible body; exclude separate supporting props.`) })).max(32)
    : z.array(measuredRegion.safeExtend({ entityId: id })).max(0)
  const bound = practicalBaseSchema.safeExtend({ sourceImageVersionId: z.literal(sourceImageVersionId), outputImageVersionId: z.literal(outputImageVersionId), actualLayout: z.strictObject({ regions }) })
  const boundMode = sourceMode && sourceMode !== 'uncertain' ? bound.safeExtend({ mode: z.enum([sourceMode, 'uncertain']) }) : bound
  const normalized = boundMode.overwrite(review => ({ ...review, actualLayout: { ...review.actualLayout, regions: review.actualLayout.regions.map(({ safetyClass: _reported, ...observed }) => {
    const safetyClass = classifications.get(observed.entityId)
    const measured = measuredBounds && observed.scope === 'core' && 'extrema' in observed && observed.extrema
      ? { ...observed, rect: wallpaperMeasuredSubjectRect(observed.extrema) } : observed
    if ('layoutFocus' in measured && (completeOutline || projectFrozenFocus && (measured.role !== 'subject' || measured.scope !== 'core' || !focused.has(measured.entityId)))) {
      const { layoutFocus: _unrequested, ...subject } = measured
      return { ...subject, ...(safetyClass ? { safetyClass } : {}) }
    }
    return { ...measured, ...(safetyClass ? { safetyClass } : {}) }
  }) } }))
  const preservation = primaryIds.length
    ? z.array(wallpaperSourcePreservationSchema.element.extend({ entityId: z.enum(primaryIds).describe('One preservation result per frozen primary or critical-part identity; exclude supporting objects.') })).length(primaryIds.length)
    : wallpaperSourcePreservationSchema.max(0)
  const required = sourceIntentPolicy ? normalized.safeExtend({ protocol: z.literal('practical-v2'), sourcePreservation: preservation, sourceStyle: wallpaperSourcePreservationCheckSchema }) : normalized.safeExtend({ protocol: z.literal('practical-v1') })
  const measurementId = primaryIds.length ? z.enum(primaryIds) : id
  const outcomes = wallpaperSourceMeasurementsSchema.shape.measurements.element.options
  const sourceMeasurements = wallpaperSourceMeasurementsSchema.safeExtend({ sourceImageVersionId: z.literal(sourceImageVersionId), measurements: z.array(z.discriminatedUnion('result', [outcomes[0].safeExtend({ entityId: measurementId }), outcomes[1].safeExtend({ entityId: measurementId })])).length(primaryIds.length) }).superRefine((evidence, ctx) => {
    const seen = new Set<string>()
    for (const [index, row] of evidence.measurements.entries()) {
      const subject = subjects.find(subject => subject.entityId === row.entityId)
      if (!subject || seen.has(row.entityId)) ctx.addIssue({ code: 'custom', path: ['measurements', index, 'entityId'], message: 'Measure every frozen primary and critical-part identity exactly once; exclude supporting or foreign identities.' })
      seen.add(row.entityId)
    }
  }).describe('Original-image measurements for size and proportion comparisons only. Report measured tight visible bounds or explicit unknown for every frozen primary and critical part, including occluded subjects. Never alter the protected source range or placement.')
  const measured = requireSourceMeasurements ? required.safeExtend({ sourceMeasurements }) : required
  return measured.superRefine((review, ctx) => {
    if (subjects.some(subject => subject.safetyClass === 'automobile') && (review.mode === 'scene' || review.mode === 'abstract')) ctx.addIssue({ code: 'custom', path: ['mode'], message: 'A frozen primary automobile cannot become a scene or abstract review.' })
    for (const [index, value] of review.defects.entries()) if (value.entityId && !primaryIds.includes(value.entityId)) ctx.addIssue({ code: 'custom', path: ['defects', index, 'entityId'], message: 'Subject defect identities must reference a frozen primary subject.' })
    if (review.protocol === 'practical-v2') {
      for (const subject of subjects) if (review.sourcePreservation.filter(check => check.entityId === subject.entityId).length !== 1) ctx.addIssue({ code: 'custom', path: ['sourcePreservation'], message: `Provide framing, appearance and relationship evidence for ${subject.entityId} (${subject.name}) exactly once.` })
    }
    if (!completeOutline && (projectFrozenFocus || measuredBounds)) for (const [index, region] of review.actualLayout.regions.entries()) {
      if ('layoutFocus' in region) validateLayoutFocus(region, ctx, ['actualLayout', 'regions', index])
    }
    for (const subject of subjects) {
      const observed = review.actualLayout.regions.filter(value => value.entityId === subject.entityId)
      const requiredRole = sourceIntentPolicy && subject.role === 'critical-part' ? 'critical' : 'subject'
      const coreCount = observed.filter(value => value.role === requiredRole && value.scope === 'core').length
      if (foliageIds.has(subject.entityId)) for (const [index, value] of review.actualLayout.regions.entries()) {
        if (value.entityId === subject.entityId && value.scope === 'core' && value.role === requiredRole && !('attachedFoliage' in value && value.attachedFoliage)) ctx.addIssue({ code: 'custom', path: ['actualLayout', 'regions', index, 'attachedFoliage'], message: `Measure the foliage and stems attached to ${subject.name} separately from the flowers, or explicitly report unknown.` })
      }
      const absentCount = review.defects.filter(value => value.entityId === subject.entityId && value.kind === 'subject-damage' && value.severity === 'major' && value.absent).length
      if (sourceIntentPolicy && !subject.sourceIntent?.layoutFocus) for (const [index, value] of review.actualLayout.regions.entries()) if (value.entityId === subject.entityId && value.role === 'subject' && value.scope === 'core' && 'layoutFocus' in value && value.layoutFocus) ctx.addIssue({ code: 'custom', path: ['actualLayout', 'regions', index, 'layoutFocus'], message: 'A review cannot introduce a focus that was not observed and frozen in the source.' })
      if (!completeOutline && sourceIntentPolicy && subject.sourceIntent?.layoutFocus && !absentCount) for (const [index, value] of review.actualLayout.regions.entries()) if (value.entityId === subject.entityId && value.role === 'subject' && value.scope === 'core' && !('layoutFocus' in value && value.layoutFocus)) ctx.addIssue({ code: 'custom', path: ['actualLayout', 'regions', index, 'layoutFocus'], message: 'Locate the frozen source focus in the output while retaining the complete actual subject rectangle.' })
      if (coreCount === 1 && absentCount === 0 || !observed.length && absentCount === 1) continue
      ctx.addIssue({ code: 'custom', path: ['actualLayout', 'regions'], message: `Locate ${subject.entityId} (${subject.name}) exactly once as ${requiredRole}/core, or explicitly report this protected entity as entirely absent. Additional peripheral or critical regions may share its identity; scene mode cannot omit a frozen subject.` })
    }
  })
}
