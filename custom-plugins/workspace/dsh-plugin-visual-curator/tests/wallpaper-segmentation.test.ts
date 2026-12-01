/** Independent semantic examples exercise entity ownership and bounded mask correction rules. */
import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import { wallpaperSegmentationPlanSchema } from '../src/host/wallpaper-segmentation.ts'
import { wallpaperMaskPointChecks, wallpaperMaskRepairPrompts, wallpaperSegmentationAuditSchema } from '../src/host/wallpaper-mask-repair.ts'
import { sourceStructureSchema, sourceSegmentationPolicySchema, sourceSegmentationEvidenceSchema, sourceSegmentationPromptsSchema, wallpaperSegmentationPrompts, wallpaperSegmentationPromptsSchema } from '../src/shared/segmentation.ts'

const positive = { x: 0.25, y: 0.25 }, negative = { x: 0.9, y: 0.9 }
const cases = [
  { name: 'one organic assembly with different colors', entities: [['plant', ['head', 'stem', 'leaf']]], relations: [] },
  { name: 'independent food and its supporting vessel', entities: [['food', ['portion']], ['vessel', ['rim', 'base']]], relations: [{ fromEntityId: 'vessel', toEntityId: 'food', kind: 'supports' }] },
  { name: 'one product body and a separate touching cap', entities: [['product', ['body', 'tip']], ['cap', ['shell']]], relations: [{ fromEntityId: 'cap', toEntityId: 'product', kind: 'touches' }] },
  { name: 'one occluded object has two disconnected visible portions', entities: [['object', ['upper', 'lower']], ['screen', ['panel']]], relations: [{ fromEntityId: 'screen', toEntityId: 'object', kind: 'occludes' }] },
  { name: 'a fine integral attachment remains with its owner', entities: [['instrument', ['body', 'thin-attachment']]], relations: [] },
  { name: 'holes and transparent parts preserve one object identity', entities: [['vessel', ['rim', 'handle', 'foot']]], relations: [] },
] as const

function plan(index = 0) {
  const row = cases[index]
  if (!row) throw new Error('Unknown independent semantic example.')
  const parts: z.infer<typeof sourceStructureSchema>['parts'] = row.entities.flatMap(([entityId, names], entityIndex) => names.map((name, index) => ({ partId: `${entityId}-${name}`, entityId, name, seed: { x: 0.25 + entityIndex * 0.4 + index * 0.06, y: 0.25 + index * 0.15 } })))
  return { imageVersionId: 'source', sourceType: 'still-life', mode: row.entities.length === 1 ? 'single' : 'group', sourceMedium: 'graphic', subject: row.name,
    objectRoles: row.entities.map(([entityId]) => ({ entityId, name: entityId, role: entityId === 'screen' || index === 1 && entityId === 'vessel' ? 'supporting' : 'primary', safetyClass: 'general', evidence: 'Independently declared visible object.', rect: { x: 0.1, y: 0.1, width: 0.7, height: 0.7 }, sourceEdges: [], sourceIntent: { framing: 'whole', visibility: 'visible', preserve: ['All visible parts'], relationships: [] } })),
    focalSubject: { name: 'Declared focus group', entityIds: row.entities.filter(([id]) => id !== 'screen' && !(index === 1 && id === 'vessel')).map(([id]) => id), reason: 'The independent example declares these members.' },
    sourceStructure: sourceStructureSchema.parse({ version: 'entity-structure-v1', parts, relations: row.relations.map(relation => ({ ...relation })) }), truncations: [], uncertainties: [], backgroundBrief: { version: 'background-only-v1', setting: 'Plain field', light: 'Flat', palette: 'Blue', texture: 'Flat', perspective: 'Frontal' }, editPrompt: 'Keep the declared objects.',
    segmentationPrompts: row.entities.filter(([id]) => id !== 'screen' && !(index === 1 && id === 'vessel')).map(([entityId]) => ({ entityId, positive: parts.filter(part => part.entityId === entityId).map(part => part.seed), negative: [negative] })) }
}

for (const [index, row] of cases.entries()) test(`versioned source identity: ${row.name}`, () => {
  const value = wallpaperSegmentationPlanSchema('source', undefined, 'mediapipe-interactive-v2').parse(plan(index))
  assert.equal(value.objectRoles.length, row.entities.length)
  assert.deepEqual(value.focalSubject.entityIds, value.objectRoles.filter(object => object.role === 'primary').map(object => object.entityId))
  assert.ok('sourceStructure' in value)
  assert.deepEqual(value.sourceStructure, plan(index).sourceStructure)
})

test('part ownership, positive seeds and relationship endpoints reject inconsistent model submissions', () => {
  const schema = wallpaperSegmentationPlanSchema('source', undefined, 'mediapipe-interactive-v2')
  const missingParts = plan(); missingParts.sourceStructure.parts = []
  assert.equal(schema.safeParse(missingParts).success, false)
  const wrongOwner = plan(); wrongOwner.sourceStructure.parts[0]!.entityId = 'missing'
  assert.equal(schema.safeParse(wrongOwner).success, false)
  const excludedPart = plan(); excludedPart.segmentationPrompts[0]!.negative.push(positive)
  assert.equal(schema.safeParse(excludedPart).success, false)
  const lostPart = plan(); lostPart.segmentationPrompts[0]!.positive = [positive]
  assert.equal(schema.safeParse(lostPart).success, false)
  const duplicate = plan(); duplicate.sourceStructure.parts.push({ ...duplicate.sourceStructure.parts[0]! })
  assert.equal(schema.safeParse(duplicate).success, false)
  const badRelation = plan(1); badRelation.sourceStructure.relations[0]!.toEntityId = 'missing'
  assert.equal(schema.safeParse(badRelation).success, false)
})

test('repair keeps accepted identities and never changes frozen semantic ownership', () => {
  const value = plan(), schema = wallpaperSegmentationPlanSchema('source', undefined, 'mediapipe-interactive-v2')
  const accepted = schema.parse(value)
  const changed = structuredClone(value); changed.sourceStructure.parts[0]!.name = 'A replacement part'
  assert.equal(wallpaperSegmentationPlanSchema('source', accepted.objectRoles, 'mediapipe-interactive-v2', value.sourceStructure).safeParse(changed).success, false)
})

test('point binding reports missing, extra and repeated IDs without changing declared roles', () => {
  const value = plan(1), schema = wallpaperSegmentationPlanSchema('source', undefined, 'mediapipe-interactive-v2')
  const original = structuredClone(value)
  const prompt = value.segmentationPrompts[0]
  assert.ok(prompt)
  const diagnostic = (prompts: z.infer<typeof sourceSegmentationPromptsSchema>) => {
    const result = schema.safeParse({ ...value, segmentationPrompts: prompts })
    assert.equal(result.success, false)
    assert.ok(result.error)
    return result.error.issues.find(issue => issue.path[0] === 'segmentationPrompts')?.message
  }
  assert.match(diagnostic([prompt, { ...prompt, entityId: 'vessel' }]) ?? '', /Missing IDs: \[\]; Extra IDs: \["vessel"\]; Duplicate IDs: \[\]/)
  assert.match(diagnostic([{ ...prompt, entityId: 'undeclared' }]) ?? '', /Missing IDs: \["food"\]; Extra IDs: \["undeclared"\]; Duplicate IDs: \[\]/)
  assert.match(diagnostic([prompt, prompt]) ?? '', /Missing IDs: \[\]; Extra IDs: \[\]; Duplicate IDs: \["food"\]/)
  assert.match(diagnostic([prompt, prompt, { ...prompt, entityId: 'vessel' }]) ?? '', /Extra IDs: \["vessel"\]; Duplicate IDs: \["food"\]/)
  assert.deepEqual(value, original)
  assert.equal(schema.safeParse(original).success, true)
  const parameter = z.toJSONSchema(schema, { unrepresentable: 'any' }).properties?.segmentationPrompts
  assert.ok(typeof parameter === 'object')
  assert.match(parameter.description ?? '', /Exclude supporting and undeclared IDs/)
})

test('local correction admits only failed entities and source points inside the dispute', () => {
  const graph = plan().sourceStructure, schema = wallpaperSegmentationAuditSchema(['plant'], graph)
  const row = { entityId: 'plant', result: 'missing-parts', reason: 'A visible end is missing.', correction: { roi: { x: 0.4, y: 0.1, width: 0.2, height: 0.3 }, positive: [{ x: 0.5, y: 0.25 }], negative: [] } }
  assert.equal(schema.safeParse({ entities: [row] }).success, true)
  assert.equal(schema.safeParse({ entities: [{ ...row, result: 'accepted' }] }).success, false)
  assert.equal(schema.safeParse({ entities: [{ ...row, entityId: 'neighbor' }] }).success, false)
  assert.equal(schema.safeParse({ entities: [{ ...row, correction: { ...row.correction, positive: [{ x: 0.8, y: 0.25 }] } }] }).success, false)
  assert.equal(schema.safeParse({ entities: [{ ...row, correction: { roi: { x: 0, y: 0, width: 1, height: 1 }, positive: [], negative: [positive] } }] }).success, false)
})

test('correction returns changed entities only, preserves accepted neighbors and stops repeated points', () => {
  const prompts = [{ entityId: 'plant', positive: [positive], negative: [negative] }, { entityId: 'neighbor', positive: [{ x: 0.6, y: 0.7 }], negative: [negative] }], frozen = structuredClone(prompts)
  const audit = wallpaperSegmentationAuditSchema(['plant', 'neighbor'], plan().sourceStructure).parse({ entities: [
    { entityId: 'plant', result: 'missing-parts', reason: 'A visible part is missing.', correction: { roi: { x: 0.4, y: 0.1, width: 0.2, height: 0.3 }, positive: [{ x: 0.5, y: 0.25 }], negative: [] } },
    { entityId: 'neighbor', result: 'accepted', reason: 'The separate object is covered.', correction: null },
  ] }).entities
  const changed = wallpaperMaskRepairPrompts(prompts, audit)
  assert.deepEqual(changed, [{ entityId: 'plant', positive: [positive, { x: 0.5, y: 0.25 }], negative: [negative] }])
  assert.deepEqual(prompts, frozen)
  assert.deepEqual(wallpaperMaskRepairPrompts(changed, audit.filter(row => row.entityId === 'plant')), [])
})

test('actual mask pixels expose missed integral seeds and included background points without claiming semantic accuracy', () => {
  const mask = new Uint8Array(16)
  mask[5] = 255; mask[15] = 255
  assert.deepEqual(wallpaperMaskPointChecks(mask, 4, 4, { entityId: 'object', positive: [positive, { x: 0.75, y: 0.25 }], negative: [negative] }), { missingPositive: [{ x: 0.75, y: 0.25 }], selectedNegative: [negative] })
})

test('historical policies and prompt bundles gain neither implicit repair nor semantic revisions', () => {
  assert.equal('repair' in sourceSegmentationPolicySchema.parse({ version: 'mediapipe-interactive-v1' }), false)
  assert.equal(sourceSegmentationPolicySchema.parse({ version: 'mediapipe-interactive-v2' }).version, 'mediapipe-interactive-v2')
  assert.deepEqual(wallpaperSegmentationPromptsSchema.parse(wallpaperSegmentationPrompts), wallpaperSegmentationPrompts)
  assert.equal(sourceSegmentationEvidenceSchema.safeParse({ version: 'mediapipe-interactive-v2' }).success, false)
})

test('an unsupported or objectless source can stop without inventing a part or prompt', () => {
  const sample = { ...plan(), sourceType: 'unsupported', mode: 'uncertain', objectRoles: [], focalSubject: { name: 'No confirmed object', entityIds: [], reason: 'No discrete supported still-life entity is confirmed.' }, sourceStructure: { version: 'entity-structure-v1', parts: [], relations: [] }, segmentationPrompts: [], uncertainties: ['Unsupported source type.'] }
  const parsed = wallpaperSegmentationPlanSchema('source', undefined, 'mediapipe-interactive-v2').safeParse(sample)
  assert.equal(parsed.success, true, JSON.stringify(parsed.error?.issues))
})

test('durable mask history rejects replacing an accepted entity or qualifying an unaudited correction', () => {
  const mask = { entityId: 'plant', maskId: 'mask-0', overlayId: 'overlay-0', rect: { x: 0.1, y: 0.1, width: 0.7, height: 0.7 }, foregroundPixels: 49, segmentMs: 1, pointChecks: { missingPositive: [], selectedNegative: [] } }
  const prompts = plan().segmentationPrompts
  const audit = { requestId: 'audit-0', requestIds: ['audit-0'], entities: [{ entityId: 'plant', result: 'accepted', reason: 'Known fixture selection.', correction: null }] }
  const value = { version: 'mediapipe-interactive-v2', sourceImageVersionId: 'original', sourceDigest: 'source-digest', identityDigest: 'semantic-digest', modelSha256: 'model', runtimeVersion: '1.2.3', structure: plan().sourceStructure, prompts, loadMs: 1, imageMs: 1, totalMs: 1, masks: [mask], rounds: [{ round: 0, requestId: 'segment-0', changedEntityIds: ['plant'], prompts, masks: [mask], audit }], review: { requestId: 'audit-0', entities: [{ entityId: 'plant', result: 'accepted', reason: 'Known fixture selection.' }] } }
  assert.equal(sourceSegmentationEvidenceSchema.safeParse(value).success, true)
  const replaced = { ...mask, maskId: 'mask-1', overlayId: 'overlay-1' }
  assert.equal(sourceSegmentationEvidenceSchema.safeParse({ ...value, masks: [replaced], rounds: [...value.rounds, { round: 1, requestId: 'segment-1', changedEntityIds: ['plant'], prompts, masks: [replaced] }] }).success, false)
  assert.equal(sourceSegmentationEvidenceSchema.safeParse({ ...value, rounds: [{ ...value.rounds[0], audit: undefined }], repair: { startedAt: 0, deadlineAt: 10, stop: 'complete' } }).success, false)
})
