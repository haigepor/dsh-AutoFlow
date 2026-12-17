/** Visible original bounds calibrate comparison-only geometry while safety and preservation remain independent. */
import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import { assertObjectJsonSchema } from '@deepseek-ai/dsh-tools'
import { wallpaperObjectRoleSchema, wallpaperReviewOutputSchema, wallpaperSettingsSchema, wallpaperStoredSourceReviewV4Schema, wallpaperVerdict } from '../src/shared/wallpaper.ts'
import { wallpaperPracticalReviewOutputSchema, wallpaperSourceMeasurementsSchema, type WallpaperPracticalReview } from '../src/shared/wallpaper-practical.ts'
import type { WallpaperSourceLayout } from '../src/shared/wallpaper-geometry.ts'
import { applyWallpaperBoundaryDetail, applyWallpaperCriticalDetail, applyWallpaperSourceReview, applyWallpaperStableFrameReview } from '../src/host/wallpaper-review.ts'
import { wallpaperMeasuredSourceLayout, wallpaperReusableCalibratedSourceMeasurements, type WallpaperSourceMeasurementContext } from '../src/host/wallpaper-source-measurement.ts'
import { sourcingPrompts, sourcingStatus } from '../src/shared/sourcing.ts'
import { wallpaperInspectionToolSchema } from '../src/host/wallpaper-inspection-tool-schema.ts'

type ObjectRole = z.infer<typeof wallpaperObjectRoleSchema>
type Rect = ObjectRole['rect']
type Measurements = z.infer<typeof wallpaperSourceMeasurementsSchema>
const settings = wallpaperSettingsSchema.parse({ processing: { layoutInsetPixels: 24, reviewStages: 'final-only-v1', acceptance: { version: 'practical-v2' }, sourcePreservation: false }, repairPolicy: {}, sourceIntentPolicy: { version: 'source-intent-v2', alignment: 'subject-fill-v1', wholeSubjectSafety: 'extrema-v3', fill: { relativeLayout: {} } } })
const policy = (() => {
  const value = settings.sourceIntentPolicy
  assert.ok(value?.alignment === 'subject-fill-v1')
  return value
})()
const placement = { scale: 0.7, left: 230, top: 650 }
const preserved = { result: 'satisfied' as const, reason: 'Original visible structure, appearance and relationships remain present.' }
const visible = { framing: 'whole' as const, visibility: 'visible' as const, preserve: ['Preserve the visible body.'], relationships: [] }
function at<T>(values: readonly T[], index: number): T {
  const value = values[index]
  assert.ok(value !== undefined)
  return value
}
function object(entityId: string, rect: Rect, role: ObjectRole['role'] = 'primary'): ObjectRole {
  return wallpaperObjectRoleSchema.parse({ entityId, name: entityId, role, rect, evidence: 'Frozen original protection includes the entity.', sourceEdges: [], sourceIntent: visible, ...(role === 'primary' ? { safetyClass: 'general' } : {}) })
}
function context(objects: ObjectRole[]): WallpaperSourceMeasurementContext {
  return { sourceImageVersionId: 'source', sourceGeometry: { width: settings.width, height: settings.height }, placement, objectRoles: objects }
}
function projected(rect: Rect): Rect {
  return { x: (230 + rect.x * 1292) / 1845, y: (650 + rect.y * 2296) / 3280, width: rect.width * 1292 / 1845, height: rect.height * 2296 / 3280 }
}
function layout(objects: ObjectRole[]): WallpaperSourceLayout {
  return { ...policy, expectedSubjects: objects.filter(value => value.role === 'primary').map(value => ({ entityId: value.entityId, rect: projected(value.rect), ...(value.sourceIntent?.visibility === 'visible' ? { wholeRect: projected(value.rect) } : {}) })), expectedActionParts: objects.filter(value => value.role === 'critical-part').map(value => ({ entityId: value.entityId, name: value.name, rect: projected(value.rect) })) }
}
function measurements(objects: ObjectRole[], tight: Rect[]): Measurements {
  return { sourceImageVersionId: 'source', measurements: objects.map((value, index) => ({ entityId: value.entityId, result: 'measured', rect: at(tight, index), reason: 'Only the original visible body, excluding unrelated material inside the conservative protection range.' })) }
}
function review(objects: ObjectRole[], sourceMeasurements: Measurements, tight: Rect[]): Extract<WallpaperPracticalReview, { protocol: 'practical-v2' }> {
  return { reviewVersion: 'wallpaper-review-source-v4', protocol: 'practical-v2', sourceImageVersionId: 'source', outputImageVersionId: 'output', mode: objects.length > 1 ? 'group' : 'single', subject: 'The original visible subjects in the completed canvas.',
    actualLayout: { regions: objects.map((value, index) => ({ entityId: value.entityId, name: value.name, role: value.role === 'critical-part' ? 'critical' : 'subject', scope: 'core', rect: projected(at(tight, index)), ...(value.safetyClass ? { safetyClass: value.safetyClass } : {}) })) }, defects: [], uncertainties: [], sourcePreservation: objects.map(value => ({ entityId: value.entityId, framing: preserved, appearance: preserved, relationships: preserved })), sourceStyle: preserved, sourceMeasurements }
}
function applied(raw: WallpaperPracticalReview, objects: ObjectRole[], frozen = layout(objects)) {
  return wallpaperStoredSourceReviewV4Schema.parse(applyWallpaperSourceReview(raw, false, settings, frozen, undefined, context(objects)))
}

test('source-visible wire requires every protected identity and rejects mismatched images, foreign, duplicate and non-normalized measurements', () => {
  const objects = [object('person', { x: 0.1, y: 0.2, width: 0.7, height: 0.65 }), object('trophy', { x: 0.55, y: 0.58, width: 0.28, height: 0.24 }, 'critical-part')]
  const tight = [{ x: 0.2, y: 0.3, width: 0.5, height: 0.5 }, { x: 0.605, y: 0.715, width: 0.13, height: 0.105 }]
  const evidence = measurements(objects, tight)
  const raw = review(objects, evidence, tight)
  const schema = wallpaperReviewOutputSchema('wallpaper-review-source-v4', [], ['source', 'output'], 'output', 'source', true, objects, false, true, 'group', true, false, false, true)
  assertObjectJsonSchema(wallpaperInspectionToolSchema(z.strictObject({ proposal: schema })))
  assert.equal(schema.safeParse(raw).success, true)
  const parsed = schema.parse(raw)
  assert.ok('protocol' in parsed && parsed.protocol === 'practical-v2')
  assert.deepEqual(parsed.sourceMeasurements, evidence)
  const { sourceMeasurements: _measurements, ...old } = raw
  assert.equal(schema.safeParse(old).success, false)
  const legacy = wallpaperPracticalReviewOutputSchema('source', 'output', objects, 'group', true)
  assert.equal(legacy.safeParse(old).success, true)
  assert.equal(legacy.safeParse(raw).success, false, 'Frozen older wire protocols do not silently acquire a new model requirement')
  const invalid = (evidence: Measurements) => assert.equal(schema.safeParse({ ...raw, sourceMeasurements: evidence }).success, false)
  invalid({ ...evidence, sourceImageVersionId: 'output' })
  invalid({ sourceImageVersionId: 'source', measurements: evidence.measurements.slice(0, 1) })
  invalid({ sourceImageVersionId: 'source', measurements: [...evidence.measurements.slice(0, 1), { ...at(evidence.measurements, 0), entityId: 'foreign' }] })
  invalid({ sourceImageVersionId: 'source', measurements: [at(evidence.measurements, 0), at(evidence.measurements, 0)] })
  invalid(measurements(objects, [at(tight, 0), { x: -0.1, y: 0.7, width: 0.13, height: 0.1 }]))
})

test('independent source measurements beyond VLM coordinate tolerance settle as unknown while minor jitter calibrates directly', () => {
  const objects = [object('layer-bar-stack', { x: 0.12902439024390241, y: 0.1523048780487805, width: 0.7309756097560977, height: 0.5096951219512194 })]
  const schema = wallpaperPracticalReviewOutputSchema('source', 'output', objects, 'single', true, false, false, true)
  const minorObjects = [object('layer-bar-stack', { x: 0.13, y: 0.22, width: 0.72, height: 0.45 })]
  const minorJitter = { x: 0.132, y: 0.218, width: 0.716, height: 0.452 }
  const minorEvidence = measurements(minorObjects, [minorJitter]), minorFrozen = layout(minorObjects)
  const minorRaw = review(minorObjects, minorEvidence, [minorJitter])
  const minorResult = applied(schema.parse(minorRaw), minorObjects, minorFrozen)
  assert.equal(minorResult.practicalReview?.sourceMeasurementStatus, 'calibrated')
  assert.equal(wallpaperVerdict(minorResult), 'pass')
  const rect = { x: 0.05, y: 0.1, width: 0.85, height: 0.7 }
  const evidence = measurements(objects, [rect]), frozen = layout(objects), before = structuredClone(frozen)
  const raw = review(objects, evidence, [rect])
  at(raw.actualLayout.regions, 0).rect = { x: 0.2, y: 0.4, width: 0.5, height: 0.4 }
  const parsed = schema.parse(raw)
  const result = applied(parsed, objects, frozen)
  assert.deepEqual(result.practicalReview?.sourceMeasurements, evidence)
  assert.equal(result.practicalReview?.sourceMeasurementStatus, 'unknown')
  assert.equal(wallpaperVerdict(result), 'needs-review')
  assert.deepEqual(frozen, before)
  const overflow = structuredClone(parsed)
  at(overflow.actualLayout.regions, 0).rect.y = 0.2
  assert.equal(wallpaperVerdict(applied(overflow, objects, frozen)), 'reject')
})

test('original measurement precision accepts realistic VLM edge jitter while rejecting large unverified expansions', () => {
  const original = { x: 0.52, y: 0.20066158536585363, width: 0.16000000000000003, height: 0.3506189024390244 }
  const rounded = { x: 0.52, y: 0.2007, width: 0.16, height: 0.3506 }
  for (const role of ['primary', 'critical-part'] as const) {
    const objects = [object('lipstick-black', original, role)], frozen = layout(objects), before = structuredClone(objects)
    for (const rect of [rounded,
      { ...original, x: original.x - 0.02 },
      { ...original, y: original.y - 0.02 },
      { ...original, width: original.width + 0.02 },
      { ...original, height: original.height + 0.02 },
    ]) {
      const calibrated = wallpaperMeasuredSourceLayout(frozen, measurements(objects, [rect]), context(objects).sourceGeometry, placement, settings, objects)
      assert.notEqual(calibrated, frozen, role + ': modest VLM edge jitter is usable comparison evidence')
    }
    for (const rect of [
      { ...original, x: original.x - 0.06 },
      { ...original, y: original.y - 0.06 },
      { ...original, width: original.width + 0.06 },
      { ...original, height: original.height + 0.06 },
    ]) assert.equal(wallpaperMeasuredSourceLayout(frozen, measurements(objects, [rect]), context(objects).sourceGeometry, placement, settings, objects), frozen)
    assert.deepEqual(objects, before)
  }
  const objects = [object('layer-bar-stack', { x: 0.12902439024390241, y: 0.1523048780487805, width: 0.7309756097560977, height: 0.5096951219512194 })]
  const frozen = layout(objects)
  assert.notEqual(wallpaperMeasuredSourceLayout(frozen, measurements(objects, [{ x: 0.132, y: 0.153, width: 0.726, height: 0.509 }]), context(objects).sourceGeometry, placement, settings, objects), frozen)
})

test('clean visual review softens borderline multi-subject scale and aspect jitter into warnings while preserving severe distortion blocks', () => {
  const objects = [
    object('mug', { x: 0.15, y: 0.45, width: 0.30, height: 0.35 }),
    object('bust', { x: 0.55, y: 0.55, width: 0.20, height: 0.15 }),
  ]
  const tight = objects.map(o => o.rect)
  const raw = review(objects, measurements(objects, tight), tight)
  // Simulate VLM including a 25% taller plinth on the small bust while visual correspondence is satisfied.
  at(raw.actualLayout.regions, 1).rect.height *= 1.32
  const clean = applied(raw, objects)
  assert.deepEqual(clean.layoutChecks, [])
  assert.ok(clean.layoutWarnings.some(warning => warning.startsWith('subject-relative-scale:') || warning.startsWith('subject-aspect-changed:')))
  assert.equal(wallpaperVerdict(clean), 'pass')
  // Severe distortion (2.5x height stretch) still hard-fails even when visual review claims satisfied.
  const severe = structuredClone(raw)
  at(severe.actualLayout.regions, 1).rect.height *= 2.5
  assert.ok(applied(severe, objects).layoutChecks.some(check => check.startsWith('subject-aspect-changed:') || check.startsWith('subject-relative-scale:')))
})

test('an occluded off-center trophy is measured inside its own protection range without requiring the protection center', () => {
  const objects = [object('person', { x: 0.145, y: 0.2560719512, width: 0.685, height: 0.6299935975 }), object('trophy', { x: 0.5516260162, y: 0.5798262195, width: 0.2804471544, height: 0.2401737804 }, 'critical-part')]
  at(objects, 0).sourceIntent = { ...visible, framing: 'partial', visibility: 'occluded' }
  at(objects, 1).sourceIntent = { ...visible, visibility: 'occluded' }
  const tight = [{ x: 0.235, y: 0.265, width: 0.5, height: 0.57 }, { x: 0.605, y: 0.715, width: 0.13, height: 0.104 }]
  const frozen = layout(objects), before = structuredClone(frozen)
  const data = measurements(objects, tight), raw = review(objects, data, tight)
  const uncalibrated = wallpaperStoredSourceReviewV4Schema.parse(applyWallpaperSourceReview({ ...raw, sourceMeasurements: undefined }, false, settings, frozen))
  assert.ok(uncalibrated.layoutChecks.includes('action-part-too-small:trophy'))
  const measured = applied(raw, objects, frozen)
  assert.equal(measured.practicalReview?.sourceMeasurementStatus, 'calibrated')
  assert.deepEqual(measured.practicalReview?.sourceMeasurements, data)
  assert.equal(wallpaperVerdict(measured), 'pass')
  assert.deepEqual(frozen, before)
  const calibrated = wallpaperMeasuredSourceLayout(frozen, data, context(objects).sourceGeometry, placement, settings, objects)
  assert.deepEqual(calibrated?.expectedActionParts?.[0]?.rect, projected(at(tight, 1)))
  assert.deepEqual(measured.actualLayout.regions.map(region => region.rect), tight.map(projected))
  const nonAction = applied(raw, objects, { ...frozen, expectedActionParts: [] })
  assert.equal(nonAction.practicalReview?.sourceMeasurementStatus, 'calibrated', 'A valid critical identity need not also be an action-size target')
})

test('globe, supported boots and lipstick comparisons use tight visible original bounds rather than background-filled unions', () => {
  const cases = [
    { objects: [object('globe', { x: 0.176, y: 0.29, width: 0.6528130081, height: 0.4579283536 })], tight: [{ x: 0.185, y: 0.29, width: 0.615, height: 0.36 }] },
    { objects: [object('boot-front', { x: 0.15, y: 0.198902439, width: 0.535, height: 0.5410853658 }), object('boot-back', { x: 0.41, y: 0.08925, width: 0.425, height: 0.442109756 })], tight: [{ x: 0.15, y: 0.278, width: 0.535, height: 0.29 }, { x: 0.41, y: 0.29, width: 0.425, height: 0.235 }] },
    { objects: [object('lipstick-red', { x: 0.3474688346, y: 0.2124695121, width: 0.2125311653, height: 0.4985975609 }), object('lipstick-black', { x: 0.508, y: 0.1297256097, width: 0.2213224932, height: 0.4342743902 })], tight: [{ x: 0.375, y: 0.4, width: 0.15, height: 0.3 }, { x: 0.53, y: 0.26, width: 0.15, height: 0.29 }] },
  ]
  for (const { objects, tight } of cases) {
    const raw = review(objects, measurements(objects, tight), tight)
    const { sourceMeasurements: _evidence, ...old } = raw
    const historical = wallpaperStoredSourceReviewV4Schema.parse(applyWallpaperSourceReview(old, false, settings, layout(objects)))
    assert.ok(historical.layoutChecks.some(check => check.startsWith('subject-too-small:')), objects[0]?.name)
    const current = applied(raw, objects)
    assert.equal(current.practicalReview?.sourceMeasurementStatus, 'calibrated')
    assert.deepEqual(current.layoutChecks, [], objects[0]?.name)
    assert.equal(wallpaperVerdict(current), 'pass')
  }
})

test('unknown or unavailable original mapping holds comparisons while preserving actual top and automobile failures', () => {
  const objects = [object('bottle', { x: 0.3, y: 0.3, width: 0.35, height: 0.45 })], tight = [{ x: 0.4, y: 0.4, width: 0.15, height: 0.25 }]
  const raw = review(objects, { sourceImageVersionId: 'source', measurements: [{ entityId: 'bottle', result: 'unknown', reason: 'The visible edge cannot be separated from the reflection.' }] }, tight)
  const held = applied(raw, objects)
  assert.equal(held.practicalReview?.sourceMeasurementStatus, 'unknown')
  assert.equal(held.checks.protection.result, 'unknown')
  assert.equal(wallpaperVerdict(held), 'needs-review')
  assert.ok(held.practicalReview?.uncertainties.some(reason => reason.includes('reflection')))
  const known = review(objects, measurements(objects, tight), tight)
  const legacyWithoutContext = wallpaperStoredSourceReviewV4Schema.parse(applyWallpaperSourceReview(known, false, settings, layout(objects)))
  assert.equal(legacyWithoutContext.practicalReview?.sourceMeasurementStatus, undefined)
  assert.deepEqual(legacyWithoutContext.practicalReview?.sourceMeasurements, known.sourceMeasurements)
  assert.ok(legacyWithoutContext.layoutChecks.includes('subject-too-small:bottle'))
  const mismatchedSource = wallpaperStoredSourceReviewV4Schema.parse(applyWallpaperSourceReview(known, false, settings, layout(objects), undefined, { ...context(objects), sourceImageVersionId: 'different-source' }))
  assert.equal(mismatchedSource.practicalReview?.sourceMeasurementStatus, 'unknown')
  assert.equal(wallpaperVerdict(mismatchedSource), 'needs-review')
  const top = structuredClone(known)
  at(top.actualLayout.regions, 0).rect.y = 0.25
  const topFailure = applied(top, objects)
  assert.equal(wallpaperVerdict(topFailure), 'reject')
  assert.ok(topFailure.layoutChecks.some(check => check.startsWith('safe-top-overlap:') || check.startsWith('subject-overflow:')))
  at(objects, 0).safetyClass = 'automobile'
  const car = review(objects, measurements(objects, tight), tight)
  at(car.actualLayout.regions, 0).rect.x = 0.13
  const carFailure = applied(car, objects)
  assert.equal(wallpaperVerdict(carFailure), 'reject')
  assert.ok(carFailure.layoutChecks.includes('automobile-outside:bottle'))
})

test('calibration still rejects genuine output shrinkage, deformation, movement and appearance redraw', () => {
  const objects = [object('bottle', { x: 0.3, y: 0.3, width: 0.35, height: 0.45 })], tight = [{ x: 0.4, y: 0.4, width: 0.15, height: 0.25 }]
  const baseline = review(objects, measurements(objects, tight), tight)
  const shrink = structuredClone(baseline)
  at(shrink.actualLayout.regions, 0).rect.height *= 0.6
  assert.ok(applied(shrink, objects).layoutChecks.includes('subject-too-small:bottle'))
  const distorted = structuredClone(baseline)
  at(distorted.actualLayout.regions, 0).rect.width *= 0.25
  assert.ok(applied(distorted, objects).layoutChecks.includes('subject-aspect-changed:bottle'))
  const moved = structuredClone(baseline)
  at(moved.actualLayout.regions, 0).rect.x += 0.15
  assert.ok(applied(moved, objects).layoutChecks.some(check => check.startsWith('subject-center-drift:')))
  const redrawn = structuredClone(baseline)
  at(redrawn.sourcePreservation, 0).appearance = { result: 'violated', reason: 'The original face was visibly redrawn.' }
  assert.equal(wallpaperVerdict(applied(redrawn, objects)), 'reject')
})

test('resized-frame and local merges retain calibrated source comparisons and the original evidence', () => {
  const objects = [object('globe', { x: 0.176, y: 0.29, width: 0.6528130081, height: 0.4579283536 })], tight = [{ x: 0.185, y: 0.29, width: 0.615, height: 0.36 }]
  const frozen = layout(objects), original = applied(review(objects, measurements(objects, tight), tight), objects, frozen)
  const native = { ...original, actualLayout: { ...original.actualLayout, imageVersionId: 'native' } }
  const stable = applyWallpaperStableFrameReview(original, native, settings, frozen, context(objects))
  assert.deepEqual(stable.layoutChecks, [])
  assert.equal(stable.practicalReview?.sourceMeasurementStatus, 'calibrated')
  assert.deepEqual(stable.practicalReview?.sourceMeasurements, original.practicalReview?.sourceMeasurements)
  const critical = applyWallpaperCriticalDetail(original, original, settings, 'detail', frozen, context(objects))
  assert.deepEqual(critical.layoutChecks, [])
  assert.equal(critical.practicalReview?.sourceMeasurementStatus, 'calibrated')
  const boundary = applyWallpaperBoundaryDetail({ ...original, checks: { ...original.checks, protection: { result: 'unknown', reason: 'Recheck boundary.' } } }, original, 'boundary', undefined, context(objects))
  assert.deepEqual(boundary.practicalReview, original.practicalReview)
  const local = applyWallpaperBoundaryDetail(original, original, 'local', { settings, sourceLayout: frozen, expected: [{ regionIndex: 0, entityId: 'globe', name: 'globe', role: 'subject', edge: 'right', rect: at(original.actualLayout.regions, 0).rect }], evidence: [], extentOnly: true }, context(objects))
  assert.deepEqual(local.layoutChecks, [])
  assert.equal(local.practicalReview?.sourceMeasurementStatus, 'calibrated')
  assert.deepEqual(local.practicalReview?.sourceMeasurements, original.practicalReview?.sourceMeasurements)
  assert.equal(wallpaperVerdict(local), 'needs-review', 'A source comparison cannot stand in for the missing actual edge crop')
  const originalPractical = original.practicalReview
  assert.ok(originalPractical)
  const { sourceMeasurements: _sourceMeasurements, sourceMeasurementStatus: _status, ...localPractical } = originalPractical
  const partialLocal = applyWallpaperBoundaryDetail(original, { ...original, practicalReview: localPractical }, 'local-without-new-source', { settings, sourceLayout: frozen, expected: [{ regionIndex: 0, entityId: 'globe', name: 'globe', role: 'subject', edge: 'right', rect: at(original.actualLayout.regions, 0).rect }], evidence: [], extentOnly: true }, context(objects))
  assert.equal(partialLocal.practicalReview?.sourceMeasurementStatus, 'calibrated')
  assert.deepEqual(partialLocal.practicalReview?.sourceMeasurements, originalPractical.sourceMeasurements)
  const mismatchedMapping = applyWallpaperStableFrameReview(original, native, settings, frozen, { ...context(objects), sourceImageVersionId: 'different-source' })
  assert.equal(mismatchedMapping.practicalReview?.sourceMeasurementStatus, 'unknown')
  assert.equal(wallpaperVerdict(mismatchedMapping), 'needs-review')
})

test('scene and abstract reviews with no protected identities require no fictitious measurement', () => {
  for (const mode of ['scene', 'abstract'] as const) {
    const raw: Extract<WallpaperPracticalReview, { protocol: 'practical-v2' }> = { reviewVersion: 'wallpaper-review-source-v4', protocol: 'practical-v2', sourceImageVersionId: 'source', outputImageVersionId: 'output', mode, subject: 'A continuous background composition.', actualLayout: { regions: [] }, defects: [], uncertainties: [], sourcePreservation: [], sourceStyle: preserved, sourceMeasurements: { sourceImageVersionId: 'source', measurements: [] } }
    assert.equal(wallpaperPracticalReviewOutputSchema('source', 'output', [], mode, true, false, false, true).safeParse(raw).success, true)
    assert.equal(wallpaperPracticalReviewOutputSchema('source', 'output', undefined, mode, true, false, false, true).safeParse(raw).success, true)
    const current = wallpaperStoredSourceReviewV4Schema.parse(applyWallpaperSourceReview(raw, false, settings, undefined, undefined, context([])))
    assert.equal(current.practicalReview?.sourceMeasurementStatus, 'calibrated')
    assert.equal(wallpaperVerdict(current), 'pass')
  }
})

test('clean practical-v2 reviews downgrade non-blocking background commentary in uncertainties to warnings while keeping genuine uncertainties blocking', () => {
  const objects = [object('fox', { x: 0.18, y: 0.35, width: 0.64, height: 0.42 })]
  const tight = [{ x: 0.2, y: 0.36, width: 0.6, height: 0.4 }]
  const baseline = review(objects, measurements(objects, tight), tight)
  const note = '成品顶部约 y<0.13 区域为原图之外的淡绿晕染延伸，与原图细节衔接处未见硬边，但延伸纹理与原始笔触密度略有差异'
  const advisory = applied({ ...baseline, uncertainties: [note] }, objects)
  assert.equal(wallpaperVerdict(advisory), 'pass')
  assert.equal(advisory.checks.subject.result, 'satisfied')
  assert.deepEqual(advisory.practicalReview?.uncertainties, [])
  assert.ok(advisory.layoutWarnings.includes(note))
  assert.ok(advisory.practicalReview?.warnings.includes(note))

  for (const blockingNote of ['无法确认主体爪部边缘是否被背景遮挡', 'Unable to confirm whether the paw edge is obscured.']) {
    const held = applied({ ...baseline, uncertainties: [blockingNote] }, objects)
    assert.equal(wallpaperVerdict(held), 'needs-review')
    assert.equal(held.checks.subject.result, 'unknown')
    assert.ok(held.practicalReview?.uncertainties.includes(blockingNote))
  }
})

test('minor projected edge bleed on scaled placements clamps into canvas bounds instead of failing calibration', () => {
  const fox = [object('fox', { x: 0.01, y: 0.25, width: 0.98, height: 0.5 })]
  // Placement scales source slightly wider than canvas so x=0.005 projects slightly below 0 (-0.014) and x+w slightly above 1 (+1.014).
  const oversizedPlacement = { left: -35, top: 820, scale: 1.04 }
  const data = measurements(fox, [{ x: 0.005, y: 0.28, width: 0.99, height: 0.44 }])
  const frozen = layout(fox)
  const clamped = wallpaperMeasuredSourceLayout(frozen, data, { width: 1845, height: 1845 }, oversizedPlacement, settings, fox)
  assert.ok(clamped, '<= 2.5% projected edge bleed should clamp cleanly into [0, 1]')
  assert.equal(clamped.expectedSubjects?.[0]?.rect.x, 0)
  assert.equal(clamped.expectedSubjects?.[0]?.rect.width, 1)
  // Large out-of-frame bleed (> 2.5%) still rejects calibration and returns the unchanged frozen layout.
  const farOutPlacement = { left: -200, top: 820, scale: 1.25 }
  const rejected = wallpaperMeasuredSourceLayout(frozen, data, { width: 1845, height: 1845 }, farOutPlacement, settings, fox)
  assert.equal(rejected, frozen)
})

test('clean practical-v2 reviews soften tiny safe-top-overlap within topBuffer jitter tolerance while keeping larger overlaps blocking', () => {
  const categorySettings = wallpaperSettingsSchema.parse({
    compositionPolicy: { version: 'category-aware-v2' },
    processing: { layoutInsetPixels: 24, reviewStages: 'final-only-v1', acceptance: { version: 'practical-v2' }, sourcePreservation: false },
    repairPolicy: {},
    sourceIntentPolicy: { version: 'source-intent-v2', alignment: 'subject-fill-v1', wholeSubjectSafety: 'extrema-v3', fill: { relativeLayout: {} } },
  })
  // Place planned top right at safe.top (1032px -> (1032 - 650) / 2296 ≈ 0.1664) so a 9px upward jitter stays within center-drift limits.
  const objects = [object('mother', { x: 0.1, y: 0.167, width: 0.4, height: 0.5 })]
  const tight = [{ x: 0.1, y: 0.167, width: 0.4, height: 0.5 }]
  const frozen = layout(objects)
  const raw = review(objects, measurements(objects, tight), tight)
  // 9px above safe.top (1032px on 3280px canvas) stays inside topBuffer (32px) and <= 24px jitter tolerance.
  const slightTop = structuredClone(raw)
  at(slightTop.actualLayout.regions, 0).rect.y = (categorySettings.safe.top - 9) / categorySettings.height
  const softened = wallpaperStoredSourceReviewV4Schema.parse(applyWallpaperSourceReview(slightTop, false, categorySettings, frozen, undefined, context(objects)))
  assert.equal(wallpaperVerdict(softened), 'pass')
  assert.deepEqual(softened.layoutChecks, [])
  assert.ok(softened.layoutWarnings.includes('safe-top-overlap:mother'))
  // Larger overlap (40px above safe.top, exceeding both 24px tolerance and topBuffer) still blocks.
  const deepTop = structuredClone(raw)
  at(deepTop.actualLayout.regions, 0).rect.y = (categorySettings.safe.top - 40) / categorySettings.height
  const blocked = wallpaperStoredSourceReviewV4Schema.parse(applyWallpaperSourceReview(deepTop, false, categorySettings, frozen, undefined, context(objects)))
  assert.equal(wallpaperVerdict(blocked), 'reject')
  assert.ok(blocked.layoutChecks.includes('safe-top-overlap:mother'))
  // When visual review reports a major non-layout defect, even a 9px top overlap stays blocking.
  const dirtyTop = structuredClone(slightTop)
  at(dirtyTop.sourcePreservation, 0).appearance = { result: 'violated', reason: 'Face became distorted.' }
  const rejectedDirty = wallpaperStoredSourceReviewV4Schema.parse(applyWallpaperSourceReview(dirtyTop, false, categorySettings, frozen, undefined, context(objects)))
  assert.equal(wallpaperVerdict(rejectedDirty), 'reject')
  assert.ok(rejectedDirty.layoutChecks.includes('safe-top-overlap:mother'))
})

test('reusable calibrated source measurements lock baseline across retries and high-fidelity alignment softens action-part box jitter', () => {
  const objects = [object('mother', { x: 0.18, y: 0.25, width: 0.5, height: 0.5 }), object('hand', { x: 0.45, y: 0.45, width: 0.1, height: 0.09 }, 'critical-part')]
  const tight = [{ x: 0.18, y: 0.25, width: 0.5, height: 0.5 }, { x: 0.45, y: 0.45, width: 0.1, height: 0.09 }]
  const calibratedEvidence = measurements(objects, tight)
  const reused = wallpaperReusableCalibratedSourceMeasurements(
    [{ status: 'unknown', measurements: calibratedEvidence }, { status: 'calibrated', measurements: calibratedEvidence }],
    'source',
    { width: settings.width, height: settings.height },
    objects,
  )
  assert.ok(reused)
  assert.deepEqual(reused.measurements.map(row => row.result === 'measured' ? row.rect : undefined), tight)
  assert.equal(wallpaperReusableCalibratedSourceMeasurements([{ status: 'unknown', measurements: calibratedEvidence }], 'source', { width: settings.width, height: settings.height }, objects), undefined)
  assert.equal(wallpaperReusableCalibratedSourceMeasurements([{ status: 'calibrated', measurements: calibratedEvidence }], 'other-source', { width: settings.width, height: settings.height }, objects), undefined)

  // Action-part box jitter (ratio ~0.60, below 0.65 hard cutoff) is softened when visual review + preservation pass and protected correlation >= 0.95.
  const frozen = layout(objects)
  const jittered = review(objects, calibratedEvidence, tight)
  at(jittered.actualLayout.regions, 1).rect.width *= 0.6
  at(jittered.actualLayout.regions, 1).rect.height *= 0.6
  const withoutHighCorrelation = wallpaperStoredSourceReviewV4Schema.parse(applyWallpaperSourceReview(jittered, false, settings, frozen, undefined, { ...context(objects), protectedSourceCorrelation: 0.85 }))
  assert.ok(withoutHighCorrelation.layoutChecks.includes('action-part-too-small:hand'))
  const withHighCorrelation = wallpaperStoredSourceReviewV4Schema.parse(applyWallpaperSourceReview(jittered, false, settings, frozen, undefined, { ...context(objects), protectedSourceCorrelation: 0.989 }))
  assert.equal(wallpaperVerdict(withHighCorrelation), 'pass')
  assert.deepEqual(withHighCorrelation.layoutChecks, [])
  assert.ok(withHighCorrelation.layoutWarnings.includes('action-part-too-small:hand'))
  // Genuine extreme shrinkage (< 0.45) still blocks even with high correlation.
  const vanished = structuredClone(jittered)
  at(vanished.actualLayout.regions, 1).rect.width *= 0.5
  at(vanished.actualLayout.regions, 1).rect.height *= 0.5
  const blockedVanished = wallpaperStoredSourceReviewV4Schema.parse(applyWallpaperSourceReview(vanished, false, settings, frozen, undefined, { ...context(objects), protectedSourceCorrelation: 0.989 }))
  assert.ok(blockedVanished.layoutChecks.includes('action-part-too-small:hand'))
})

test('sourcing review prompt flags top-cropped and heavily side-severed close-up portraits as unsuitable for lock-screen framing', () => {
  assert.match(sourcingPrompts['sourcing-review'], /top edge of the frame.*top-cropped close-up.*lock-screen clock area/i)
  assert.match(sourcingPrompts['sourcing-review'], /both shoulders and upper torso heavily severed.*narrow outer shoulder or sleeve edges/i)
  const permitted = { decision: 'pass' as const, evidence: 'Visible clothing complies.' }
  assert.equal(sourcingStatus({
    policy: { R1: permitted, R2: permitted, R3: permitted, R4: permitted, R5: permitted },
    style: permitted,
    adaptation: { potential: 'unsuitable', hint: '右侧男子头顶直接被原图上边缘裁切，既无法补造头顶也无法避开时钟区。' },
  }), 'style-rejected')
})

test('occlusion-shortened group portrait boxes do not amplify intact horizontal spacing into false relative-position rejections', () => {
  const expansionSettings = wallpaperSettingsSchema.parse({
    compositionPolicy: { version: 'category-aware-v2' },
    processing: {
      layoutInsetPixels: 24, reviewStages: 'final-only-v1', sourcePreservation: false,
      acceptance: { version: 'practical-v2', expansionReview: { version: 'expansion-first-v2', minimumPlannedScaleRatio: 0.8, centerDriftMultiplier: 1.5 } },
    },
    repairPolicy: {},
    sourceIntentPolicy: { version: 'source-intent-v2', alignment: 'subject-fill-v1', wholeSubjectSafety: 'extrema-v3', fill: { relativeLayout: {} } },
  })
  const objects = [
    object('daughter', { x: 0.1, y: 0.36, width: 0.18, height: 0.32 }),
    object('son', { x: 0.68, y: 0.34, width: 0.24, height: 0.34 }),
  ]
  const tight = [{ x: 0.1, y: 0.36, width: 0.18, height: 0.32 }, { x: 0.68, y: 0.34, width: 0.24, height: 0.34 }]
  const frozen = layout(objects)
  const raw = review(objects, measurements(objects, tight), tight)
  // Simulate grass occlusion shortening both seated heights by ~16% while horizontal centers remain intact.
  const occluded = structuredClone(raw)
  at(occluded.actualLayout.regions, 0).rect.height *= 0.84
  at(occluded.actualLayout.regions, 1).rect.height *= 0.84
  at(occluded.actualLayout.regions, 1).rect.x += 0.02
  const checked = wallpaperStoredSourceReviewV4Schema.parse(applyWallpaperSourceReview(occluded, false, expansionSettings, frozen, undefined, { ...context(objects), protectedSourceCorrelation: 0.988 }))
  assert.equal(wallpaperVerdict(checked), 'pass')
  assert.deepEqual(checked.layoutChecks, [])
  // Genuine relative horizontal separation (e.g. moving one person far sideways without high fidelity) still rejects.
  const shifted = structuredClone(raw)
  at(shifted.actualLayout.regions, 1).rect.x = Math.min(0.85, at(shifted.actualLayout.regions, 1).rect.x + 0.16)
  const rejected = wallpaperStoredSourceReviewV4Schema.parse(applyWallpaperSourceReview(shifted, false, expansionSettings, frozen, undefined, { ...context(objects), protectedSourceCorrelation: 0.8 }))
  assert.ok(rejected.layoutChecks.some(check => check.startsWith('subject-relative-position:')))
})
