/** V16 records one focal subject without promoting surrounding products or changing historical observations. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import sharp from 'sharp'
import { z } from 'zod'
import { CompatibleVisionProvider } from '../src/media/vision.ts'
import { wallpaperSourceOutlineTargets } from '../src/host/wallpaper-source-edges.ts'
import { wallpaperPlanSchema, wallpaperPlanningObservation, wallpaperRoleObservationOutputSchema } from '../src/shared/wallpaper.ts'

const primaryIds = ['lipstick-red', 'lipstick-coral']
const supportingIds = ['foundation', 'powder-compact', 'powder-case', 'makeup-brush', 'eyeshadow-palette']
const roles = [...primaryIds, ...supportingIds].map((entityId, index) => ({
  entityId, name: entityId, role: index < 2 ? 'primary' : 'supporting', safetyClass: 'general',
  rect: { x: 0.1 + index * 0.11, y: 0.4, width: 0.06, height: 0.15 }, sourceEdges: [],
  evidence: index < 2 ? 'The user-confirmed lipstick pair is the focal product group.' : 'A surrounding cosmetic product stages the lipstick pair.',
  sourceIntent: { framing: 'whole', visibility: 'visible', preserve: ['Keep the visible product appearance'], relationships: [] },
}))
const focalSubject = { name: 'The lipstick pair', entityIds: primaryIds, reason: 'The two lipsticks form one focal product group; five other cosmetics support the arrangement.' }
const input = {
  version: 1, imageVersionId: 'makeup-source', mode: 'group', subject: 'The lipstick pair among supporting cosmetics',
  evidence: 'User-confirmed focal grouping for this fixture.', sourceMedium: 'photograph',
  priorities: [], anchors: [], truncations: [], uncertainties: [], regions: [], objectRoles: roles,
  reason: 'Preserve the focal lipstick pair and keep the other products in the scene.', editPrompt: 'Extend only the existing background.',
  focalSubject,
}
const v16 = () => wallpaperRoleObservationOutputSchema(undefined, true, false, false, undefined, false, false, false, false, false, true)

test('the makeup focal pair protects both lipsticks and does not measure five supporting products', () => {
  const parsed = v16().parse(input), normalized = wallpaperPlanningObservation(parsed)
  assert.deepEqual(normalized.focalSubject, focalSubject)
  assert.deepEqual(wallpaperPlanSchema.parse({ ...normalized, placement: { scale: 1, left: 0, top: 0 } }).focalSubject, focalSubject)
  assert.deepEqual(normalized.objectRoles.filter(object => object.role === 'primary').map(object => object.entityId), primaryIds)
  assert.deepEqual(normalized.objectRoles.filter(object => object.role === 'supporting').map(object => object.entityId), supportingIds)
  assert.ok(normalized.objectRoles.filter(object => object.role === 'supporting').every(object => object.sourceIntent?.layoutFocus === undefined))
  assert.deepEqual(normalized.regions.map(region => region.entityId), primaryIds)
  const targets = wallpaperSourceOutlineTargets(normalized, true)
  assert.deepEqual(targets.map(target => `${target.entityId}:${target.edge}`).sort(), primaryIds.flatMap(entityId => ['left', 'top', 'right', 'bottom'].map(edge => `${entityId}:${edge}`)).sort())
})

test('a focal subject rejects missing, duplicated, unknown and non-primary members', () => {
  const schema = v16()
  const { focalSubject: _focus, ...missing } = input
  assert.equal(schema.safeParse(missing).success, false)
  for (const entityIds of [[], ['lipstick-red'], ['lipstick-red', 'lipstick-red', 'lipstick-coral'], ['lipstick-red', 'unknown-product'], ['lipstick-red', 'foundation']]) {
    assert.equal(schema.safeParse({ ...input, focalSubject: { ...focalSubject, entityIds } }).success, false, JSON.stringify(entityIds))
  }
  assert.equal(schema.safeParse({ ...input, objectRoles: roles.map(object => ({ ...object, role: 'primary' })) }).success, false, 'Promoting every displayed product conflicts with the selected focal pair.')
  const critical = { ...roles[0], entityId: 'lipstick-applicator', role: 'critical-part' }
  assert.equal(schema.safeParse({ ...input, objectRoles: [...roles, critical], focalSubject: { ...focalSubject, entityIds: [...primaryIds, 'lipstick-applicator'] } }).success, false)
  assert.equal(wallpaperPlanningObservation(schema.parse({ ...input, mode: 'single' })).mode, 'group')
})

test('one person uses single mode while a related couple remains one group focus', () => {
  const schema = v16()
  const people = ['person-left', 'person-right'].map((entityId, index) => ({ ...roles[0], entityId, name: entityId, role: 'primary',
    rect: { x: 0.12 + index * 0.46, y: 0.28, width: 0.25, height: 0.5 }, evidence: 'A person in the shared couple portrait.',
  }))
  const couple = { ...input, subject: 'A couple together by the lake', objectRoles: people,
    focalSubject: { name: 'The couple', entityIds: people.map(person => person.entityId), reason: 'Both people jointly form the one portrait subject.' },
  }
  assert.equal(schema.safeParse(couple).success, true)
  const single = { ...couple, mode: 'single', objectRoles: [people[0]], focalSubject: { ...couple.focalSubject, name: 'One person', entityIds: ['person-left'] } }
  assert.equal(schema.safeParse(single).success, true)
  assert.equal(wallpaperPlanningObservation(schema.parse({ ...single, mode: 'group' })).mode, 'single')
  const performer = { ...single, mode: 'group', objectRoles: [people[0],
    { ...roles[0], entityId: 'violin', name: 'Violin', role: 'critical-part' },
    { ...roles[1], entityId: 'bow', name: 'Bow', role: 'critical-part' },
  ] }
  const normalized = wallpaperPlanningObservation(schema.parse(performer))
  assert.equal(normalized.mode, 'single')
  assert.deepEqual(normalized.objectRoles.filter(object => object.role === 'critical-part').map(object => object.entityId), ['violin', 'bow'])
  assert.equal(wallpaperSourceOutlineTargets(normalized, true).length, 12)
})

test('scene, abstract and uncertain focus do not invent foreground entities or bypass car safety', () => {
  for (const mode of ['scene', 'abstract', 'uncertain']) {
    const parsed = v16().parse({ ...input, mode, objectRoles: [], focalSubject: { name: mode, entityIds: [], reason: 'The source has no confirmed discrete foreground subject.' },
      uncertainties: mode === 'uncertain' ? ['Subject identity remains unconfirmed.'] : [],
    })
    const normalized = wallpaperPlanningObservation(parsed)
    assert.equal(normalized.mode, mode)
    assert.deepEqual(normalized.objectRoles, [])
    assert.deepEqual(normalized.focalSubject?.entityIds, [])
    assert.deepEqual(normalized.uncertainties, mode === 'uncertain' ? ['Subject identity remains unconfirmed.'] : [])
  }
  assert.equal(v16().safeParse({ ...input, mode: 'scene', objectRoles: [{ ...roles[0], safetyClass: 'automobile' }], focalSubject: { ...focalSubject, entityIds: [] } }).success, false)
})

test('legacy observations still parse and normalize without adding a focal subject', () => {
  const { focalSubject: _focus, ...legacy } = input
  const schema = wallpaperRoleObservationOutputSchema(undefined, true)
  const normalized = wallpaperPlanningObservation(schema.parse(legacy))
  assert.equal(Object.hasOwn(normalized, 'focalSubject'), false)
  const rawSchema = z.toJSONSchema(schema, { unrepresentable: 'any', io: 'output' })
  assert.equal(Object.hasOwn(z.object({ properties: z.record(z.string(), z.unknown()) }).parse(rawSchema).properties, 'focalSubject'), false)
  assert.equal(schema.safeParse({ ...legacy, objectRoles: roles.map(object => ({ ...object, role: 'primary' })) }).success, true, 'The historical role protocol retains its previous behavior.')
})

for (const version of ['wallpaper-plan-v16', 'wallpaper-plan-v17'] as const) test(`${version} describes focal identity before independent outline measurement without a sourceExtrema request`, async () => {
  const provider = new CompatibleVisionProvider({ endpoint: 'https://fixture.invalid', model: 'fixture', supportsMultiImage: true,
    maxImages: 8, maxImageBytes: 100000, maxRequestBytes: 1000000, maxOutputTokens: 4000, temperature: 0,
  }, { request: async () => { throw new Error('Schema inspection must not call an external model.') } })
  const bytes = await sharp({ create: { width: 12, height: 24, channels: 3, background: '#b85c67' } }).png().toBuffer()
  const descriptor = provider.describeRequest({ requestId: 'focal-v16', taskBrief: 'Find the unique focal subject.', rules: [], images: [{
    imageVersionId: 'makeup-source', digest: createHash('sha256').update(bytes).digest('hex'), role: 'wallpaper-original', mime: 'image/png', bytes,
  }],
    wallpaperPrompt: { version, text: 'Observe identities and provisional rectangles before independent pixel checks.' },
  }, 'wallpaper-plan')
  const output = z.object({ outputSchema: z.object({ properties: z.record(z.string(), z.unknown()), required: z.array(z.string()) }) }).parse(JSON.parse(descriptor.inputText)).outputSchema
  assert.ok(output.required.includes('focalSubject'))
  assert.equal(Object.hasOwn(output.properties, 'sourceExtrema'), false)
  assert.equal(descriptor.promptVersion, version)
  const legacy = provider.describeRequest({ requestId: 'focal-v15-history', taskBrief: 'Keep the original legacy protocol.', rules: [], images: [{
    imageVersionId: 'makeup-source', digest: createHash('sha256').update(bytes).digest('hex'), role: 'wallpaper-original', mime: 'image/png', bytes,
  }], wallpaperPrompt: { version: 'wallpaper-plan-v15', text: 'Frozen legacy observation instructions.' } }, 'wallpaper-plan')
  const legacySchema = z.object({ outputSchema: z.object({ properties: z.record(z.string(), z.unknown()) }) }).parse(JSON.parse(legacy.inputText)).outputSchema
  assert.equal(Object.hasOwn(legacySchema.properties, 'focalSubject'), false)
})

test('focal-subject observation allows omitting redundant handAssessments and presentationAssessments while still rejecting styling demotions when supplied', () => {
  const schema = wallpaperRoleObservationOutputSchema(undefined, true, true, true, undefined, true, true, true, true, false, true)
  const minimal = {
    ...input,
    sourceMedium: 'photograph' as const,
    actionPartIds: [],
    objectRoles: roles.map(object => ({
      ...object,
      safetyClass: 'general' as const,
      sourceIntent: { framing: 'whole' as const, visibility: 'visible' as const, preserve: ['Keep original appearance.'], relationships: [] },
    })),
  }
  const parsed = schema.parse(minimal)
  assert.equal(parsed.focalSubject?.entityIds.length, 2)
  assert.equal(schema.safeParse({
    ...minimal,
    presentationAssessments: [
      { entityId: 'lip-1', kind: 'independent', evidence: 'Primary lipstick.' },
      { entityId: 'lip-2', kind: 'styling', supportsEntityId: 'lip-1', evidence: 'Secondary styling.' },
    ],
  }).success, false)
})
