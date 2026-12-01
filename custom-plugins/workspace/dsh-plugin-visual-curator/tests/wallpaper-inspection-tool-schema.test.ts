/** Inspection tools enforce field identities while final geometry checks remain with their frozen Zod owner. */
import assert from 'node:assert/strict'
import test from 'node:test'
import { validateJsonSchemaValue } from '@deepseek-ai/dsh-tools'
import { z } from 'zod'
import { wallpaperInspectionToolSchema } from '../src/host/wallpaper-inspection-tool-schema.ts'
import { CuratorError } from '../src/shared/errors.ts'
import { organizedStyleSummarySchema } from '../src/shared/style-analysis.ts'

test('inspection parameters preserve bound crop IDs and distinct measured or unknown responses', () => {
  const common = { cropImageVersionId: z.enum(['crop-left', 'crop-right']), edge: z.enum(['left', 'right']) }
  const owner = z.strictObject({ measurements: z.array(z.union([
    z.strictObject({ ...common, status: z.literal('measured'), coordinate: z.number().min(0).max(1), part: z.string().min(1) }),
    z.strictObject({ ...common, status: z.literal('unknown'), reason: z.string().min(1) }),
  ])).length(2).describe('Two fixed source-edge requests.') })
  const parameters = wallpaperInspectionToolSchema(owner)
  assert.deepEqual(parameters.required, ['measurements'])
  assert.equal(parameters.properties?.measurements?.description, 'Two fixed source-edge requests.')
  const branches = parameters.properties?.measurements?.items?.oneOf
  assert.ok(branches)
  for (const branch of branches) assert.deepEqual(branch.properties?.cropImageVersionId?.enum, ['crop-left', 'crop-right'])
  const mixed = { measurements: [
    { cropImageVersionId: 'crop-left', edge: 'left', status: 'measured', coordinate: 0.1, part: 'Visible ear tip' },
    { cropImageVersionId: 'crop-right', edge: 'right', status: 'unknown', reason: 'The visible endpoint is obscured.' },
  ] }
  assert.deepEqual(validateJsonSchemaValue(parameters, mixed), [])
  assert.equal(owner.safeParse(mixed).success, true)
  assert.ok(validateJsonSchemaValue(parameters, { measurements: [{ ...mixed.measurements[0], cropImageVersionId: 'other-crop' }] }).length)
  const badGeometry = { measurements: [{ ...mixed.measurements[0], coordinate: 1.1 }, mixed.measurements[1]] }
  assert.deepEqual(validateJsonSchemaValue(parameters, badGeometry), [])
  assert.equal(owner.safeParse(badGeometry).success, false, 'The original owner still rejects unsupported pixel coordinates.')
})

test('an inspection schema refuses unrelated overlapping unions and schema references', () => {
  assert.throws(() => wallpaperInspectionToolSchema(z.strictObject({ value: z.union([
    z.strictObject({ kind: z.literal('same'), value: z.string() }), z.strictObject({ kind: z.literal('same'), value: z.number() }),
  ]) })), error => error instanceof CuratorError && error.code === 'configuration-required')
  const recursive: z.ZodType<{ child?: unknown }> = z.lazy(() => z.strictObject({ child: recursive.optional() }))
  assert.throws(() => wallpaperInspectionToolSchema(z.strictObject({ value: recursive })), error => error instanceof z.ZodError)
})

test('native style organization preserves nullable group assignment in the submission tool', () => {
  const parameters = wallpaperInspectionToolSchema(organizedStyleSummarySchema)
  const assignment = parameters.properties?.organization?.properties?.selections?.items?.properties?.groupId
  assert.deepEqual(assignment, { oneOf: [{ type: 'string' }, { type: 'null' }] })
  const owner = z.strictObject({ groupId: z.string().nullable() }), schema = wallpaperInspectionToolSchema(owner)
  assert.deepEqual(validateJsonSchemaValue(schema, { groupId: null }), [])
  assert.deepEqual(validateJsonSchemaValue(schema, { groupId: 'group-a' }), [])
  assert.ok(validateJsonSchemaValue(schema, { groupId: 1 }).length)
  assert.ok(validateJsonSchemaValue(schema, {}).length)
})
