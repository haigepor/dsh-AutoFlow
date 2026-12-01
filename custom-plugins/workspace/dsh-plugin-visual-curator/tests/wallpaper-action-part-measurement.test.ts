/** Recorded image-8 geometry and controlled local observations exercise calibration without live requests. */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { z } from 'zod'
import { assertObjectJsonSchema } from '@deepseek-ai/dsh-tools'
import { wallpaperPlanSchema, wallpaperSettingsSchema, wallpaperStoredSourceReviewV4Schema, wallpaperVerdict } from '../src/shared/wallpaper.ts'
import { wallpaperGeometry, type WallpaperSourceLayout } from '../src/shared/wallpaper-geometry.ts'
import type { VisionInput } from '../src/media/index.ts'
import type { WallpaperPracticalReview } from '../src/shared/wallpaper-practical.ts'
import { applyWallpaperSourceReview } from '../src/host/wallpaper-review.ts'
import { wallpaperInspectionToolSchema } from '../src/host/wallpaper-inspection-tool-schema.ts'
import { wallpaperActionPartMeasurementTargets, wallpaperActionPartMeasurementSchema, wallpaperActionPartMeasurementInstruction, applyWallpaperActionPartMeasurements } from '../src/host/wallpaper-action-part-measurement.ts'

const pixelRect = z.object({ x: z.number(), y: z.number(), width: z.number(), height: z.number() })
const fixture = z.object({ settings: wallpaperSettingsSchema, source: z.object({ imageVersionId: z.string(), width: z.number(), height: z.number() }), attempts: z.array(z.object({ revision: z.number(), plan: wallpaperPlanSchema, review: wallpaperStoredSourceReviewV4Schema })), calibratedScope: z.object({ sourcePixels: pixelRect, outputPixels: pixelRect }) }).parse(JSON.parse(readFileSync(new URL('./fixtures/wallpaper-image8-paired-measurement.json', import.meta.url), 'utf8')))
const attempt = fixture.attempts[1]
assert.ok(attempt)
const { plan, review } = attempt, { settings, source } = fixture
assert.ok(settings.sourceIntentPolicy?.alignment === 'subject-fill-v1')
const geometry = wallpaperGeometry(source, plan, settings, settings.sourceIntentPolicy)
const requiredEntity = (region: typeof geometry.regions[number]) => { assert.ok(region.entityId); return region.entityId }
const normalized = (region: typeof geometry.regions[number]) => ({ x: region.left / settings.width, y: region.top / settings.height, width: region.width / settings.width, height: region.height / settings.height })
const layout: WallpaperSourceLayout = { ...settings.sourceIntentPolicy, reviewWholeSubjects: true, expectedSubjects: geometry.regions.filter(r => r.role === 'subject').map(r => ({ entityId: requiredEntity(r), rect: normalized(r) })), expectedActionParts: geometry.regions.filter(r => r.role === 'critical').map(r => ({ entityId: requiredEntity(r), name: r.name, rect: normalized(r) })) }
assert.ok(review.practicalReview?.sourceMeasurements && review.practicalReview.sourcePreservation && review.practicalReview.sourceStyle)
const original: Extract<WallpaperPracticalReview, { protocol: 'practical-v2' }> = { reviewVersion: 'wallpaper-review-source-v4', protocol: 'practical-v2', sourceImageVersionId: source.imageVersionId, outputImageVersionId: review.actualLayout.imageVersionId, mode: review.subjectIntegrity.mode, subject: review.subject, actualLayout: { regions: review.actualLayout.regions.filter(region => region.role !== 'anchor').map(region => { assert.ok(region.entityId); assert.ok(region.role === 'subject' || region.role === 'critical'); return { ...region, entityId: region.entityId, role: region.role } }) }, defects: [], uncertainties: [], sourcePreservation: review.practicalReview.sourcePreservation, sourceStyle: review.practicalReview.sourceStyle, sourceMeasurements: review.practicalReview.sourceMeasurements }
const context = { sourceImageVersionId: source.imageVersionId, sourceGeometry: source, placement: plan.placement, objectRoles: plan.objectRoles }
const targets = wallpaperActionPartMeasurementTargets(plan, review, source, settings)
assert.ok(targets?.length === 1)
const target = targets[0]
assert.ok(target)
const input: VisionInput = { requestId: 'offline-pair:layout-confirm', taskBrief: 'Calibrate the same hand and directly held phone.', rules: [], images: ['source-crop', 'output-crop'].map(imageVersionId => ({ imageVersionId, digest: 'fixture', mime: 'image/png', bytes: new Uint8Array(), role: 'detail-only' })), usage: { imageRepresentations: [{ imageVersionId: 'source-crop', sourceImageVersionId: source.imageVersionId, sourceRect: target.sourceRect }, { imageVersionId: 'output-crop', sourceImageVersionId: review.actualLayout.imageVersionId, sourceRect: target.outputRect }] } }
const bound = wallpaperActionPartMeasurementSchema(input, targets, source.imageVersionId, review.actualLayout.imageVersionId)
const local = (pixels: z.infer<typeof pixelRect>, frame: { width: number; height: number }, crop: z.infer<typeof pixelRect>) => ({ x: (pixels.x / frame.width - crop.x) / crop.width, y: (pixels.y / frame.height - crop.y) / crop.height, width: pixels.width / frame.width / crop.width, height: pixels.height / frame.height / crop.height })
const row = { entityId: target.entityId, result: 'measured' as const, source: { cropImageVersionId: 'source-crop', rect: local(fixture.calibratedScope.sourcePixels, source, target.sourceRect), complete: true as const, unrelatedExcluded: true as const }, output: { cropImageVersionId: 'output-crop', rect: local(fixture.calibratedScope.outputPixels, settings, target.outputRect), complete: true as const, unrelatedExcluded: true as const }, reason: 'Both frames measure the wrist crease, fingers and directly held phone, excluding the head and forearm.' }
const response = () => bound.schema.parse({ version: 'paired-action-parts-v1', measurements: [row] })
const apply = (evidence: ReturnType<typeof response>) => applyWallpaperActionPartMeasurements(original, evidence, bound.pairs, settings, layout, context, true, input.requestId)

test('recorded image 8 reaches paired calibration with the original size thresholds and scope', () => {
  assert.equal(wallpaperVerdict(review), 'reject')
  assert.deepEqual(review.layoutChecks, ['action-part-too-small:举至耳侧握手机的手'])
  assert.ok(settings.sourceIntentPolicy?.alignment === 'subject-fill-v1')
  assert.equal(settings.sourceIntentPolicy.fill.relativeLayout?.minimumRelativeScaleRatio, 0.8)
  assert.equal(target.name, '举至耳侧握手机的手')
  assert.ok(target.preserve.some(value => value.includes('手腕')))
  assert.ok(wallpaperActionPartMeasurementInstruction.includes('手机'))
  assert.ok(wallpaperActionPartMeasurementInstruction.includes('腕横纹'))
  assertObjectJsonSchema(wallpaperInspectionToolSchema(bound.schema))
})

test('matching-scope local evidence clears the false size failure without changing generation protection', () => {
  const frozen = JSON.stringify(plan)
  const result = apply(response())
  assert.ok(result)
  assert.equal(wallpaperVerdict(result), 'pass')
  assert.deepEqual(result.layoutChecks, [])
  assert.equal(JSON.stringify(plan), frozen)
  const hand = result.practicalReview?.sourceMeasurements?.measurements.find(r => r.entityId === target.entityId)
  assert.ok(hand?.result === 'measured')
  assert.ok(Math.abs(hand.rect.width * source.width - 95) < 0.001)
  assert.ok(Math.abs(hand.rect.height * source.height - 186) < 0.001)
  assert.equal(result.criticalDetail?.requestId, input.requestId)
})

test('a genuinely smaller paired hand remains rejected by the existing hard size check', () => {
  const evidence = response(), measured = evidence.measurements[0]
  assert.ok(measured?.result === 'measured')
  measured.output.rect.width *= 0.4; measured.output.rect.height *= 0.4
  const result = apply(evidence)
  assert.ok(result)
  assert.equal(wallpaperVerdict(result), 'reject')
  assert.ok(result.layoutChecks.includes('action-part-too-small:举至耳侧握手机的手'))
})

test('unknown or locally truncated parts remain unresolved instead of reusing a protection rectangle', () => {
  assert.equal(apply(bound.schema.parse({ version: 'paired-action-parts-v1', measurements: [{ entityId: target.entityId, result: 'unknown', reason: 'The phone tip is not visible in this crop.' }] })), undefined)
  const clipped = response(), measured = clipped.measurements[0]
  assert.ok(measured?.result === 'measured'); measured.output.rect.x = 0
  assert.equal(apply(clipped), undefined)
})

test('the wire rejects swapped images, duplicate rows and a false completeness receipt', () => {
  assert.equal(bound.schema.safeParse({ version: 'paired-action-parts-v1', measurements: [{ ...row, source: { ...row.source, cropImageVersionId: 'output-crop' } }] }).success, false)
  assert.equal(bound.schema.safeParse({ version: 'paired-action-parts-v1', measurements: [row, row] }).success, false)
  assert.equal(bound.schema.safeParse({ version: 'paired-action-parts-v1', measurements: [{ ...row, output: { ...row.output, complete: false } }] }).success, false)
})

test('other independent failures are not converted to a geometry-only correction', () => {
  assert.equal(wallpaperActionPartMeasurementTargets(plan, { ...review, checks: { ...review.checks, style: { result: 'violated', reason: 'Changed visual style.' } } }, source, settings), undefined)
  assert.equal(wallpaperActionPartMeasurementTargets(plan, { ...review, layoutChecks: ['critical-outside:hand'] }, source, settings), undefined)
})
