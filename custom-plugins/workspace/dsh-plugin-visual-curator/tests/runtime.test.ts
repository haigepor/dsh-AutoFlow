import { test } from 'node:test'
import assert from 'node:assert/strict'
import { BudgetLedger, RunEngine, analysisContinuationFromFacts, dataOf, decideAssessment, modelCallLimit, rankedSelections, readRunContinuation, runContinuation, toJson, type ExecutionSpec, type WorkContext } from '../src/host/runtime.ts'
import { resolveConfig } from '../src/host/config.ts'
import { DomainRepository, MemoryDomainAdapter, contentDigest } from '../src/domain/repository.ts'
import { JobId, type JobOutcome, type JobRegistry } from '@deepseek-ai/dsh-jobs'
import { readFile } from 'node:fs/promises'
import { requestSchema, runSchema } from '../src/shared/model.ts'
import { MediaError } from '../src/media/index.ts'
import { CuratorError } from '../src/shared/errors.ts'

function progressFixture() {
  const adapter = new MemoryDomainAdapter(), repository = new DomainRepository('progress-profile', adapter)
  const updates: { text: string; counts: Record<string, number> }[] = [], completions: Promise<JobOutcome>[] = []
  const jobs: Pick<JobRegistry, 'start'> = { start(spec) {
    const id = JobId(`progress-${completions.length}`)
    const hook = spec.run({ id, append: () => {}, updateProgress: text => { updates.push({ text, counts: dataOf(repository.list('run')[0]!).counts }) } })
    completions.push(hook.done)
    return id
  } }
  const config = resolveConfig({}), spec: ExecutionSpec = { kind: 'search', config, input: { targetCount: 10 }, fixed: {}, specDigest: contentDigest('progress-fixture') }
  const actor = { kind: 'human' as const, id: 'progress-owner', profileId: repository.profileId }
  return { adapter, repository, updates, completions, spec, actor, engine: new RunEngine(repository, jobs) }
}

test('settled cancellation requires owner approval and retains checkpoints and request identities', async () => {
  const f = progressFixture()
  try {
    const run = await f.engine.create(f.spec, f.actor, async ctx => {
      await ctx.save('planning', { checkpoint: { savedSource: 'original-1', pendingImage: 'image-2' }, counts: { passed: 1 } })
      return 'source-exhausted'
    })
    await Promise.all(f.completions)
    const before = f.engine.get(run.id, f.actor)
    assert.equal((await f.engine.control(run.id, 'cancel', f.actor)).status, 'completed')
    assert.equal((await f.engine.control(run.id, 'cancel', f.actor, undefined, true, () => false)).status, 'completed')
    const after = await f.engine.control(run.id, 'cancel', f.actor, undefined, true, current => current.id === before.id)
    assert.equal(after.status, 'cancelled'); assert.equal(dataOf(after).autoResume, false)
    assert.deepEqual(dataOf(after).checkpoint, dataOf(before).checkpoint)
    assert.deepEqual(dataOf(after).requestIds, dataOf(before).requestIds)
    assert.deepEqual(dataOf(after).counts, dataOf(before).counts)
    assert.equal(after.outcome, before.outcome)
    assert.deepEqual(await f.engine.control(run.id, 'cancel', f.actor), after)
  } finally { await f.engine.dispose() }
})

test('last shared vision reservation cannot be spent twice; retries spend again', async () => {
  const limits = { ...resolveConfig({}).limits, maxVisionCalls: 1 }
  const ledger = new BudgetLedger(limits)
  const attempts = await Promise.allSettled([ledger.reserve('vision'), ledger.reserve('vision')])
  assert.equal(attempts.filter(a => a.status === 'fulfilled').length, 1)
  assert.equal(ledger.snapshot().vision, 1)
})

test('native model roles share one quota and historical calls stay unattributed', async () => {
  const limits = { ...resolveConfig({}).limits, maxVisionCalls: 4 }
  const ledger = new BudgetLedger(limits, { vision: 1, search: 0, downloadBytes: 0, deadlineAt: Date.now() + 10_000 })
  await ledger.reserve('vision', 0, 'main')
  await ledger.reserve('vision', 0, 'child')
  await ledger.reserve('vision')
  ledger.releaseUnusedVision()
  assert.deepEqual(ledger.snapshot().visionByRole, { main: 1, child: 1, other: 1 })
  await ledger.reserve('vision', 0, 'child')
  await assert.rejects(ledger.reserve('vision', 0, 'main'), { code: 'budget-exhausted' })
  const restored = new BudgetLedger(limits, ledger.snapshot())
  assert.deepEqual(restored.snapshot().visionByRole, { main: 1, child: 2, other: 1 })
  const roles = restored.snapshot().visionByRole; assert.ok(roles)
  assert.equal(Object.values(roles).reduce((a, b) => a + b, 0), restored.snapshot().vision)
})

test('native model calls remain uncapped and role-counted beyond the saved compatible ceiling', async () => {
  const limits = { ...resolveConfig({}).limits, maxVisionCalls: 2 }
  const config = { ...resolveConfig({ vision: { backend: 'native', provider: 'fixture', model: 'vision' } }), limits }
  assert.equal(modelCallLimit({ kind: 'search', config }), null)
  assert.equal(modelCallLimit({ kind: 'analyze', config }), null)
  assert.equal(modelCallLimit({ kind: 'crop', config }), null)
  const ledger = new BudgetLedger(limits, undefined, Date.now, 'native-model', modelCallLimit({ kind: 'search', config }))
  for (let index = 0; index < 161; index++) await ledger.reserve('vision', 0, index % 2 ? 'child' : 'main')
  assert.equal(ledger.visionLimit(), null)
  assert.equal(ledger.remainingVision(), Infinity)
  assert.deepEqual(ledger.snapshot().visionByRole, { main: 81, child: 80, other: 0 })
  const restored = new BudgetLedger(limits, ledger.snapshot(), Date.now, 'native-model', modelCallLimit({ kind: 'search', config }))
  await restored.reserve('vision', 0, 'child')
  assert.equal(restored.snapshot().vision, 162)
  assert.deepEqual(analysisContinuationFromFacts({ kind: 'analyze', status: 'interrupted', retryable: true, deadlineAt: null, observed: 0, total: 1, buildDataset: true, hasSummary: false, vision: 162, maxVisionCalls: null }), { allowed: true, reason: 'ready' })
  const bounded = new BudgetLedger(limits)
  await bounded.reserve('vision'); await bounded.reserve('vision')
  await assert.rejects(bounded.reserve('vision'), { code: 'budget-exhausted' })
})

test('native stage admission restores elapsed windows without applying historical deadlines or cancelling in-flight calls', async () => {
  let now = 10_000
  const limits = resolveConfig({ limits: { deadlineMs: 100, nativeAdmission: { totalMs: 1000, stageMs: { planning: 200 } } } }).limits
  const ledger = new BudgetLedger(limits, undefined, () => now, 'native-model')
  assert.equal(ledger.admitStage('planning'), true)
  assert.equal(ledger.admitStage('planning'), false)
  await ledger.reserve('vision', 0, 'child')
  now += 201
  assert.equal(ledger.remainingTimeMs(), undefined)
  assert.throws(() => ledger.admitStage('planning'), { code: 'budget-exhausted' })
  ledger.admitStage('reviewing')
  const restored = new BudgetLedger(limits, ledger.snapshot(), () => now, 'native-model')
  assert.throws(() => restored.admitStage('planning'), { code: 'budget-exhausted' })
  assert.equal(restored.snapshot().vision, 1)
  now = 11_000
  assert.throws(() => restored.admitStage('rendering'), { code: 'budget-exhausted' })
  const historical = new BudgetLedger(resolveConfig({}).limits, { vision: 1, search: 0, downloadBytes: 0, deadlineAt: 0 }, () => now, 'native-model')
  assert.equal(historical.admitStage('planning'), false)
  assert.equal(historical.snapshot().nativeAdmission, undefined)
})

test('native task producers expose all ready work without occupying direct-provider slots', { timeout: 5000 }, async () => {
  const f = progressFixture(), ready = Promise.withResolvers<void>(), release = Promise.withResolvers<void>()
  f.spec.config.limits.maxConcurrentRequests = 1
  let entered = 0
  try {
    const run = await f.engine.create(f.spec, f.actor, async ctx => {
      await Promise.all(Array.from({ length: 7 }, (_, task) => ctx.request('vision', { task }, async () => {
        entered++
        if (entered === 7) ready.resolve()
        await release.promise
        await ctx.ledger.reserve('vision')
        return task
      }, undefined, { reservedVision: true, delegatedVision: true })))
      return 'target-met'
    })
    await ready.promise
    assert.equal(entered, 7)
    release.resolve()
    await Promise.all(f.completions)
    assert.equal(f.engine.get(run.id, f.actor).status, 'completed')
    assert.equal(dataOf(f.engine.get(run.id, f.actor)).budget.vision, 7)
  } finally { release.resolve(); await f.engine.dispose() }
})

test('local crop batches start in order after a slot opens and start their budget at dispatch', async context => {
  const f = progressFixture(), entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>(), tail = Promise.withResolvers<void>()
  const config = resolveConfig({ limits: { deadlineMs: 10_000 } })
  let now = Date.now()
  context.mock.method(Date, 'now', () => now)
  const spec = (operationId: string): ExecutionSpec => ({
    kind: 'crop', config, input: { workflow: 'wallpaper-direct-v1', sourceRunId: f.engine.operationRunId(operationId, f.actor) },
    fixed: { directCrop: { version: 'direct-crop-v1', name: operationId, origin: 'local', inputDigest: operationId } },
    specDigest: contentDigest(operationId),
  })
  const started: string[] = []
  try {
    const first = await f.engine.create(spec('first'), f.actor, async () => {
      started.push('first'); entered.resolve(); await release.promise; return 'source-exhausted'
    }, 'first')
    await entered.promise
    const second = await f.engine.create(spec('second'), f.actor, async ctx => {
      started.push('second')
      assert.equal(ctx.ledger.remainingTimeMs(), config.limits.deadlineMs)
      return 'target-met'
    }, 'second')
    const third = await f.engine.create(spec('third'), f.actor, async () => {
      started.push('third'); tail.resolve(); return 'target-met'
    }, 'third')
    assert.deepEqual([first.status, second.status, third.status], ['running', 'created', 'created'])
    await f.engine.create({ ...f.spec, kind: 'analyze' }, f.actor, async () => { started.push('analysis'); return 'target-met' }, 'independent-analysis')
    await f.completions[1]
    assert.deepEqual(started, ['first', 'analysis'])
    now += config.limits.deadlineMs + 1
    assert.deepEqual(runContinuation({ ...second, status: 'interrupted' }, [], now), { allowed: true, reason: 'ready' })
    release.resolve()
    await tail.promise
    await Promise.all(f.completions)
    assert.deepEqual(started, ['first', 'analysis', 'second', 'third'])
    assert.equal(f.engine.get(second.id, f.actor).outcome, 'target-met')
  } finally { release.resolve(); await f.engine.dispose() }
})
test('local batches from different main sessions run together while one main session keeps its own queue', { timeout: 10000 }, async () => {
  const f = progressFixture(), firstEntered = Promise.withResolvers<void>(), otherEntered = Promise.withResolvers<void>()
  const releaseFirst = Promise.withResolvers<void>(), releaseOther = Promise.withResolvers<void>(), tail = Promise.withResolvers<void>()
  const started: string[] = []
  const spec = (operationId: string, sessionId: string): ExecutionSpec => ({
    kind: 'crop', config: f.spec.config,
    input: { workflow: 'wallpaper-direct-v1', sourceRunId: f.engine.operationRunId(operationId, f.actor) },
    fixed: { directCrop: { version: 'direct-crop-v1', name: operationId, origin: 'local', inputDigest: operationId }, wallpaperBatchAgent: { sessionId } },
    specDigest: contentDigest(operationId),
  })
  try {
    const first = await f.engine.create(spec('first-main', 'main-a'), f.actor, async () => { started.push('first'); firstEntered.resolve(); await releaseFirst.promise; return 'target-met' }, 'first-main')
    await firstEntered.promise
    const same = await f.engine.create(spec('same-main', 'main-a'), f.actor, async () => { started.push('same'); tail.resolve(); return 'target-met' }, 'same-main')
    const other = await f.engine.create(spec('other-main', 'main-b'), f.actor, async () => { started.push('other'); otherEntered.resolve(); await releaseOther.promise; return 'target-met' }, 'other-main')
    await otherEntered.promise
    assert.deepEqual(started, ['first', 'other'])
    assert.deepEqual([f.engine.get(first.id, f.actor).status, same.status, f.engine.get(other.id, f.actor).status], ['running', 'created', 'running'])
    releaseOther.resolve(); await f.completions[1]
    assert.equal(f.engine.get(other.id, f.actor).status, 'completed')
    assert.equal(f.engine.get(first.id, f.actor).status, 'running')
    releaseFirst.resolve(); await tail.promise; await Promise.all(f.completions)
    assert.deepEqual(started, ['first', 'other', 'same'])
  } finally { releaseFirst.resolve(); releaseOther.resolve(); await f.engine.dispose() }
})

test('required failures and unknown cannot be averaged away by preferred scores', () => {
  assert.equal(decideAssessment([{ strength: 'required', result: 'violated' }]), 'reject')
  assert.equal(decideAssessment([{ strength: 'required', result: 'unknown' }]), 'needs-review')
  assert.equal(decideAssessment([{ strength: 'preferred', result: 'violated' }]), 'pass')
})
test('saved assessments have stable deterministic ranking', () => {
  assert.deepEqual(rankedSelections([{ id: 'b', score: 4 }, { id: 'a', score: 4 }, { id: 'c', score: 5 }]).map(x => x.id), ['c', 'a', 'b'])
})

test('continuation list reads retain exact outcome policy without cloning heavy or unrelated request bodies', async context => {
  const f = progressFixture(), now = Date.now(), payload = 'Synthetic context. '.repeat(16384)
  const cases = [
    { state: 'reserved', data: { operation: 'review', payload }, reason: 'outcome-unknown' },
    { state: 'outcome-unknown', data: { bundle: { operation: 'review', payload }, error: { outcome: 'unknown', code: 'remote-timeout' } }, reason: 'outcome-unknown' },
    { state: 'outcome-unknown', data: { bundle: { operation: 'review', payload }, error: { outcome: 'unknown', code: 'cancelled' } }, reason: 'ready' },
    { state: 'outcome-unknown', data: { bundle: { operation: 'review', payload }, error: { code: 'vision-invalid-output' } }, reason: 'ready' },
    { state: 'reserved', data: { operation: 'wallpaper-review', payload }, reason: 'ready' },
    { state: 'outcome-unknown', data: { bundle: { operation: 123 }, error: { outcome: 'unknown' }, payload }, reason: 'ready' },
    { state: 'committed', data: { bundle: { operation: 'review', payload }, output: { pass: true } }, reason: 'ready' },
  ]
  const requests = cases.map((row, index) => requestSchema.parse({ schemaVersion: 1, profileId: f.repository.profileId, id: `target-${index}`, createdAt: '2026-11-07T00:00:00.000Z', kind: 'request', runId: `run-${index}`, state: row.state, requestDigest: contentDigest(index), data: row.data }))
  const foreign = requestSchema.parse({ ...requests[0], id: 'foreign', runId: 'another-run' })
  try {
    await f.repository.commit({ aggregateId: 'continuation-history', expectedRevision: 0, operationId: 'history', request: {}, records: [...requests, foreign], state: {} })
    let requestClones = 0
    const clone = structuredClone
    context.mock.method(globalThis, 'structuredClone', <T>(value: T): T => { if (value && typeof value === 'object' && 'kind' in value && value.kind === 'request') requestClones++; return clone(value) })
    for (const [index, request] of requests.entries()) {
      const run = runSchema.parse({ schemaVersion: 1, profileId: f.repository.profileId, id: request.runId, createdAt: request.createdAt, kind: 'run', owner: { kind: 'profile' }, revision: 1, status: 'paused', stage: 'reviewing', spec: f.spec, data: { attemptId: 'saved', attempts: 1, budget: { ...new BudgetLedger(f.spec.config.limits).snapshot(), deadlineAt: now + 60000 }, checkpoint: {}, counts: {}, warnings: [], resultIds: [], requestIds: [request.id, foreign.id] } })
      const expected = { allowed: cases[index]!.reason === 'ready', reason: cases[index]!.reason }
      assert.deepEqual(readRunContinuation(run, f.repository, now), expected)
      assert.deepEqual(runContinuation(run, [request, foreign], now), expected)
      for (const status of ['running', 'completed', 'cancelled'] as const) {
        const before = f.adapter.readRecord.bind(f.adapter)
        let reads = 0; f.adapter.readRecord = key => { reads++; return before(key) }
        try {
          assert.deepEqual(readRunContinuation({ ...run, status }, f.repository, now), runContinuation({ ...run, status }, [request, foreign], now))
          assert.equal(reads, 0, `${status} does not inspect request outcomes`)
        } finally { f.adapter.readRecord = before }
      }
    }
    assert.equal(requestClones, 0)
  } finally { await f.engine.dispose() }
})

test('native search storage failures reattach evidence but keep foreign and external outcomes blocked', async () => {
  const f = progressFixture(), now = Date.now()
  try {
    const request = requestSchema.parse({ schemaVersion: 1, profileId: f.repository.profileId, id: 'native-review', createdAt: '2026-11-26T00:00:00Z', kind: 'request', runId: 'recover-search', state: 'outcome-unknown', requestDigest: contentDigest('native-review'), data: {
      bundle: { operation: 'review' }, error: { code: 'storage-commit-failed', outcome: 'unknown' }, metadata: { transport: 'native-batch-agent', parentSessionId: 'search-session', taskId: 'saved-native-task' },
    } })
    await f.repository.commit({ aggregateId: 'native-review-history', expectedRevision: 0, operationId: 'native-review-history', request: {}, records: [request], state: {} })
    const run = runSchema.parse({ schemaVersion: 1, profileId: f.repository.profileId, id: request.runId, createdAt: request.createdAt, kind: 'run', owner: { kind: 'session', sessionId: 'search-session' }, revision: 1, status: 'failed', stage: 'reviewing', spec: f.spec, data: { attemptId: 'saved', attempts: 1, budget: { ...new BudgetLedger(f.spec.config.limits).snapshot(), deadlineAt: now + 60000 }, checkpoint: {}, counts: {}, warnings: [], resultIds: [], requestIds: [request.id], error: { code: 'storage-commit-failed', stage: 'storage-commit', retryable: true, safeMessage: 'Manifest replacement failed.', suggestedAction: 'Continue the same saved native task.' } } })
    assert.deepEqual(runContinuation(run, [request], now), { allowed: true, reason: 'ready' })
    assert.deepEqual(readRunContinuation(run, f.repository, now), { allowed: true, reason: 'ready' })
    assert.deepEqual(runContinuation({ ...run, owner: { kind: 'session', sessionId: 'another-session' } }, [request], now), { allowed: false, reason: 'outcome-unknown' })
    for (const data of [
      { bundle: { operation: 'review' }, error: { code: 'storage-commit-failed', outcome: 'unknown' } },
      { bundle: { operation: 'review' }, error: { code: 'remote-timeout', outcome: 'unknown' }, metadata: { transport: 'native-batch-agent', parentSessionId: 'search-session', taskId: 'saved-native-task' } },
    ]) {
      const saved = requestSchema.parse({ ...request, data })
      assert.deepEqual(runContinuation(run, [saved], now), { allowed: false, reason: 'outcome-unknown' })
    }
  } finally { await f.engine.dispose() }
})

test('job progress reports saved image-search stages, candidates and matches', async () => {
  const f = progressFixture()
  try {
    await f.engine.create(f.spec, f.actor, async ctx => {
      await ctx.save('planning', {})
      await ctx.save('retrieving', { counts: { candidates: 12, distinct: 10, qualified: 3 } })
      await ctx.save('screening', { counts: { candidates: 18, distinct: 15, qualified: 6, failedQueries: 1, technicalFailed: 2, unavailable: 1 } })
      await ctx.save('finalizing', { counts: { candidates: 24, distinct: 20, qualified: 10 } })
      return 'target-met'
    })
    await Promise.all(f.completions)
    assert.deepEqual(f.updates.map(update => update.text), JSON.parse(await readFile(new URL('./fixtures/runtime-progress.expected.json', import.meta.url), 'utf8')))
    assert.deepEqual(f.updates.map(update => update.counts.qualified), [undefined, 3, 6, 10])
  } finally { await f.engine.dispose() }
})

test('job progress waits for persistence and never announces a rejected checkpoint', async () => {
  const f = progressFixture(), entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>(), saved = Promise.withResolvers<void>(), rejectNext = Promise.withResolvers<void>()
  const write = f.adapter.writeManifest.bind(f.adapter)
  let hold = false
  f.adapter.writeManifest = async manifest => { if (hold) { hold = false; entered.resolve(); await release.promise } await write(manifest) }
  try {
    const run = await f.engine.create(f.spec, f.actor, async ctx => {
      hold = true
      await ctx.save('screening', { counts: { candidates: 12, qualified: 3 } })
      saved.resolve()
      await rejectNext.promise
      f.adapter.failNextManifest = true
      await ctx.save('screening', { counts: { candidates: 99, qualified: 9 } })
      return 'target-met'
    })
    await entered.promise
    assert.equal(f.updates.length, 0)
    release.resolve()
    await saved.promise
    assert.deepEqual(f.updates.map(update => update.counts), [{ candidates: 12, qualified: 3 }])
    rejectNext.resolve()
    await Promise.all(f.completions)
    assert.equal(f.engine.get(run.id, f.actor).status, 'failed')
    assert.deepEqual(f.updates.map(update => update.counts), [{ candidates: 12, qualified: 3 }])
    assert.ok(f.updates.every(update => !update.text.includes('99') && !update.text.includes('9/10')))
  } finally { release.resolve(); rejectNext.resolve(); await Promise.all(f.completions); await f.engine.dispose() }
})

test('request retries inspect only their task receipts and preserve the shared call budget', async () => {
  const f = progressFixture()
  const foreign = requestSchema.parse({ schemaVersion: 1, profileId: f.repository.profileId, id: 'foreign-request', createdAt: '2026-11-07T00:00:00.000Z', kind: 'request', runId: 'foreign-run', state: 'outcome-unknown', requestDigest: contentDigest({ operation: 'review' }), data: { error: { code: 'remote-timeout', stage: 'fixture', retryable: true, safeMessage: 'Synthetic timeout', suggestedAction: 'Retry' } } })
  await f.repository.commit({ aggregateId: 'foreign-history', expectedRevision: 0, operationId: 'foreign', request: {}, records: [foreign], state: {} })
  const foreignKeys = new Set(f.adapter.manifests().flatMap(manifest => manifest.records.filter(pointer => pointer.id === foreign.id).map(pointer => pointer.key)))
  const read = f.adapter.readRecord.bind(f.adapter)
  let foreignReads = 0, dispatched = 0
  f.adapter.readRecord = key => { if (foreignKeys.has(key)) foreignReads++; return read(key) }
  f.spec.config = resolveConfig({ limits: { maxRetryAttempts: 1, retryDelayMs: 0 } })
  try {
    const run = await f.engine.create(f.spec, f.actor, async ctx => {
      await ctx.request('vision', { operation: 'review' }, async () => {
        if (++dispatched === 1) throw new MediaError('remote-timeout', 'fixture', true, 'Synthetic timeout', 'Retry')
        return { pass: true }
      })
      return 'target-met'
    })
    await Promise.all(f.completions)
    assert.equal(f.engine.get(run.id, f.actor).outcome, 'target-met')
    assert.equal(dispatched, 2)
    assert.equal(dataOf(f.engine.get(run.id, f.actor)).budget.vision, 2)
    assert.equal(dataOf(f.engine.get(run.id, f.actor)).requestIds.length, 2)
    assert.equal(foreignReads, 0, 'Retry admission must not load unrelated request bodies')
  } finally { f.adapter.readRecord = read; await f.engine.dispose() }
})

test('schema retries receive the exact preceding validation failure without resetting the attempt budget', async () => {
  const f = progressFixture()
  f.spec.config = resolveConfig({ limits: { maxRetryAttempts: 1, retryDelayMs: 0 } })
  let calls = 0
  try {
    const run = await f.engine.create(f.spec, f.actor, async ctx => {
      await ctx.request('vision', { operation: 'wallpaper-review' }, async (_signal, _metadata, previous) => {
        calls++
        if (calls === 1) {
          assert.equal(previous, undefined)
          throw new MediaError('vision-invalid-output', 'reviewing', true, 'Invalid review fields', 'Retry', { modelOutput: { subjectIntegrity: { task: { imageVersionId: '' } } }, issues: ['unrecognized_keys:subjectIntegrity.task:imageVersionId'] })
        }
        assert.equal(previous?.code, 'vision-invalid-output')
        assert.deepEqual(previous?.issues, ['unrecognized_keys:subjectIntegrity.task:imageVersionId'])
        assert.equal(previous?.requestId, dataOf(ctx.current()).requestIds[0])
        return { repaired: true }
      })
      return 'target-met'
    })
    await Promise.all(f.completions)
    assert.equal(f.engine.get(run.id, f.actor).outcome, 'target-met')
    assert.equal(calls, 2)
    assert.equal(dataOf(f.engine.get(run.id, f.actor)).budget.vision, 2)
    const failed = f.repository.get('request', dataOf(f.engine.get(run.id, f.actor)).requestIds[0]!)!
    assert.equal(failed.state, 'outcome-unknown')
  } finally { await f.engine.dispose() }
})

test('missing and foreign saved request receipts stop before another paid dispatch', async () => {
  for (const mode of ['missing', 'foreign'] as const) {
    const f = progressFixture()
    const receipt = requestSchema.parse({ schemaVersion: 1, profileId: f.repository.profileId, id: 'saved-request', createdAt: '2026-11-07T00:00:00.000Z', kind: 'request', runId: 'different-run', state: 'committed', requestDigest: contentDigest({ operation: 'review' }), data: {} })
    if (mode === 'foreign') await f.repository.commit({ aggregateId: 'foreign-history', expectedRevision: 0, operationId: 'foreign', request: {}, records: [receipt], state: {} })
    let dispatched = 0
    try {
      const run = await f.engine.create(f.spec, f.actor, async ctx => {
        await ctx.save('planning', { requestIds: [receipt.id] })
        await ctx.request('vision', { operation: 'review' }, async () => { dispatched++; return { pass: true } })
        return 'target-met'
      })
      await Promise.all(f.completions)
      const saved = f.engine.get(run.id, f.actor)
      assert.equal(saved.status, 'failed', mode)
      assert.equal(dataOf(saved).error?.code, 'reference-unavailable', mode)
      assert.equal(dataOf(saved).error?.stage, 'request-history', mode)
      assert.equal(dispatched, 0, mode)
      assert.equal(dataOf(saved).budget.vision, 0, mode)
    } finally { await f.engine.dispose() }
  }
})

test('legacy failures without field diagnostics still consume their saved retry allowance', async () => {
  const f = progressFixture()
  f.spec.config = resolveConfig({ limits: { maxRetryAttempts: 0 } })
  let dispatched = 0
  try {
    const run = await f.engine.create(f.spec, f.actor, async ctx => {
      const bundle = { operation: 'wallpaper-review' }
      await ctx.ledger.reserve('vision')
      const prior = requestSchema.parse({ schemaVersion: 1, profileId: f.actor.profileId, id: 'legacy-failure', createdAt: '2026-11-10T00:00:00Z', kind: 'request', runId: ctx.runId, state: 'outcome-unknown', requestDigest: contentDigest(bundle), data: { bundle, error: { code: 'vision-invalid-output', stage: 'reviewing', retryable: true, safeMessage: 'Invalid response', suggestedAction: 'Inspect saved output' }, diagnostics: { responseBytes: 420 } } })
      await ctx.save('reviewing', { requestIds: [prior.id] }, [prior])
      await ctx.request('vision', bundle, async () => { dispatched++; return {} })
      return 'target-met'
    })
    await Promise.all(f.completions)
    const saved = f.engine.get(run.id, f.actor)
    assert.equal(saved.status, 'failed')
    assert.equal(dataOf(saved).error?.code, 'vision-invalid-output')
    assert.equal(dispatched, 0)
    assert.equal(dataOf(saved).budget.vision, 1)
  } finally { await f.engine.dispose() }
})

test('an explicit higher download allowance resumes partial search without resetting counters or matching inputs', async () => {
  const f = progressFixture()
  f.spec.config = resolveConfig({ vision: { backend: 'native', provider: 'fixture', model: 'vision' }, limits: { maxDownloadBytes: 100 } })
  f.spec.fixed = { release: { id: 'frozen-dataset' }, searchQuality: { boundaryScore: 0.75 }, executionRecipe: { id: 'frozen-recipe' } }
  try {
    const source = await f.engine.create(f.spec, f.actor, async ctx => {
      await ctx.ledger.reserve('vision', 0, 'main'); await ctx.ledger.reserve('download', 100)
      await ctx.save('reviewing', { checkpoint: { confirmed: ['saved-match'], nextCandidate: 'candidate-10' }, counts: { qualified: 9 } })
      await ctx.request('download', { operation: 'next-preview' }, async () => {
        throw new CuratorError('budget-exhausted', 'preview-review', 'The saved image download budget is exhausted.')
      })
      return 'target-met'
    })
    await Promise.all(f.completions)
    const before = f.engine.get(source.id, f.actor), beforeData = dataOf(before)
    await assert.rejects(f.engine.extendSearchDownloads(source.id, 100, f.actor, async () => 'target-met'), { code: 'configuration-required' })
    await f.engine.extendSearchDownloads(source.id, 200, f.actor, async ctx => {
      assert.deepEqual(ctx.spec.input, f.spec.input); assert.deepEqual(ctx.spec.fixed, f.spec.fixed)
      assert.deepEqual(dataOf(ctx.current()).checkpoint, { ...beforeData.checkpoint, requestRetryAfterRequestId: beforeData.requestIds.at(-1) })
      assert.deepEqual(ctx.ledger.snapshot(), beforeData.budget)
      assert.equal(ctx.ledger.remainingBytes(), 100)
      await ctx.ledger.reserve('vision', 0, 'child')
      await ctx.request('download', { operation: 'next-preview' }, async () => {
        await ctx.ledger.reserve('download', 25)
        return { downloaded: 25 }
      })
      await ctx.save('reviewing', { counts: { qualified: 10 } })
      return 'target-met'
    })
    await Promise.all(f.completions)
    const after = f.engine.get(source.id, f.actor)
    assert.equal(after.status, 'completed'); assert.equal(after.outcome, 'target-met')
    assert.equal(dataOf(after).counts.qualified, 10); assert.equal(dataOf(after).budget.vision, 2); assert.equal(dataOf(after).budget.downloadBytes, 125)
    assert.deepEqual(dataOf(after).checkpoint, { ...beforeData.checkpoint, requestRetryAfterRequestId: beforeData.requestIds.at(-1) })
    assert.equal(f.repository.get('request', beforeData.requestIds[0]!)?.state, 'outcome-unknown')
    assert.equal(dataOf(after).requestIds.length, 2)
    assert.equal(dataOf(after).attempts, beforeData.attempts + 1)
  } finally { await f.engine.dispose() }
})

test('a saved download failure can retry only when the current allowance has room', async () => {
  const f = progressFixture()
  f.spec.config = resolveConfig({ vision: { backend: 'native', provider: 'fixture', model: 'vision' }, limits: { maxDownloadBytes: 200 } })
  let attempts = 0
  const worker = async (ctx: WorkContext) => {
    await ctx.request('download', { operation: 'next-preview' }, async () => {
      if (++attempts === 1) {
        await ctx.ledger.reserve('download', 100)
        throw new MediaError('budget-exhausted', 'preview-review', false, 'The previous allowance was exhausted.', 'Continue with a higher allowance.')
      }
      await ctx.ledger.reserve('download', 25)
      return { downloaded: 25 }
    })
    return 'target-met' as const
  }
  try {
    const run = await f.engine.create(f.spec, f.actor, worker)
    await Promise.all(f.completions)
    const failed = f.engine.get(run.id, f.actor)
    assert.equal(failed.status, 'failed')
    assert.deepEqual(runContinuation(failed, f.repository.list('request')), { allowed: true, reason: 'ready' })
    const exhausted = { ...failed, spec: toJson({ ...f.spec, config: { ...f.spec.config, limits: { ...f.spec.config.limits, maxDownloadBytes: 100 } } }) }
    assert.deepEqual(runContinuation(exhausted, f.repository.list('request')), { allowed: false, reason: 'not-retryable' })
    await f.engine.control(run.id, 'resume', f.actor, worker)
    await Promise.all(f.completions)
    assert.equal(f.engine.get(run.id, f.actor).outcome, 'target-met')
    assert.equal(dataOf(f.engine.get(run.id, f.actor)).budget.downloadBytes, 125)
    assert.equal(attempts, 2)
  } finally { await f.engine.dispose() }
})
