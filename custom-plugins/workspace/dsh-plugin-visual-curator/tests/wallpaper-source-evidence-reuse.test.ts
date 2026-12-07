/** Saved strip coverage may avoid a repeated call; an edge label or a nearby crop alone never suffices. */
import assert from 'node:assert/strict'
import test from 'node:test'
import { wallpaperCalibrationReusableEndpoints, wallpaperFramingConfirmedKeepContacts, wallpaperFramingReusableSourceEndpoints, wallpaperConfirmedSourceSides, wallpaperReusableSourceEndpoints, wallpaperReusableSourceEdgeEvidence, wallpaperReusableSourceSideEvidence, type WallpaperSourceEdgeEvidenceSource } from '../src/host/wallpaper-source-evidence-reuse.ts'
import { wallpaperReviewCopiedActualLayout } from '../src/host/wallpaper-source-measurement.ts'
import { resolveWallpaperProcessing, wallpaperProcessingSchema } from '../src/shared/wallpaper-policy.ts'
import { wallpaperItemSchema } from '../src/shared/wallpaper.ts'
import { wallpaperSourceOutlineTargets } from '../src/host/wallpaper-source-edges.ts'

type Target = Parameters<typeof wallpaperReusableSourceEdgeEvidence>[3][number]
const objects = [
  { entityId: 'red', name: 'Red lipstick', role: 'primary' as const, safetyClass: 'general' as const, rect: { x: 0.3586, y: 0.4, width: 0.15, height: 0.3005 }, sourceEdges: [], evidence: 'Previously accepted complete outline.',
    sourceIntent: { framing: 'whole' as const, visibility: 'visible' as const, preserve: ['Original lipstick'], relationships: [] } },
  { entityId: 'coral', name: 'Coral lipstick', role: 'primary' as const, safetyClass: 'general' as const, rect: { x: 0.5338, y: 0.3, width: 0.12, height: 0.2558 }, sourceEdges: [], evidence: 'Previously accepted complete outline.',
    sourceIntent: { framing: 'whole' as const, visibility: 'visible' as const, preserve: ['Original lipstick'], relationships: [] } },
]
const outline = { imageVersionId: 'immutable-source', objectRoles: objects }
const requested = [{ entityId: 'red', edge: 'left', coordinate: 0.3586 }, { entityId: 'red', edge: 'bottom', coordinate: 0.7005 },
  { entityId: 'coral', edge: 'left', coordinate: 0.5338 }, { entityId: 'coral', edge: 'bottom', coordinate: 0.5558 }] as const
const targets: Target[] = requested.map(row => {
  const object = objects.find(object => object.entityId === row.entityId); assert.ok(object)
  return { entityId: row.entityId, name: object.name, edge: row.edge, rect: { x: 0, y: 0, width: 1, height: 1 }, cropBoundary: row.edge === 'left' ? 0.00166205 : 0.891588785 }
})
const sources: WallpaperSourceEdgeEvidenceSource[] = requested.map(row => {
  const object = objects.find(object => object.entityId === row.entityId); assert.ok(object)
  const rect = row.edge === 'left' ? { x: 0, y: 0, width: 0.7, height: 1 } : { x: 0, y: 0.35, width: 1, height: 0.65 }
  const cropImageVersionId = `crop-${row.entityId}-${row.edge}`
  const coordinate = row.edge === 'left' ? row.coordinate / rect.width : (row.coordinate - rect.y) / rect.height
  return { sourceRequestId: `measure-${row.entityId}-${row.edge}`,
    bindings: [{ entityId: row.entityId, name: object.name, edge: row.edge, rect, cropImageVersionId }],
    measurements: [{ cropImageVersionId, edge: row.edge, status: 'measured', coordinate, part: 'The independently measured visible extremum.' }],
  }
})

test('framing corroborates a valid measured contact separately from its formerly incorrect source classification', () => {
  const original = objects[0]; assert.ok(original)
  const current = { ...outline, objectRoles: [{ ...original, rect: { ...original.rect, height: 1 - original.rect.y }, sourceEdges: ['bottom' as const], sourceIntent: { ...original.sourceIntent, visibility: 'frame-cropped' as const } }] }
  const crop = { x: 0, y: 0.7, width: 1, height: 0.3 }
  const source: WallpaperSourceEdgeEvidenceSource = { sourceRequestId: 'measured-before-framing', bindings: [{ entityId: original.entityId, name: original.name, edge: 'bottom', rect: crop, cropImageVersionId: 'bottom-native' }], measurements: [{ cropImageVersionId: 'bottom-native', entityId: original.entityId, edge: 'bottom', status: 'measured', coordinate: 1, part: 'Visible shoe touching the true original bottom.' }] }
  const prior = { plan: outline, sourceDigest: 'original-pixels', sources: [source] }
  const targets = [{ entityId: original.entityId, name: original.name, edge: 'bottom' as const, rect: crop }]
  const findings = [{ entityId: original.entityId, evidenceImageVersionIds: ['framing-bottom'] }]
  const crops = [{ imageVersionId: 'framing-bottom', sourceRect: crop }]
  assert.deepEqual(wallpaperConfirmedSourceSides(outline, 'original-pixels', [source]), [], 'The old incomplete outline could not cache this valid contact')
  const reuse = wallpaperFramingReusableSourceEndpoints(current, prior, 'original-pixels', targets, findings, crops)
  assert.deepEqual(reuse.map(row => [row.entityId, row.edge, row.coordinate, row.sourceRequestId, row.measurementIndex]), [[original.entityId, 'bottom', 1, source.sourceRequestId, 0]])
  assert.deepEqual(reuse[0]?.framingEvidenceImageVersionIds, ['framing-bottom'])
  assert.deepEqual(wallpaperFramingReusableSourceEndpoints(current, prior, 'other-pixels', targets, findings, crops), [])
  assert.deepEqual(wallpaperFramingReusableSourceEndpoints({ ...current, imageVersionId: 'other-source' }, prior, 'original-pixels', targets, findings, crops), [])
  assert.deepEqual(wallpaperFramingReusableSourceEndpoints(current, prior, 'original-pixels', targets, findings, [{ ...crops[0]!, sourceRect: { ...crop, width: 0.4 } }]), [])
  assert.deepEqual(wallpaperFramingReusableSourceEndpoints(current, prior, 'original-pixels', targets, [{ entityId: original.entityId, evidenceImageVersionIds: ['unrelated'] }], crops), [])
  for (const changed of [
    { ...current, objectRoles: current.objectRoles.map(object => ({ ...object, role: 'supporting' as const })) },
    { ...current, objectRoles: current.objectRoles.map(object => ({ ...object, rect: { ...object.rect, height: object.rect.height - 0.01 } })) },
    { ...current, objectRoles: current.objectRoles.map(object => ({ ...object, sourceIntent: { ...object.sourceIntent, preserve: ['Another subject'], visibility: 'uncertain' as const } })) },
  ]) assert.deepEqual(wallpaperFramingReusableSourceEndpoints(changed, prior, 'original-pixels', targets, findings, crops), [])
  const unknown: WallpaperSourceEdgeEvidenceSource = { ...source, measurements: [{ cropImageVersionId: 'bottom-native', edge: 'bottom', status: 'unknown', reason: 'Unclear pixels.' }] }
  assert.deepEqual(wallpaperFramingReusableSourceEndpoints(current, { ...prior, sources: [unknown] }, 'original-pixels', targets, findings, crops), [])
})

test('comparison calibration reuses exact covered endpoints without inventing the remaining sides', () => {
  const sides = wallpaperConfirmedSourceSides(outline, 'immutable-digest', sources)
  const provisional = { ...outline, objectRoles: objects.map(object => ({ ...object, rect: { x: 0.2, y: 0.2, width: 0.6, height: 0.6 } })) }
  const reused = wallpaperReusableSourceEndpoints(provisional, 'immutable-digest', sides)
  assert.deepEqual(reused.map(({ entityId, edge }) => ({ entityId, edge })), requested.map(({ entityId, edge }) => ({ entityId, edge })))
  for (const [index, row] of reused.entries()) {
    const endpoint = requested[index]; assert.ok(endpoint)
    assert.ok(Math.abs(row.coordinate - endpoint.coordinate) <= Number.EPSILON)
  }
  assert.deepEqual(reused.map(row => row.sourceRequestId), sources.map(source => source.sourceRequestId))
  assert.ok(reused.every(row => row.edge !== 'top' && row.edge !== 'right'))
  assert.deepEqual(wallpaperReusableSourceEndpoints(provisional, 'changed-digest', sides), [])
  assert.deepEqual(wallpaperReusableSourceEndpoints({ ...provisional, objectRoles: provisional.objectRoles.map(object => ({ ...object, sourceIntent: { ...object.sourceIntent, preserve: ['Another visible extent'] } })) }, 'immutable-digest', sides), [])
  assert.deepEqual(wallpaperReusableSourceEndpoints({ ...provisional, objectRoles: provisional.objectRoles.map(object => ({ ...object, role: 'supporting' as const })) }, 'immutable-digest', sides), [])
  assert.deepEqual(wallpaperReusableSourceEndpoints(provisional, 'immutable-digest', sides.map(side => ({ ...side, binding: { ...side.binding, rect: { x: 0.4, y: 0.45, width: 0.2, height: 0.1 } } }))), [])
  const scopedOutline = wallpaperSourceOutlineTargets({ ...outline, regions: [] }, true, { source: { width: 1845, height: 3280 }, marginPixels: 96 })
  const scopedSources: WallpaperSourceEdgeEvidenceSource[] = requested.map(row => {
    const target = scopedOutline.find(candidate => candidate.entityId === row.entityId && candidate.edge === row.edge); assert.ok(target)
    const vertical = row.edge === 'left', origin = vertical ? target.rect.x : target.rect.y, span = vertical ? target.rect.width : target.rect.height
    const cropImageVersionId = `scoped-${row.entityId}-${row.edge}`
    return { sourceRequestId: cropImageVersionId, bindings: [{ ...target, cropImageVersionId }], measurements: [{ cropImageVersionId, edge: row.edge, status: 'measured', coordinate: (row.coordinate - origin) / span, part: 'Visible scoped endpoint.' }] }
  })
  const scopedSides = wallpaperConfirmedSourceSides(outline, 'immutable-digest', scopedSources)
  assert.deepEqual(wallpaperReusableSourceEndpoints(outline, 'immutable-digest', scopedSides).map(({ entityId, edge }) => ({ entityId, edge })), requested.map(({ entityId, edge }) => ({ entityId, edge })))
  const shiftedReview = { ...outline, objectRoles: objects.map(object => ({ ...object, rect: { x: 0.05, y: 0.05, width: 0.2, height: 0.2 } })) }
  assert.deepEqual(wallpaperReusableSourceEndpoints(shiftedReview, 'immutable-digest', scopedSides).map(({ entityId, edge }) => ({ entityId, edge })), requested.map(({ entityId, edge }) => ({ entityId, edge })), 'An erroneous shifted review estimate must not invalidate verified planning endpoints')
  assert.deepEqual(wallpaperReusableSourceEndpoints(provisional, 'immutable-digest', sides.map(side => ({ ...side, outlineCoordinate: side.outlineCoordinate + 0.01 }))), [])
  assert.deepEqual(wallpaperReusableSourceEndpoints(provisional, 'immutable-digest', sides.map(side => ({ ...side, measurement: { ...side.measurement, entityId: side.object.entityId, status: 'clear' as const } }))), [])
})

test('the given layout cutoffs reuse four measured endpoint coordinates only when the full discarded strips are covered', () => {
  const before = JSON.stringify({ outline, sources, targets })
  const reused = wallpaperReusableSourceEdgeEvidence(outline, outline, sources, targets)
  assert.equal(reused.length, 4)
  assert.deepEqual(reused.map(row => [row.proof.entityId, row.proof.edge]), [['red', 'left'], ['red', 'bottom'], ['coral', 'left'], ['coral', 'bottom']])
  for (const [index, row] of reused.entries()) {
    const endpoint = requested[index]; assert.ok(endpoint)
    assert.ok(Math.abs(row.proof.outlineCoordinate - endpoint.coordinate) <= Number.EPSILON)
  }
  assert.deepEqual(reused.map(row => row.sourceRequestId), sources.map(row => row.sourceRequestId))
  assert.ok(reused.every(row => row.proof.basis === 'measured' && !Object.hasOwn(row.proof, 'status')))
  assert.equal(JSON.stringify({ outline, sources, targets }), before)
})

test('full-strip planning produces reusable measured evidence while scoped crops still require new discarded-strip checks', () => {
  const prepare = (coverage?: 'full-strips-v1'): WallpaperSourceEdgeEvidenceSource[] => {
    const inspected = wallpaperSourceOutlineTargets({ ...outline, regions: [] }, true, { source: { width: 1845, height: 3280 }, marginPixels: 96, ...(coverage ? { coverage } : {}) })
    return requested.map(row => {
      const target = inspected.find(target => target.entityId === row.entityId && target.edge === row.edge); assert.ok(target)
      const vertical = row.edge === 'left', origin = vertical ? target.rect.x : target.rect.y, span = vertical ? target.rect.width : target.rect.height
      const cropImageVersionId = `measured-${row.entityId}-${row.edge}`
      return { sourceRequestId: cropImageVersionId, bindings: [{ ...target, cropImageVersionId }], measurements: [{ cropImageVersionId, edge: row.edge, status: 'measured', coordinate: (row.coordinate - origin) / span, part: 'The visible endpoint in its bound crop.' }] }
    })
  }
  const full = wallpaperConfirmedSourceSides(outline, 'immutable-digest', prepare('full-strips-v1'))
  const scoped = wallpaperConfirmedSourceSides(outline, 'immutable-digest', prepare())
  assert.equal(wallpaperReusableSourceSideEvidence(outline, 'immutable-digest', full, targets).length, 4)
  assert.equal(wallpaperReusableSourceSideEvidence(outline, 'immutable-digest', scoped, targets).length, 0)
})

test('unknown, mismatched and partially covering source evidence never produce a reuse proof', () => {
  const target = targets[0]; assert.ok(target)
  const original = sources[0]; assert.ok(original)
  const binding = original.bindings[0]; assert.ok(binding)
  const measurement = original.measurements[0]; assert.ok(measurement?.status === 'measured')
  const invalid: WallpaperSourceEdgeEvidenceSource[] = [
    { ...original, measurements: [{ cropImageVersionId: binding.cropImageVersionId, edge: binding.edge, status: 'unknown', reason: 'The endpoint is unconfirmed.' }] },
    { ...original, measurements: [{ ...measurement, cropImageVersionId: 'another-crop' }] },
    { ...original, measurements: [{ ...measurement, coordinate: measurement.coordinate + 0.01 }] },
    { ...original, measurements: [] },
    { ...original, bindings: [{ ...binding, entityId: 'coral' }] },
    { ...original, bindings: [{ ...binding, rect: { x: 0, y: 0.01, width: 0.7, height: 0.99 } }] },
    { ...original, bindings: [{ ...binding, rect: { x: 0.01, y: 0, width: 0.69, height: 1 } }] },
  ]
  for (const evidence of invalid) assert.deepEqual(wallpaperReusableSourceEdgeEvidence(outline, outline, [evidence], [target]), [])
  const bottom = targets[1], bottomSource = sources[1]; assert.ok(bottom && bottomSource)
  const bottomBinding = bottomSource.bindings[0]; assert.ok(bottomBinding)
  assert.deepEqual(wallpaperReusableSourceEdgeEvidence(outline, outline, [{ ...bottomSource, bindings: [{ ...bottomBinding, rect: { x: 0, y: 0.35, width: 1, height: 0.64 } }] }], [bottom]), [])
})

test('touching the accepted outline, cutting into it or omitting the cut boundary requires fresh evidence', () => {
  const left = targets[0], bottom = targets[1]; assert.ok(left && bottom)
  for (const cropBoundary of [0.3586, 0.3586 - Number.EPSILON, 0.36]) {
    assert.deepEqual(wallpaperReusableSourceEdgeEvidence(outline, outline, sources, [{ ...left, cropBoundary }]), [])
  }
  for (const cropBoundary of [0.7005, 0.7]) assert.deepEqual(wallpaperReusableSourceEdgeEvidence(outline, outline, sources, [{ ...bottom, cropBoundary }]), [])
  const { cropBoundary: _boundary, ...notAColorStrip } = left
  assert.deepEqual(wallpaperReusableSourceEdgeEvidence(outline, outline, sources, [notAColorStrip]), [])
})

test('changed source identity, role, outline or source doubts invalidate previously measured strips', () => {
  assert.deepEqual(wallpaperReusableSourceEdgeEvidence({ ...outline, imageVersionId: 'other-source' }, outline, sources, targets), [])
  const red = objects[0], coral = objects[1]; assert.ok(red && coral)
  const changed = [
    { ...red, entityId: 'other-entity' }, { ...red, name: 'Different source subject' }, { ...red, role: 'supporting' as const },
    { ...red, rect: { x: 0.35, y: 0.4, width: 0.15, height: 0.3005 } },
    { ...red, sourceEdges: ['top' as const] },
    { ...red, sourceIntent: { framing: 'uncertain' as const, visibility: 'uncertain' as const, preserve: ['Original lipstick'], relationships: [] } },
    { ...red, sourceIntent: { framing: 'whole' as const, visibility: 'damaged' as const, preserve: ['Original lipstick'], relationships: [] } },
  ]
  for (const object of changed) {
    const current = { ...outline, objectRoles: [object, coral] }
    const reused = wallpaperReusableSourceEdgeEvidence(current, outline, sources, targets)
    assert.equal(reused.length, 2)
    assert.ok(reused.every(row => row.proof.entityId === 'coral'))
  }
})

test('a clear strip is reusable only within its original cleared boundary and complete source coverage', () => {
  const left = targets[0], original = sources[0]; assert.ok(left && original)
  const binding = original.bindings[0]; assert.ok(binding)
  const cleared: WallpaperSourceEdgeEvidenceSource = { sourceRequestId: 'confirm-red-left', bindings: [{ ...binding, cropBoundary: 0.3 }],
    measurements: [{ entityId: 'red', cropImageVersionId: binding.cropImageVersionId, edge: 'left', status: 'clear' }],
  }
  const reused = wallpaperReusableSourceEdgeEvidence(outline, outline, [cleared], [left])
  assert.equal(reused.length, 1)
  assert.equal(reused[0]?.proof.basis, 'clear')
  assert.equal(reused[0]?.proof.clearedBoundary, 0.3)
  assert.equal(reused[0]?.proof.measuredCoordinate, undefined)
  assert.deepEqual(wallpaperReusableSourceEdgeEvidence(outline, outline, [cleared], [{ ...left, cropBoundary: 0.31 }]), [])
  assert.deepEqual(wallpaperReusableSourceEdgeEvidence(outline, outline, [{ ...cleared, bindings: [{ ...binding, cropBoundary: 0.4 }] }], [left]), [])
  assert.deepEqual(wallpaperReusableSourceEdgeEvidence(outline, outline, [{ ...cleared, bindings: [binding] }], [left]), [])
})

test('derived reuse proofs persist separately from model replies and old saved items remain readable', () => {
  const reused = wallpaperReusableSourceEdgeEvidence(outline, outline, sources, targets)
  const item = wallpaperItemSchema.parse({ imageVersionId: 'immutable-source', familyId: 'family', status: 'needs-review',
    sourceEdgeEvidenceReuses: reused.map(row => ({ ...row, requestId: 'new-boundary-check' })),
  })
  assert.deepEqual(item.sourceEdgeEvidenceReuses?.map(row => row.proof.cropImageVersionId), sources.flatMap(source => source.bindings.map(binding => binding.cropImageVersionId)))
  const old = wallpaperItemSchema.parse({ imageVersionId: 'immutable-source', familyId: 'family', status: 'needs-review' })
  assert.equal(Object.hasOwn(old, 'sourceEdgeEvidenceReuses'), false)
  assert.equal(resolveWallpaperProcessing().sourceEdgeEvidenceReuse, 'confirmed-sides-v2')
  assert.equal(wallpaperProcessingSchema.parse({ sourceEdgeEvidenceReuse: 'confirmed-outline-v1' }).sourceEdgeEvidenceReuse, 'confirmed-outline-v1')
  assert.equal(Object.hasOwn(wallpaperProcessingSchema.parse({}), 'sourceEdgeEvidenceReuse'), false)
})

const sourceDigest = 'a'.repeat(64)

test('V2 partial sides keep immutable role snapshots and retain conservative bounds for inward measurements', () => {
  const current = structuredClone(outline), source = structuredClone(sources[0]); assert.ok(source)
  const row = source.measurements[0]; assert.ok(row?.status === 'measured')
  row.coordinate += 0.01
  const before = structuredClone(source)
  const sides = wallpaperConfirmedSourceSides(current, sourceDigest, [source])
  assert.equal(sides.length, 1)
  const saved = sides[0]; assert.ok(saved)
  assert.equal(saved.outlineCoordinate, 0.3586)
  assert.equal(saved.measurement.status, 'measured')
  assert.ok(Object.isFrozen(saved) && Object.isFrozen(saved.object) && Object.isFrozen(saved.object.rect) && Object.isFrozen(saved.object.sourceEdges))
  assert.ok(Object.isFrozen(saved.object.sourceIntent) && Object.isFrozen(saved.object.sourceIntent?.preserve) && Object.isFrozen(saved.binding.rect) && Object.isFrozen(saved.measurement))
  const reused = wallpaperReusableSourceSideEvidence(current, sourceDigest, sides, targets)
  assert.equal(reused.length, 1)
  assert.equal(reused[0]?.proof.version, 'confirmed-sides-v2')
  assert.equal(reused[0]?.proof.outlineCoordinate, 0.3586)
  assert.equal(reused[0]?.proof.measuredCoordinate, row.coordinate)
  assert.deepEqual(source, before)
  current.objectRoles[0]!.sourceIntent.preserve.push('Later editing instruction')
  current.objectRoles[0]!.rect.x = 0.35
  source.bindings[0]!.rect.width = 0.8
  assert.deepEqual(saved.object, outline.objectRoles[0])
  assert.equal(saved.binding.rect.width, 0.7)
  assert.deepEqual(saved.measurement, before.measurements[0])
})

test('V2 reuses an unchanged side after other coordinates change but rejects changes to that side', () => {
  const sides = wallpaperConfirmedSourceSides(outline, sourceDigest, sources)
  const red = objects[0], coral = objects[1]; assert.ok(red && coral)
  const changed = { ...outline, objectRoles: [{ ...red, rect: { ...red.rect, y: 0.42, height: 0.29, width: 0.16 } }, coral] }
  const reused = wallpaperReusableSourceSideEvidence(changed, sourceDigest, sides, targets)
  assert.equal(reused.filter(row => row.proof.entityId === 'red').length, 1)
  assert.equal(reused.find(row => row.proof.entityId === 'red')?.proof.edge, 'left')
  assert.equal(reused.filter(row => row.proof.entityId === 'coral').length, 2)
  const moved = { ...outline, objectRoles: [{ ...red, rect: { ...red.rect, x: red.rect.x - 0.01 } }, coral] }
  assert.equal(wallpaperReusableSourceSideEvidence(moved, sourceDigest, sides, [targets[0]!]).length, 0)
})

test('V2 requires the same original digest, identity, category, complete source intent and frame contacts', () => {
  const sides = wallpaperConfirmedSourceSides(outline, sourceDigest, sources), target = targets[0]
  const red = objects[0], coral = objects[1]; assert.ok(target && red && coral)
  assert.deepEqual(wallpaperReusableSourceSideEvidence(outline, 'b'.repeat(64), sides, [target]), [])
  assert.deepEqual(wallpaperReusableSourceSideEvidence({ ...outline, imageVersionId: 'another-original' }, sourceDigest, sides, [target]), [])
  for (const object of [
    { ...red, entityId: 'another-entity' }, { ...red, name: 'Another name' }, { ...red, role: 'supporting' as const }, { ...red, safetyClass: 'automobile' as const },
    { ...red, sourceEdges: ['left' as const] },
    { ...red, sourceIntent: { ...red.sourceIntent, preserve: ['A changed visible property'] } },
    { ...red, sourceIntent: { ...red.sourceIntent, relationships: ['A changed overlap'] } },
    { ...red, sourceIntent: { ...red.sourceIntent, visibleAccessoryExtent: { x: 0.3, y: 0.4, width: 0.1, height: 0.1 } } },
    { ...red, sourceIntent: { ...red.sourceIntent, visibility: 'uncertain' as const } },
  ]) assert.deepEqual(wallpaperReusableSourceSideEvidence({ ...outline, objectRoles: [object, coral] }, sourceDigest, sides, [target]), [])
})

test('V2 never admits unknown rows, mismatched bindings, interior crop cuts or measurements outside the accepted bound', () => {
  const source = sources[0]; assert.ok(source)
  const binding = source.bindings[0], measured = source.measurements[0]; assert.ok(binding && measured?.status === 'measured')
  for (const invalid of [
    { ...source, measurements: [] },
    { ...source, measurements: [{ ...measured, status: 'unknown' as const, reason: 'Endpoint obscured' }] },
    { ...source, measurements: [{ ...measured, cropImageVersionId: 'unrelated-crop' }] },
    { ...source, measurements: [{ ...measured, edge: 'right' as const }] },
    { ...source, measurements: [{ ...measured, coordinate: measured.coordinate - 0.01 }] },
    { ...source, bindings: [{ ...binding, rect: { x: 0.1, y: 0, width: 0.6, height: 1 } }], measurements: [{ ...measured, coordinate: 0 }] },
  ]) assert.deepEqual(wallpaperConfirmedSourceSides(outline, sourceDigest, [invalid]), [])
  const bottom = sources[1]; assert.ok(bottom)
  const trailing = bottom.measurements[0], crop = bottom.bindings[0]; assert.ok(trailing?.status === 'measured' && crop)
  const red = objects[0]; assert.ok(red)
  const cutInsideLeading = { ...outline, objectRoles: [{ ...red, rect: { ...red.rect, x: 0.05 } }] }
  assert.deepEqual(wallpaperConfirmedSourceSides(cutInsideLeading, sourceDigest, [{ ...source,
    bindings: [{ ...binding, rect: { x: 0.1, y: 0, width: 0.6, height: 1 } }], measurements: [{ ...measured, coordinate: 0 }] }]), [])
  const cutInsideTrailing = { ...outline, objectRoles: [{ ...red, rect: { ...red.rect, height: 0.59 } }] }
  assert.deepEqual(wallpaperConfirmedSourceSides(cutInsideTrailing, sourceDigest, [{ ...bottom,
    bindings: [{ ...crop, rect: { x: 0, y: 0.35, width: 1, height: 0.6 } }], measurements: [{ ...trailing, coordinate: 1 }] }]), [])
})

test('V2 measured rows require complete discarded-strip coverage and a cut strictly outside the conservative bound', () => {
  const sides = wallpaperConfirmedSourceSides(outline, sourceDigest, sources), left = targets[0], bottom = targets[1]
  assert.ok(left && bottom)
  for (const boundary of [0.3586, 0.3586 - Number.EPSILON, 0.36]) assert.deepEqual(wallpaperReusableSourceSideEvidence(outline, sourceDigest, sides, [{ ...left, cropBoundary: boundary }]), [])
  const { cropBoundary: _boundary, ...notAStrip } = left
  assert.deepEqual(wallpaperReusableSourceSideEvidence(outline, sourceDigest, sides, [notAStrip]), [])
  const source = structuredClone(sources[0]); assert.ok(source?.bindings[0])
  source.bindings[0].rect.y = 0.01; source.bindings[0].rect.height = 0.99
  assert.deepEqual(wallpaperReusableSourceSideEvidence(outline, sourceDigest, wallpaperConfirmedSourceSides(outline, sourceDigest, [source]), [left]), [])
  const missingFrame = structuredClone(sources[0]); assert.ok(missingFrame?.bindings[0])
  missingFrame.bindings[0].rect.x = 0.01; missingFrame.bindings[0].rect.width = 0.69
  assert.deepEqual(wallpaperReusableSourceSideEvidence(outline, sourceDigest, wallpaperConfirmedSourceSides(outline, sourceDigest, [missingFrame]), [left]), [])
  const missingBottom = structuredClone(sources[1]); assert.ok(missingBottom?.bindings[0])
  missingBottom.bindings[0].rect.height = 0.64
  assert.deepEqual(wallpaperReusableSourceSideEvidence(outline, sourceDigest, wallpaperConfirmedSourceSides(outline, sourceDigest, [missingBottom]), [bottom]), [])
  assert.deepEqual(wallpaperReusableSourceSideEvidence(outline, sourceDigest, sides, [{ ...bottom, cropBoundary: 0.7 }]), [])
})

test('V2 clear rows authorize only their originally covered exterior strip without inferring an endpoint', () => {
  const source = sources[0], target = targets[0]; assert.ok(source && target)
  const binding = source.bindings[0]; assert.ok(binding)
  const clear: WallpaperSourceEdgeEvidenceSource = { sourceRequestId: 'actual-clear-request', bindings: [{ ...binding, cropBoundary: 0.3 }],
    measurements: [{ entityId: 'red', cropImageVersionId: binding.cropImageVersionId, edge: 'left', status: 'clear' }] }
  const sides = wallpaperConfirmedSourceSides(outline, sourceDigest, [clear])
  assert.equal(sides.length, 1)
  const reused = wallpaperReusableSourceSideEvidence(outline, sourceDigest, sides, [target])
  assert.equal(reused.length, 1)
  assert.equal(reused[0]?.sourceRequestId, clear.sourceRequestId)
  assert.equal(reused[0]?.proof.basis, 'clear')
  assert.equal(reused[0]?.proof.clearedBoundary, 0.3)
  assert.equal(reused[0]?.proof.measuredCoordinate, undefined)
  assert.deepEqual(wallpaperReusableSourceSideEvidence(outline, sourceDigest, sides, [{ ...target, cropBoundary: 0.31 }]), [])
  assert.deepEqual(wallpaperConfirmedSourceSides(outline, sourceDigest, [{ ...clear, bindings: [binding] }]), [])
  assert.deepEqual(wallpaperConfirmedSourceSides(outline, sourceDigest, [{ ...clear, bindings: [{ ...binding, cropBoundary: 0.4 }] }]), [])
})

test('V2 requires its original digest in persisted proofs while V1 retains the exact historical fields', () => {
  const reused = wallpaperReusableSourceSideEvidence(outline, sourceDigest, wallpaperConfirmedSourceSides(outline, sourceDigest, sources), targets)
  assert.equal(reused.length, 4)
  const item = { imageVersionId: outline.imageVersionId, familyId: 'family', status: 'needs-review', sourceEdgeEvidenceReuses: reused.map(row => ({ ...row, requestId: 'new-check' })) }
  const stored = wallpaperItemSchema.parse(item)
  assert.equal(stored.sourceEdgeEvidenceReuses?.every(row => row.proof.version === 'confirmed-sides-v2' && row.proof.sourceDigest === sourceDigest), true)
  const first = reused[0]; assert.ok(first?.proof.version === 'confirmed-sides-v2')
  const { sourceDigest: _digest, ...missingDigest } = first.proof
  assert.equal(wallpaperItemSchema.safeParse({ ...item, sourceEdgeEvidenceReuses: [{ ...first, requestId: 'new-check', proof: missingDigest }] }).success, false)
  const historical = wallpaperReusableSourceEdgeEvidence(outline, outline, sources, targets)
  assert.equal(historical.length, 4)
  assert.ok(historical.every(row => row.proof.version === 'confirmed-outline-v1' && !Object.hasOwn(row.proof, 'sourceDigest')))
})

test('source-calibration does not let bloated or over-shrunk planning endpoints overwrite disagreeing review bounds', () => {
  const endpoints = [
    { entityId: 'fox', edge: 'top' as const, coordinate: 0.106, sourceRequestId: 'plan-top' },
    { entityId: 'fox', edge: 'bottom' as const, coordinate: 0.748, sourceRequestId: 'plan-bottom' },
    { entityId: 'drink', edge: 'bottom' as const, coordinate: 0.85, sourceRequestId: 'plan-drink-bottom' },
    { entityId: 'shrunk-fox', edge: 'top' as const, coordinate: 0.642, sourceRequestId: 'plan-over-shrunk-top' },
  ]
  const filtered = wallpaperCalibrationReusableEndpoints(endpoints, [
    // Review measured fox top at 0.477 (delta=0.371 > 0.04) and bottom at 0.762 (delta=0.014 <= 0.04).
    { entityId: 'fox', rect: { x: 0.09, y: 0.477, width: 0.403, height: 0.285 } },
    // Review agreed closely with drink bottom (0.835, delta=0.015 <= 0.04).
    { entityId: 'drink', rect: { x: 0.45, y: 0.2, width: 0.4, height: 0.635 } },
    // Planning over-shrunk top to 0.642 while review measured true top at 0.495 (outward delta=0.147 > 0.04).
    { entityId: 'shrunk-fox', rect: { x: 0.05, y: 0.495, width: 0.45, height: 0.315 } },
  ])
  assert.deepEqual(filtered.map(row => `${row.entityId}:${row.edge}`), ['fox:bottom', 'drink:bottom'])
  // When an entity had no fresh review measurement (unknown or copied), planning endpoints stay reusable.
  const withoutFox = wallpaperCalibrationReusableEndpoints(endpoints, [])
  assert.equal(withoutFox.length, 4)
})

test('wallpaperReusableSourceEndpoints deduplicates repeated confirmations per entity edge keeping the latest', () => {
  const firstSides = wallpaperConfirmedSourceSides(outline, sourceDigest, sources)
  const secondSides = wallpaperConfirmedSourceSides(outline, sourceDigest, sources.map(source => ({ ...source, sourceRequestId: `${source.sourceRequestId}:second` })))
  const reused = wallpaperReusableSourceEndpoints(outline, sourceDigest, [...firstSides, ...secondSides])
  assert.equal(reused.length, 4)
  assert.deepEqual(reused.map(row => row.sourceRequestId), sources.map(source => `${source.sourceRequestId}:second`))
})

test('wallpaperReviewCopiedActualLayout detects output coordinates copied into sourceMeasurements under scaled placement', () => {
  const sourceGeometry = { width: 1845, height: 3280 }
  const settings = { width: 1845, height: 3280 }
  const placement = { scale: 0.774, left: 209, top: 507 }
  const actualRegions = [
    { entityId: 'goblet', scope: 'core' as const, rect: { x: 0.478, y: 0.332, width: 0.362, height: 0.406 } },
    { entityId: 'sheep', scope: 'core' as const, rect: { x: 0.104, y: 0.492, width: 0.424, height: 0.226 } },
  ]
  const copied = wallpaperReviewCopiedActualLayout({
    measurements: [
      // Copied output coordinates verbatim into sourceMeasurements.
      { entityId: 'goblet', result: 'measured', rect: { x: 0.478, y: 0.332, width: 0.362, height: 0.406 } },
      // Sibling entity in the same contaminated turn is also marked so calibration starts from planning bounds.
      { entityId: 'sheep', result: 'measured', rect: { x: 0.0, y: 0.436, width: 0.548, height: 0.292 } },
    ],
  }, actualRegions, sourceGeometry, placement, settings)
  assert.deepEqual([...copied].sort(), ['goblet', 'sheep'])
  // Single-axis vertical copy (e.g., milkshake y=0.303..0.763 mirroring output y=0.32..0.755 with wider width) is also detected.
  const verticalCopy = wallpaperReviewCopiedActualLayout({
    measurements: [{ entityId: 'milkshake', result: 'measured', rect: { x: 0.462, y: 0.303, width: 0.495, height: 0.46 } }],
  }, [{ entityId: 'milkshake', scope: 'core' as const, rect: { x: 0.416, y: 0.32, width: 0.392, height: 0.435 } }], sourceGeometry, { scale: 0.662, left: 312, top: 890 }, settings)
  assert.deepEqual([...verticalCopy], ['milkshake'])
  // Clean source measurements that project onto actualLayout must not be flagged.
  const clean = wallpaperReviewCopiedActualLayout({
    measurements: [{ entityId: 'sheep', result: 'measured', rect: { x: 0.0, y: 0.436, width: 0.548, height: 0.292 } }],
  }, actualRegions, sourceGeometry, placement, settings)
  assert.deepEqual([...clean], [])
  // Under identity placement, equal coordinates are valid and must not be flagged as copied.
  const identity = wallpaperReviewCopiedActualLayout({
    measurements: [{ entityId: 'goblet', result: 'measured', rect: { x: 0.478, y: 0.332, width: 0.362, height: 0.406 } }],
  }, actualRegions, sourceGeometry, { scale: 1, left: 0, top: 0 }, settings)
  assert.deepEqual([...identity], [])
})

test('framing keep-contact helper collects only confirmed sourceEdges and ignores peripheral adaptations or removed edges', () => {
  const father = { ...objects[0]!, entityId: 'family-father', sourceEdges: ['bottom' as const] }
  const mother = { ...objects[1]!, entityId: 'family-mother', sourceEdges: ['right' as const] }
  const confirmed = wallpaperFramingConfirmedKeepContacts([father, mother], [
    { entityId: 'family-father', frameEdgeAssessments: [{ edge: 'bottom', kind: 'keep-contact' }, { edge: 'left', kind: 'keep-contact' }] },
    { entityId: 'family-mother', frameEdgeAssessments: [{ edge: 'right', kind: 'peripheral-adapt' }] },
  ])
  assert.deepEqual([...confirmed], ['family-father:bottom'])
})
