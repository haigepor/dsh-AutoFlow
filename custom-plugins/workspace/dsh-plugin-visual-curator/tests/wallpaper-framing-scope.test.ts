/** Scoped framing requests inspect only edge suspects while retaining all other source facts and frozen replay behavior. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { applyWallpaperFramingInspection, wallpaperFramingInspectionSchema } from '../src/shared/wallpaper-framing.ts'
import { wallpaperFramingObservationSchema } from '../src/shared/wallpaper.ts'

function fixture() {
  const objects = [
    { entityId: 'powder', name: 'Powder compact', rect: { x: 0, y: 0.6, width: 0.3, height: 0.3 }, sourceEdges: ['left'] },
    { entityId: 'brush', name: 'Makeup brush', rect: { x: 0.75, y: 0.3, width: 0.25, height: 0.2 }, sourceEdges: ['right'] },
    { entityId: 'red-lipstick', name: 'Red lipstick', rect: { x: 0.35, y: 0.35, width: 0.08, height: 0.2 }, sourceEdges: [] },
    { entityId: 'orange-lipstick', name: 'Orange lipstick', rect: { x: 0.5, y: 0.2, width: 0.07, height: 0.2 }, sourceEdges: [] },
    { entityId: 'concealer', name: 'Concealer', rect: { x: 0.2, y: 0.15, width: 0.09, height: 0.3 }, sourceEdges: [] },
    { entityId: 'palette', name: 'Eye shadow palette', rect: { x: 0.55, y: 0.7, width: 0.2, height: 0.2 }, sourceEdges: [] },
    { entityId: 'bottle', name: 'Foundation bottle', rect: { x: 0.65, y: 0.1, width: 0.08, height: 0.15 }, sourceEdges: [] },
  ]
  const observation = wallpaperFramingObservationSchema.parse({ version: 1, imageVersionId: 'cosmetics', mode: 'group', subject: 'Cosmetics still life', evidence: 'Only the powder and brush contact the original frame.', priorities: ['Keep the seven distinct products.'], anchors: [], truncations: [], uncertainties: [], sourceMedium: 'photograph', reason: 'Retain the original product identities.', editPrompt: 'Extend only the pink background without changing products.',
    objectRoles: objects.map(object => ({ ...object, role: 'primary', safetyClass: 'general', evidence: object.name, sourceIntent: { framing: 'whole', visibility: object.sourceEdges.length ? 'frame-cropped' : 'visible', preserve: [`Preserve ${object.name} and its visible label.`], relationships: ['Keep the original still-life arrangement.'] } })),
    regions: objects.map(object => ({ entityId: object.entityId, name: object.name, role: 'subject', rect: object.rect, safetyClass: 'general' })),
  })
  const crops = [
    { imageVersionId: 'left-native', sourceRect: { x: 0, y: 0.58, width: 0.32, height: 0.34 } },
    { imageVersionId: 'right-native', sourceRect: { x: 0.72, y: 0.28, width: 0.28, height: 0.25 } },
    { imageVersionId: 'unmapped-native' },
    { imageVersionId: 'touching-native', sourceRect: { x: 0.3, y: 0.6, width: 0.1, height: 0.3 } },
  ]
  const ids = crops.map(crop => crop.imageVersionId)
  const scope = ['powder', 'brush']
  const findings = observation.objectRoles.map(object => ({ entityId: object.entityId, rect: object.rect, sourceEdges: object.sourceEdges, evidenceImageVersionIds: [object.entityId === 'brush' ? 'right-native' : 'left-native'], reason: 'Compared the entity with its supplied original crop.', frameEdgeAssessments: object.sourceEdges.map(edge => ({ edge, kind: 'keep-contact' })) }))
  const response = { version: 'wallpaper-source-framing-v1', imageVersionId: observation.imageVersionId, result: 'confirmed', reason: 'Source framing evidence is retained.', findings: findings.filter(finding => scope.includes(finding.entityId)) }
  return { observation, crops, ids, scope, findings, response }
}

test('a scoped framing correction preserves every unrequested entity and its source requirements', () => {
  const { observation, crops, ids, scope, response } = fixture()
  const first = response.findings[0]
  assert.ok(first)
  response.findings[0] = { ...first, rect: { x: 0, y: 0.61, width: 0.31, height: 0.28 } }
  const parsed = wallpaperFramingInspectionSchema(observation, ids, 'verified-v4', crops, scope).parse(response)
  assert.deepEqual(parsed.findings.map(finding => finding.entityId), scope)
  const corrected = applyWallpaperFramingInspection(observation, parsed.findings, 'verified-v4', crops)
  assert.equal(corrected.objectRoles.length, 7)
  assert.equal(corrected.regions.length, 7)
  assert.deepEqual(corrected.priorities, observation.priorities)
  for (const original of observation.objectRoles.filter(object => !scope.includes(object.entityId))) {
    assert.equal(corrected.objectRoles.find(object => object.entityId === original.entityId), original)
    assert.deepEqual(corrected.regions.find(region => region.entityId === original.entityId), observation.regions.find(region => region.entityId === original.entityId))
  }
  assert.deepEqual(corrected.objectRoles.find(object => object.entityId === 'powder')?.sourceIntent, observation.objectRoles.find(object => object.entityId === 'powder')?.sourceIntent)
  assert.deepEqual(corrected.objectRoles.find(object => object.entityId === 'powder')?.rect, response.findings[0]?.rect)
})

test('scoped framing rejects missing entities, foreign identities and citations without overlapping native pixels', () => {
  const { observation, crops, ids, scope, response } = fixture()
  const schema = wallpaperFramingInspectionSchema(observation, ids, 'verified-v4', crops, scope)
  assert.equal(schema.safeParse({ ...response, findings: response.findings.slice(0, 1) }).success, false)
  const first = response.findings[0], second = response.findings[1]
  assert.ok(first && second)
  assert.equal(schema.safeParse({ ...response, findings: [first, first] }).success, false)
  assert.equal(schema.safeParse({ ...response, findings: [{ ...first, entityId: 'red-lipstick' }, second] }).success, false)
  assert.equal(schema.safeParse({ ...response, findings: [{ ...first, entityId: 'foreign-entity' }, second] }).success, false)
  for (const evidenceImageVersionIds of [['right-native'], ['unmapped-native'], ['touching-native'], ['cosmetics'], ['left-native', 'right-native']]) {
    assert.equal(schema.safeParse({ ...response, findings: [{ ...first, evidenceImageVersionIds }, second] }).success, false, `Reject unsupported endpoint citations: ${evidenceImageVersionIds.join(', ')}`)
  }
})

test('omitting scope retains complete-entity frozen replay without adding spatial citation requirements', () => {
  const { observation, crops, ids, findings, response } = fixture()
  const legacy = wallpaperFramingInspectionSchema(observation, ids, 'verified-v4', crops)
  assert.equal(legacy.safeParse(response).success, false)
  assert.equal(legacy.safeParse({ ...response, findings }).success, true)
  assert.equal(wallpaperFramingInspectionSchema(observation, ids, 'verified-v4').safeParse({ ...response, findings }).success, true)
})
