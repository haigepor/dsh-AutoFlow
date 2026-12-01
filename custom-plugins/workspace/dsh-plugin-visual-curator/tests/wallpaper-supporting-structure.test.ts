/** Offline source-cut checks do not imply that a generated image passed visual acceptance. */
import assert from 'node:assert/strict'
import test from 'node:test'
import { wallpaperSupportingStructureHold } from '../src/host/wallpaper-supporting-structure.ts'
import { wallpaperSourceContinuationTargets } from '../src/shared/wallpaper-geometry.ts'
import { wallpaperSettingsSchema, type WallpaperObjectRole, type WallpaperPlan } from '../src/shared/wallpaper.ts'

const source = { width: 1845, height: 3280 }
const settings = wallpaperSettingsSchema.parse({
  width: 1845, height: 3280, processing: { supportingContinuation: 'interior-structure-v1' },
  repairPolicy: { mode: 'repair-when-needed' }, sourceFrameRepair: { enabled: true },
})
// These fields are from the retained failed v17 planning receipt, not a new model result.
const rearBottle: WallpaperObjectRole = {
  entityId: 'foundation-bottle-01', name: 'Rear foundation bottle', role: 'supporting', evidence: 'The bottle top meets the original frame.',
  rect: { x: 0.185, y: 0, width: 0.365, height: 0.29 }, sourceEdges: ['top'], safetyClass: 'general',
  sourceIntent: { framing: 'uncertain', visibility: 'frame-cropped', preserve: ['The visible shoulder and liquid.'], relationships: [] },
}
const confirmedIntent = { framing: 'partial', visibility: 'frame-cropped', preserve: ['The visible source structure.'], relationships: [] } satisfies NonNullable<WallpaperObjectRole['sourceIntent']>

function plan(object = rearBottle, placement: WallpaperPlan['placement'] = { scale: 0.8, left: 100, top: 400 }): Pick<WallpaperPlan, 'objectRoles' | 'placement'> {
  return { objectRoles: [object], placement }
}

test('a retained uncertain rear-bottle top inside the output holds without altering its evidence', () => {
  const draft = plan(), before = structuredClone(draft)
  assert.deepEqual(wallpaperSupportingStructureHold(draft, source, settings), [
    { entityId: rearBottle.entityId, name: rearBottle.name, edge: 'top', reason: 'source-evidence-unconfirmed' },
  ])
  assert.deepEqual(draft, before)
})

test('preserve authorization holds an interior cut even when its original partial framing is confirmed', () => {
  const draft = plan({ ...rearBottle, sourceIntent: confirmedIntent })
  const preserve = wallpaperSettingsSchema.parse({ ...settings, repairPolicy: { mode: 'preserve' } })
  assert.deepEqual(wallpaperSupportingStructureHold(draft, source, preserve), [
    { entityId: rearBottle.entityId, name: rearBottle.name, edge: 'top', reason: 'completion-not-authorized' },
  ])
  assert.equal(wallpaperSupportingStructureHold(draft, source, { ...settings, sourceFrameRepair: { enabled: false, marginPixels: 128 } })[0]?.reason, 'completion-not-authorized')
})

test('confirmed cropped framing can use existing authorized continuation without promoting the supporting role', () => {
  for (const framing of ['partial', 'whole'] as const) {
    const draft = plan({ ...rearBottle, sourceIntent: { ...confirmedIntent, framing } })
    assert.deepEqual(wallpaperSupportingStructureHold(draft, source, settings), [])
    assert.deepEqual(wallpaperSourceContinuationTargets({ version: 1, imageVersionId: 'offline-original', mode: 'group',
      subject: 'Two lipsticks', evidence: 'Retained source roles.', priorities: [], anchors: [], truncations: [], uncertainties: [], regions: [], reason: 'Offline source-contact classification.', ...draft }, settings, source), [
      { entityId: rearBottle.entityId, name: rearBottle.name, edge: 'top', disposition: 'interior', rect: rearBottle.rect },
    ])
    assert.equal(draft.objectRoles?.[0]?.role, 'supporting')
  }
})

test('a declared bottom cut at source y=.95 remains unconfirmed rather than receiving invented endpoint evidence', () => {
  const blush: WallpaperObjectRole = { ...rearBottle, entityId: 'blush-compact-01', name: 'Blush compact',
    rect: { x: 0, y: 0.69, width: 0.514, height: 0.26 }, sourceEdges: ['bottom'], sourceIntent: confirmedIntent }
  assert.deepEqual(wallpaperSupportingStructureHold(plan(blush), source, settings), [
    { entityId: blush.entityId, name: blush.name, edge: 'bottom', reason: 'source-evidence-unconfirmed' },
  ])
})

test('natural final-frame and outside-frame cuts do not require completion', () => {
  const cases: { edge: WallpaperObjectRole['sourceEdges'][number]; rect: WallpaperObjectRole['rect']; placement: WallpaperPlan['placement'] }[] = [
    { edge: 'top', rect: rearBottle.rect, placement: { scale: 0.8, left: 100, top: 0 } },
    { edge: 'top', rect: rearBottle.rect, placement: { scale: 0.8, left: 100, top: -1 } },
    { edge: 'bottom', rect: { x: 0.2, y: 0.8, width: 0.3, height: 0.2 }, placement: { scale: 0.8, left: 100, top: 656 } },
    { edge: 'bottom', rect: { x: 0.2, y: 0.8, width: 0.3, height: 0.2 }, placement: { scale: 0.8, left: 100, top: 657 } },
    { edge: 'left', rect: { x: 0, y: 0.2, width: 0.3, height: 0.2 }, placement: { scale: 0.8, left: 0, top: 100 } },
    { edge: 'left', rect: { x: 0, y: 0.2, width: 0.3, height: 0.2 }, placement: { scale: 0.8, left: -1, top: 100 } },
    { edge: 'right', rect: { x: 0.7, y: 0.2, width: 0.3, height: 0.2 }, placement: { scale: 0.8, left: 369, top: 100 } },
    { edge: 'right', rect: { x: 0.7, y: 0.2, width: 0.3, height: 0.2 }, placement: { scale: 0.8, left: 370, top: 100 } },
  ]
  for (const row of cases) assert.deepEqual(wallpaperSupportingStructureHold(plan({ ...rearBottle, sourceEdges: [row.edge], rect: row.rect }, row.placement), source, settings), [], row.edge)
})

test('an interior frame coordinate with the entire supporting contact off canvas is not visible', () => {
  assert.deepEqual(wallpaperSupportingStructureHold(plan(rearBottle, { scale: 0.8, left: 2000, top: 400 }), source, settings), [])
})

test('frame classification uses the same rounded source dimensions as production', () => {
  const brush: WallpaperObjectRole = { ...rearBottle, sourceEdges: ['right'], rect: { x: 0.545, y: 0.42, width: 0.455, height: 0.3 } }
  assert.deepEqual(wallpaperSupportingStructureHold(plan(brush, { scale: 0.5001, left: 922, top: 100 }), source, settings), [])
  assert.equal(wallpaperSupportingStructureHold(plan(brush, { scale: 0.5001, left: 921, top: 100 }), source, settings)[0]?.reason, 'source-evidence-unconfirmed')
})

test('normal occlusion and main objects are outside this supporting-cut hold', () => {
  assert.deepEqual(wallpaperSupportingStructureHold(plan({ ...rearBottle, sourceIntent: { ...confirmedIntent, visibility: 'occluded' } }), source, settings), [])
  assert.deepEqual(wallpaperSupportingStructureHold(plan({ ...rearBottle, role: 'primary' }), source, settings), [])
  assert.equal(wallpaperSupportingStructureHold(plan({ ...rearBottle, sourceIntent: { ...confirmedIntent, visibility: 'uncertain' } }), source, settings)[0]?.reason, 'source-evidence-unconfirmed')
})

test('historical settings without the new supporting marker retain their frozen behavior', () => {
  assert.deepEqual(wallpaperSupportingStructureHold(plan(), source, wallpaperSettingsSchema.parse({ processing: {}, repairPolicy: { mode: 'preserve' } })), [])
  assert.deepEqual(wallpaperSupportingStructureHold(plan(), source, wallpaperSettingsSchema.parse({})), [])
})

test('natural supporting continuation accepts a known frame cut despite uncertain framing intent without changing source evidence', () => {
  const draft = plan(), before = structuredClone(draft)
  const current = wallpaperSettingsSchema.parse({ ...settings, processing: { supportingContinuation: 'interior-structure-v2' }, repairPolicy: { mode: 'preserve' } })
  assert.deepEqual(wallpaperSupportingStructureHold(draft, source, current), [])
  assert.deepEqual(wallpaperSourceContinuationTargets({ version: 1, imageVersionId: 'offline-original', mode: 'single',
    subject: 'Foreground lipsticks', evidence: 'Retained rear-bottle source facts.', priorities: [], anchors: [], truncations: [], uncertainties: [],
    regions: [], reason: 'Offline source-contact classification.', ...draft }, current, source), [
    { entityId: rearBottle.entityId, name: rearBottle.name, edge: 'top', disposition: 'interior', rect: rearBottle.rect },
  ])
  assert.deepEqual(draft, before)
  assert.equal(wallpaperSupportingStructureHold(draft, source, { ...current, sourceFrameRepair: { enabled: false, marginPixels: 128 } })[0]?.reason, 'completion-not-authorized')
})

test('natural supporting continuation still holds unknown pixels', () => {
  const current = wallpaperSettingsSchema.parse({ ...settings, processing: { supportingContinuation: 'interior-structure-v2' }, repairPolicy: { mode: 'preserve' } })
  const unknown = { ...rearBottle, sourceIntent: { ...confirmedIntent, visibility: 'uncertain' as const } }
  assert.deepEqual(wallpaperSupportingStructureHold(plan(unknown), source, current), [
    { entityId: unknown.entityId, name: unknown.name, edge: 'top', reason: 'source-evidence-unconfirmed' },
  ])
  assert.deepEqual(wallpaperSupportingStructureHold(plan(rearBottle, { scale: 0.8, left: 100, top: 0 }), source, current), [])
})

test('natural supporting completion uses full-source crop observations when coarse boxes do not reach the frame', () => {
  const current = wallpaperSettingsSchema.parse({ ...settings, processing: { supportingContinuation: 'interior-structure-v2' }, repairPolicy: { mode: 'preserve' } })
  // Coordinates and reported edges from the five retained holds in the paused 21-image batch.
  const cases: Pick<WallpaperObjectRole, 'entityId' | 'rect' | 'sourceEdges'>[] = [
    { entityId: 'upper-left-bamboo-lid', rect: { x: 0, y: 0.02, width: 0.27, height: 0.2 }, sourceEdges: ['left', 'top'] },
    { entityId: 'stacked-notebooks', rect: { x: 0.597, y: 0.891, width: 0.375, height: 0.094 }, sourceEdges: ['right', 'bottom'] },
    { entityId: 'mirror-01', rect: { x: 0, y: 0.108, width: 0.36, height: 0.6 }, sourceEdges: ['left', 'top'] },
    { entityId: 'parchment-paper', rect: { x: 0.02, y: 0.5, width: 0.95, height: 0.33 }, sourceEdges: ['left', 'right'] },
    { entityId: 'rose-gold-compact', rect: { x: 0.65, y: 0.2875, width: 0.333, height: 0.152 }, sourceEdges: ['right'] },
  ]
  for (const sample of cases) {
    const object = { ...rearBottle, ...sample, sourceIntent: confirmedIntent }, draft = plan(object), before = structuredClone(draft)
    assert.deepEqual(wallpaperSupportingStructureHold(draft, source, current), [], sample.entityId)
    const targets = wallpaperSourceContinuationTargets({ version: 1, imageVersionId: 'retained-source', mode: 'single', subject: 'Source subject', evidence: 'Whole-source observations.', priorities: [], anchors: [], truncations: [], uncertainties: [], regions: [], reason: 'Source edges are independent of coarse rectangles.', ...draft }, current, source)
    assert.deepEqual(targets.map(target => target.edge), sample.sourceEdges, sample.entityId)
    assert.ok(targets.every(target => target.disposition === 'interior'))
    assert.deepEqual(draft, before)
  }
})
