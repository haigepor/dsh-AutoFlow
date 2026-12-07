/** Required-key source submissions reject the recorded missing endpoint before any result can be admitted. */
import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import { validateFreshEndpointReasons } from '../src/host/wallpaper-source-edges.ts'
import { validateJsonSchemaValue } from '@deepseek-ai/dsh-tools'
import { wallpaperInspectionToolSchema } from '../src/host/wallpaper-inspection-tool-schema.ts'
import { applyWallpaperSourceEdges, wallpaperSourceEdgeEvidence, wallpaperSourceExtremaPrompt, wallpaperSourceExtremaPromptV2, wallpaperSourceCropBoundaryPrompt, wallpaperSourceCropBoundaryPromptV2 } from '../src/host/wallpaper-source-edges.ts'
import { wallpaperBoundSourceOutlinePrompt, wallpaperEfficientSourceOutlinePrompt } from '../src/shared/wallpaper-prompts.ts'
import { wallpaperPlanSchema } from '../src/shared/wallpaper.ts'

const sourceId = '20ccaa4b1b3ea1805c5af6d8554d5211008b1645313d9ed66a8f5dc04fd5ce66'
const entityId = 'lipstick-black-01'
const rightCrop = 'wallpaper-detail-8808580cf981277b9047fb458c83dac5489a2fb3e7f4277c04a6bbaefea9fabb'
const bottomCrop = 'wallpaper-detail-7c0725f587879c4d6b277cb61f7f7ba5de71a77f2eb79a8a6e6c4bad7165c5da'
type Target = Parameters<typeof wallpaperSourceEdgeEvidence>[1][number]
const rect = { x: 0, y: 0, width: 1, height: 1 }
const targets: Target[] = [{ entityId, name: 'Black lipstick', edge: 'right', rect }, { entityId, name: 'Black lipstick', edge: 'bottom', rect }]

function sourceEvidence(requested = targets) {
  return wallpaperSourceEdgeEvidence({
    requestId: 'recorded-measure-three', taskBrief: 'Inspect these two bound source endpoints.', rules: [],
    images: [
      { imageVersionId: sourceId, role: 'wallpaper-original', digest: 'source', mime: 'image/png', bytes: new Uint8Array() },
      ...[rightCrop, bottomCrop].map(imageVersionId => ({ imageVersionId, role: 'wallpaper-original-detail-only' as const, digest: imageVersionId, mime: 'image/png', bytes: new Uint8Array() })),
    ],
    usage: { imageRepresentations: [rightCrop, bottomCrop].map(imageVersionId => ({ imageVersionId, sourceImageVersionId: sourceId, sourceRect: rect })) },
  }, requested, [0, 1])
}

// Verbatim structured_output arguments from child 76b95618-601f-4f6d-b477-b34d67a6ca3c; no second row was returned.
const recordedMissingEndpoint = { measurements: [{ cropImageVersionId: rightCrop, edge: 'right', status: 'unknown', reason: '待核验' }] }
const rightUnknown = { entityId, cropImageVersionId: rightCrop, edge: 'right', status: 'unknown', reason: 'The right endpoint cannot be distinguished from the adjacent object in this detail.' }
const bottomUnknown = { entityId, cropImageVersionId: bottomCrop, edge: 'bottom', status: 'unknown', reason: 'The final connected bottom pixels cannot be distinguished from the shadow in this detail.' }
const rightObstacle = { kind: 'ambiguous-owner', part: 'Right endpoint', detail: 'The adjacent object overlaps this endpoint.' }
const bottomObstacle = { kind: 'blurred-pixels', part: 'Bottom endpoint', detail: 'Shadow blur prevents separating the connected bottom pixels.' }

test('new submissions reject placeholder endpoint reasons without invalidating archived wire receipts', () => {
  const { boundSchema } = sourceEvidence()
  const submit = z.strictObject({ proposal: boundSchema.superRefine(validateFreshEndpointReasons) })
  for (const reason of ['PLACEHOLDER', ' placeholder ', '  ']) {
    const wire = { measurements: { m1: { ...rightUnknown, reason }, m2: bottomUnknown } }
    assert.ok(boundSchema.safeParse(wire).success)
    const fresh = submit.safeParse({ proposal: wire })
    assert.equal(fresh.success, false)
    assert.deepEqual(fresh.error?.issues[0]?.path, ['proposal', 'measurements', 'm1', 'reason'])
  }
  assert.ok(submit.safeParse({ proposal: { measurements: { m1: { ...rightUnknown, obstacle: rightObstacle }, m2: { ...bottomUnknown, obstacle: bottomObstacle } } } }).success)
})

test('fresh unknown endpoints require a concrete obstacle while archived vague replies still decode', () => {
  const { boundSchema, freshSchema } = sourceEvidence()
  const archived = { measurements: { m1: { ...rightUnknown, reason: '待核对底部裁片细节' }, m2: bottomUnknown } }
  assert.ok(boundSchema.safeParse(archived).success)
  assert.equal(freshSchema.safeParse(archived).success, false)
  const fresh = { measurements: { m1: { ...rightUnknown, obstacle: rightObstacle }, m2: { ...bottomUnknown, obstacle: bottomObstacle } } }
  assert.ok(freshSchema.safeParse(fresh).success)
  assert.equal(freshSchema.safeParse({ measurements: { ...fresh.measurements, m1: { ...fresh.measurements.m1, obstacle: { ...rightObstacle, detail: ' ' } } } }).success, false)
  assert.equal(freshSchema.safeParse({ measurements: { ...fresh.measurements, m1: { ...fresh.measurements.m1, obstacle: { ...rightObstacle, detail: 'PLACEHOLDER' } } } }).success, false)
  assert.equal(freshSchema.safeParse({ measurements: { ...fresh.measurements, m1: { ...fresh.measurements.m1, reason: 'PLACEHOLDER' } } }).success, false)
  const parameters = wallpaperInspectionToolSchema(freshSchema)
  assert.ok(validateJsonSchemaValue(parameters, archived).length)
  assert.deepEqual(validateJsonSchemaValue(parameters, fresh), [])
})

test('placeholder, deferred-analysis and English draft endpoint text cannot pass as fresh unknown evidence', () => {
  const { boundSchema, freshSchema } = sourceEvidence()
  const submit = z.strictObject({ proposal: freshSchema })
  for (const reason of ['待像素分析', '待核验', '初始化占位，随后替换', 'TBD', 'replace later', 'PLACEHOLDER', ' placeholder ', '  ']) {
    const wire = { measurements: { m1: { ...rightUnknown, reason, obstacle: rightObstacle }, m2: { ...bottomUnknown, obstacle: bottomObstacle } } }
    assert.ok(boundSchema.safeParse(wire).success, reason)
    const fresh = submit.safeParse({ proposal: wire })
    assert.equal(fresh.success, false, reason)
    assert.deepEqual(fresh.error?.issues[0]?.path, ['proposal', 'measurements', 'm1', 'reason'], reason)
  }
  for (const detail of ['待像素分析', '初始化占位，随后替换', 'to be confirmed', 'replace later']) {
    const wire = { measurements: { m1: { ...rightUnknown, obstacle: { ...rightObstacle, detail } }, m2: { ...bottomUnknown, obstacle: bottomObstacle } } }
    assert.ok(boundSchema.safeParse(wire).success, detail)
    const fresh = submit.safeParse({ proposal: wire })
    assert.equal(fresh.success, false, detail)
    assert.deepEqual(fresh.error?.issues[0]?.path, ['proposal', 'measurements', 'm1', 'obstacle', 'detail'], detail)
  }
  const concrete = { measurements: { m1: { ...rightUnknown, obstacle: rightObstacle }, m2: { ...bottomUnknown, obstacle: bottomObstacle } } }
  assert.ok(submit.safeParse({ proposal: concrete }).success, 'A concrete obstacle stays admissible')
})

test('the recorded one-row submission remains invalid and the native tool now requires both declared result keys', () => {
  const evidence = sourceEvidence()
  assert.equal(evidence.schema.safeParse(recordedMissingEndpoint).success, false)
  const parameters = wallpaperInspectionToolSchema(evidence.boundSchema)
  assert.deepEqual(parameters.properties?.measurements?.required, ['m1', 'm2'])
  assert.ok(validateJsonSchemaValue(parameters, recordedMissingEndpoint).length)
  assert.ok(validateJsonSchemaValue(parameters, { measurements: { m1: { entityId, ...recordedMissingEndpoint.measurements[0] } } }).length)
  assert.deepEqual(parameters.properties?.measurements?.properties?.m1?.oneOf?.map(branch => branch.properties?.edge?.const), ['right', 'right'])
})

test('missing, extra, swapped or misidentified source rows cannot satisfy the required-key submission tool', () => {
  const evidence = sourceEvidence(), parameters = wallpaperInspectionToolSchema(evidence.boundSchema)
  const invalid = [
    { measurements: { m1: rightUnknown } },
    { measurements: { m1: rightUnknown, m2: bottomUnknown, m3: bottomUnknown } },
    { measurements: { m1: bottomUnknown, m2: rightUnknown } },
    { measurements: { m1: { ...rightUnknown, entityId: 'another-lipstick' }, m2: bottomUnknown } },
    { measurements: { m1: { ...rightUnknown, cropImageVersionId: bottomCrop }, m2: bottomUnknown } },
    { measurements: { m1: { ...rightUnknown, edge: 'bottom' }, m2: bottomUnknown } },
  ]
  for (const value of invalid) {
    assert.ok(validateJsonSchemaValue(parameters, value).length)
    assert.equal(evidence.boundSchema.safeParse(value).success, false)
  }
})

test('complete unknown results decode in binding order and leave both endpoint checks unresolved', () => {
  const evidence = sourceEvidence(), parameters = wallpaperInspectionToolSchema(evidence.boundSchema)
  const wire = { measurements: { m2: bottomUnknown, m1: rightUnknown } }
  assert.deepEqual(validateJsonSchemaValue(parameters, wire), [])
  const parsed = evidence.boundSchema.parse(wire)
  const canonical = evidence.decodeBound(parsed)
  assert.deepEqual(evidence.boundSchema.parse(JSON.parse(JSON.stringify(parsed))), parsed, 'Saved wire results remain valid for the same committed-response parser.')
  assert.equal(evidence.boundSchema.safeParse(canonical).success, false, 'Canonical consumer rows cannot replace the original wire receipt.')
  assert.deepEqual(canonical.measurements.map(row => [row.cropImageVersionId, row.edge, row.status]), [[rightCrop, 'right', 'unknown'], [bottomCrop, 'bottom', 'unknown']])
  assert.equal(evidence.schema.safeParse(canonical).success, true)
  assert.ok(canonical.measurements.every(row => !Object.hasOwn(row, 'entityId')))
  const plan = wallpaperPlanSchema.parse({
    version: 1, imageVersionId: sourceId, mode: 'single', subject: 'Black lipstick', evidence: 'Protocol fixture; no pixel acceptance is inferred.',
    priorities: [], anchors: [], truncations: [], uncertainties: [],
    regions: [{ entityId, name: 'Black lipstick', role: 'subject', rect: { x: 0.3, y: 0.3, width: 0.2, height: 0.3 } }],
    objectRoles: [{ entityId, name: 'Black lipstick', role: 'primary', evidence: 'Protocol fixture.', sourceEdges: [], rect: { x: 0.3, y: 0.3, width: 0.2, height: 0.3 } }],
    placement: { scale: 1, left: 0, top: 0 }, reason: 'Keep both source endpoint checks unresolved.',
  })
  const admitted = applyWallpaperSourceEdges(plan, targets, { bindings: evidence.bindings, measurements: canonical.measurements })
  assert.deepEqual(admitted.unresolved, targets)
  assert.deepEqual(admitted.plan, plan)
})

test('only an actual discarded-strip binding permits clear while measured pixels retain their owner checks', () => {
  const evidence = sourceEvidence([{ ...targets[0], entityId, name: 'Black lipstick', edge: 'right', rect, cropBoundary: 0.9 }, { entityId, name: 'Black lipstick', edge: 'bottom', rect }])
  const parameters = wallpaperInspectionToolSchema(evidence.boundSchema)
  const clear = { entityId, cropImageVersionId: rightCrop, edge: 'right', status: 'clear' }
  const wire = { measurements: { m1: clear, m2: bottomUnknown } }
  assert.deepEqual(validateJsonSchemaValue(parameters, wire), [])
  const canonical = evidence.decodeBound(evidence.boundSchema.parse(wire))
  assert.equal(evidence.schema.safeParse(canonical).success, true)
  const wrongClear = { measurements: { m1: clear, m2: { entityId, cropImageVersionId: bottomCrop, edge: 'bottom', status: 'clear' } } }
  assert.ok(validateJsonSchemaValue(parameters, wrongClear).length)
  assert.equal(evidence.boundSchema.safeParse(wrongClear).success, false)
  assert.equal(evidence.boundSchema.safeParse({ measurements: { m1: { entityId, cropImageVersionId: rightCrop, edge: 'right', status: 'measured', coordinate: 1.1, part: 'Visible outer edge' }, m2: bottomUnknown } }).success, false)
})

test('new bound prompts have distinct frozen versions and legacy array prompt versions remain available', () => {
  assert.equal(wallpaperBoundSourceOutlinePrompt.version, 'wallpaper-source-outline-visible-v5')
  assert.equal(wallpaperSourceExtremaPromptV2.version, 'wallpaper-source-extrema-v2')
  assert.equal(wallpaperSourceCropBoundaryPromptV2.version, 'wallpaper-source-crop-boundary-v2')
  assert.equal(wallpaperEfficientSourceOutlinePrompt.version, 'wallpaper-source-outline-visible-v4')
  assert.equal(wallpaperSourceExtremaPrompt.version, 'wallpaper-source-extrema-v1')
  assert.equal(wallpaperSourceCropBoundaryPrompt.version, 'wallpaper-source-crop-boundary-v1')
})

test('resolved coverage excludes unknown, crop-truncated and misbound source endpoints', () => {
  const plan = wallpaperPlanSchema.parse({ version: 1, imageVersionId: sourceId, mode: 'single', subject: 'Lipstick', evidence: 'A complete source object.',
    priorities: [], anchors: [], truncations: [], uncertainties: [], regions: [], placement: { scale: 1, left: 0, top: 0 }, reason: 'Inspect the source.',
    objectRoles: [{ entityId, name: 'Black lipstick', role: 'primary', evidence: 'Source identity.', sourceEdges: [], rect: { x: 0.3, y: 0.3, width: 0.2, height: 0.3 } }] })
  const requested = [{ ...targets[0]!, cropBoundary: 0.9 }, targets[1]!]
  const evidence = sourceEvidence(requested)
  const clear = { entityId, cropImageVersionId: rightCrop, edge: 'right' as const, status: 'clear' as const }
  const unknown = applyWallpaperSourceEdges(plan, requested, { bindings: evidence.bindings, measurements: [clear, { ...bottomUnknown, edge: 'bottom', status: 'unknown' }] })
  assert.deepEqual(unknown.resolved, [requested[0]])
  assert.deepEqual(unknown.unresolved, [requested[1]])
  const cut = applyWallpaperSourceEdges(plan, [targets[1]!], { bindings: [{ ...evidence.bindings[1]!, rect: { x: 0, y: 0, width: 1, height: 0.7 } }],
    measurements: [{ entityId, cropImageVersionId: bottomCrop, edge: 'bottom', status: 'measured', coordinate: 1, part: 'Endpoint leaves this crop.' }] })
  assert.deepEqual(cut.resolved, [])
  assert.deepEqual(cut.unresolved, [targets[1]])
  for (const binding of [{ ...evidence.bindings[0]!, entityId: 'another-object' }, { ...evidence.bindings[0]!, edge: 'bottom' as const }]) {
    const wrong = applyWallpaperSourceEdges(plan, [requested[0]!], { bindings: [binding], measurements: [clear] })
    assert.deepEqual(wrong.resolved, [])
    assert.deepEqual(wrong.unresolved, [requested[0]])
  }
})
