/** Parallel reference batches persist all observations before final induction. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { analysisPlanFixture } from './helpers/analysis-plan-fixture.ts'
import { createDataWorker } from '../src/host/data-workflows.ts'
import { RunEngine, dataOf, specOf, type ExecutionSpec } from '../src/host/runtime.ts'
import { contentDigest } from '../src/domain/repository.ts'
import { z } from 'zod'

test('parallel batches retain every observation and serialize organization after all commits', async () => {
  const f = await analysisPlanFixture(6, 6), engine = new RunEngine(f.repository, f.jobs)
  try {
    const template = specOf(f.historical), config = structuredClone(template.config)
    config.limits.maxConcurrentRequests = 3; config.limits.maxAnalysisImagesPerTask = 1
    const { reuseObservations: _reuse, ...original } = template.fixed
    const fixed = { ...original, analysisAgentBatch: { version: 'analysis-agent-batch-v1' }, autoExportDataset: true }
    const input = { styleId: f.styleId, buildDataset: true }
    const spec: ExecutionSpec = { kind: 'analyze', config, fixed, input, specDigest: contentDigest({ kind: 'analyze', config, fixed, input }) }
    const provider = await f.providers.vision(config), analyze = provider.analyze.bind(provider), summarize = provider.summarize.bind(provider)
    let entered = 0, active = 0, maximum = 0, beforeSummary = 0
    let release!: () => void
    const together = new Promise<void>(resolve => { release = resolve })
    provider.analyze = async (input, bounds) => {
      entered++; active++; maximum = Math.max(maximum, active)
      if (entered === 3) release()
      await together
      try { return await analyze(input, bounds) } finally { active-- }
    }
    provider.summarize = async (input, evidenceIds, bounds) => {
      beforeSummary = f.repository.list('observation').filter(row => row.id !== f.repository.list('observation')[0]!.id && !row.id.startsWith('plan-')).length
      assert.equal(active, 0)
      return summarize(input, evidenceIds, bounds)
    }
    const work = createDataWorker({ domain: f.domain, files: f.files, vision: async () => provider })
    let cause: unknown
    const run = await engine.create(spec, f.actor, async ctx => { try { return await work(ctx) } catch (error) { cause = error; throw error } })
    await f.jobs.drain()
    const result = engine.get(run.id, f.actor), saved = dataOf(result)
    assert.equal(result.status, 'completed', cause instanceof Error ? cause.stack : JSON.stringify(saved.error))
    assert.equal(maximum, 3)
    assert.equal(entered, 6)
    assert.equal(saved.counts.observed, 6)
    assert.equal(beforeSummary, 6)
    assert.equal(new Set(z.array(z.string()).parse(saved.checkpoint.analysisDoneImageIds)).size, 6)
    assert.equal(f.repository.list('profileExport').filter(row => row.analysisRunId === run.id).length, 1)
  } finally { await engine.dispose(); await f.cleanup() }
})

test('a failed observation commit cannot mark its image done in another concurrent checkpoint', async () => {
  const f = await analysisPlanFixture(6, 6), engine = new RunEngine(f.repository, f.jobs)
  try {
    const template = specOf(f.historical), config = structuredClone(template.config)
    config.limits.maxConcurrentRequests = 3; config.limits.maxAnalysisImagesPerTask = 1
    const { reuseObservations: _reuse, ...original } = template.fixed
    const fixed = { ...original, analysisAgentBatch: { version: 'analysis-agent-batch-v1' } }, input = { styleId: f.styleId, buildDataset: true }
    const spec: ExecutionSpec = { kind: 'analyze', config, fixed, input, specDigest: contentDigest({ config, fixed, input }) }
    const provider = await f.providers.vision(config), analyze = provider.analyze.bind(provider)
    let entered = 0, release!: () => void, failedImage: string | undefined
    const together = new Promise<void>(resolve => { release = resolve })
    provider.analyze = async (input, bounds) => { if (++entered === 3) release(); await together; return analyze(input, bounds) }
    const commit = f.repository.commit.bind(f.repository)
    f.repository.commit = async input => {
      const observation = input.records.find(record => record.kind === 'observation')
      if (!failedImage && observation?.kind === 'observation') { failedImage = observation.imageVersionId; throw new Error('Atomic observation write rejected') }
      return commit(input)
    }
    const run = await engine.create(spec, f.actor, createDataWorker({ domain: f.domain, files: f.files, vision: async () => provider }))
    await f.jobs.drain()
    const result = engine.get(run.id, f.actor), saved = dataOf(result)
    assert.equal(result.status, 'failed')
    const done = z.array(z.string()).parse(saved.checkpoint.analysisDoneImageIds)
    const results = z.array(z.string()).parse(saved.checkpoint.analysisResultIds)
    assert.ok(done.length > 0)
    assert.ok(failedImage)
    assert.ok(!done.includes(failedImage))
    assert.equal(done.length, results.length)
    for (const id of done) assert.ok(results.some(resultId => f.repository.get('observation', resultId)?.imageVersionId === id))
    assert.equal(f.repository.list('profileExport').filter(row => row.analysisRunId === run.id).length, 0)
  } finally { await engine.dispose(); await f.cleanup() }
})
