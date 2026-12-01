import assert from 'node:assert/strict'
import { test } from 'node:test'
import { requestSchema } from '../src/shared/model.ts'
import { wallpaperItemSchema } from '../src/shared/wallpaper.ts'
import { wallpaperExecutionRecords } from '../src/host/wallpaper-execution.ts'
import { DomainRepository, MemoryDomainAdapter, contentDigest } from '../src/domain/repository.ts'
import { resolveConfig } from '../src/host/config.ts'
import { RunEngine, toJson, type ExecutionSpec } from '../src/host/runtime.ts'
import { MediaError } from '../src/media/index.ts'
import { JobId, type JobOutcome, type JobRegistry } from '@deepseek-ai/dsh-jobs'

test('execution records retain real outputs and isolate the selected task and image', () => {
  const item = wallpaperItemSchema.parse({ imageVersionId: 'input', originalId: 'original', familyId: 'family', status: 'planning', edits: 0, attempts: [] })
  const bundle = { requestId: 'vision-request', operation: 'wallpaper-plan', model: 'workbuddy/deepseek-v4.1-flash', promptVersion: 'wallpaper-plan-v13', images: [{ imageVersionId: 'original', bytes: 'fixture-image-data' }] }
  const saved = requestSchema.parse({ schemaVersion: 1, profileId: 'profile', id: 'receipt', createdAt: '2026-11-22T09:00:00.000Z', kind: 'request', runId: 'task', state: 'committed', requestDigest: 'sha256-v1:' + 'a'.repeat(64), data: { bundle, output: { subject: '真实已保存的主体结果' }, metadata: { headers: { authorization: 'fixture-private-header' } } } })
  const pending = requestSchema.parse({ ...saved, id: 'pending', state: 'reserved', data: { ...bundle, promptVersion: 'wallpaper-generation-brief-v1' } })
  const foreignTask = requestSchema.parse({ ...saved, id: 'foreign-task', runId: 'other-task' })
  const foreignImage = requestSchema.parse({ ...saved, id: 'foreign-image', data: { bundle: { ...bundle, images: [{ imageVersionId: 'other-original' }] }, output: { subject: 'Other image' } } })
  const otherRequest = requestSchema.parse({ ...saved, id: 'other-request', data: { operation: 'download', url: 'https://fixture.invalid/' } })
  const records = wallpaperExecutionRecords([saved, pending, foreignTask, foreignImage, otherRequest], 'task', [item])
  assert.deepEqual(records.map(record => [record.id, record.stage, record.state]), [['receipt', 'planning', 'committed'], ['pending', 'rendering', 'reserved']])
  assert.deepEqual(records[0]?.output, { subject: '真实已保存的主体结果' })
  assert.equal(records[0]?.summary, '真实已保存的主体结果')
  assert.equal(records[1]?.output, undefined)
  assert.ok(!JSON.stringify(records).includes('fixture-image-data'))
  assert.ok(!JSON.stringify(records).includes('fixture-private-header'))
})

test('real RunEngine reserved, committed and failed envelopes remain visible with only safe execution details', async () => {
  const repository = new DomainRepository('execution-profile', new MemoryDomainAdapter())
  const completions: Promise<JobOutcome>[] = []
  const jobs: Pick<JobRegistry, 'start'> = { start(spec) {
    const id = JobId(`execution-${completions.length}`)
    completions.push(spec.run({ id, append: () => {}, updateProgress: () => {} }).done)
    return id
  } }
  const engine = new RunEngine(repository, jobs), actor = { kind: 'human' as const, id: 'execution-owner', profileId: repository.profileId }
  const config = resolveConfig({ limits: { maxVisionCalls: 4, maxRetryAttempts: 0 } })
  const spec: ExecutionSpec = { kind: 'search', config, input: { taskBrief: 'Execution receipt projection' }, fixed: {}, specDigest: contentDigest('execution-record-producer') }
  const item = wallpaperItemSchema.parse({ imageVersionId: 'input', originalId: 'original', familyId: 'family', status: 'planning', edits: 0, attempts: [] })
  const bundle = { operation: 'wallpaper-source-edges', model: 'workbuddy/deepseek-v4.1-flash', promptVersion: 'wallpaper-source-outline-visible-v4', images: [{ imageVersionId: 'original', bytes: 'private-original-bytes' }] }
  const metadata = { transport: 'native-subagent', parentSessionId: 'inspection-parent', childSessionId: 'native-child', elapsedMs: 1350, modelRequests: 1,
    callConfig: { apiKey: 'private-native-key' }, headers: { authorization: 'private-native-header' } }
  const pending: ReturnType<typeof wallpaperExecutionRecords>[] = []
  try {
    const run = await engine.create(spec, actor, async ctx => {
      await ctx.request('vision', { ...bundle, requestId: 'complete-request' }, async (_signal, recordMetadata) => {
        pending.push(wallpaperExecutionRecords(repository.list('request'), ctx.runId, [item]))
        await recordMetadata(toJson(metadata))
        pending.push(wallpaperExecutionRecords(repository.list('request'), ctx.runId, [item]))
        return { subject: 'The actual source response was saved.' }
      })
      await ctx.request('vision', { ...bundle, requestId: 'failed-request' }, async (_signal, recordMetadata) => {
        await recordMetadata(toJson({ ...metadata, childSessionId: 'failed-child', elapsedMs: 2700 }))
        throw new MediaError('vision-invalid-output', 'wallpaper-plan', false, 'The native endpoint evidence did not match the requested response.', 'Inspect the saved receipt before retrying.')
      })
      return 'target-met'
    })
    await Promise.all(completions)
    assert.equal(pending[0]?.[0]?.state, 'reserved')
    assert.equal(pending[0]?.[0]?.metadata, undefined)
    assert.deepEqual(pending[1]?.[0]?.metadata, { transport: 'native-subagent', parentSessionId: 'inspection-parent', childSessionId: 'native-child', elapsedMs: 1350, modelRequests: 1 })
    const records = wallpaperExecutionRecords(repository.list('request'), run.id, [item])
    assert.equal(records.length, 2)
    const completed = records.find(record => record.requestId === 'complete-request'), failed = records.find(record => record.requestId === 'failed-request')
    assert.equal(completed?.state, 'committed')
    assert.deepEqual(completed?.output, { subject: 'The actual source response was saved.' })
    assert.equal(failed?.state, 'outcome-unknown')
    assert.deepEqual(failed?.error, { code: 'vision-invalid-output', safeMessage: 'The native endpoint evidence did not match the requested response.' })
    assert.deepEqual(failed?.metadata, { transport: 'native-subagent', parentSessionId: 'inspection-parent', childSessionId: 'failed-child', elapsedMs: 2700, modelRequests: 1 })
    assert.equal(failed?.output, undefined)
    assert.equal(wallpaperExecutionRecords(repository.list('request'), run.id, [{ ...item, imageVersionId: 'foreign', originalId: 'foreign-original' }]).length, 0)
    const exposed = JSON.stringify([...pending.flat(), ...records])
    for (const privateValue of ['private-original-bytes', 'private-native-key', 'private-native-header', 'suggestedAction']) assert.equal(exposed.includes(privateValue), false)
  } finally { await engine.dispose() }
})

test('unknown envelopes with code-only errors retain the code and native LLM timing without leaking raw diagnostics', () => {
  const item = wallpaperItemSchema.parse({ imageVersionId: 'input', originalId: 'original', familyId: 'family', status: 'planning', edits: 0, attempts: [] })
  const saved = requestSchema.parse({ schemaVersion: 1, profileId: 'profile', id: 'unknown', createdAt: '2026-11-23T06:00:00.000Z', kind: 'request', runId: 'task', state: 'outcome-unknown', requestDigest: 'sha256-v1:' + 'b'.repeat(64),
    data: { bundle: { operation: 'wallpaper-plan', model: 'fixture', promptVersion: 'wallpaper-plan-v13', images: [{ imageVersionId: 'original' }] }, error: { code: 'cancelled', message: 'private-error-message', outcome: 'unknown' }, metadata: { transport: 'native-llm', timing: { elapsedMs: 4200 }, request: { credentials: 'private-credential' } }, diagnostics: { raw: 'private-diagnostics' } },
  })
  const records = wallpaperExecutionRecords([saved], 'task', [item])
  assert.deepEqual(records[0]?.error, { code: 'cancelled' })
  assert.deepEqual(records[0]?.metadata, { transport: 'native-llm', elapsedMs: 4200 })
  for (const privateValue of ['private-error-message', 'private-credential', 'private-diagnostics']) assert.equal(JSON.stringify(records).includes(privateValue), false)
})
