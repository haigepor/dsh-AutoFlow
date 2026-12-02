/** Profile-launched v8 search fixture with deterministic source pixels and model submissions. */
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { syncBuiltinESMExports } from 'node:module'
import { mock } from 'node:test'
import { join } from 'node:path'
import { z } from 'zod'
import sharp from 'sharp'
import type { Context } from '@deepseek-ai/cordis'
import { SESSION_FORMAT_VERSION, SessionId } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-session-persistence'
import type { JobHooks } from '@deepseek-ai/dsh-jobs'
import { CuratorDomain, DomainRepository, MemoryDomainAdapter, contentDigest } from '../../src/domain/index.ts'
import { CuratorService, type CuratorHost } from '../../src/host/service.ts'
import { resolveConfig } from '../../src/host/config.ts'
import { createAgentTools } from '../../src/host/tools.ts'
import type { NativeSearchSessions } from '../../src/host/native-search-session.ts'
import type { WallpaperBatchAgents } from '../../src/host/native-wallpaper-batch-agent.ts'
import { searchScreeningState } from '../../src/host/search-screening-state.ts'
import { specOf } from '../../src/host/runtime.ts'
import { CompatibleVisionProvider } from '../../src/media/index.ts'
import type { ImageSourceProvider } from '../../src/media/source.ts'
import type { VisionInput, VisionBounds, VisionRequestDescriptor } from '../../src/media/vision.ts'
import type { DomainActor } from '../../src/shared/model.ts'
import { FixtureHttp } from '../helpers/service-fixture.ts'

export const name = 'visual-curator-style-gate-v8-fixture'
export const inject = ['jobs', 'sessions', 'sessionPersistence', 'tools']

/** @param ctx Shipped headless services. @returns Seeded real search workflows and Agent read tools. */
export async function apply(ctx: Context): Promise<void> {
  try { await mount(ctx) } catch (error) { process.stderr.write(`${String(error)}\n`); throw error }
}
async function mount(ctx: Context): Promise<void> {
  let sequence = 256, ownerNext = false
  const sessionId = SessionId('00000001-0000-4000-8000-000000000000')
  const uuid = mock.method(crypto, 'randomUUID', () => {
    if (ownerNext) { ownerNext = false; return sessionId }
    return `${(++sequence).toString(16).padStart(8, '0')}-0000-4000-8000-000000000000`
  })
  syncBuiltinESMExports()
  mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-10-23T00:00:00Z') })
  ctx.effect(() => () => { mock.timers.reset(); uuid.mock.restore(); syncBuiltinESMExports() }, 'Snapshot entropy scope')
  const handle = await ctx.sessionPersistence.create({ id: sessionId, version: SESSION_FORMAT_VERSION, createdAt: 0, cwd: process.cwd(), isSeeded: false, delegationDepth: 0 })
  await handle.flush(); await handle.close()
  const repository = new DomainRepository('visual-curator-v8-snapshot', new MemoryDomainAdapter())
  const http = new FixtureHttp(), baseRequest = http.request.bind(http)
  const pixels = new Map<string, Buffer>()
  for (const [index, id] of ['reference', 'cand-surface-otter', 'cand-compromise', 'cand-fit'].entries()) {
    pixels.set(id, await sharp({ create: { width: 120, height: 180, channels: 3, background: { r: 30 + index * 30, g: 120, b: 170 } } }).png().toBuffer())
  }
  http.image = pixels.get('reference')!
  http.request = async (url, request) => {
    if (url.startsWith('https://images.unsplash.com/photo-')) {
      const bytes = pixels.get(new URL(url).pathname.slice('/photo-'.length))
      assert.ok(bytes, `Missing source pixels: ${url}`)
      return { status: 200, headers: { 'content-type': 'image/png' }, bytes }
    }
    assert.equal(url, 'https://vision.example.test/chat')
    return baseRequest(url, request)
  }
  const config = resolveConfig({ source: { provider: 'unsplash' }, vision: { backend: 'compatible', endpoint: 'https://vision.example.test/chat', model: 'fixture', credentialRef: '', vendorVersion: 'fixture-v1' }, limits: { maxRetryAttempts: 0, maxImportBytes: 1_000_000, maxReferenceBytes: 1_000_000, maxVisionCalls: 40, maxSearchPages: 5, maxSearchPlanningRounds: 2, maxConcurrentRequests: 1, maxSearchBoundaryReviews: 2 } })
  class SnapshotVision extends CompatibleVisionProvider {
    protected override async invoke(input: VisionInput, operation: VisionRequestDescriptor['operation'], bounds: VisionBounds): Promise<unknown> {
      if (bounds.askSession) return JSON.parse(await bounds.askSession(this.describeRequest(input, operation), input.images, bounds.onMetadata))
      return super.invoke(input, operation, bounds)
    }
  }
  const vision = new SnapshotVision({ endpoint: config.vision.endpoint, model: config.vision.model, supportsMultiImage: true, maxImages: 10, maxImageBytes: 1_000_000, maxRequestBytes: 10_000_000, maxOutputTokens: 4000, temperature: 0, declaredModelVersion: 'fixture-v1' }, http)
  const item = (id: string) => ({ providerAssetId: id, width: 120, height: 180, previewUrl: `https://images.unsplash.com/photo-${id}`, thumbnailUrl: `https://images.unsplash.com/photo-${id}?w=400` })
  const source: ImageSourceProvider = {
    config: {},
    async search(query, cursor) { return { items: cursor !== null ? [] : (query.query === 'otter underwater' ? ['cand-surface-otter'] : query.query === 'underwater otter swimming' ? ['cand-compromise', 'cand-fit'] : []).map(item), nextCursor: null } },
    async lookup(id) { assert.ok(pixels.has(id)); return item(id) },
    async searchByImage() { return { items: [], nextCursor: null } },
    async related() { return { items: [], nextCursor: null } },
  }
  const workspace = { id: 'workspace', title: 'Snapshot photos', path: process.cwd() }
  const nativeSessions: NativeSearchSessions = {
    workspaces: () => [workspace], models: async () => ({ conversationModels: [{ provider: 'fixture', model: 'fixture', label: 'Fixture' }], defaultConversationModel: { provider: 'fixture', model: 'fixture' } }),
    preflight: async () => workspace, ensure: async (_workspace, id) => { assert.equal(id, sessionId) }, accepted: async () => false, failure: () => undefined,
    selectModel: async () => {}, name: async () => {}, submit: async () => { throw new Error('Agent batches execute through the real Run worker') }, cancel: async () => {},
  }
  let domain!: CuratorDomain, taskSequence = 0
  const providerId = (id: string) => {
    const asset = domain.require('asset', domain.require('imageVersion', id).assetId)
    assert.equal(asset.source.kind, 'provider')
    return asset.source.providerAssetId
  }
  const inputSchema = z.object({ input: z.object({ taskBrief: z.string(), stage: z.string().optional(), candidatePotential: z.json().optional(), screeningPolicy: z.object({ referenceSubjectIds: z.array(z.string()).optional() }).optional(), searchReview: z.object({ evidenceVersion: z.number().optional() }).optional(), images: z.array(z.object({ imageVersionId: z.string(), role: z.string() })), rules: z.array(z.object({ ruleId: z.string(), dimension: z.string(), stage: z.string().optional() })), contactSheetSlots: z.array(z.object({ slot: z.string(), imageVersionId: z.string() })).optional() }) })
  const batchAgents: WallpaperBatchAgents = {
    async preflight(_vision, maxActiveSubagents, _signal, existingSessionId) { assert.equal(existingSessionId, sessionId); return { version: 'native-batch-agent-v1', sessionId, workspaceId: workspace.id, workspacePath: workspace.path, provider: 'fixture', model: 'fixture', maxActiveSubagents, dispatchMode: 'host-direct-v1' } },
    async ensure() {}, async release() {},
    async ask(binding, request, signal, onMetadata, _delta, onRequest) {
      signal.throwIfAborted()
      const taskId = `snapshot-task-${++taskSequence}`
      await onRequest?.({ role: 'child', sessionId: binding.sessionId, provider: 'fixture', model: 'fixture' })
      const { input } = inputSchema.parse(JSON.parse(request.descriptor.inputText))
      let result: unknown
      if (request.descriptor.operation === 'plan-search') {
        const prior = z.object({ previousQueries: z.array(z.string()).optional() }).parse(JSON.parse(input.taskBrief)).previousQueries ?? []
        result = prior.length === 0 ? { queries: ['otter underwater'], rationale: 'Keep the reference medium and subject.' } : { queries: ['underwater otter swimming'], rationale: 'Retry underwater framing without surface shots.' }
      }
      else if (request.descriptor.operation === 'screen') result = { items: input.images.filter(image => image.role === 'screening-candidate').map(image => ({ imageVersionId: image.imageVersionId, decision: 'deep-review', reason: 'Full comparison required.', requiredViolations: [], ...(input.screeningPolicy?.referenceSubjectIds?.length ? { referenceSubjectMismatch: null } : {}) })) }
      else if (request.descriptor.operation === 'calibrate-search') {
        assert.equal(request.descriptor.contactSheetProtocol, 'style-gate-v2')
        result = { summary: 'Absolute reference comparison; only the underwater fit is selected.', items: input.contactSheetSlots!.map(slot => {
          const id = providerId(slot.imageVersionId), fit = id === 'cand-fit', mismatch = id === 'cand-surface-otter'
          return { ...slot, candidateVisualSummary: mismatch ? 'Distant otter head above water.' : fit ? 'Close frontal underwater subject with visible body.' : 'Oblique view with a partly visible body.', axes: { viewpointAndMedium: mismatch ? 'mismatch' : 'match', subjectScaleAndVisibility: fit ? 'match' : 'partial', spatialAndSceneStructure: fit ? 'match' : 'partial', lightingPaletteAndCraft: 'match' }, hasBlockingDefect: false, blockingDefectNote: null, verdict: mismatch ? 'mismatch' : fit ? 'fit' : 'compromise', styleCoherence: fit ? 0.91 : 0.4, wallpaperCraft: fit ? 0.88 : 0.7, reason: mismatch ? 'Above-water surface shot conflicts with underwater reference' : fit ? 'Reference medium, subject scale and scene structure match.' : 'Body visibility and scene structure remain compromises.' }
        }) }
      } else {
        assert.equal(request.descriptor.operation, 'review')
        const candidate = input.images[0]!, rules = input.rules.filter(rule => !input.stage || !rule.stage || rule.stage === input.stage)
        result = { ruleResults: rules.map(rule => ({ ruleId: rule.ruleId, status: 'satisfied', source: 'inferred', reason: 'Supplied candidate pixels satisfy the individual criterion.', evidenceImageVersionIds: [candidate.imageVersionId] })), subjectFocus: [], cropPotential: 'direct', ...(input.candidatePotential !== undefined ? { cropPlan: null } : {}), taskRelevance: 'relevant', preferenceScores: ['color', 'lighting', 'texture', 'subject', 'composition', 'density', 'depth'].map(dimension => ({ dimension, score: 0.9 })), searchEvidence: { referenceComparisons: input.images.slice(1).map(image => ({ imageVersionId: image.imageVersionId, observation: 'Individual palette criterion matches.' })), ruleAudits: rules.map(rule => ({ ruleId: rule.ruleId, criteria: [{ criterion: rule.ruleId, status: 'satisfied', observation: 'Criterion is visible.' }], consistency: 'consistent', reason: 'Individual criterion matches.' })), imageConcerns: [], ...(input.searchReview?.evidenceVersion === 4 ? { referenceSubjectMatch: { referenceCoreSubject: 'otter', candidateCoreSubject: 'otter', status: 'matched', reason: 'Core focal subject matches.' } } : {}) } }
      }
      request.validateOutput?.(result)
      await onMetadata?.({ taskId, phase: 'settled', childSessionId: `child-${taskId}`, commitCallId: `commit-${taskId}` })
      return result
    },
    async perform(_binding, request, signal, execute, onMetadata) { const result = await execute(signal); await onMetadata?.({ taskId: request.requestId, phase: 'settled', commitCallId: `commit-${request.requestId}` }); return result },
  }
  const hooks: JobHooks[] = []
  let admitted = Promise.withResolvers<void>()
  const commit = repository.commit.bind(repository)
  repository.commit = async change => {
    const result = await commit(change)
    if (change.aggregateId.startsWith('search-launch:')) {
      const state = z.object({ status: z.string(), error: z.json().optional() }).parse(change.state)
      if (state.status === 'failed') admitted.reject(new Error(JSON.stringify(state.error)))
    }
    return result
  }
  const host: CuratorHost = { profileContext: { dir: join(process.cwd(), '.dsh/profiles/headless') }, sessions: ctx.sessions, storageDomain: { open: async () => { throw new Error('Explicit memory domain') } }, credentials: { resolve: async () => undefined, set: async () => { throw new Error('No credential writes') } }, configEditor: { entries: () => [], edit: async () => { throw new Error('No deployment edits') } }, jobs: { start: spec => ctx.jobs.start({ ...spec, run: job => { const hook = spec.run(job); hooks.push(hook); admitted.resolve(); return hook } }) } }
  class SnapshotService extends CuratorService { override readonly profileId = 'visual-curator-v8-snapshot' }
  const service = new SnapshotService(host, config, { nativeSessions, batchAgents, openDomain: async files => { domain = new CuratorDomain('visual-curator-v8-snapshot', repository, { verifyImage: async image => { await files.read(image.blob) } }); return domain }, providers: { source: async () => source, vision: async () => vision, media: () => http } })
  await service.initialize()
  ctx.effect(() => () => service.dispose(), 'Snapshot provider drain')
  const actor: DomainActor = { kind: 'human', id: 'fixture-human', profileId: service.profileId }
  const action = (operation: string, args: Record<string, import('../../src/shared/model.ts').Json>) => service.action({ operation, args }, actor, new AbortController().signal)
  const style = z.object({ id: z.string() }).parse(await action('style-create', { operationId: 'style', name: 'Underwater reference comparison' }))
  await action('reference-import', { operationId: 'reference', styleId: style.id, expectedRevision: 1, files: [{ name: 'ref.png', mime: 'image/png', base64: pixels.get('reference')!.toString('base64'), role: 'positive', intent: 'overall', dimensions: [] }] })
  await action('reference-analyze', { operationId: 'analysis', styleId: style.id, buildDataset: true })
  await Promise.all(hooks.map(hook => hook.done))
  const profile = repository.list('modelProfile')[0]!, dataset = repository.list('profileExport').find(row => row.modelProfileId === profile.id)!
  assert.ok(profile); assert.ok(dataset)
  let seededRuns = false
  ctx.on('agent/pre-step', async (_event, next) => {
    if (!seededRuns) {
      seededRuns = true
      admitted = Promise.withResolvers<void>(); ownerNext = true
      const operationId = '10000001-0000-4000-8000-000000000000'
      await action('search-launch-start', { operationId, workspaceId: workspace.id, modelProfileId: profile.id, datasetId: dataset.id, taskBrief: 'Find close frontal underwater otter photography.', targetCount: 2, output: { kind: 'preview' }, executionMode: 'agent-batch' })
      await admitted.promise
      await Promise.all(hooks.map(hook => hook.done))
      const runId = contentDigest({ profileId: service.profileId, sessionId, operationId }).slice(10), run = domain.require('run', runId)
      assert.equal(run.status, 'completed', JSON.stringify(run.data))
      assert.equal(z.object({ version: z.literal(8) }).parse(specOf(run).fixed.searchQuality).version, 8)
      const calibration = searchScreeningState(run)?.contactSheetCalibration
      assert.ok(calibration && 'protocol' in calibration, JSON.stringify(run.data))
      assert.equal(calibration.protocol, 'style-gate-v2')
      assert.equal(Object.keys(calibration.items).length, 3)
      const selections = repository.list('selection').filter(row => row.runId === runId)
      assert.equal(selections.length, 1)
      assert.equal(providerId(selections[0]!.imageVersionId), 'cand-fit')
      assert.equal(run.outcome, 'source-exhausted')
    }
    return next()
  })
  const toolsFork = ctx.plugin({ name: 'visual-curator-style-gate-tools', inject: ['tools'], apply(child) { for (const tool of createAgentTools(service)) child.effect(() => child.tools.register(tool), `Recorded ${tool.name}`) } })
  await toolsFork
  ctx.provide('visualCurator', service)
  ctx.on('agent/created', ({ agent }) => {
    agent.ctx.systemPrompt.context({ name: 'working-directory:current', order: agent.ctx.systemPrompt.getContextOrder('WORKING_DIRECTORY'), required: true, interpolate: false, text: () => `Current working directory: ${JSON.stringify(process.cwd().replaceAll('\\', '/'))}.` })
  })
}
