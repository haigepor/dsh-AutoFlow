/** Confirmed supporting frame cuts may be completed internally without unlocking healthy focal subjects. */
import assert from 'node:assert/strict'
import test from 'node:test'
import sharp from 'sharp'
import { wallpaperSourceContinuationTargets, wallpaperSourceExtensionEdges } from '../src/shared/wallpaper-geometry.ts'
import { resolveWallpaperProcessing, wallpaperProcessingSchema } from '../src/shared/wallpaper-policy.ts'
import { wallpaperPlanSchema, wallpaperSettingsSchema } from '../src/shared/wallpaper.ts'
import { wallpaperRepairMask } from '../src/media/wallpaper-repair.ts'

const source = { width: 100, height: 100 }
function settings() {
  return wallpaperSettingsSchema.parse({ processing: resolveWallpaperProcessing({ supportingContinuation: 'interior-structure-v1' }), repairPolicy: { mode: 'repair-when-needed' },
    sourceFrameRepair: { enabled: true, marginPixels: 20 }, sourceIntentPolicy: { version: 'source-intent-v2', minimumSubjectScaleRatio: 0.9, alignment: 'subject-fill-v1' },
  })
}
function plan() {
  const primary = { entityId: 'lipstick', name: 'Healthy lipstick', role: 'primary', safetyClass: 'general', evidence: 'Complete visible primary product.',
    rect: { x: 0.2, y: 0.02, width: 0.25, height: 0.2 }, sourceEdges: [],
    sourceIntent: { framing: 'whole', visibility: 'visible', preserve: ['Keep the original healthy lipstick'], relationships: [] },
  }
  const critical = { entityId: 'lipstick-tip', name: 'Healthy lipstick tip', role: 'critical-part', safetyClass: 'general', evidence: 'Complete visible indispensable product structure.',
    rect: { x: 0.6, y: 0.02, width: 0.1, height: 0.1 }, sourceEdges: [],
    sourceIntent: { framing: 'whole', visibility: 'visible', preserve: ['Keep the original tip silhouette'], relationships: [] },
  }
  const bottle = { entityId: 'foundation-back', name: 'Background foundation bottle', role: 'supporting', safetyClass: 'general', evidence: 'The visible bottle cap is cut by the true source top edge.',
    rect: { x: 0.375, y: 0, width: 0.25, height: 0.3 }, sourceEdges: ['top'],
    sourceIntent: { framing: 'partial', visibility: 'frame-cropped', preserve: ['Continue the existing bottle material only where its cut enters the output'], relationships: ['Behind the focal products'] },
  }
  return wallpaperPlanSchema.parse({ version: 1, imageVersionId: 'source', mode: 'single', subject: 'Healthy lipstick with a supporting bottle', evidence: 'Independently scripted source framing.',
    priorities: [], anchors: [], truncations: [], uncertainties: [], objectRoles: [primary, critical, bottle],
    regions: [{ entityId: primary.entityId, name: primary.name, role: 'subject', rect: primary.rect }, { entityId: critical.entityId, name: critical.name, role: 'critical', rect: critical.rect }],
    placement: { scale: 2, left: 600, top: 1200 }, reason: 'Place the existing source before extending its background.',
  })
}

test('a confirmed supporting bottle cap inside the output becomes a continuation target without a role or layout change', () => {
  const policy = settings(), observed = plan()
  const targets = wallpaperSourceContinuationTargets(observed, policy, source, policy.sourceIntentPolicy)
  assert.deepEqual(targets.map(target => ({ entityId: target.entityId, edge: target.edge, disposition: target.disposition })), [
    { entityId: 'foundation-back', edge: 'top', disposition: 'interior' },
  ])
  assert.equal(observed.objectRoles?.find(object => object.entityId === 'foundation-back')?.role, 'supporting')
  assert.deepEqual(wallpaperSourceExtensionEdges(observed, policy, policy.sourceIntentPolicy), [], 'Supporting structure does not force additional safe-area layout room.')
  assert.deepEqual(observed.placement, { scale: 2, left: 600, top: 1200 })
})

test('final-frame cuts, normal occlusions and uncertain supporting boundaries never gain interior completion permission', () => {
  const policy = settings(), observed = plan()
  for (const top of [0, -50]) {
    const outside = wallpaperPlanSchema.parse({ ...observed, placement: { ...observed.placement, top } })
    assert.deepEqual(wallpaperSourceContinuationTargets(outside, policy, source, policy.sourceIntentPolicy).map(target => target.disposition), ['final-frame-crop'])
  }
  for (const visibility of ['occluded', 'uncertain', 'visible']) {
    const hidden = wallpaperPlanSchema.parse({ ...observed, objectRoles: observed.objectRoles?.map(object => object.entityId === 'foundation-back'
      ? { ...object, sourceIntent: { ...object.sourceIntent, visibility } } : object) })
    assert.deepEqual(wallpaperSourceContinuationTargets(hidden, policy, source, policy.sourceIntentPolicy), [])
  }
  const unknown = wallpaperPlanSchema.parse({ ...observed, objectRoles: observed.objectRoles?.map(object => object.entityId === 'foundation-back'
    ? { ...object, sourceIntent: { ...object.sourceIntent, framing: 'uncertain' } } : object) })
  assert.deepEqual(wallpaperSourceContinuationTargets(unknown, policy, source, policy.sourceIntentPolicy), [])
  const noCut = wallpaperPlanSchema.parse({ ...observed, objectRoles: observed.objectRoles?.map(object => object.entityId === 'foundation-back' ? { ...object, sourceEdges: [] } : object) })
  assert.deepEqual(wallpaperSourceContinuationTargets(noCut, policy, source, policy.sourceIntentPolicy), [])
})

test('a supporting completion strip opens only adjacent cap pixels and preserves every healthy primary and critical mask pixel', async () => {
  const policy = settings(), observed = plan()
  const mask = await sharp({ create: { width: policy.width, height: policy.height, channels: 4, background: '#ffffff' } }).png().toBuffer()
  const alpha = await sharp(await wallpaperRepairMask(mask, observed, policy, [], source)).extractChannel('alpha').raw().toBuffer()
  assert.equal(alpha[1210 * policy.width + 700], 0)
  assert.equal(alpha[1230 * policy.width + 700], 255)
  for (const region of [{ left: 640, top: 1204, right: 690, bottom: 1244 }, { left: 720, top: 1204, right: 740, bottom: 1224 }]) {
    for (let y = region.top; y < region.bottom; y++) for (let x = region.left; x < region.right; x++) {
      assert.equal(alpha[y * policy.width + x], 255, `Healthy protected pixel ${x},${y} must not be opened by the supporting strip.`)
    }
  }
  for (const [index, value] of alpha.entries()) if (value === 0) {
    const x = index % policy.width, y = Math.floor(index / policy.width)
    assert.ok(x >= 655 && x < 745 && y >= 1200 && y < 1220, `Unexpected edit permission at ${x},${y}.`)
  }
  const preserve = wallpaperSettingsSchema.parse({ ...policy, repairPolicy: { mode: 'preserve' } })
  assert.deepEqual(wallpaperSourceContinuationTargets(observed, preserve, source, preserve.sourceIntentPolicy), [])
  assert.equal(await wallpaperRepairMask(mask, observed, preserve, [], source), mask)
  const outside = wallpaperPlanSchema.parse({ ...observed, placement: { ...observed.placement, top: 0 } })
  assert.equal(await wallpaperRepairMask(mask, outside, policy, [], source), mask)
})

test('current continuation defaults do not upgrade frozen V1 policies or change existing primary damage authorization', () => {
  const policy = settings(), observed = plan()
  assert.equal(policy.processing?.supportingContinuation, 'interior-structure-v1')
  assert.equal(resolveWallpaperProcessing().supportingContinuation, 'interior-structure-v2')
  assert.equal(policy.processing?.sourceSelectionReasoningEffort, 'low')
  const frozen = wallpaperProcessingSchema.parse({})
  assert.equal(Object.hasOwn(frozen, 'supportingContinuation'), false)
  assert.equal(Object.hasOwn(frozen, 'sourceSelectionReasoningEffort'), false)
  const historical = wallpaperSettingsSchema.parse({ ...policy, processing: frozen })
  assert.deepEqual(wallpaperSourceContinuationTargets(observed, historical, source, historical.sourceIntentPolicy), [])
  const damagedPrimary = wallpaperPlanSchema.parse({ ...observed, objectRoles: observed.objectRoles?.map(object => object.role === 'primary'
    ? { ...object, rect: { ...object.rect, y: 0 }, sourceEdges: ['top'], sourceIntent: { ...object.sourceIntent, visibility: 'damaged' } } : object) })
  const oldPrimary = wallpaperSourceContinuationTargets(damagedPrimary, historical, source, historical.sourceIntentPolicy)
  assert.equal(oldPrimary.length, 1)
  assert.deepEqual(wallpaperSourceContinuationTargets(damagedPrimary, policy, source, policy.sourceIntentPolicy).find(target => target.entityId === 'lipstick'), oldPrimary[0])
})

test('natural supporting continuation in preserve mode opens only its adjacent strip and keeps every primary and critical pixel closed', async () => {
  const policy = wallpaperSettingsSchema.parse({ ...settings(), processing: resolveWallpaperProcessing(), repairPolicy: { mode: 'preserve' } })
  const observed = plan()
  const bottle = observed.objectRoles?.find(object => object.entityId === 'foundation-back')
  assert.ok(bottle?.sourceIntent)
  bottle.sourceIntent.framing = 'uncertain'
  assert.deepEqual(wallpaperSourceContinuationTargets(observed, policy, source, policy.sourceIntentPolicy).map(target => [target.entityId, target.edge, target.disposition]), [
    ['foundation-back', 'top', 'interior'],
  ])
  assert.deepEqual(wallpaperSourceExtensionEdges(observed, policy, policy.sourceIntentPolicy), [])
  const mask = await sharp({ create: { width: policy.width, height: policy.height, channels: 4, background: '#ffffff' } }).png().toBuffer()
  const alpha = await sharp(await wallpaperRepairMask(mask, observed, policy, [], source)).extractChannel('alpha').raw().toBuffer()
  assert.equal(alpha[1210 * policy.width + 700], 0)
  assert.equal(alpha[1230 * policy.width + 700], 255)
  const primaryPixels = [{ left: 640, top: 1204, right: 690, bottom: 1244 }, { left: 720, top: 1204, right: 740, bottom: 1224 }]
  for (const region of primaryPixels) for (let y = region.top; y < region.bottom; y++) for (let x = region.left; x < region.right; x++) {
    assert.equal(alpha[y * policy.width + x], 255, `Healthy protected pixel ${x},${y} stays closed in preserve mode.`)
  }
  for (const [index, value] of alpha.entries()) if (value === 0) {
    const x = index % policy.width, y = Math.floor(index / policy.width)
    assert.ok(x >= 655 && x < 745 && y >= 1200 && y < 1220, `Unexpected permission at ${x},${y}.`)
  }
  const damagedPrimary = wallpaperPlanSchema.parse({ ...observed, objectRoles: observed.objectRoles?.map(object => object.role === 'primary' || object.role === 'critical-part'
    ? { ...object, rect: { ...object.rect, y: 0 }, sourceEdges: ['top'], sourceIntent: { ...object.sourceIntent, visibility: 'damaged' } } : object) })
  assert.deepEqual(wallpaperSourceContinuationTargets(damagedPrimary, policy, source, policy.sourceIntentPolicy).map(target => target.entityId), ['foundation-back'])
  for (const visibility of ['uncertain', 'occluded', 'visible'] as const) {
    bottle.sourceIntent.visibility = visibility
    assert.deepEqual(wallpaperSourceContinuationTargets(observed, policy, source, policy.sourceIntentPolicy), [])
    assert.equal(await wallpaperRepairMask(mask, observed, policy, [], source), mask)
  }
  bottle.sourceIntent.visibility = 'frame-cropped'
  const approximateBox = wallpaperPlanSchema.parse({ ...observed, objectRoles: observed.objectRoles?.map(object => object.entityId === 'foundation-back'
    ? { ...object, rect: { ...object.rect, y: 0.05 } } : object) })
  assert.deepEqual(wallpaperSourceContinuationTargets(approximateBox, policy, source, policy.sourceIntentPolicy).map(target => [target.entityId, target.edge, target.disposition]), [['foundation-back', 'top', 'interior']])
  assert.deepEqual(await sharp(await wallpaperRepairMask(mask, approximateBox, policy, [], source)).extractChannel('alpha').raw().toBuffer(), alpha, 'Confirmed source contact retains the same bounded strip when its estimated box is slightly inset.')
  const outside = wallpaperPlanSchema.parse({ ...observed, placement: { ...observed.placement, top: 0 } })
  assert.deepEqual(wallpaperSourceContinuationTargets(outside, policy, source, policy.sourceIntentPolicy).map(target => target.disposition), ['final-frame-crop'])
  assert.equal(await wallpaperRepairMask(mask, outside, policy, [], source), mask)
  const disabled = wallpaperSettingsSchema.parse({ ...policy, sourceFrameRepair: { enabled: false } })
  assert.deepEqual(wallpaperSourceContinuationTargets(observed, disabled, source, disabled.sourceIntentPolicy), [])
  assert.equal(await wallpaperRepairMask(mask, observed, disabled, [], source), mask)
})
