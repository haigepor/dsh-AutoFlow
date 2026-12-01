/** The new executor retains frozen roles, native receipts and one physical model budget. */
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { createHash } from 'node:crypto'
import { z } from 'zod'
import { DomainRepository, MemoryDomainAdapter, contentDigest } from '../src/domain/repository.ts'
import { CuratorDomain } from '../src/domain/curator.ts'
import { resolveCurrentConfig } from '../src/host/config.ts'
import { createSearchAgentBatch } from '../src/host/search-agent-batch.ts'
import { RunEngine, dataOf, toJson, type ExecutionSpec } from '../src/host/runtime.ts'
import { visionBounds } from '../src/host/providers.ts'
import type { WallpaperBatchAgents, WallpaperBatchModelRequest } from '../src/host/native-wallpaper-batch-agent.ts'
import { StructuredVisionProvider, type VisionBounds, type VisionInput, type VisionRequestDescriptor } from '../src/media/vision.ts'
import { searchAgentSkills, searchAgentStateSchema } from '../src/shared/search-agent.ts'
import { selectionSchema } from '../src/shared/model.ts'
import { CuratorError } from '../src/shared/errors.ts'
import { MediaError } from '../src/media/errors.ts'
import { FixtureJobs } from './helpers/service-fixture.ts'
import { AssetFiles } from '../src/media/assets.ts'

for (const formatRetries of [undefined, 1]) test(`native batches retain ${formatRetries === undefined ? 'historical' : 'new'} format allowances, frozen routes and physical request counts`, async () => {
  const repository = new DomainRepository('profile', new MemoryDomainAdapter()), domain = new CuratorDomain('profile', repository)
  const jobs = new FixtureJobs(), engine = new RunEngine(repository, jobs)
  const calls: { role: string; model: string; stage: string }[] = [], executed: string[] = []
  let mainCharge: ((request: WallpaperBatchModelRequest) => Promise<void>) | undefined
  let planning = 0, nextTask = 0
  const agents: WallpaperBatchAgents = {
    async preflight(_vision, maxActiveSubagents, _signal, _session, _controls, _workspace, dispatchMode) { return { version: 'native-batch-agent-v1', sessionId: 'session', workspaceId: 'workspace', workspacePath: process.cwd(), provider: 'vision-provider', model: 'vision', reasoningEffort: 'vision-only-effort', maxActiveSubagents, dispatchMode } },
    async ensure(binding, _title, _signal, onRequest, execution) {
      assert.equal(execution?.modelBudget?.().limit, null)
      assert.equal(binding.model, 'conversation')
      assert.equal(binding.protocol, 'visual-search-v1')
      assert.equal(binding.reasoningEffort, undefined, 'Vision-only effort must not leak into the conversation route.')
      assert.equal(binding.skills?.length, 5)
      mainCharge = onRequest
      assert.equal(binding.dispatchMode, 'host-direct-v1')
    },
    async ask(binding, request, _signal, onMetadata, _delta, onRequest) {
      assert.equal(request.nativeEvidenceFormatRetries, formatRetries)
      assert.equal(request.descriptor.provider, 'vision-provider')
      assert.equal(request.descriptor.model, 'vision')
      assert.equal(request.descriptor.reasoningEffort, 'low')
      assert.ok(request.descriptor.instructions.includes('冻结任务'))
      if (request.stage === 'screening') {
        assert.match(request.descriptor.instructions, /一一对应/)
        assert.match(request.descriptor.instructions, /candidate/)
      }
      if (request.stage === 'reviewing') {
        for (const required of ['[0,1]', 'referenceComparisons', 'observationNote', 'evidenceImageVersionIds', 'x+width<=1', 'y+height<=1']) assert.ok(request.descriptor.instructions.includes(required))
      }
      calls.push({ role: 'child', model: request.descriptor.model, stage: request.stage })
      await onRequest?.({ role: 'child', sessionId: `child-${nextTask}`, provider: 'vision-provider', model: 'vision' })
      const taskId = `task-${nextTask++}`
      const result = request.stage === 'planning' ? { queries: planning++ === 0 ? ['meadow portrait', 'natural clothing'] : [`revised direction ${planning}`], rationale: '冻结观察和真实反馈' } : request.stage === 'screening' ? { items: request.images.map(image => ({ imageVersionId: image.imageVersionId, decision: 'deep-review', reason: 'Actual candidate pixels' })) } : { ruleResults: [], cropPotential: 'direct', preferenceScores: [], taskRelevance: 'relevant' }
      request.validateOutput?.(result)
      await onMetadata?.({ taskId, phase: 'settled', childSessionId: `child-${taskId}`, commitCallId: `commit-${taskId}` })
      return result
    },
    async perform(binding, request, signal, execute, onMetadata, onRequest) {
      assert.equal(request.target?.kind, 'direction')
      calls.push({ role: 'host', model: binding.model, stage: request.stage })
      const taskId = `task-${nextTask++}`
      await onMetadata?.({ taskId, phase: 'running' })
      const result = await execute(signal)
      await onMetadata?.({ taskId, phase: 'settled', commitCallId: `commit-${taskId}` })
      return result
    },
    async release(binding, _signal, options) {
      if (!options?.summarize) return
      assert.equal(options?.summarize, true)
      calls.push({ role: 'main', model: binding.model, stage: 'summary' })
      await mainCharge?.({ role: 'main', sessionId: binding.sessionId, provider: binding.provider, model: binding.model })
    },
  }
  class Vision extends StructuredVisionProvider {
    override describeRequest(input: VisionInput, operation: VisionRequestDescriptor['operation']) { return { ...super.describeRequest(input, operation), provider: 'vision-provider' } }
    protected async invoke(input: VisionInput, operation: VisionRequestDescriptor['operation'], bounds: VisionBounds): Promise<unknown> {
      assert.ok(bounds.askSession)
      return JSON.parse(await bounds.askSession(this.describeRequest(input, operation), input.images, bounds.onMetadata))
    }
  }
  const vision = new Vision({ endpoint: '', model: 'vision', reasoningEffort: 'low', supportsMultiImage: true, maxImages: 10, maxImageBytes: 10000, maxRequestBytes: 100000, maxOutputTokens: 1000, temperature: 0 })
  const skills = searchAgentSkills.map(({ name, content }) => ({ name, content }))
  const spec: ExecutionSpec = { kind: 'search', config: resolveCurrentConfig({ vision: { backend: 'native', provider: 'vision-provider', model: 'vision' }, limits: { maxVisionCalls: 8, maxSearchPlanningRounds: 3 } }), input: { taskBrief: 'Frozen outdoor style', queries: ['seed'], targetCount: 1 }, fixed: { output: { kind: 'preview' }, searchConversationModel: { provider: 'chat-provider', model: 'conversation' }, searchAgentBatch: toJson({ version: 'search-agent-batch-v1', digest: contentDigest(skills), skills, ...(formatRetries === undefined ? {} : { nativeEvidenceFormatRetries: formatRetries }) }) }, specDigest: 'agent-batch-fixture' }
  spec.config.limits.maxVisionCalls = 2
  spec.config.limits.maxSearchPlanningRounds = 1
  spec.config.limits.maxSearchPages = 3
  const files = new AssetFiles(process.cwd(), { maxFileBytes: 10000, maxPixels: 10000, maxDimension: 100, previewMaxDimension: 100, maxStorageBytes: 10000 })
  const worker = createSearchAgentBatch({ domain, files, agents: () => agents, vision: async () => vision }, async ctx => {
    assert.deepEqual(ctx.spec.input.queries, ['meadow portrait', 'natural clothing'])
    await Promise.all(['meadow portrait', 'natural clothing'].map(query => ctx.visualOperation!({ requestId: query, stage: 'retrieving', label: query, summary: 'Frozen page', target: { kind: 'direction', query, cursor: null } }, async () => {
      await ctx.request('search', { query }, async () => { executed.push(query); return { ids: ['shared'] } })
      await ctx.save('retrieving', current => ({ checkpoint: { ...current.checkpoint, [query]: true } }))
    })))
    const bytes = new Uint8Array([1])
    const input: VisionInput = { requestId: 'screen', taskBrief: 'Frozen outdoor style', rules: [], images: [{ imageVersionId: 'candidate', digest: createHash('sha256').update(bytes).digest('hex'), mime: 'image/png', role: 'candidate', bytes }] }
    await ctx.request('vision', toJson(vision.describeRequest(input, 'screen')), (signal, metadata) => vision.screen(input, visionBounds(ctx.spec.config, ctx, signal, metadata)))
    const reviewInput: VisionInput = { ...input, requestId: 'review', stage: 'final' }
    await ctx.request('vision', toJson(vision.describeRequest(reviewInput, 'review')), (signal, metadata) => vision.review(reviewInput, visionBounds(ctx.spec.config, ctx, signal, metadata)))
    assert.deepEqual(await ctx.refineSearch!({ reason: 'No final match' }), ['revised direction 2'])
    assert.deepEqual(await ctx.refineSearch!({ reason: 'Still no final match' }), ['revised direction 3'])
    await ctx.visualOperation!({ requestId: 'last-page', stage: 'retrieving', label: 'revised direction 3', summary: 'Last frozen source page', target: { kind: 'direction', query: 'revised direction 3', cursor: null } }, async () => {
      await ctx.request('search', { query: 'revised direction 3' }, async () => { executed.push('revised direction 3'); return { ids: [] } })
    })
    assert.deepEqual(await ctx.refineSearch!({ reason: 'Source pages exhausted' }), [])
    return 'source-exhausted'
  })
  try {
    let failure: unknown
    const admitted = await engine.create(spec, { kind: 'agent', id: 'session', sessionId: 'session', profileId: 'profile' }, async ctx => { try { return await worker(ctx) } catch (error) { failure = error; throw error } }, 'new-search')
    await jobs.drain()
    if (failure) throw failure
    const run = domain.require('run', admitted.id), data = dataOf(run)
    assert.equal(run.status, 'completed', JSON.stringify(data.error))
    assert.equal(run.outcome, 'source-exhausted')
    assert.equal(data.budget.vision, 6)
    assert.ok(data.budget.vision > spec.config.limits.maxVisionCalls)
    assert.deepEqual(data.budget.visionByRole, { main: 1, child: 5, other: 0 })
    assert.equal(data.budget.search, 3)
    assert.equal(data.checkpoint['meadow portrait'], true)
    assert.equal(data.checkpoint['natural clothing'], true)
    assert.equal(data.autoResume, true)
    assert.equal(planning, 3)
    const state = searchAgentStateSchema.parse(data.checkpoint.searchAgents)
    assert.equal(Object.values(state.tasks).length, 8)
    assert.ok(Object.values(state.tasks).every(task => task.status === 'completed' && (task.stage === 'retrieving' || task.childSessionId) && task.commitCallId))
    assert.ok(repository.list('request').filter(row => row.state === 'committed' && row.requestDigest !== '').length >= 6)
    const expected = JSON.parse(await readFile(new URL('expected/search-agent-batch.json', import.meta.url), 'utf8'))
    assert.deepEqual({ calls, executed, budget: { vision: data.budget.vision, roles: data.budget.visionByRole, pages: data.budget.search }, tasks: Object.values(state.tasks).map(task => ({ stage: task.stage, status: task.status })), skills }, expected)
  } finally { await engine.dispose() }
})

test('retryable vision failures in native search batches derive a fresh task requestId instead of hitting operation-conflict', async () => {
  const repository = new DomainRepository('profile', new MemoryDomainAdapter()), domain = new CuratorDomain('profile', repository)
  const jobs = new FixtureJobs(), engine = new RunEngine(repository, jobs)
  const failedRequestIds = new Set<string>(), seenRequestIds: string[] = []
  const agents: WallpaperBatchAgents = {
    async preflight(_vision, maxActiveSubagents) { return { version: 'native-batch-agent-v1', sessionId: 'session-retry', workspaceId: 'workspace', workspacePath: process.cwd(), provider: 'vision-provider', model: 'vision', maxActiveSubagents } },
    async ensure() {},
    async ask(_binding, request, _signal, onMetadata, _delta, onRequest) {
      const reqId = request.descriptor.requestId
      seenRequestIds.push(reqId)
      if (failedRequestIds.has(reqId)) throw new CuratorError('operation-conflict', 'wallpaper-batch-agent', 'Reused failed taskId.')
      await onRequest?.({ role: 'child', sessionId: `child-${seenRequestIds.length}`, provider: 'vision-provider', model: 'vision' })
      if (seenRequestIds.length === 1) {
        failedRequestIds.add(reqId)
        throw new MediaError('vision-invalid-output', 'wallpaper-batch-agent', true, 'Truncated before submit tool.', 'Retry.')
      }
      const result = { queries: ['sunlit canoe lake'], rationale: '重试后成功' }
      request.validateOutput?.(result)
      await onMetadata?.({ taskId: `task-${seenRequestIds.length}`, phase: 'settled', childSessionId: `child-${seenRequestIds.length}`, commitCallId: `commit-${seenRequestIds.length}` })
      return result
    },
    async perform(_binding, _request, signal, execute) { return execute(signal) },
    async release() {},
  }
  class Vision extends StructuredVisionProvider {
    override describeRequest(input: VisionInput, operation: VisionRequestDescriptor['operation']) { return { ...super.describeRequest(input, operation), provider: 'vision-provider', requestControls: null } }
    protected async invoke(input: VisionInput, operation: VisionRequestDescriptor['operation'], bounds: VisionBounds): Promise<unknown> {
      return JSON.parse(await bounds.askSession!(this.describeRequest(input, operation), input.images, bounds.onMetadata))
    }
  }
  const vision = new Vision({ endpoint: '', model: 'vision', supportsMultiImage: true, maxImages: 10, maxImageBytes: 10000, maxRequestBytes: 100000, maxOutputTokens: 4096, temperature: 0 })
  const skills = searchAgentSkills.map(({ name, content }) => ({ name, content }))
  const spec: ExecutionSpec = { kind: 'search', config: resolveCurrentConfig({ vision: { backend: 'native', provider: 'vision-provider', model: 'vision' }, limits: { maxVisionCalls: 8, maxRetryAttempts: 1, retryDelayMs: 1, maxSearchPlanningRounds: 1 } }), input: { taskBrief: 'Retry style', queries: ['seed'], targetCount: 1 }, fixed: { output: { kind: 'preview' }, searchConversationModel: { provider: 'chat-provider', model: 'conversation' }, searchAgentBatch: toJson({ version: 'search-agent-batch-v1', digest: contentDigest(skills), skills }) }, specDigest: 'agent-batch-retry-fixture' }
  const files = new AssetFiles(process.cwd(), { maxFileBytes: 10000, maxPixels: 10000, maxDimension: 100, previewMaxDimension: 100, maxStorageBytes: 10000 })
  const worker = createSearchAgentBatch({ domain, files, agents: () => agents, vision: async () => vision }, async ctx => {
    assert.deepEqual(ctx.spec.input.queries, ['sunlit canoe lake'])
    return 'target-met'
  })
  try {
    const admitted = await engine.create(spec, { kind: 'agent', id: 'session-retry', sessionId: 'session-retry', profileId: 'profile' }, worker, 'retry-search')
    await jobs.drain()
    const run = domain.require('run', admitted.id)
    assert.equal(run.status, 'completed', JSON.stringify(dataOf(run).error))
    assert.equal(seenRequestIds.length, 2)
    assert.notEqual(seenRequestIds[0], seenRequestIds[1])
    assert.match(seenRequestIds[1]!, /:retry:/)
  } finally { await engine.dispose() }
})

test('multi-round search planning reserves page budget in round 1 for refineDirections follow-up rounds', async () => {
  const repository = new DomainRepository('profile', new MemoryDomainAdapter()), domain = new CuratorDomain('profile', repository)
  const jobs = new FixtureJobs(), engine = new RunEngine(repository, jobs)
  let observedMaxQueries: number | undefined
  const agents: WallpaperBatchAgents = {
    async preflight(_vision, maxActiveSubagents) { return { version: 'native-batch-agent-v1', sessionId: 'session-round1', workspaceId: 'workspace', workspacePath: process.cwd(), provider: 'vision-provider', model: 'vision', maxActiveSubagents } },
    async ensure() {},
    async ask(_binding, request) {
      const brief = z.object({ input: z.object({ taskBrief: z.string() }) }).parse(JSON.parse(request.descriptor.inputText))
      observedMaxQueries = z.object({ maxQueries: z.number() }).parse(JSON.parse(brief.input.taskBrief)).maxQueries
      return { queries: ['q1', 'q2', 'q3', 'q4', 'q5'], rationale: 'Reserving half the pages for refinement.' }
    },
    async perform(_binding, _request, signal, execute) { return execute(signal) },
    async release() {},
  }
  class Vision extends StructuredVisionProvider {
    override describeRequest(input: VisionInput, operation: VisionRequestDescriptor['operation']) { return { ...super.describeRequest(input, operation), provider: 'vision-provider' } }
    protected async invoke(input: VisionInput, operation: VisionRequestDescriptor['operation'], bounds: VisionBounds): Promise<unknown> {
      return JSON.parse(await bounds.askSession!(this.describeRequest(input, operation), input.images, bounds.onMetadata))
    }
  }
  const vision = new Vision({ endpoint: '', model: 'vision', supportsMultiImage: true, maxImages: 10, maxImageBytes: 10000, maxRequestBytes: 100000, maxOutputTokens: 1000, temperature: 0 })
  const skills = searchAgentSkills.map(({ name, content }) => ({ name, content }))
  const spec: ExecutionSpec = { kind: 'search', config: resolveCurrentConfig({ vision: { backend: 'native', provider: 'vision-provider', model: 'vision' }, limits: { maxSearchPages: 10, maxSearchPlanningRounds: 3, maxCandidates: 200 } }), input: { taskBrief: 'Reserve budget', queries: ['seed'], targetCount: 1 }, fixed: { output: { kind: 'preview' }, searchConversationModel: { provider: 'chat-provider', model: 'conversation' }, searchAgentBatch: toJson({ version: 'search-agent-batch-v1', digest: contentDigest(skills), skills }) }, specDigest: 'agent-batch-reserve-fixture' }
  const files = new AssetFiles(process.cwd(), { maxFileBytes: 10000, maxPixels: 10000, maxDimension: 100, previewMaxDimension: 100, maxStorageBytes: 10000 })
  const worker = createSearchAgentBatch({ domain, files, agents: () => agents, vision: async () => vision }, async () => 'target-met')
  try {
    await engine.create(spec, { kind: 'agent', id: 'session-round1', sessionId: 'session-round1', profileId: 'profile' }, worker, 'reserve-search')
    await jobs.drain()
    assert.equal(observedMaxQueries, 5)
  } finally { await engine.dispose() }
})

test('new native search batches use Host-direct dispatch and summarize even with auto-qualified handoff', async () => {
  const repository = new DomainRepository('profile', new MemoryDomainAdapter()), domain = new CuratorDomain('profile', repository)
  const jobs = new FixtureJobs(), engine = new RunEngine(repository, jobs)
  const observedPreflightArgs: unknown[][] = [], observedReleaseOptions: unknown[] = []
  const agents: WallpaperBatchAgents = {
    async preflight(...args) {
      observedPreflightArgs.push(args)
      return { version: 'native-batch-agent-v1', sessionId: 'session-coord', workspaceId: 'workspace', workspacePath: process.cwd(), provider: 'vision-provider', model: 'vision', maxActiveSubagents: 2 }
    },
    async ensure() {},
    async ask() { return { queries: ['sunlit alpine lake'], rationale: 'Coordinator mode plan' } },
    async perform(_binding, _request, signal, execute) { return execute(signal) },
    async release(_binding, _signal, options) { observedReleaseOptions.push(options) },
  }
  class Vision extends StructuredVisionProvider {
    override describeRequest(input: VisionInput, operation: VisionRequestDescriptor['operation']) { return { ...super.describeRequest(input, operation), provider: 'vision-provider' } }
    protected async invoke(input: VisionInput, operation: VisionRequestDescriptor['operation'], bounds: VisionBounds): Promise<unknown> {
      return JSON.parse(await bounds.askSession!(this.describeRequest(input, operation), input.images, bounds.onMetadata))
    }
  }
  const vision = new Vision({ endpoint: '', model: 'vision', supportsMultiImage: true, maxImages: 10, maxImageBytes: 10000, maxRequestBytes: 100000, maxOutputTokens: 1000, temperature: 0 })
  const skills = searchAgentSkills.map(({ name, content }) => ({ name, content }))
  const spec: ExecutionSpec = { kind: 'search', config: resolveCurrentConfig({ vision: { backend: 'native', provider: 'vision-provider', model: 'vision' }, limits: { maxSearchPlanningRounds: 1 } }), input: { taskBrief: 'Coord mode', queries: ['seed'], targetCount: 1 }, fixed: { output: { kind: 'original' }, directCropAuto: true, searchConversationModel: { provider: 'chat-provider', model: 'conversation' }, searchAgentBatch: toJson({ version: 'search-agent-batch-v1', digest: contentDigest(skills), skills }) }, specDigest: 'agent-batch-coord-fixture' }
  const files = new AssetFiles(process.cwd(), { maxFileBytes: 10000, maxPixels: 10000, maxDimension: 100, previewMaxDimension: 100, maxStorageBytes: 10000 })
  const worker = createSearchAgentBatch({ domain, files, agents: () => agents, vision: async () => vision }, async ctx => {
    await repository.commit({ aggregateId: `selection:${ctx.runId}:img`, expectedRevision: 0, operationId: `sel:${ctx.runId}`, request: {}, records: [selectionSchema.parse({ schemaVersion: 1, profileId: 'profile', kind: 'selection', id: 'sel-1', runId: ctx.runId, imageVersionId: 'img-1', assessmentId: 'assess-1', qualification: 'auto-qualified', rank: 0, createdAt: new Date().toISOString(), warnings: [] })], state: {} })
    return 'target-met'
  })
  try {
    await engine.create(spec, { kind: 'agent', id: 'session-coord', sessionId: 'session-coord', profileId: 'profile' }, worker, 'coord-search')
    await jobs.drain()
    assert.equal(observedPreflightArgs.length, 1)
    assert.equal(observedPreflightArgs[0]![6], 'host-direct-v1')
    assert.deepEqual(observedReleaseOptions, [{ summarize: true }])
  } finally { await engine.dispose() }
})
