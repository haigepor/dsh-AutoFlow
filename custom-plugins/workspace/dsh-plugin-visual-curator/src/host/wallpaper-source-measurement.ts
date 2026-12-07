/** Independent source geometry for a layout confirmation that compares a complete output with its original. */
import * as z from 'zod'
import { normalizedRectSchema } from '../shared/model.ts'
import type { WallpaperPlan, WallpaperSettings, wallpaperSourceReviewV4Schema } from '../shared/wallpaper.ts'
import type { WallpaperSourceLayout } from '../shared/wallpaper-geometry.ts'

/** Original-to-canvas mapping and verified visible geometry used only for source/output comparisons. */
export interface WallpaperSourceMeasurementContext {
  sourceImageVersionId: string
  sourceGeometry: { width: number; height: number }
  placement: WallpaperPlan['placement']
  objectRoles?: WallpaperPlan['objectRoles']
  /** Independent native source-only receipts shared by full-frame and local reviews of this original. */
  verifiedSourceMeasurements?: z.output<ReturnType<typeof wallpaperSourceMeasurementSchema>>
  /** Pixel-level correlation of the delivered protected region with the placed original, when measured. */
  protectedSourceCorrelation?: number
}

type SourceTarget = { entityId: string; name: string }
type Rect = z.infer<typeof normalizedRectSchema>
type ActualRegion = Pick<z.infer<typeof wallpaperSourceReviewV4Schema>['actualLayout']['regions'][number], 'entityId' | 'name' | 'role' | 'scope'>

/** @param plan Frozen source identities and framing. @param sourceLayout Positioned source expectations. @param layoutChecks Failed geometry checks from the final review. @param actualRegions Final-pixel regions bind reviewer labels to frozen entity IDs. @param allowMixedSubjectOverflow Whether the frozen prompt remeasures mixed ordinary overflow and source-relative failures together. @returns Complete, visible ordinary subjects and action parts implicated in a source-relative discrepancy. */
export function wallpaperSourceMeasurementTargets(plan: Pick<WallpaperPlan, 'objectRoles'>, sourceLayout: WallpaperSourceLayout | undefined, layoutChecks: readonly string[], actualRegions?: readonly ActualRegion[], allowMixedSubjectOverflow = false): SourceTarget[] {
  if (sourceLayout?.version !== 'source-intent-v2' || !sourceLayout.expectedSubjects) return []
  const pairChecks = ['subject-relative-scale:', 'subject-relative-position:']
  const relativeChecks = ['subject-too-small:', 'subject-center-drift:', 'subject-aspect-changed:', 'action-part-too-small:', ...pairChecks]
  const isRelative = (check: string) => relativeChecks.some(prefix => check.startsWith(prefix))
  const subjectOverflow = 'subject-overflow:'
  if (!layoutChecks.some(isRelative) || layoutChecks.some(check => !isRelative(check) && !(allowMixedSubjectOverflow && check.startsWith(subjectOverflow)))) return []
  const expected = new Set(sourceLayout.expectedSubjects.filter(subject => subject.wholeRect && !subject.focus).map(subject => subject.entityId))
  const actionParts = new Set(sourceLayout.expectedActionParts?.map(part => part.entityId))
  const eligible = (plan.objectRoles ?? []).flatMap(object =>
    object.sourceIntent?.framing === 'whole' && object.sourceIntent.visibility === 'visible' && !object.sourceIntent.layoutFocus &&
      (object.role === 'primary' && object.safetyClass === 'general' && expected.has(object.entityId) || object.role === 'critical-part' && actionParts.has(object.entityId))
      ? [{ entityId: object.entityId, name: object.name }] : [])
  const labels = actualRegions?.filter(region => region.scope === 'core').map(region => ({ ...region, isSubject: region.role === 'subject' }))
    ?? plan.objectRoles?.filter(object => object.role !== 'supporting').map(object => ({ ...object, isSubject: object.role === 'primary' })) ?? []
  const subjects = labels.filter(label => label.isSubject)
  const eligiblePrimaries = eligible.filter(subject => expected.has(subject.entityId))
  const eligibleIds = new Set(eligiblePrimaries.map(subject => subject.entityId))
  const attributed = new Set<string | undefined>()
  for (const check of layoutChecks) {
    if (check.startsWith('subject-center-drift:')) {
      if (eligiblePrimaries.length !== sourceLayout.expectedSubjects.length) continue
      for (const subject of eligiblePrimaries) attributed.add(subject.entityId)
      continue
    }
    const name = check.slice(check.indexOf(':') + 1)
    if (pairChecks.some(prefix => check.startsWith(prefix))) {
      const pairs = subjects.flatMap((left, index) => subjects.slice(index + 1).flatMap(right =>
        name === `${left.name} · ${right.name}` || name === `${right.name} · ${left.name}` ? [[left.entityId, right.entityId]] : []))
      const pair = pairs.length === 1 && pairs[0]?.every(id => id !== undefined && eligibleIds.has(id)) ? pairs[0] : undefined
      if (!pair) return []
      for (const id of pair) attributed.add(id)
      continue
    }
    const overflow = check.startsWith(subjectOverflow)
    const candidates = check.startsWith('action-part-too-small:') ? labels.filter(label => !label.isSubject)
      : overflow || check.startsWith('subject-too-small:') ? subjects : labels
    const matches = candidates.filter(region => region.name === name)
    if (overflow && (matches.length !== 1 || !matches[0]?.entityId || !eligibleIds.has(matches[0].entityId))) return []
    if (matches.length === 1) attributed.add(matches[0]?.entityId)
  }
  return eligible.filter(subject => attributed.has(subject.entityId))
}

/** @param sourceImageVersionId Unchanged original supplied for source measurement. @param targets Frozen identities selected for remeasurement. @returns Wire schema requiring one explicit source-only outcome per target. */
export function wallpaperSourceMeasurementSchema(sourceImageVersionId: string, targets: readonly SourceTarget[]) {
  const entityId = z.enum(targets.map(target => target.entityId)).describe(`Frozen original subjects: ${JSON.stringify(targets)}`)
  const fields = { entityId, reason: z.string().trim().min(1).max(4096) }
  return z.strictObject({ sourceImageVersionId: z.literal(sourceImageVersionId), measurements: z.array(z.discriminatedUnion('result', [
    z.strictObject({ ...fields, result: z.literal('measured'), rect: normalizedRectSchema.describe('Tight visible subject or action-part rectangle in the original image coordinates only.') }),
    z.strictObject({ ...fields, result: z.literal('unknown') }),
  ])).length(targets.length) }).superRefine(({ measurements }, ctx) => {
    if (new Set(measurements.map(row => row.entityId)).size !== measurements.length) ctx.addIssue({ code: 'custom', path: ['measurements'], message: 'Measure each selected original entity exactly once.' })
  })
}

function contains(rect: Rect, other: Rect, source: { width: number; height: number }): boolean {
  // Allow modest VLM coordinate jitter around frozen source bounds so minor variance does not trigger destructive local re-calibration.
  const x = Math.max(1 / source.width, 0.035, rect.width * 0.08)
  const y = Math.max(1 / source.height, 0.035, rect.height * 0.08)
  return other.x + x >= rect.x && other.y + y >= rect.y && other.x + other.width <= rect.x + rect.width + x && other.y + other.height <= rect.y + rect.height + y
}

/** @param outer Frozen source protection rectangle. @param inner Tighter visible measurement to check. @param source Oriented original dimensions. @returns Whether `inner` fits inside `outer` within one native source pixel. */
export function wallpaperSourceRectContained(outer: Rect, inner: Rect, source: { width: number; height: number }): boolean {
  return contains(outer, inner, source)
}

function containsCenter(rect: Rect, other: Rect): boolean {
  const x = other.x + other.width / 2, y = other.y + other.height / 2
  return x >= rect.x && x <= rect.x + rect.width && y >= rect.y && y <= rect.y + rect.height
}

/** @param sourceLayout Frozen output expectations. @param evidence Validated original-image measurements. @param sourceGeometry Oriented original pixel dimensions. @param placement Existing source-to-canvas transform. @param settings Frozen output dimensions. @param objectRoles Original protection ranges for all current primary and critical-part identities; omission retains historical whole-visible targeting. @returns Corrected comparison boxes allowing one native pixel of source-coordinate precision, or the identical frozen layout when calibration remains unresolved. */
export function wallpaperMeasuredSourceLayout(sourceLayout: WallpaperSourceLayout | undefined, evidence: z.output<ReturnType<typeof wallpaperSourceMeasurementSchema>>, sourceGeometry: { width: number; height: number }, placement: WallpaperPlan['placement'], settings: Pick<WallpaperSettings, 'width' | 'height'>, objectRoles?: WallpaperPlan['objectRoles']): WallpaperSourceLayout | undefined {
  if (!sourceLayout || !objectRoles && (!sourceLayout.expectedSubjects || !evidence.measurements.length)) return sourceLayout
  const protectedObjects = objectRoles?.filter(object => object.role !== 'supporting')
  if (protectedObjects && (evidence.measurements.length !== protectedObjects.length || new Set(evidence.measurements.map(row => row.entityId)).size !== protectedObjects.length)) return sourceLayout
  const width = Math.max(1, Math.round(sourceGeometry.width * placement.scale))
  const height = Math.max(1, Math.round(sourceGeometry.height * placement.scale))
  const corrected = new Map<string, Rect>()
  for (const row of evidence.measurements) {
    if (row.result !== 'measured') return sourceLayout
    const subject = sourceLayout.expectedSubjects?.find(subject => subject.entityId === row.entityId)
    const part = sourceLayout.expectedActionParts?.find(part => part.entityId === row.entityId)
    const original = protectedObjects?.find(object => object.entityId === row.entityId)
    if (protectedObjects && (!original || !contains(original.rect, row.rect, sourceGeometry) || original.role === 'primary' && !subject)) return sourceLayout
    const previous = original ? subject?.rect ?? part?.rect : subject?.focus ? undefined : subject?.wholeRect ?? part?.rect
    if (!previous && !(original?.role === 'critical-part' && !part)) return sourceLayout
    const rawX = (placement.left + row.rect.x * width) / settings.width
    const rawY = (placement.top + row.rect.y * height) / settings.height
    const rawWidth = row.rect.width * width / settings.width
    const rawHeight = row.rect.height * height / settings.height
    const rawRight = rawX + rawWidth
    const rawBottom = rawY + rawHeight
    // Calibration preserves the source protection range while tolerating minor edge jitter (~2.5%) when a scaled original bleeds past canvas edges.
    const edgeMargin = 0.025
    if (rawX < -edgeMargin || rawY < -edgeMargin || rawRight > 1 + edgeMargin || rawBottom > 1 + edgeMargin) return sourceLayout
    const needsClamp = rawX < 0 || rawY < 0 || rawRight > 1 || rawBottom > 1
    const clampedX = needsClamp ? Math.max(0, rawX) : rawX
    const clampedY = needsClamp ? Math.max(0, rawY) : rawY
    const clampedRight = needsClamp ? Math.min(1, rawRight) : rawRight
    const clampedBottom = needsClamp ? Math.min(1, rawBottom) : rawBottom
    if (clampedRight <= clampedX || clampedBottom <= clampedY) return sourceLayout
    const rect = needsClamp
      ? { x: clampedX, y: clampedY, width: clampedRight - clampedX, height: clampedBottom - clampedY }
      : { x: rawX, y: rawY, width: rawWidth, height: rawHeight }
    if (!original && previous && (!containsCenter(previous, rect) || !containsCenter(rect, previous))) return sourceLayout
    corrected.set(row.entityId, rect)
  }
  return {
    ...sourceLayout,
    ...(sourceLayout.expectedSubjects ? { expectedSubjects: sourceLayout.expectedSubjects.map(subject => {
      const rect = corrected.get(subject.entityId)
      return rect ? { ...subject, rect, wholeRect: rect } : subject
    }) } : {}),
    ...(sourceLayout.expectedActionParts ? { expectedActionParts: sourceLayout.expectedActionParts.map(part => ({ ...part, rect: corrected.get(part.entityId) ?? part.rect })) } : {}),
  }
}

function maxEdgeDiff(left: Rect, right: Rect): number {
  return Math.max(Math.abs(left.x - right.x), Math.abs(left.y - right.y), Math.abs(left.x + left.width - (right.x + right.width)), Math.abs(left.y + left.height - (right.y + right.height)))
}

/**
 * Detect review `sourceMeasurements` that accidentally copied output-canvas `actualLayout` coordinates
 * (either all four edges or a full axis pair) when the frozen placement significantly scales or translates
 * the original onto the output canvas. When any entity in a review turn mixes output coordinates into
 * `sourceMeasurements`, every measured entity from that turn is marked contaminated so calibration never
 * seeds crops from output-canvas coordinates.
 * @param evidence Review source measurements to check.
 * @param actualRegions Core regions reported on the delivered output canvas.
 * @param sourceGeometry Oriented original dimensions.
 * @param placement Frozen source-to-canvas transform.
 * @param settings Frozen output canvas dimensions.
 * @returns Entity IDs whose source measurement is contaminated by output-canvas coordinates.
 */
export function wallpaperReviewCopiedActualLayout(evidence: { measurements: readonly ({ entityId: string; result: 'measured'; rect: Rect } | { entityId: string; result: 'unknown' })[] }, actualRegions: readonly { entityId?: string | undefined; scope: 'core' | 'peripheral'; rect: Rect }[], sourceGeometry: { width: number; height: number }, placement: WallpaperPlan['placement'], settings: { width: number; height: number }): Set<string> {
  const copied = new Set<string>()
  const scaledW = Math.max(1, Math.round(sourceGeometry.width * placement.scale))
  const scaledH = Math.max(1, Math.round(sourceGeometry.height * placement.scale))
  for (const row of evidence.measurements) {
    if (row.result !== 'measured') continue
    const actual = actualRegions.find(region => region.scope === 'core' && region.entityId === row.entityId)
    if (!actual) continue
    const projected: Rect = {
      x: (placement.left + row.rect.x * scaledW) / settings.width,
      y: (placement.top + row.rect.y * scaledH) / settings.height,
      width: row.rect.width * scaledW / settings.width,
      height: row.rect.height * scaledH / settings.height,
    }
    const allEdgesCopied = maxEdgeDiff(row.rect, actual.rect) <= 0.02 && maxEdgeDiff(projected, actual.rect) >= 0.05
    const xCopied = Math.max(Math.abs(row.rect.x - actual.rect.x), Math.abs(row.rect.x + row.rect.width - (actual.rect.x + actual.rect.width))) <= 0.03
      && Math.max(Math.abs(projected.x - actual.rect.x), Math.abs(projected.x + projected.width - (actual.rect.x + actual.rect.width))) >= 0.08
    const yCopied = Math.max(Math.abs(row.rect.y - actual.rect.y), Math.abs(row.rect.y + row.rect.height - (actual.rect.y + actual.rect.height))) <= 0.03
      && Math.max(Math.abs(projected.y - actual.rect.y), Math.abs(projected.y + projected.height - (actual.rect.y + actual.rect.height))) >= 0.08
    if (allEdgesCopied || xCopied || yCopied) copied.add(row.entityId)
  }
  if (copied.size > 0) {
    for (const row of evidence.measurements) if (row.result === 'measured') copied.add(row.entityId)
  }
  return copied
}

/** Reuse already-calibrated source measurements from an earlier attempt of the same original so retries compare against a stable source baseline instead of re-measuring and drifting on small action parts.
 * @param candidates Earlier review measurement snapshots with their calibration status, ordered oldest to newest.
 * @param sourceImageVersionId Frozen original image version ID for the current attempt.
 * @param sourceGeometry Oriented original pixel dimensions.
 * @param objectRoles Current attempt's frozen object roles.
 * @returns Reused verified source measurements matching every current non-supporting entity, or undefined when none qualifies.
 */
export function wallpaperReusableCalibratedSourceMeasurements(
  candidates: readonly { status?: string | undefined; measurements?: z.output<ReturnType<typeof wallpaperSourceMeasurementSchema>> | undefined }[],
  sourceImageVersionId: string,
  sourceGeometry: { width: number; height: number },
  objectRoles: WallpaperPlan['objectRoles'],
): z.output<ReturnType<typeof wallpaperSourceMeasurementSchema>> | undefined {
  const protectedObjects = objectRoles?.filter(object => object.role !== 'supporting')
  if (!protectedObjects?.length) return undefined
  for (let index = candidates.length - 1; index >= 0; index--) {
    const candidate = candidates[index]
    const evidence = candidate?.measurements
    if (candidate?.status !== 'calibrated' || !evidence || evidence.sourceImageVersionId !== sourceImageVersionId) continue
    const byId = new Map(evidence.measurements.map(row => [row.entityId, row]))
    if (byId.size !== protectedObjects.length) continue
    const reused: z.output<ReturnType<typeof wallpaperSourceMeasurementSchema>>['measurements'] = []
    let valid = true
    for (const object of protectedObjects) {
      const row = byId.get(object.entityId)
      if (!row || row.result !== 'measured' || !contains(object.rect, row.rect, sourceGeometry)) { valid = false; break }
      reused.push({ entityId: object.entityId, result: 'measured', rect: row.rect, reason: '沿用同一原图先前轮次已校准的原图测量基准，避免跨轮次重复测量抖动。' })
    }
    if (valid) return { sourceImageVersionId, measurements: reused }
  }
  return undefined
}
