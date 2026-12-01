import assert from 'node:assert/strict'
import test from 'node:test'
import { createSubagentScheduler } from '../src/host/subagent-scheduler.ts'

test('subagent scheduler enforces global cap and preempts queue by priority (crop > screening > analysis > planning)', async () => {
  const scheduler = createSubagentScheduler({
    maxConcurrent: () => 2,
    baseBackoffMs: () => 50,
    maxBackoffMs: () => 500,
  })
  try {
    const rel1 = await scheduler.acquire({ priority: 'planning' })
    const rel2 = await scheduler.acquire({ priority: 'planning' })
    assert.equal(scheduler.stats().active, 2)

    const order: string[] = []
    const pPlanning = scheduler.acquire({ priority: 'planning' }).then(rel => { order.push('planning'); return rel })
    const pAnalysis = scheduler.acquire({ priority: 'analysis' }).then(rel => { order.push('analysis'); return rel })
    const pScreening = scheduler.acquire({ priority: 'screening' }).then(rel => { order.push('screening'); return rel })
    const pCrop = scheduler.acquire({ priority: 'crop' }).then(rel => { order.push('crop'); return rel })
    assert.equal(scheduler.stats().queued, 4)

    rel1()
    rel2()
    const [rCrop, rScreening] = [await pCrop, await pScreening]
    assert.deepEqual(order.slice(0, 2), ['crop', 'screening'])

    rCrop()
    rScreening()
    const [rAnalysis, rPlanning] = [await pAnalysis, await pPlanning]
    rAnalysis()
    rPlanning()
    assert.equal(scheduler.stats().active, 0)
    assert.equal(scheduler.stats().queued, 0)
  } finally {
    scheduler.dispose()
  }
})

test('subagent scheduler halves concurrency on 429 backoff and recovers gradually on consecutive successes', async () => {
  const scheduler = createSubagentScheduler({
    maxConcurrent: () => 4,
    baseBackoffMs: () => 30,
    maxBackoffMs: () => 120,
  })
  try {
    assert.equal(scheduler.stats().effectiveLimit, 4)
    scheduler.reportRateLimit(25)
    assert.equal(scheduler.stats().effectiveLimit, 2)
    assert.ok(scheduler.stats().backoffUntil > Date.now() - 5)

    // Wait for backoff window to clear before releasing queued work
    const rel = await scheduler.acquire({ priority: 'crop' })
    rel()
    for (let i = 0; i < 4; i++) scheduler.reportSuccess()
    assert.equal(scheduler.stats().effectiveLimit, 3)
    for (let i = 0; i < 4; i++) scheduler.reportSuccess()
    assert.equal(scheduler.stats().effectiveLimit, 4)
  } finally {
    scheduler.dispose()
  }
})

test('subagent scheduler aborts waiting acquirers and aggregates usage across session scopes', async () => {
  const scheduler = createSubagentScheduler({
    maxConcurrent: () => 1,
    baseBackoffMs: () => 50,
    maxBackoffMs: () => 200,
  })
  try {
    const hold = await scheduler.acquire({ priority: 'screening' })
    const controller = new AbortController()
    const blocked = scheduler.acquire({ priority: 'analysis', signal: controller.signal })
    controller.abort(new Error('cancelled-waiter'))
    await assert.rejects(blocked, /cancelled-waiter/)
    hold()

    scheduler.recordUsage('sess-a', { inputTokens: 100, outputTokens: 20, cacheHitTokens: 10 })
    scheduler.recordUsage('sess-b', { inputTokens: 50, outputTokens: 15, totalTokens: 65 })
    const combined = scheduler.usageForScopes(['sess-a', 'sess-b', 'sess-a'])
    assert.deepEqual(combined, { inputTokens: 150, outputTokens: 35, cacheHitTokens: 10, totalTokens: 185, calls: 2 })
    assert.equal(scheduler.usageForScopes(['missing']), undefined)
  } finally {
    scheduler.dispose()
  }
})
