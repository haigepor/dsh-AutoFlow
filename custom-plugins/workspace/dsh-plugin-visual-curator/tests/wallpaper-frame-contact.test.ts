/** Intentional portrait frame cuts require local endpoint evidence even after a clean overview. */
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { z } from 'zod'
import type { VisionInput } from '../src/media/vision.ts'
import { toJson } from '../src/host/runtime.ts'
import { applyWallpaperBoundaryDetail, wallpaperSafetyReviewRegions } from '../src/host/wallpaper-review.ts'
import { fitWallpaperPlacement, wallpaperGeometry, wallpaperSourceFrameContacts } from '../src/shared/wallpaper-geometry.ts'
import { wallpaperPlanSchema, wallpaperSettingsSchema, wallpaperStoredSourceReviewV4Schema, wallpaperVerdict } from '../src/shared/wallpaper.ts'

const saved = z.object({ source: z.object({ width: z.number(), height: z.number() }), settings: wallpaperSettingsSchema,
  plan: wallpaperPlanSchema, review: wallpaperStoredSourceReviewV4Schema,
  expected: z.object({ sourceEdges: z.array(z.string()), insetVerdict: z.string(), unresolvedVerdict: z.string(), contactVerdict: z.string() }),
}).parse(JSON.parse(await readFile(new URL('./fixtures/wallpaper-frame-contact.expected.json', import.meta.url), 'utf8')))

function frameLayout() {
  assert.ok(saved.settings.sourceIntentPolicy)
  const geometry = wallpaperGeometry(saved.source, saved.plan, saved.settings)
  const expectedSubjects = geometry.regions.filter(region => region.role === 'subject').map(region => {
    assert.ok(region.entityId)
    return { entityId: region.entityId, rect: { x: region.left / saved.settings.width, y: region.top / saved.settings.height,
      width: region.width / saved.settings.width, height: region.height / saved.settings.height } }
  })
  return { ...saved.settings.sourceIntentPolicy, expectedSubjects,
    expectedFrameContacts: wallpaperSourceFrameContacts(saved.plan, saved.settings.sourceIntentPolicy) }
}

test('a visible intentional half portrait keeps its original lower cut on the output frame', () => {
  const layout = frameLayout()
  assert.deepEqual(layout.expectedFrameContacts.map(contact => contact.edge), saved.expected.sourceEdges)
  const placement = fitWallpaperPlacement(saved.source, saved.plan, saved.settings, 'subject-first-v2', [], layout)
  const geometry = wallpaperGeometry(saved.source, { ...saved.plan, placement }, saved.settings, layout)
  assert.equal(geometry.top + geometry.height, saved.settings.height)
  assert.deepEqual(geometry.checks, [])
  for (const framing of ['whole', 'uncertain'] as const) {
    const plan = { ...saved.plan, objectRoles: saved.plan.objectRoles?.map(object => object.sourceIntent
      ? { ...object, sourceIntent: { ...object.sourceIntent, framing } } : object) }
    assert.deepEqual(wallpaperSourceFrameContacts(plan, layout), [])
  }
})

test('a clean overview still requests the original frame-contact endpoint in native pixels', () => {
  const layout = frameLayout()
  const targets = wallpaperSafetyReviewRegions(saved.review, saved.settings, false, [], false, layout, true)
  const target = targets.find(target => target.entityId === 'person-woman' && target.edge === 'bottom')
  assert.ok(target)
  assert.equal(target.outsideOnly, undefined)
  assert.ok(target.rect.y < 0.9)
  assert.equal(target.rect.y + target.rect.height, 1)
  assert.equal(targets.filter(row => row.regionIndex === target.regionIndex && row.edge === target.edge).length, 1)
  const zeroInset = wallpaperSettingsSchema.parse({ ...saved.settings, processing: { ...saved.settings.processing, layoutInsetPixels: 0 } })
  assert.ok(wallpaperSafetyReviewRegions(saved.review, zeroInset, false, [], false, layout, true)
    .some(row => row.entityId === target.entityId && row.edge === target.edge))
})

test('a local inset endpoint overrides a false full-frame pass and an unknown crop cannot pass', () => {
  const layout = frameLayout()
  assert.ok(saved.review.practicalReview?.sourceMeasurements)
  const sourceMeasurementContext = { sourceImageVersionId: saved.plan.imageVersionId, sourceGeometry: saved.source,
    placement: saved.plan.placement, objectRoles: saved.plan.objectRoles, verifiedSourceMeasurements: saved.review.practicalReview.sourceMeasurements }
  const target = wallpaperSafetyReviewRegions(saved.review, saved.settings, false, [], false, layout, true)
    .find(target => target.entityId === 'person-woman' && target.edge === 'bottom')
  assert.ok(target)
  const prepared: VisionInput = { requestId: 'frame-contact:safety-crops', taskBrief: 'Preserve the original half portrait.', rules: [],
    images: [{ imageVersionId: saved.review.actualLayout.imageVersionId, digest: 'output', mime: 'image/png', bytes: new Uint8Array(), role: 'actual-wallpaper' },
      { imageVersionId: 'local-lower-edge', digest: 'crop', mime: 'image/webp', bytes: new Uint8Array(), role: 'actual-wallpaper-detail-only' }],
    usage: toJson({ imageRepresentations: [{ imageVersionId: 'local-lower-edge', sourceImageVersionId: saved.review.actualLayout.imageVersionId, sourceRect: target.rect }] }),
  }
  const base = { cropImageVersionId: 'local-lower-edge', edge: 'bottom' as const }
  const measured = (bottom: number) => applyWallpaperBoundaryDetail(saved.review, saved.review, prepared.requestId,
    { settings: saved.settings, sourceLayout: layout, sourceMeasurementContext, expected: [target], prepared, extentOnly: true,
      evidence: [{ ...base, status: 'measured', point: { x: 0.5, y: (bottom - target.rect.y) / target.rect.height } }] })
  const inset = measured(0.9)
  assert.equal(wallpaperVerdict(inset), saved.expected.insetVerdict, JSON.stringify({ protection: inset.checks.protection, layoutChecks: inset.layoutChecks }))
  assert.ok(inset.layoutChecks.includes('source-frame-lost:bottom:高举双臂的卷发女性'))
  const unresolved = applyWallpaperBoundaryDetail(saved.review, saved.review, prepared.requestId,
    { settings: saved.settings, sourceLayout: layout, sourceMeasurementContext, expected: [target], prepared, extentOnly: true, evidence: [{ ...base, status: 'unknown' }] })
  assert.equal(wallpaperVerdict(unresolved), saved.expected.unresolvedVerdict)
  assert.equal(wallpaperVerdict(measured(1)), saved.expected.contactVerdict)
})
