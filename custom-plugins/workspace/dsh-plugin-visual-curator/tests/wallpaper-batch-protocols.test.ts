/** Actual wallpaper stage schemas must survive the batch submission wrapper before native dispatch. */
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { assertObjectJsonSchema, validateJsonSchemaValue } from '@deepseek-ai/dsh-tools'
import { z } from 'zod'
import { wallpaperInspectionToolSchema } from '../src/host/wallpaper-inspection-tool-schema.ts'
import { wallpaperSourceEdgeEvidence } from '../src/host/wallpaper-source-edges.ts'
import type { VisionInput } from '../src/media/vision.ts'
import { wallpaperDecisionOutputSchema } from '../src/shared/wallpaper-decision.ts'
import { wallpaperPlanDetailOutputSchema } from '../src/shared/wallpaper-detail.ts'
import { wallpaperFramingInspectionSchema } from '../src/shared/wallpaper-framing.ts'
import { wallpaperGenerationBriefOutputSchema } from '../src/shared/wallpaper-generation-brief.ts'
import { wallpaperPreservedInventorySchema, wallpaperPreservedQualitySchema, wallpaperPreservationPlanSchema } from '../src/shared/wallpaper-preservation.ts'
import { wallpaperSourceReplanSchema } from '../src/shared/wallpaper-source-intent.ts'
import { wallpaperFramingObservationSchema, wallpaperObservationPlanSchema, wallpaperPlanSchema, wallpaperRepairObservationPlanSchema, wallpaperReviewOutputSchema, wallpaperRoleObservationOutputSchema } from '../src/shared/wallpaper.ts'

const saved = z.object({ item: z.object({ attempts: z.array(z.object({ plan: wallpaperPlanSchema })).min(1) }) })
  .parse(JSON.parse(await readFile(new URL('./fixtures/station-boundary-pending.json', import.meta.url), 'utf8')))
const plan = saved.item.attempts[0]?.plan
assert.ok(plan)
const sourceId = plan.imageVersionId, outputId = 'batch-protocol-output', cropId = 'batch-protocol-crop'
const sourceRect = { x: 0, y: 0, width: 1, height: 1 }
const details = [{ imageVersionId: cropId, sourceRect }]
const concern = { id: 'source-extent', text: 'Confirm the supplied source endpoint.', scope: 'subject' as const, detailImageVersionIds: [cropId] }
const prepared: VisionInput = {
  requestId: 'batch-protocol-schema-only', taskBrief: 'Structural protocol test; no model or image processing is dispatched.', rules: [],
  wallpaperCoordinates: 'crop-local-v1',
  images: [
    { imageVersionId: sourceId, role: 'wallpaper-original', digest: 'fixture-original', mime: 'image/png', bytes: Buffer.alloc(0) },
    { imageVersionId: cropId, role: 'wallpaper-original-detail-only', digest: 'fixture-crop', mime: 'image/png', bytes: Buffer.alloc(0) },
  ],
  usage: { imageRepresentations: [{ imageVersionId: cropId, sourceImageVersionId: sourceId, sourceRect }] },
}
const target = { entityId: 'station', name: plan.subject, edge: 'left' as const, rect: sourceRect }
const sourceEvidence = wallpaperSourceEdgeEvidence(prepared, [target], [0])
const confirmationEvidence = wallpaperSourceEdgeEvidence(prepared, [{ ...target, cropBoundary: 0.1 }], [0])
const { placement: _placement, ...observation } = plan
const framing = wallpaperFramingObservationSchema.parse({
  ...observation, sourceMedium: 'photograph',
  objectRoles: plan.objectRoles?.map(object => ({ ...object, sourceIntent: { framing: 'whole', visibility: 'visible', preserve: [object.name], relationships: [] } })),
})

const stages: { name: string; schema(): z.ZodType }[] = [
  { name: 'initial observation', schema: () => wallpaperObservationPlanSchema },
  { name: 'repair observation', schema: () => wallpaperRepairObservationPlanSchema },
  { name: 'initial practical-v2 roles and focal subject', schema: () => wallpaperRoleObservationOutputSchema(undefined, true, true, true, undefined, true, true, true, true, false, true) },
  { name: 'role reinspection with source extrema', schema: () => wallpaperRoleObservationOutputSchema(plan.objectRoles, true, true, true, 'photograph', true, true, true, true, true, false) },
  { name: 'visible outline v5 array', schema: () => sourceEvidence.schema },
  { name: 'visible outline v5 required-key submission', schema: () => sourceEvidence.boundSchema },
  { name: 'outer-pixel confirmation required-key submission', schema: () => confirmationEvidence.boundSchema },
  { name: 'scoped verified-v4 framing', schema: () => wallpaperFramingInspectionSchema(framing, [cropId], 'verified-v4', details, framing.objectRoles.map(object => object.entityId)) },
  { name: 'preserve framing', schema: () => wallpaperFramingInspectionSchema(framing, [cropId], undefined, details, framing.objectRoles.map(object => object.entityId)) },
  { name: 'detail v4', schema: () => wallpaperPlanDetailOutputSchema(sourceId, [concern], [cropId], 'wallpaper-plan-detail-v4', details) },
  { name: 'detail v5', schema: () => wallpaperPlanDetailOutputSchema(sourceId, [concern], [cropId], 'wallpaper-plan-detail-v5', details) },
  { name: 'decision v1', schema: () => wallpaperDecisionOutputSchema(sourceId, 1, [concern], ['continue_current_plan', 'inspect_region', 'manual_review'], [sourceId, cropId]) },
  { name: 'decision v2', schema: () => wallpaperDecisionOutputSchema(sourceId, 1, [concern], ['continue_current_plan', 'inspect_region', 'manual_review'], [sourceId, cropId], undefined, 'wallpaper-decision-v2') },
  { name: 'source-only replan', schema: () => wallpaperSourceReplanSchema },
  { name: 'generation brief', schema: () => wallpaperGenerationBriefOutputSchema },
  { name: 'preservation plan', schema: () => wallpaperPreservationPlanSchema },
  { name: 'preserved final quality', schema: () => wallpaperPreservedQualitySchema },
  { name: 'preserved inventory', schema: () => wallpaperPreservedInventorySchema(plan) },
  { name: 'whole-canvas source review v4', schema: () => wallpaperReviewOutputSchema('wallpaper-review-source-v4', [], [sourceId, outputId], outputId, sourceId, true, plan.objectRoles, true, false, plan.mode, true, true, 'extrema-v3') },
  { name: 'practical final review with frozen source extrema', schema: () => wallpaperReviewOutputSchema('wallpaper-review-source-v4', [], [sourceId, outputId], outputId, sourceId, true, plan.objectRoles, false, true, plan.mode, true, true, 'extrema-v3') },
]

for (const stage of stages) test(`native batch proposal supports ${stage.name}`, () => {
  const submission = z.strictObject({ proposal: stage.schema() })
  const parameters = wallpaperInspectionToolSchema(submission)
  assertObjectJsonSchema(parameters)
  assert.deepEqual(parameters.required, ['proposal'])
  assert.ok(parameters.properties?.proposal)
})

test('the actual outline owner retains numeric and required-key validation after native projection', () => {
  const submission = z.strictObject({ proposal: sourceEvidence.boundSchema })
  const parameters = wallpaperInspectionToolSchema(submission)
  const response = { proposal: { measurements: { m1: { entityId: target.entityId, cropImageVersionId: cropId, edge: target.edge, status: 'measured', coordinate: 1.1, part: 'Visible source endpoint' } } } }
  assert.deepEqual(validateJsonSchemaValue(parameters, response), [], 'Numeric bounds remain with the canonical Zod owner.')
  const rejected = submission.safeParse(response)
  assert.equal(rejected.success, false)
  if (!rejected.success) assert.ok(rejected.error.issues.some(issue => issue.path.join('.') === 'proposal.measurements.m1.coordinate'))
  assert.ok(validateJsonSchemaValue(parameters, { proposal: { measurements: {} } }).length, 'The native tool still requires each bound measurement key.')
})
