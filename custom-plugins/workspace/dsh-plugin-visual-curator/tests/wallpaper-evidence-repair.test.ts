/** Incorrect point ownership and hard-safe layout retain actionable failures. */
import assert from 'node:assert/strict'
import test from 'node:test'
import sharp from 'sharp'
import { wallpaperSegmentationPlanSchema } from '../src/host/wallpaper-segmentation.ts'
import { wallpaperMaskConflicts, wallpaperMaskDiagnostic, wallpaperMaskRepairPrompts, wallpaperSegmentationAuditSchema } from '../src/host/wallpaper-mask-repair.ts'
import { sourceStructureV2Schema, sourceSegmentationEvidenceSchema } from '../src/shared/segmentation.ts'
import { wallpaperActualBoundary } from '../src/host/wallpaper-boundary.ts'
import { resolveWallpaperProcessing } from '../src/shared/wallpaper-policy.ts'
import { wallpaperSubjectBounds, wallpaperPracticalRegionBoundary, fitWallpaperPlacement, wallpaperGeometry } from '../src/shared/wallpaper-geometry.ts'
import { wallpaperSettingsSchema } from '../src/shared/wallpaper.ts'

const graph = sourceStructureV2Schema.parse({ version: 'entity-structure-v2', parts: [{ partId: 'body', entityId: 'object', name: 'Whole visible body' }], relations: [] })

test('nine semantic parts need no repeated or invented ninth prompt point', () => {
  const proposal = { imageVersionId: 'source', sourceType: 'still-life', mode: 'single', sourceMedium: 'graphic', subject: 'One object with nine visible parts',
    objectRoles: [{ entityId: 'object', name: 'Object', role: 'primary', safetyClass: 'general', evidence: 'Independent declared fixture.', rect: { x: 0.1, y: 0.1, width: 0.8, height: 0.8 }, sourceEdges: [], sourceIntent: { framing: 'whole', visibility: 'visible', preserve: ['All visible parts'], relationships: [] } }],
    focalSubject: { name: 'Object', entityIds: ['object'], reason: 'One physical object.' }, sourceStructure: { ...graph, parts: Array.from({ length: 9 }, (_, index) => ({ partId: `part-${index}`, entityId: 'object', name: `Visible part ${index}` })) },
    truncations: [], uncertainties: [], backgroundBrief: { version: 'background-only-v1', setting: 'Plain', light: 'Flat', palette: 'Blue', texture: 'Flat', perspective: 'Frontal' }, editPrompt: 'Retain the object.',
    segmentationPrompts: [{ entityId: 'object', positive: [{ x: 0.4, y: 0.4 }], negative: [{ x: 0.02, y: 0.02 }] }] }
  const value = wallpaperSegmentationPlanSchema('source', undefined, 'mediapipe-interactive-v3').parse(proposal)
  assert.equal(value.sourceStructure?.parts.length, 9)
  assert.equal(value.segmentationPrompts[0]?.positive.length, 1)
})

test('a wrong provisional positive can become an exclusion without changing part identity', () => {
  const before = structuredClone(graph)
  const audit = wallpaperSegmentationAuditSchema(['object'], graph).parse({ entities: [{ entityId: 'object', result: 'wrong-entity', reason: 'Old point selected the neighboring petal.', correction: { roi: { x: 0, y: 0, width: 1, height: 1 }, positive: [{ x: 0.5, y: 0.8 }], negative: [{ x: 0.5, y: 0.4 }] } }] })
  const prompts = wallpaperMaskRepairPrompts([{ entityId: 'object', positive: [{ x: 0.5, y: 0.4 }], negative: [{ x: 0, y: 0 }] }], audit.entities)
  assert.deepEqual(prompts[0]?.positive, [{ x: 0.5, y: 0.8 }])
  assert.deepEqual(prompts[0]?.negative, [{ x: 0, y: 0 }, { x: 0.5, y: 0.4 }])
  assert.deepEqual(graph, before)
})

test('opaque independent masks cannot receive accepted when they claim the same visible pixels', () => {
  const masks = [{ entityId: 'object', pixels: Uint8Array.from([255, 255, 255, 0]) }, { entityId: 'neighbor', pixels: Uint8Array.from([255, 255, 0, 0]) }]
  const conflicts = wallpaperMaskConflicts(masks, 2, 2, 0.15, graph)
  assert.equal(conflicts[0]?.intersectionPixels, 2)
  assert.equal(conflicts[0]?.smallerMaskRatio, 1)
  assert.equal(wallpaperSegmentationAuditSchema(['object'], graph, conflicts).safeParse({ entities: [{ entityId: 'object', result: 'accepted', reason: 'Tool succeeded.', correction: null }] }).success, false)
  const transparent = sourceStructureV2Schema.parse({ ...graph, relations: [{ fromEntityId: 'object', toEntityId: 'neighbor', kind: 'transparent-through', evidence: 'A genuinely transparent front object shows the rear one.' }] })
  assert.deepEqual(wallpaperMaskConflicts(masks, 2, 2, 0.15, transparent), [])
})

test('point diagnostics retain original color inside the candidate rather than tinting its whole interior', async () => {
  const width = 300, height = 300, source = await sharp({ create: { width, height, channels: 3, background: { r: 190, g: 77, b: 1 } } }).png().toBuffer()
  const image = await wallpaperMaskDiagnostic(source, new Uint8Array(width * height).fill(255), width, height, { entityId: 'object', positive: [{ x: 0.1, y: 0.1 }], negative: [{ x: 0.9, y: 0.9 }] })
  const pixel = await sharp(image).extract({ left: 150, top: 150, width: 1, height: 1 }).removeAlpha().raw().toBuffer()
  assert.deepEqual([...pixel], [190, 77, 1])
})

test('explicit fixed-safe geometry contains the complete group while default direct-crop preserves soft guides', () => {
  const defaultDirect = resolveWallpaperProcessing(undefined, undefined, 'direct-crop-v1')
  assert.equal(defaultDirect.subjectSafety, undefined)
  const processing = resolveWallpaperProcessing({ subjectSafety: { version: 'fixed-safe-v1' } }, undefined, 'direct-crop-v1')
  const settings = wallpaperSettingsSchema.parse({ width: 1845, height: 3280, safe: { left: 258, top: 1032, width: 1329, height: 1686 }, compositionPolicy: { version: 'category-aware-v2', generalFillRatio: 0.92 }, processing })
  assert.equal(wallpaperSubjectBounds(settings, 'general').left, 258)
  const region = { name: 'Object', role: 'subject' as const, safetyClass: 'general' as const, left: 257.936, top: 1100, width: 800, height: 800 }
  assert.deepEqual(wallpaperPracticalRegionBoundary(region, settings)?.hard, [])
  assert.ok(wallpaperPracticalRegionBoundary({ ...region, left: 96 }, settings)?.hard.length)
  assert.ok(wallpaperActualBoundary({ imageVersionId: 'actual', regions: [{ entityId: 'object', name: 'Foliage', role: 'subject', scope: 'peripheral', rect: { x: 0.01, y: 0.4, width: 0.3, height: 0.2 } }] }, 'single', settings).hard.length)
  const legacy = { ...settings, processing: { ...processing, subjectSafety: undefined } }
  assert.equal(wallpaperSubjectBounds(legacy, 'general').left, 0)
  const observed = { version: 1 as const, evidence: 'Independently declared source bounds.', imageVersionId: 'source', mode: 'single' as const, regions: [{ name: 'Object', role: 'subject' as const, safetyClass: 'general' as const, rect: { x: 0.1, y: 0.12, width: 0.76, height: 0.4 } }], truncations: [], subject: 'Object', priorities: [], anchors: [], uncertainties: [], reason: 'Independent broad source bounds.' }
  const plan = { ...observed, placement: fitWallpaperPlacement({ width: 1845, height: 3280 }, observed, settings, 'subject-first-v2') }
  assert.deepEqual(wallpaperGeometry({ width: 1845, height: 3280 }, plan, settings).checks, [])
})

test('conflict-deferred neighbors are audited with their saved masks after only the incorrect entity is resegmented', () => {
  const prompt = (entityId: string) => ({ entityId, positive: [{ x: 0.5, y: 0.5 }], negative: [{ x: 0, y: 0 }] })
  const mask = (entityId: string, revision: number) => ({ entityId, maskId: entityId + revision, overlayId: 'overlay-' + entityId + revision, rect: { x: 0.1, y: 0.1, width: 0.4, height: 0.4 }, foregroundPixels: 4, segmentMs: 1, pointChecks: { missingPositive: [], selectedNegative: [] } })
  const original = [mask('correct', 0), mask('incorrect', 0)], changed = mask('incorrect', 1)
  const initialAudit = [{ entityId: 'correct', result: 'uncertain', reason: 'Wait for the neighboring mask conflict to be resolved.', correction: null }, { entityId: 'incorrect', result: 'wrong-entity', reason: 'Incorrect seed.', correction: { roi: { x: 0, y: 0, width: 1, height: 1 }, positive: [{ x: 0.6, y: 0.6 }], negative: [{ x: 0.5, y: 0.5 }] } }]
  const accepted = ['correct', 'incorrect'].map(entityId => ({ entityId, result: 'accepted', reason: 'Now checked against actual source pixels.', correction: null }))
  const value = { version: 'mediapipe-interactive-v3', sourceImageVersionId: 'source', sourceDigest: 'source-digest', identityDigest: 'identity', modelSha256: 'model', runtimeVersion: '1.2.3', loadMs: 1, imageMs: 1, totalMs: 2,
    structure: { version: 'entity-structure-v2', parts: ['correct', 'incorrect'].map(entityId => ({ entityId, partId: entityId + '-body', name: 'Visible body' })), relations: [] },
    prompts: [prompt('correct'), prompt('incorrect')], masks: [original[0], changed], repair: { startedAt: 0, deadlineAt: 100, stop: 'complete' }, review: { requestId: 'audit-1', entities: accepted.map(({ correction: _correction, ...entity }) => entity) },
    rounds: [{ round: 0, requestId: 'mask-0', changedEntityIds: ['correct', 'incorrect'], prompts: [prompt('correct'), prompt('incorrect')], masks: original, audit: { requestId: 'audit-0', requestIds: ['audit-0'], entities: initialAudit } },
      { round: 1, requestId: 'mask-1', changedEntityIds: ['incorrect'], auditEntityIds: ['correct', 'incorrect'], prompts: [prompt('incorrect')], masks: [changed], audit: { requestId: 'audit-1', requestIds: ['audit-1'], entities: accepted } }] }
  assert.equal(sourceSegmentationEvidenceSchema.safeParse(value).success, true)
  const alreadyAccepted = structuredClone(value)
  alreadyAccepted.rounds[0]!.audit.entities[0]!.result = 'accepted'
  assert.equal(sourceSegmentationEvidenceSchema.safeParse(alreadyAccepted).success, false)
})

test('a full prompt budget retains all new corrections and resamples only the failed version 3 entity', () => {
  const positive = [{ x: 0.36, y: 0.26 }, { x: 0.72, y: 0.29 }, { x: 0.4, y: 0.41 }, { x: 0.69, y: 0.39 }, { x: 0.43, y: 0.12 }, { x: 0.78, y: 0.16 }]
  const fresh = [{ x: 0.12, y: 0.22 }, { x: 0.25, y: 0.16 }, { x: 0.44, y: 0.06 }]
  const original = [{ entityId: 'object', positive, negative: [{ x: 0.5, y: 0.85 }] }, { entityId: 'neighbor', positive: [{ x: 0.45, y: 0.545 }], negative: [{ x: 0.1, y: 0.1 }] }]
  const before = structuredClone(original), identity = structuredClone(graph)
  const audit = wallpaperSegmentationAuditSchema(['object', 'neighbor'], graph).parse({ entities: [
    { entityId: 'object', result: 'missing-parts', reason: 'Actual review supplied three samples on missing connected leaves.', correction: { roi: { x: 0.03, y: 0, width: 0.63, height: 0.3 }, positive: fresh, negative: [] } },
    { entityId: 'neighbor', result: 'accepted', reason: 'The separate strand is already covered.', correction: null },
  ] }).entities
  const changed = wallpaperMaskRepairPrompts(original, audit, graph)
  assert.equal(changed.length, 1); assert.equal(changed[0]?.entityId, 'object'); assert.equal(changed[0]?.positive.length, 8)
  for (const point of fresh) assert.ok(changed[0]?.positive.some(other => other.x === point.x && other.y === point.y))
  assert.ok(changed[0]?.positive.some(point => point.x === 0.69 && point.y === 0.39))
  assert.deepEqual(original, before); assert.deepEqual(graph, identity)
  assert.deepEqual(wallpaperMaskRepairPrompts(original, audit), [])
  assert.deepEqual(wallpaperMaskRepairPrompts(changed, audit.filter(entity => entity.entityId === 'object'), graph), [])
})

test('saturated exclusion samples retain every new exclusion and remove opposing labels', () => {
  const negative = Array.from({ length: 8 }, (_, index) => ({ x: index / 10, y: 0.9 }))
  const prior = [{ entityId: 'object', positive: [{ x: 0.4, y: 0.4 }, { x: 0.5, y: 0.5 }], negative }]
  const audit = wallpaperSegmentationAuditSchema(['object'], graph).parse({ entities: [{ entityId: 'object', result: 'wrong-entity', reason: 'An old positive belongs to a neighbor.', correction: { roi: { x: 0, y: 0, width: 1, height: 1 }, positive: [{ x: 0.5, y: 0.9 }], negative: [{ x: 0.4, y: 0.4 }, { x: 0.6, y: 0.4 }] } }] }).entities
  const changed = wallpaperMaskRepairPrompts(prior, audit, graph)
  assert.equal(changed[0]?.negative.length, 8)
  assert.ok(changed[0]?.negative.some(point => point.x === 0.4 && point.y === 0.4))
  assert.ok(changed[0]?.negative.some(point => point.x === 0.6 && point.y === 0.4))
  assert.equal(changed[0]?.positive.some(point => point.x === 0.4 && point.y === 0.4), false)
  assert.equal(changed[0]?.negative.some(point => point.x === 0.5 && point.y === 0.9), false)
})
