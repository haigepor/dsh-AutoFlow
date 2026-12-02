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
import { FixtureJobs, serviceFixture } from './helpers/service-fixture.ts'
import { searchQueryPlanningGuidanceV6, searchQueryPlanningGuidanceV8 } from '../src/host/search-guidance.ts'
import { searchAgentSkillsV2, searchAgentSkillsV3, searchAgentSkillsV4 } from '../src/shared/search-agent.ts'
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

for (const version of [6, 8] as const) for (const preserveReferenceSubject of [true, false]) test(`native v${version} search validates short queries with preserveReferenceSubject=${preserveReferenceSubject}`, async t => {
  const f = await serviceFixture()
  t.after(() => f.cleanup())
  await f.service.initialize()
  const style = z.object({ id: z.string() }).parse(await f.action('style-create', { operationId: 'v6-style', name: 'Otter study' }))
  await f.action('reference-import', { operationId: 'v6-ref', styleId: style.id, expectedRevision: 1, files: [{ name: 'ref.png', mime: 'image/png', base64: f.referenceImage.toString('base64'), role: 'positive', intent: 'overall', dimensions: [] }] })
  await f.action('reference-analyze', { operationId: 'v6-analysis', styleId: style.id, buildDataset: true })
  await f.jobs.drain()
  const [standard] = f.repository.list('modelProfile')
  assert.ok(standard)
  const jobs = new FixtureJobs(), engine = new RunEngine(f.repository, jobs)
  try {
    const stages: string[] = []
    const agents: WallpaperBatchAgents = {
      async preflight(_vision, maxActiveSubagents, _signal, _session, _controls, _workspace, dispatchMode) {
        return { version: 'native-batch-agent-v1', sessionId: 'session', workspaceId: 'workspace', workspacePath: f.root, provider: 'vision-provider', model: 'vision', maxActiveSubagents, dispatchMode }
      },
      async ensure() {},
      async ask(_binding, request) {
        stages.push(request.stage)
        if (request.stage === 'planning') {
          const { input } = z.object({ input: z.object({ taskBrief: z.string() }) }).parse(JSON.parse(request.descriptor.inputText))
          const { requirement } = z.object({ requirement: z.string() }).parse(JSON.parse(input.taskBrief))
          assert.ok(requirement.startsWith(version === 8 ? searchQueryPlanningGuidanceV8(preserveReferenceSubject) : searchQueryPlanningGuidanceV6(preserveReferenceSubject)))
          assert.equal(request.images[0]?.imageVersionId, standard.references[0]?.reference.imageVersionId)
          const validate = request.validateOutput
          assert.ok(validate)
          assert.throws(() => validate({ queries: ['golden morning light misty alpine valley'], rationale: 'Too long.' }), { code: 'vision-invalid-output', retryable: true })
          const plan = { queries: ['otter underwater', 'river otter in reeds'], rationale: 'Subject and setting.' }
          validate(plan)
          return plan
        }
        if (request.stage === 'screening') {
          assert.match(request.descriptor.instructions, /Include referenceSubjectMismatch on every item/)
          return { items: [{ imageVersionId: 'candidate', decision: 'deep-review', reason: 'Subject obscured by bubbles.', requiredViolations: [], referenceSubjectMismatch: null }] }
        }
        assert.equal(request.stage, 'reviewing')
        assert.match(request.descriptor.instructions, /Put referenceSubjectMatch inside searchEvidence\./)
        return { ruleResults: [], subjectFocus: [], cropPotential: 'unknown', preferenceScores: [], taskRelevance: 'relevant', searchEvidence: { referenceComparisons: [{ imageVersionId: request.images[1]!.imageVersionId, observation: 'Both show an otter.' }], ruleAudits: [], imageConcerns: [], referenceSubjectMatch: { status: 'matched', candidateCoreSubject: 'otter', referenceCoreSubject: 'otter', reason: 'Visible focal subjects match.' } } }
      },
      async perform(_binding, _request, signal, execute) { return execute(signal) },
      async release() {},
    }
    class Vision extends StructuredVisionProvider {
      protected async invoke(input: VisionInput, operation: VisionRequestDescriptor['operation'], bounds: VisionBounds): Promise<unknown> {
        assert.ok(bounds.askSession)
        return JSON.parse(await bounds.askSession(this.describeRequest(input, operation), input.images, bounds.onMetadata))
      }
    }
    const vision = new Vision({ endpoint: '', model: 'vision', supportsMultiImage: true, maxImages: 4, maxImageBytes: 1_000_000, maxRequestBytes: 4_000_000, maxOutputTokens: 1000, temperature: 0 })
    const skills = (version === 8 ? searchAgentSkillsV4 : searchAgentSkillsV2).map(({ name, content }) => ({ name, content }))
    const config = resolveCurrentConfig({ vision: { backend: 'native', provider: 'vision-provider', model: 'vision' } })
    const spec: ExecutionSpec = { kind: 'search', config, input: { taskBrief: 'Find otters.', queries: ['seed'], targetCount: 1 }, fixed: { release: toJson(standard), output: { kind: 'preview' }, searchConversationModel: { provider: 'chat-provider', model: 'conversation' }, searchAgentBatch: toJson({ version: 'search-agent-batch-v1', digest: contentDigest(skills), skills }), searchQuality: { version, ...(version === 8 ? { contactSheetProtocol: 'style-gate-v2', contactSheetMaxCandidates: 24, scopedUnreadableCriteria: true } : {}), candidateMultiplier: 2, boundaryScore: 0.75, minSimilarity: 0.55, maxBoundaryReviews: 10, preserveReferenceSubject, visualSeedLimit: 4, relatedSeedMinSimilarity: 0.7, relatedPerSeedLimit: 8 } }, specDigest: 'native-v6' }
    const worker = createSearchAgentBatch({ domain: f.domain, files: f.files, agents: () => agents, vision: async () => vision }, async ctx => {
      assert.deepEqual(ctx.spec.input.queries, ['otter underwater', 'river otter in reeds'])
      const bytes = f.referenceImage, digest = createHash('sha256').update(bytes).digest('hex')
      const image = { imageVersionId: 'candidate', digest, mime: 'image/png' as const, role: 'screening-candidate', bytes }
      const reference = { ...image, imageVersionId: standard.references[0]!.reference.imageVersionId, role: 'positive' }
      const screen: VisionInput = { requestId: 'v6-screen', taskBrief: 'Find otters.', rules: [], images: [image, reference], screeningPolicy: { sharedRequiredRuleIds: [], alternativeGroups: [], referenceSubjectIds: [reference.imageVersionId] } }
      await ctx.request('vision', toJson(vision.describeRequest(screen, 'screen')), (signal, metadata) => vision.screen(screen, visionBounds(config, ctx, signal, metadata)))
      const review: VisionInput = { requestId: 'v6-review', taskBrief: 'Find otters.', rules: [], images: [{ ...image, role: 'subject' }, reference], stage: 'final', searchReview: { phase: 'initial', evidenceVersion: 4 } }
      await ctx.request('vision', toJson(vision.describeRequest(review, 'review')), (signal, metadata) => vision.review(review, visionBounds(config, ctx, signal, metadata)))
      return 'source-exhausted'
    })
    const admitted = await engine.create(spec, { kind: 'agent', id: 'session', sessionId: 'session', profileId: f.profileId }, worker, 'native-v6')
    await jobs.drain()
    const run = f.domain.require('run', admitted.id)
    assert.equal(run.status, 'completed', JSON.stringify(dataOf(run).error))
    assert.deepEqual(stages, ['planning', 'screening', 'reviewing'])
  } finally { await engine.dispose() }
})

for (const scenario of ['v7 tier-v1', 'v8 pair', 'v8 single fit', 'v8 single zero-fit with retry'] as const) test(`native ${scenario} calibration uses its frozen Skill and candidate identities`, async t => {
  const protocol = scenario === 'v7 tier-v1' ? undefined : 'style-gate-v2'
  const single = scenario.startsWith('v8 single')
  const retry = scenario === 'v8 single zero-fit with retry'
  const f = await serviceFixture()
  t.after(() => f.cleanup())
  await f.service.initialize()
  const style = z.object({ id: z.string() }).parse(await f.action('style-create', { operationId: 'calibration-style', name: 'Forest study' }))
  await f.action('reference-import', { operationId: 'calibration-ref', styleId: style.id, expectedRevision: 1, files: [{ name: 'ref.png', mime: 'image/png', base64: f.referenceImage.toString('base64'), role: 'positive', intent: 'overall', dimensions: [] }] })
  await f.action('reference-analyze', { operationId: 'calibration-analysis', styleId: style.id, buildDataset: true })
  await f.jobs.drain()
  const { repository, domain, files, profileId } = f
  const [standard] = repository.list('modelProfile')
  assert.ok(standard)
  const jobs = new FixtureJobs(), engine = new RunEngine(repository, jobs)
  const selectedSkills = protocol ? searchAgentSkillsV4 : searchAgentSkillsV3
  const calibrationSkill = selectedSkills.find(skill => skill.name === 'visual-search-calibrate')
  assert.ok(calibrationSkill)
  const frozenCalibration = `${calibrationSkill.content}\nFrozen calibration instruction for this Run.`
  const skills = selectedSkills.map(({ name, content }) => ({ name, content: name === calibrationSkill.name ? frozenCalibration : content }))
  const digest = contentDigest(skills)
  const contactSheetSlots = [{ slot: '#01', imageVersionId: 'candidate-a' }]
  if (!single) contactSheetSlots.push({ slot: '#02', imageVersionId: 'candidate-b' })
  const bytes = new Uint8Array([1])
  const input: VisionInput & { contactSheetSlots: typeof contactSheetSlots } = {
    requestId: 'calibrate', taskBrief: 'Compare the forest candidates to the reference.', rules: [], contactSheetSlots, ...(protocol ? { contactSheetProtocol: protocol } : {}),
    images: [{ imageVersionId: 'synthetic-sheet', digest: createHash('sha256').update(bytes).digest('hex'), mime: 'image/jpeg', role: 'search-contact-sheet', bytes }],
  }
  const compact = { candidateVisualSummary: '实际候选的主体与空间。', axes: { viewpointAndMedium: 'match', subjectScaleAndVisibility: 'partial', spatialAndSceneStructure: 'partial', lightingPaletteAndCraft: 'match' }, hasBlockingDefect: false, blockingDefectNote: null }
  const fit = scenario === 'v8 single fit'
  const first = { ...contactSheetSlots[0]!, ...(protocol ? { ...compact, ...(fit ? { axes: { ...compact.axes, subjectScaleAndVisibility: 'match', spatialAndSceneStructure: 'match' } } : {}), verdict: fit ? 'fit' : 'compromise' } : { tier: 'B' }), styleCoherence: 0.8, wallpaperCraft: 0.7, reason: '与参考图的色调一致。' }
  const second = { ...contactSheetSlots[1]!, ...(protocol ? { ...compact, verdict: 'mismatch', axes: { ...compact.axes, spatialAndSceneStructure: 'mismatch' } } : { tier: 'D' }), styleCoherence: 0.2, wallpaperCraft: 0.4, reason: '光线和主体都不一致。' }
  const expected = { summary: '第一张更符合参考风格。', items: single ? [first] : [first, second] }
  const operations: string[] = [], calibrationIds: string[] = []
  const failedRequestIds = new Set<string>()
  const agents: WallpaperBatchAgents = {
    async preflight(_vision, maxActiveSubagents, _signal, _session, _controls, _workspace, dispatchMode) {
      return { version: 'native-batch-agent-v1', sessionId: 'session-calibration', workspaceId: 'workspace', workspacePath: f.root, provider: 'vision-provider', model: 'vision', maxActiveSubagents, dispatchMode }
    },
    async ensure() {},
    async ask(binding, request, _signal, onMetadata, _delta, onRequest) {
      const { descriptor } = request
      operations.push(descriptor.operation)
      assert.ok(onRequest)
      await onRequest({ role: 'child', sessionId: `child-${descriptor.requestId}`, provider: 'vision-provider', model: 'vision' })
      if (descriptor.operation === 'plan-search') return { queries: ['foggy pine grove'], rationale: 'Search for muted forest tones.' }
      assert.equal(descriptor.operation, 'calibrate-search')
      if (failedRequestIds.has(descriptor.requestId)) throw new CuratorError('operation-conflict', 'wallpaper-batch-agent', 'Reused failed taskId.')
      calibrationIds.push(descriptor.requestId)
      assert.equal(request.stage, 'reviewing')
      assert.deepEqual(request.target, { kind: 'candidates', imageVersionIds: contactSheetSlots.map(slot => slot.imageVersionId) })
      assert.equal(request.imageVersionId, undefined)
      assert.deepEqual(request.images, input.images)
      assert.equal(request.inputVersion, digest)
      assert.deepEqual(binding.skills, skills)
      assert.ok(descriptor.instructions.startsWith(`${frozenCalibration}\n`))
      assert.doesNotMatch(descriptor.instructions, /observationNote|ruleResults|referenceComparisons|preferenceScores|subjectFocus|searchEvidence/)
      const itemSchema = z.object({ properties: z.record(z.string(), z.json()), required: z.array(z.string()), additionalProperties: z.literal(false) })
      const tool = z.object({ required: z.array(z.string()), properties: z.object({ items: z.object({ items: itemSchema }) }) }).parse(request.outputSchema)
      const itemFields = protocol ? ['axes', 'blockingDefectNote', 'candidateVisualSummary', 'hasBlockingDefect', 'imageVersionId', 'reason', 'slot', 'styleCoherence', 'verdict', 'wallpaperCraft'] : ['imageVersionId', 'reason', 'slot', 'styleCoherence', 'tier', 'wallpaperCraft']
      assert.equal(descriptor.contactSheetProtocol, protocol)
      if (protocol) {
        assert.match(descriptor.instructions, /each a flat match\|partial\|mismatch\|unknown enum/)
        assert.match(descriptor.instructions, /Zero fit results is valid; only fit enters formal delivery/)
        assert.doesNotMatch(descriptor.instructions, /Submit summary and items with slot, imageVersionId, tier/)
      }
      assert.deepEqual(tool.required.sort(), ['items', 'summary'])
      assert.deepEqual(tool.properties.items.items.required.sort(), itemFields)
      assert.deepEqual(Object.keys(tool.properties.items.items.properties).sort(), itemFields)
      const validate = request.validateOutput
      assert.ok(validate)
      assert.throws(() => validate({ ...expected, items: single ? [] : [first] }), { name: 'MediaError', code: protocol ? 'vision-invalid-output' : 'vision-invalid-response', retryable: protocol !== undefined })
      assert.throws(() => validate({ ...expected, items: single ? [{ ...first, slot: '#02' }] : [{ ...first, imageVersionId: second.imageVersionId }, { ...second, imageVersionId: first.imageVersionId }] }), { name: 'MediaError', code: protocol ? 'vision-invalid-output' : 'vision-invalid-response', retryable: protocol !== undefined })
      if (protocol) {
        assert.throws(() => validate({ ...expected, items: [{ ...first, tier: 'A' }, ...expected.items.slice(1)] }), { name: 'MediaError', code: protocol ? 'vision-invalid-output' : 'vision-invalid-response', retryable: protocol !== undefined })
        assert.throws(() => validate({ ...expected, items: [{ ...first, axes: { ...compact.axes, viewpointAndMedium: { status: 'match' } } }, ...expected.items.slice(1)] }), { name: 'MediaError', code: protocol ? 'vision-invalid-output' : 'vision-invalid-response', retryable: protocol !== undefined })
      }
      if (retry && calibrationIds.length === 1) {
        failedRequestIds.add(descriptor.requestId)
        throw new MediaError('vision-invalid-output', 'wallpaper-batch-agent', true, 'The child returned an incomplete calibration.', 'Retry.')
      }
      validate(expected)
      await onMetadata?.({ taskId: 'task-calibration', phase: 'settled', childSessionId: `child-${descriptor.requestId}`, commitCallId: 'commit-calibration' })
      return expected
    },
    async perform(_binding, _request, signal, execute) { return execute(signal) },
    async release() {},
  }
  class Vision extends StructuredVisionProvider {
    protected async invoke(input: VisionInput, operation: VisionRequestDescriptor['operation'], bounds: VisionBounds): Promise<unknown> {
      assert.ok(bounds.askSession)
      return JSON.parse(await bounds.askSession(this.describeRequest(input, operation, bounds.schemaLocation), input.images, bounds.onMetadata, undefined, this.describeOutputSchema(input, operation)))
    }
  }
  const vision = new Vision({ endpoint: '', model: 'vision', supportsMultiImage: false, maxImages: 1, maxImageBytes: 10000, maxRequestBytes: 100000, maxOutputTokens: 1000, temperature: 0 })
  const config = resolveCurrentConfig({ vision: { backend: 'native', provider: 'vision-provider', model: 'vision' }, limits: { maxSearchPlanningRounds: 1, maxRetryAttempts: retry ? 1 : 0, retryDelayMs: 1 } })
  const spec: ExecutionSpec = { kind: 'search', config, input: { taskBrief: input.taskBrief, queries: ['seed'], targetCount: 1 }, fixed: { release: toJson(standard), output: { kind: 'preview' }, searchConversationModel: { provider: 'chat-provider', model: 'conversation' }, searchAgentBatch: toJson({ version: 'search-agent-batch-v1', digest, skills }), searchQuality: { version: protocol ? 8 : 7, ...(protocol ? { contactSheetProtocol: protocol } : {}), scopedUnreadableCriteria: true, contactSheetMaxCandidates: 24, candidateMultiplier: 2, boundaryScore: 0.75, maxBoundaryReviews: 10, preserveReferenceSubject: true, visualSeedLimit: 0, relatedSeedMinSimilarity: 0.7, relatedPerSeedLimit: 8 } }, specDigest: 'agent-batch-calibration-fixture' }
  const worker = createSearchAgentBatch({ domain, files, agents: () => agents, vision: async () => vision }, async ctx => {
    const before = ctx.ledger.snapshot().vision
    const result = await ctx.request('vision', toJson(vision.describeRequest(input, 'calibrate-search')), async (signal, metadata, previous) => {
      const attempt = previous && ctx.visionSession ? { ...input, requestId: `${input.requestId}:retry:${previous.requestId}` } : input
      const bounds = visionBounds(config, ctx, signal, metadata)
      return protocol ? await vision.calibrateSearchStyleGate({ ...attempt, contactSheetProtocol: protocol }, bounds) : await vision.calibrateSearch(attempt, bounds)
    })
    assert.deepEqual(result, expected)
    assert.equal(ctx.ledger.snapshot().vision - before, retry ? 2 : 1)
    return 'target-met'
  })
  try {
    const admitted = await engine.create(spec, { kind: 'agent', id: 'session-calibration', sessionId: 'session-calibration', profileId }, worker, 'calibration-search')
    await jobs.drain()
    const run = domain.require('run', admitted.id), data = dataOf(run)
    assert.equal(run.status, 'completed', JSON.stringify(data.error))
    assert.deepEqual(operations, retry ? ['plan-search', 'calibrate-search', 'calibrate-search'] : ['plan-search', 'calibrate-search'])
    assert.equal(calibrationIds[0], input.requestId)
    if (retry) assert.match(calibrationIds[1]!, /^calibrate:retry:.+/)
    assert.equal(data.budget.vision, retry ? 3 : 2)
    assert.deepEqual(data.budget.visionByRole, { main: 0, child: retry ? 3 : 2, other: 0 })
    const { tasks } = searchAgentStateSchema.parse(data.checkpoint.searchAgents)
    const completed = tasks[calibrationIds.at(-1)!]
    assert.equal(completed?.status, 'completed')
    assert.equal(completed?.commitCallId, 'commit-calibration')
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


test('v4 search Skills freeze absolute membership and preserve the original retrieval and review roles', () => {
  for (const name of ['visual-search-retrieval', 'visual-search-screening', 'visual-search-review']) {
    assert.deepEqual(searchAgentSkillsV4.find(skill => skill.name === name), searchAgentSkillsV3.find(skill => skill.name === name))
  }
  const coordination = searchAgentSkillsV4.find(skill => skill.name === 'visual-search-coordination')!.content
  assert.match(coordination, /只有fit可正式交付，零张fit是合法结果/)
  const planning = searchAgentSkillsV4.find(skill => skill.name === 'visual-search-planning')!.content
  assert.match(planning, /styleGateAxisFailures/)
  assert.match(planning, /物理介质、相机视角、主体尺度与完整可见程度/)
  const calibrate = searchAgentSkillsV4.find(skill => skill.name === 'visual-search-calibrate')!.content
  for (const axis of ['viewpointAndMedium', 'subjectScaleAndVisibility', 'spatialAndSceneStructure', 'lightingPaletteAndCraft']) assert.ok(calibrate.includes(axis))
  assert.match(calibrate, /Zero fit results is valid/)
  assert.match(calibrate, /only for the explicitly confirmed slots/)
  assert.match(searchAgentSkillsV3.find(skill => skill.name === 'visual-search-calibrate')!.content, /assign A, B, C, or D/)
  assert.notEqual(contentDigest(searchAgentSkillsV3), contentDigest(searchAgentSkillsV4))
})
