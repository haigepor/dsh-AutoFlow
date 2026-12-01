/** Context compaction is charged separately from delegated analysis requests. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { serviceFixture } from './helpers/service-fixture.ts'
import { createAnalysisAgentBatch } from '../src/host/analysis-agent-batch.ts'
import type { WallpaperBatchAgents } from '../src/host/native-wallpaper-batch-agent.ts'
import { analysisAgentSkills } from '../src/shared/analysis-agent.ts'
import { RunEngine, dataOf, type ExecutionSpec } from '../src/host/runtime.ts'
import { contentDigest } from '../src/domain/repository.ts'

test('main model requests and nondelegated compaction consume the same Run quota', async () => {
  const f = await serviceFixture(undefined, { maxVisionCalls: 2 }), engine = new RunEngine(f.repository, f.jobs)
  try {
    await f.service.initialize()
    const skills = analysisAgentSkills.map(({ name, content }) => ({ name, content }))
    const fixed = { analysisAgentBatch: { version: 'analysis-agent-batch-v1', skills, digest: contentDigest(skills) } }
    const spec: ExecutionSpec = { kind: 'analyze', config: f.service.config, input: {}, fixed, specDigest: contentDigest(fixed) }
    const agents: WallpaperBatchAgents = {
      async preflight() { return { version: 'native-batch-agent-v1', sessionId: 'main', workspaceId: 'workspace', workspacePath: f.root, provider: 'fixture', model: 'fixture', maxActiveSubagents: 3 } },
      async ensure(binding, _title, _signal, charge) { assert.ok(charge); await charge({ role: 'main', sessionId: binding.sessionId, provider: binding.provider, model: binding.model }) },
      async release() {},
      async ask() { assert.fail('Compaction is not a delegated pixel task') },
      async perform() { assert.fail('Compaction is not a native operation') },
    }
    let executed = 0
    const worker = createAnalysisAgentBatch(() => agents, async ctx => {
      for (const index of [0, 1]) await ctx.request('vision', { operation: 'compact-input', index }, async () => { executed++; return { text: 'Saved observations' } })
      assert.fail('The main request leaves quota for only one compaction')
    })
    const run = await engine.create(spec, f.actor, worker)
    await f.jobs.drain()
    const result = engine.get(run.id, f.actor)
    assert.equal(result.outcome, 'budget-exhausted')
    assert.equal(executed, 1)
    assert.equal(dataOf(result).budget.vision, 2)
    assert.deepEqual(dataOf(result).budget.visionByRole, { main: 1, child: 0, other: 1 })
  } finally { await engine.dispose(); await f.cleanup() }
})

for (const formatRetries of [undefined, 1]) test(`analysis retains the ${formatRetries === undefined ? 'historical' : 'new'} frozen format allowance`, async () => {
  const f = await serviceFixture(), engine = new RunEngine(f.repository, f.jobs)
  try {
    await f.service.initialize()
    const skills = analysisAgentSkills.map(({ name, content }) => ({ name, content }))
    const fixed = { analysisAgentBatch: { version: 'analysis-agent-batch-v1', skills, digest: contentDigest(skills), ...(formatRetries === undefined ? {} : { nativeEvidenceFormatRetries: formatRetries }) } }
    const spec: ExecutionSpec = { kind: 'analyze', config: f.service.config, input: formatRetries === undefined ? {} : { workspaceId: 'selected-workspace' }, fixed, specDigest: contentDigest(fixed) }
    let submissions = 0
    const agents: WallpaperBatchAgents = {
      async preflight(_vision, _capacity, _signal, _session, _controls, workspaceId) { assert.equal(workspaceId, formatRetries === undefined ? undefined : 'selected-workspace'); return { version: 'native-batch-agent-v1', sessionId: 'main', workspaceId: workspaceId ?? 'workspace', workspacePath: f.root, provider: 'fixture', model: 'fixture', maxActiveSubagents: 3 } },
      async ensure() {}, async release() {},
      async ask(_binding, request) { assert.equal(request.nativeEvidenceFormatRetries, formatRetries); submissions++; return { observations: [] } },
      async perform() { assert.fail('Observation forwarding does not execute image operations') },
    }
    const worker = createAnalysisAgentBatch(() => agents, async ctx => {
      assert.ok(ctx.visionSession)
      await ctx.visionSession({ requestId: 'observe', operation: 'analyze', model: 'fixture', declaredModelVersion: null, replayLimitation: null, promptVersion: 'visual-curator-reference-v4', schemaVersion: 1, instructions: 'Inspect supplied pixels.', inputText: JSON.stringify({ outputSchema: { type: 'object', properties: { observations: { type: 'array', items: { type: 'string' } } }, required: ['observations'], additionalProperties: false } }), images: [], maxOutputTokens: 100, temperature: 0 }, [])
      return 'target-met'
    })
    const run = await engine.create(spec, f.actor, worker)
    await f.jobs.drain()
    assert.equal(engine.get(run.id, f.actor).status, 'completed')
    assert.equal(submissions, 1)
  } finally { await engine.dispose(); await f.cleanup() }
})
