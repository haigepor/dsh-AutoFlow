/** Boundary aliases, original-source layout corrections and paid technical retries retain their evidence. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import sharp from 'sharp'
import { z } from 'zod'
import { wallpaperVisionInput } from '../src/host/wallpaper-vision.ts'
import { applyWallpaperBoundaryDetail, wallpaperSafetyCropEvidenceSchema, wallpaperSafetyReviewRegions } from '../src/host/wallpaper-review.ts'
import { dataOf, toJson } from '../src/host/runtime.ts'
import { resolveConfig, resolveCurrentConfig } from '../src/host/config.ts'
import { wallpaperAttemptSchema, wallpaperContentEditCount, wallpaperEditingRetry, wallpaperGenerationCount, wallpaperGenerationRetry, wallpaperItemSchema, wallpaperObservationPlanSchema, wallpaperPlanSchema, wallpaperReworkCount, wallpaperSettingsSchema, wallpaperStateSchema, wallpaperStoredSourceReviewV4Schema, wallpaperTechnicalGenerationRetry } from '../src/shared/wallpaper.ts'
import { fitWallpaperPlacement, wallpaperGeometry, wallpaperProtectedBounds, wallpaperSourceRetryPlan, WallpaperFramingConflictError } from '../src/shared/wallpaper-geometry.ts'
import { serviceFixture } from './helpers/service-fixture.ts'
import { wallpaperFixtureResponse } from './helpers/wallpaper-response.ts'

const saved = z.object({ plan: wallpaperPlanSchema, review: wallpaperStoredSourceReviewV4Schema, settings: wallpaperSettingsSchema })
  .parse(JSON.parse(await readFile(new URL('./fixtures/wallpaper-frame-contact.expected.json', import.meta.url), 'utf8')))
const dimensions = z.object({ width: z.number(), height: z.number() })
const captured = z.object({ settings: wallpaperSettingsSchema, A1: z.object({ source: dimensions, observation: wallpaperObservationPlanSchema }), A7: z.object({ source: dimensions, attempt: wallpaperAttemptSchema }) })
  .parse(JSON.parse(await readFile(new URL('./fixtures/wallpaper-a1-a7-layout.json', import.meta.url), 'utf8')))

async function sourceBatches(t: TestContext, mode: 'complete' | 'unknown' | 'budget') {
  const f = await serviceFixture(undefined, { maxVisionCalls: mode === 'budget' ? 2 : 20 })
  t.after(() => f.cleanup())
  f.service.config.wallpaper = wallpaperSettingsSchema.parse({ ...captured.settings, maxEditsPerImage: 0, maxReworks: 0,
    processing: { ...captured.settings.processing, sourceInspectionExecution: undefined },
    sourceIntentPolicy: { ...captured.settings.sourceIntentPolicy, outlineVerification: undefined } })
  const seen: { requestId: string; edges: string[]; entities: string[] }[] = []
  const send = f.http.request.bind(f.http)
  f.http.request = async (url, request) => {
    if (!url.startsWith('https://vision.example.test')) return send(url, request)
    const envelope = z.object({ messages: z.array(z.object({ role: z.string(), content: z.union([z.string(), z.array(z.object({ text: z.string().optional() }).passthrough())]) })) }).parse(JSON.parse(Buffer.from(request.body ?? []).toString('utf8')))
    const content = envelope.messages.find(message => message.role === 'user')?.content; assert.ok(Array.isArray(content))
    const wire = JSON.parse(content[0]?.text ?? '{}')
    const descriptor = z.object({ input: z.object({ operation: z.literal('wallpaper-plan'), requestId: z.string(), images: z.array(z.object({ imageVersionId: z.string() })) }),
      outputSchema: z.object({ properties: z.record(z.string(), z.unknown()) }) }).parse(wire)
    const output = wallpaperFixtureResponse(wire, { ...captured.A1.observation, imageVersionId: descriptor.input.images[0]?.imageVersionId }, f.repository.list('imageVersion'))
    if (descriptor.outputSchema.properties.measurements) {
      const targets = z.array(z.object({ edge: z.string(), entityId: z.string() })).parse(JSON.parse(z.object({ description: z.string() }).parse(descriptor.outputSchema.properties.measurements).description))
      seen.push({ requestId: descriptor.input.requestId, edges: targets.map(target => target.edge), entities: targets.map(target => target.entityId) })
      if (mode === 'unknown') {
        const response = z.object({ measurements: z.union([z.array(z.record(z.string(), z.unknown())), z.record(z.string(), z.record(z.string(), z.unknown()))]) }).parse(output)
        const row = Object.values(response.measurements)[0]; assert.ok(row)
        row.status = 'unknown'; row.reason = 'The visible endpoint cannot be distinguished in the blurred crop.'
        row.obstacle = { kind: 'blurred-pixels', part: 'Visible endpoint', detail: 'The local contour blends into blurred surrounding pixels.' }
        delete row.coordinate; delete row.part
        return { status: 200, headers: { 'content-type': 'application/json' }, bytes: Buffer.from(JSON.stringify({ choices: [{ message: { content: JSON.stringify(response) }, finish_reason: 'stop' }] })) }
      }
    }
    return { status: 200, headers: { 'content-type': 'application/json' }, bytes: Buffer.from(JSON.stringify({ choices: [{ message: { content: JSON.stringify(output) }, finish_reason: 'stop' }] })) }
  }
  await f.service.initialize()
  const path = join(f.root, 'a1-source.png')
  await writeFile(path, await sharp({ create: { ...captured.A1.source, channels: 3, background: '#b1d3ee' } }).png().toBuffer())
  const { runId } = z.object({ runId: z.string() }).parse(await f.action('direct-crop-start', { operationId: 'a1-batches', name: 'Captured A1 boundary coverage', source: { kind: 'local', files: [{ path, name: 'a1-source.png' }] } }))
  await f.jobs.drain()
  const item = wallpaperStateSchema.parse(dataOf(f.domain.require('run', runId)).checkpoint.wallpaper).items[0]; assert.ok(item)
  return { f, runId, item, seen }
}

for (const mode of ['complete', 'unknown', 'budget'] as const) test(`A1 consumes all 9+3 edge batches and retains unresolved evidence: ${mode}`, async t => {
  const { f, runId, item, seen } = await sourceBatches(t, mode)
  assert.equal(seen[0]?.edges.length, 9)
  assert.ok(seen.every(batch => !batch.requestId.endsWith(':refit')))
  const attempt = item.attempts.at(-1); assert.ok(attempt)
  if (mode === 'budget') {
    assert.equal(seen.length, 1)
    assert.deepEqual(attempt.pendingSourceEdges?.map(target => target.edge), ['bottom', 'bottom', 'bottom'])
    const continued = z.object({ runId: z.string() }).parse(await f.action('wallpaper-continue', { runId, operationId: 'a1-retry-bottom', retryImage: { imageVersionId: item.imageVersionId, revision: attempt.revision, step: 'planning' } }))
    await f.jobs.drain()
    assert.equal(seen.length, 2)
    assert.deepEqual(seen[1]?.edges, ['bottom', 'bottom', 'bottom'])
    const next = wallpaperStateSchema.parse(dataOf(f.domain.require('run', continued.runId)).checkpoint.wallpaper).items[0]; assert.ok(next)
    assert.equal(next.attempts.at(-1)?.pendingSourceEdges, undefined)
    return
  }
  assert.equal(seen.length, 2)
  assert.equal(seen[1]?.requestId, seen[0]?.requestId + ':batch:2')
  assert.deepEqual(seen[1]?.edges, ['bottom', 'bottom', 'bottom'])
  assert.deepEqual(seen[1]?.entities, ['skateboard', 'hand-right', 'hand-left'])
  assert.equal(item.edits, 0)
  if (mode === 'unknown') { assert.equal(item.reason, 'source-intent-unconfirmed'); assert.ok(attempt.pendingSourceEdges?.length); return }
  assert.equal(attempt.pendingSourceEdges, undefined)
  assert.ok(!attempt.checks.some(check => check.startsWith('source-extremum-unconfirmed:')))
})

test('A7 reserves its recorded 71-pixel generated top overhang without shrinking source protection', () => {
  const { source, attempt } = captured.A7, before = structuredClone(attempt)
  const retry = wallpaperSourceRetryPlan(attempt, source, captured.settings)
  assert.ok(retry.placement.top >= attempt.plan.placement.top + 71)
  assert.ok(retry.placement.scale <= attempt.plan.placement.scale)
  for (const object of retry.objectRoles ?? []) {
    const old = attempt.plan.objectRoles?.find(row => row.entityId === object.entityId); assert.ok(old)
    assert.ok(object.rect.x <= old.rect.x && object.rect.y <= old.rect.y)
    assert.ok(object.rect.x + object.rect.width >= old.rect.x + old.rect.width - 1e-12)
    assert.ok(object.rect.y + object.rect.height >= old.rect.y + old.rect.height - 1e-12)
  }
  assert.doesNotThrow(() => wallpaperPlanSchema.parse(retry))
  assert.deepEqual(wallpaperGeometry(source, retry, captured.settings, captured.settings.sourceIntentPolicy).checks, [])
  assert.deepEqual(attempt, before)
  const uncompensated = fitWallpaperPlacement(source, retry, captured.settings, 'subject-first-v2', [], captured.settings.sourceIntentPolicy)
  assert.ok(retry.placement.top > uncompensated.top)
  assert.throws(() => fitWallpaperPlacement(source, retry, captured.settings, 'subject-first-v2', [], captured.settings.sourceIntentPolicy, undefined, { top: captured.settings.height }), WallpaperFramingConflictError)
})

test('full-entity safety crops share one attached identity while every edge keeps its own measurement', async t => {
  const f = await serviceFixture(); t.after(() => f.cleanup()); await f.service.initialize()
  const settings = wallpaperSettingsSchema.parse({ ...saved.settings, processing: { layoutInsetPixels: 24, acceptance: { version: 'practical-v2', nearBoundaryRecheck: {} } } })
  const review = wallpaperStoredSourceReviewV4Schema.parse({ ...saved.review, practicalReview: undefined, checks: { ...saved.review.checks, protection: { result: 'violated', reason: 'Multiple edges require measurement.' } }, actualLayout: { imageVersionId: 'output', regions: [
    { name: 'Building', entityId: 'building', role: 'critical', scope: 'core', safetyClass: 'general', rect: { x: 0, y: 0.295, width: 1, height: 0.705 } },
  ] } })
  const targets = wallpaperSafetyReviewRegions(review, settings, false, [], false, undefined, true)
  const duplicate = targets.filter(target => JSON.stringify(target.rect) === JSON.stringify(targets[0]?.rect))
  assert.ok(duplicate.length >= 3)
  const bytes = await sharp({ create: { width: 320, height: 600, channels: 3, background: '#367fab' } }).png().toBuffer()
  const provider = await f.providers.vision(f.service.config)
  const prepared = await wallpaperVisionInput({ requestId: 'shared-safety-crop', taskBrief: 'Measure every assigned building edge.', rules: [], deduplicateImages: true,
    images: [{ imageVersionId: 'output', role: 'actual-wallpaper', bytes, digest: createHash('sha256').update(bytes).digest('hex'), mime: 'image/png' }],
    detailRegions: duplicate.map(target => ({ imageVersionId: 'output', rect: target.rect })),
  }, f.files, provider, 1280, new AbortController().signal, async () => 'same-crop')
  assert.equal(prepared.images.length, 2)
  assert.doesNotThrow(() => provider.describeRequest(prepared, 'wallpaper-review'))
  const schema = wallpaperSafetyCropEvidenceSchema(prepared, duplicate)
  const evidence = schema.parse(duplicate.map(target => ({ cropImageVersionId: 'same-crop', edge: target.edge, status: 'measured', point: { x: target.edge === 'left' ? 0.1 : 0.9, y: target.edge === 'top' ? 0.1 : 0.9 } })))
  assert.equal(schema.safeParse([...evidence].reverse()).success, false)
  const measured = applyWallpaperBoundaryDetail(review, review, prepared.requestId, { settings, expected: duplicate, prepared, evidence, extentOnly: true })
  assert.ok(measured.criticalDetail)
  assert.notEqual(measured.checks.protection.result, 'unknown')
  const usage = z.object({ imageRepresentations: z.array(z.object({ sourceRect: z.object({ x: z.number(), y: z.number(), width: z.number(), height: z.number() }).optional() })) }).parse(prepared.usage)
  const rect = usage.imageRepresentations[1]?.sourceRect
  assert.ok(rect)
  for (const target of duplicate) {
    const actual = measured.actualLayout.regions[0]!.rect
    const expected = target.edge === 'left' || target.edge === 'right' ? rect.x + rect.width * (target.edge === 'left' ? 0.1 : 0.9) : rect.y + rect.height * (target.edge === 'top' ? 0.1 : 0.9)
    const value = target.edge === 'left' ? actual.x : target.edge === 'right' ? actual.x + actual.width : target.edge === 'top' ? actual.y : actual.y + actual.height
    assert.ok(Math.abs(value - expected) < 1e-9)
  }
})

function rejectedLayout() {
  const source = { width: 2736, height: 4940 }
  const settings = wallpaperSettingsSchema.parse({ ...saved.settings, compositionPolicy: { version: 'category-aware-v2' }, processing: { layoutInsetPixels: 0, acceptance: { version: 'practical-v2' } }, repairPolicy: {}, maxEditsPerImage: 2, maxReworks: 1 })
  const rect = { x: 0.42, y: 0.17, width: 0.28, height: 0.36 }
  const plan = wallpaperPlanSchema.parse({ ...saved.plan, imageVersionId: 'source', mode: 'group',
    placement: { scale: 0.54, left: 172, top: 628 },
    objectRoles: [{ entityId: 'seedlings', name: 'Seedlings', role: 'primary', safetyClass: 'general', rect, sourceEdges: [], evidence: 'Complete lifted seedlings.', sourceIntent: { visibility: 'visible', framing: 'whole', preserve: ['Root tips'], relationships: [] } }],
    regions: [{ entityId: 'seedlings', name: 'Seedlings', role: 'subject', safetyClass: 'general', rect }],
  })
  const review = wallpaperStoredSourceReviewV4Schema.parse({ ...saved.review,
    actualLayout: { imageVersionId: 'output', regions: [{ entityId: 'seedlings', name: 'Seedlings', role: 'subject', safetyClass: 'general', scope: 'core', rect: { x: 0.43, y: 0.289, width: 0.24, height: 0.31 } }] },
    checks: { ...saved.review.checks, protection: { result: 'violated', reason: 'safe-top-overlap:Seedlings' } },
    issues: [{ kind: 'layout', check: 'protection', code: 'other', reason: 'safe-top-overlap:Seedlings' }], layoutChecks: ['safe-top-overlap:Seedlings'],
    practicalReview: { ...saved.review.practicalReview, version: 'practical-v2', warnings: [], uncertainties: [], sourceMeasurements: { sourceImageVersionId: 'source', measurements: [{ entityId: 'seedlings', result: 'measured', rect: { ...rect, y: 0.152 }, reason: 'Independently measured root tips.' }] } },
  })
  const item = wallpaperItemSchema.parse({ imageVersionId: 'source', originalId: 'source', familyId: 'family', status: 'reviewing', edits: 1,
    attempts: [{ revision: 1, plan, review, outputId: 'output', canvasId: 'old-canvas', maskId: 'old-mask', checks: [], needsOutpaint: true, compositionMode: 'generated-canvas-v1' }] })
  return { source, settings, item }
}

test('calibrated source and actual root-tip excess produce a new original canvas placement before another edit', () => {
  const { source, settings, item } = rejectedLayout()
  const before = structuredClone(item)
  const retry = wallpaperEditingRetry(item, settings, source)
  assert.ok(retry)
  assert.notDeepEqual(retry.plan.placement, item.attempts[0]!.plan.placement)
  assert.equal(retry.plan.imageVersionId, 'source')
  assert.equal(retry.canvasId, undefined)
  assert.equal(retry.maskId, undefined)
  assert.equal(retry.outputId, undefined)
  const geometry = wallpaperGeometry(source, retry.plan, settings, settings.sourceIntentPolicy)
  assert.deepEqual(geometry.checks, [])
  assert.ok(geometry.regions[0]!.top >= wallpaperProtectedBounds(settings).top)
  assert.deepEqual(item, before)
  const review = item.attempts[0]!.review
  assert.ok(review && 'practicalReview' in review)
  if (review.practicalReview?.sourceMeasurements) review.practicalReview.sourceMeasurements.measurements = []
  assert.notDeepEqual(wallpaperEditingRetry(item, settings, source)?.plan.placement, before.attempts[0]!.plan.placement, 'Actual excess also corrects a stale source-only estimate.')
})

test('infeasible original frame contacts stop the layout retry before another generation', () => {
  const { source, settings, item } = rejectedLayout()
  const plan = item.attempts[0]!.plan
  plan.objectRoles![0] = { ...plan.objectRoles![0]!, rect: { x: 0, y: 0, width: 1, height: 1 }, sourceEdges: ['left', 'right', 'top'],
    sourceIntent: { visibility: 'frame-cropped', framing: 'partial', layoutFocus: { x: 0.2, y: 0, width: 0.6, height: 0.5 }, preserve: ['Original framing'], relationships: [] } }
  plan.regions[0]!.rect = { x: 0, y: 0, width: 1, height: 1 }
  assert.throws(() => wallpaperEditingRetry(item, settings, source), WallpaperFramingConflictError)
  assert.equal(item.edits, 1)
  assert.equal(item.attempts.length, 1)
})

test('one malformed-aspect replacement retains all paid calls without consuming the content correction', () => {
  const { settings, item } = rejectedLayout()
  settings.maxTechnicalGenerationRetries = 1
  settings.maxReworks = 1
  const first = item.attempts[0]!
  first.generation = { id: 'generation-1', taskId: 'task-1', provider: 'fixture', model: 'image' }
  first.generationFramingFailure = { code: 'canvas-aspect-mismatch', width: 701, height: 2243 }
  const replacement = wallpaperTechnicalGenerationRetry(item, settings, new Date().toISOString())
  assert.ok(replacement)
  item.attempts.push(replacement); item.edits++
  replacement.generation = { id: 'generation-2', taskId: 'task-2', provider: 'fixture', model: 'image' }
  assert.equal(item.edits, 2)
  assert.equal(wallpaperGenerationCount(item), 2)
  assert.equal(wallpaperContentEditCount(item), 1)
  assert.equal(wallpaperReworkCount(item), 0)
  item.attempts.push({ ...structuredClone(replacement), revision: replacement.revision + 1, retryTarget: 'reviewing' })
  assert.equal(wallpaperGenerationCount(item), 2)
  assert.equal(wallpaperContentEditCount(item), 1, 'Rereading one technical replacement cannot grant another edit credit.')
  item.attempts.pop()
  replacement.generationFramingFailure = first.generationFramingFailure
  assert.equal(wallpaperTechnicalGenerationRetry(item, settings, new Date().toISOString()), undefined)
  delete replacement.generationFramingFailure
  const correction = wallpaperGenerationRetry(replacement, new Date().toISOString())
  item.attempts.push(correction); item.edits++
  correction.generation = { id: 'generation-3', taskId: 'task-3', provider: 'fixture', model: 'image' }
  assert.equal(item.edits, 3)
  assert.equal(wallpaperGenerationCount(item), 3)
  assert.equal(wallpaperContentEditCount(item), 2)
  assert.equal(wallpaperReworkCount(item), 1)
  assert.equal(resolveConfig({}).wallpaper.maxTechnicalGenerationRetries, undefined)
  assert.equal(resolveCurrentConfig({}).wallpaper.maxTechnicalGenerationRetries, 1)
  assert.equal(resolveCurrentConfig({ wallpaper: { maxTechnicalGenerationRetries: 0 } }).wallpaper.maxTechnicalGenerationRetries, 0)
  assert.throws(() => resolveCurrentConfig({ wallpaper: { maxTechnicalGenerationRetries: 2 } }))
  assert.ok(toJson(item))
})
