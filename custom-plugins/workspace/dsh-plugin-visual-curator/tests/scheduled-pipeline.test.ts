/** S/A server-reference automation pipeline: parsing, real ServerReferences S/A pull, one-image-one-dataset analysis, search, partial direct-crop handoff, disabled-upload placeholder, and deduplication. */
import test from 'node:test'
import { readFile, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { renderReminderFraming } from '@deepseek-ai/dsh-schedule'
import type { ScheduleId } from '@deepseek-ai/dsh-schedule/client'
import { brandString } from '@deepseek-ai/dsh-brand'
import { z } from 'zod'
import { contentDigest } from '../src/domain/repository.ts'
import { scheduledPipelinePrompt, readScheduledPipeline, scheduledPipelineSchema, scheduledPipelineProgressSchema } from '../src/shared/scheduled-pipeline.ts'
import { scheduledSearchPrompt, scheduledSearchSchema } from '../src/shared/scheduled-search.ts'
import { selectScheduledPipeline, selectScheduledPipelineSummary, formatScheduledPipelineSummary, scheduledPipelineErrorMessage } from '../src/client/scheduled-pipeline.tsx'
import { createScheduledPipelineOptionsCache, readRememberedScheduledPipeline, saveRememberedScheduledPipeline } from '../src/client/scheduled-pipeline-cache.ts'
import { selectScheduledSearch, selectScheduledSearchSummary } from '../src/client/scheduled-search.tsx'
import { zh } from '../src/client/workbench-locale.ts'
import { scheduledPipelineRequest, mountScheduledSearch } from '../src/host/scheduled-search.ts'
import { ScheduledPipelines } from '../src/host/scheduled-pipeline.ts'
import { ServerReferences } from '../src/host/server-references.ts'
import { executionSchema, toJson } from '../src/host/runtime.ts'
import { reviewerRevision, resolveCurrentConfig } from '../src/host/config.ts'
import { serverReferenceCredential } from '../src/shared/server-references.ts'
import { wallpaperSettingsSchema, wallpaperStateSchema } from '../src/shared/wallpaper.ts'
import { recipeSchema, runSchema, type RunRecord } from '../src/shared/model.ts'
import type { HttpClient } from '../src/media/network.ts'
import { serviceFixture } from './helpers/service-fixture.ts'

const savedPipeline = scheduledPipelineSchema.parse({
  version: 1,
  grades: ['S', 'A'],
  maxImagesPerRun: 2,
  targetCountPerImage: 4,
  workspaceId: 'workspace-1',
  taskBrief: 'Find high-resolution photography matching this reference image.',
  conversationModel: { provider: 'native', model: 'coordinator' },
  visionModel: { provider: 'native', model: 'vision' },
  reasoningEffort: 'high',
  directCrop: true,
  imageRoute: { imageProvider: 'autoflow-codex', imageSourceId: 'chosen-codex-account', imageModel: 'chosen-image-model' },
  allowPartialDirectCrop: true,
  uploadPolicy: 'disabled',
})

const messageId = 'e562f6f8-13b2-4972-bf4c-441ca996bba3'
const bucket = 'https://shengbo-xjp.oss-ap-southeast-1.aliyuncs.com'
const token = 'fixture-sa-pipeline-token'

function reminder(scheduleId: string, prompt = scheduledPipelinePrompt(savedPipeline), id = messageId) {
  return { id, text: renderReminderFraming({ id: brandString<ScheduleId>(scheduleId), prompt, scheduledAt: '2026-11-26T09:00:00.000Z' }) }
}

test('scheduled S/A pipeline prompt freezes settings and produces deterministic operationId', () => {
  assert.deepEqual(readScheduledPipeline(scheduledPipelinePrompt(savedPipeline)), savedPipeline)
  const first = scheduledPipelineRequest('schedule-sa', reminder('schedule-sa'), 'session-coord')
  assert.equal(first.pipeline.uploadPolicy, 'disabled')
  assert.deepEqual(first.pipeline.grades, ['S', 'A'])
  assert.equal(first.pipeline.allowPartialDirectCrop, true)
  assert.equal(first.automation.scheduleId, 'schedule-sa')
  assert.equal(first.automation.coordinatorSessionId, 'session-coord')
  assert.equal(scheduledPipelineRequest('schedule-sa', reminder('schedule-sa'), 'session-coord').operationId, first.operationId)
  assert.notEqual(scheduledPipelineRequest('schedule-sa', reminder('schedule-sa', scheduledPipelinePrompt(savedPipeline), '9b8e072b-7d19-492d-a727-cb55e9807f29'), 'session-coord').operationId, first.operationId)
})

test('chain slot selectors return null for non-matching prompts so search, S/A pipeline and plain text never hijack each other', () => {
  const searchPrompt = scheduledSearchPrompt(scheduledSearchSchema.parse({
    version: 1,
    styleId: 'style-1',
    datasetName: 'Dataset v1',
    search: {
      workspaceId: 'workspace-1',
      modelProfileId: 'profile-1',
      datasetId: 'dataset-1',
      taskBrief: 'Find matching photos.',
      targetCount: 4,
      conversationModel: { provider: 'native', model: 'coordinator' },
      visionModel: { provider: 'native', model: 'vision' },
    },
  }))
  const pipelinePrompt = scheduledPipelinePrompt(savedPipeline)
  const plainPrompt = 'Summarize daily notes.'

  // Search selector claims only V1 search and passes null for S/A pipeline and plain text.
  assert.equal(selectScheduledSearch({ value: searchPrompt }), true)
  assert.equal(selectScheduledSearch({ value: pipelinePrompt }), null)
  assert.equal(selectScheduledSearch({ value: plainPrompt }), null)
  assert.equal(selectScheduledSearchSummary({ task: { prompt: searchPrompt } as never }), true)
  assert.equal(selectScheduledSearchSummary({ task: { prompt: pipelinePrompt } as never }), null)
  assert.equal(selectScheduledSearchSummary({ task: { prompt: plainPrompt } as never }), null)

  // S/A pipeline selector claims only V1 pipeline and passes null for V1 search and plain text.
  assert.equal(selectScheduledPipeline({ value: pipelinePrompt }), true)
  assert.equal(selectScheduledPipeline({ value: searchPrompt }), null)
  assert.equal(selectScheduledPipeline({ value: plainPrompt }), null)
  assert.equal(selectScheduledPipelineSummary({ task: { prompt: pipelinePrompt } as never }), true)
  assert.equal(selectScheduledPipelineSummary({ task: { prompt: searchPrompt } as never }), null)
  assert.equal(selectScheduledPipelineSummary({ task: { prompt: plainPrompt } as never }), null)
})

test('formatScheduledPipelineSummary renders stage-accurate progress without 0/0 during pulling and exposes SafeFailure text', () => {
  const t = (key: keyof typeof zh) => zh[key]
  const base = {
    version: 1 as const,
    id: 'a9473fcb-e2aa-85c0-a37d-dab3b210331d',
    scheduleId: 'schedule-sa',
    coordinatorSessionId: 'session-coord',
    config: savedPipeline,
    totalMatched: 0,
    skippedExisting: 0,
    items: [],
    createdAt: '2026-11-26T09:00:00.000Z',
    updatedAt: '2026-11-26T09:00:00.000Z',
  }
  assert.equal(formatScheduledPipelineSummary(t, { ...base, status: 'running', stage: 'pulling' }), '拉取 S/A 图中…')
  assert.equal(formatScheduledPipelineSummary(t, {
    ...base, status: 'running', stage: 'processing', totalMatched: 2,
    items: [
      { key: 'k1', itemId: '1', name: 'Fox', grade: 'S', score: 9.5, stage: 'completed', qualifiedCount: 4, cropPassedCount: 4, cropTotalCount: 4, uploadStatus: 'not-configured' },
      { key: 'k2', itemId: '2', name: 'Rose', grade: 'A', score: 8.8, stage: 'analyzing', qualifiedCount: 0, cropPassedCount: 0, cropTotalCount: 0, uploadStatus: 'not-configured' },
    ],
  }), '第 2/2 张 · 分析生成数据集')
  assert.equal(formatScheduledPipelineSummary(t, { ...base, status: 'completed', stage: 'completed', totalMatched: 2, skippedExisting: 2 }), '无新增 S/A 图（已跳过 2 张）')
  assert.equal(formatScheduledPipelineSummary(t, { ...base, status: 'failed', stage: 'failed' }), '失败')
  assert.equal(scheduledPipelineErrorMessage({ code: 'configuration-required', safeMessage: '请先配置服务器评分凭证' }), '请先配置服务器评分凭证')
  assert.equal(scheduledPipelineErrorMessage(undefined), null)
})

test('mountScheduledSearch defaults S/A pipeline coordinators to low effort and directly admits the pipeline on Host', async () => {
  let listener: ((agent: unknown, message: unknown) => Promise<void>) | undefined
  const resolvedConfigs: Array<Record<string, unknown>> = []
  const selectedModels: Array<Record<string, unknown>> = []
  const dispatchedActions: Array<Record<string, unknown>> = []

  const scope = {
    on(event: string, fn: (agent: unknown, message: unknown) => Promise<void>) {
      if (event === 'schedule/prepare-message') listener = fn
      return () => {}
    },
    llm: {
      async resolveCallConfig(selection: Record<string, unknown>) {
        resolvedConfigs.push(selection)
        // Simulate a model that supports 'low' cleanly.
        return {}
      },
    },
    get(name: string) {
      if (name !== 'visualCurator') return undefined
      return {
        profileId: 'profile-direct-start',
        async action(envelope: Record<string, unknown>, actor: Record<string, unknown>) {
          dispatchedActions.push({ envelope, actor })
          return {}
        },
      }
    },
  }
  const ctx = {
    inject(_deps: string[], cb: (s: typeof scope) => void) { cb(scope) },
  }
  mountScheduledSearch(ctx as never)
  assert.ok(listener)

  const delivered = reminder('schedule-sa-direct')
  await listener(
    { id: 'session-direct-1', model: { select(sel: Record<string, unknown>) { selectedModels.push(sel) } } },
    { id: delivered.id, content: [{ type: 'text', text: delivered.text }] },
  )
  await new Promise(resolve => setTimeout(resolve, 20))

  assert.equal(selectedModels.length, 1)
  assert.equal(selectedModels[0]?.provider, 'native')
  assert.equal(selectedModels[0]?.model, 'coordinator')
  assert.equal(selectedModels[0]?.reasoningEffort, 'low')
  assert.equal(dispatchedActions.length, 1)
  assert.equal((dispatchedActions[0]?.envelope as { operation: string }).operation, 'scheduled-pipeline-start')
  assert.equal((dispatchedActions[0]?.actor as { sessionId: string }).sessionId, 'session-direct-1')

  // Verify a saved schedule carrying catalog-default high effort still lowers the S/A coordinator session to low effort.
  selectedModels.length = 0
  dispatchedActions.length = 0
  const highEffortPrompt = scheduledPipelinePrompt({
    ...savedPipeline,
    conversationModel: { ...savedPipeline.conversationModel, reasoningEffort: 'high' },
  })
  assert.match(highEffortPrompt, /Do NOT call wait_agent/)
  assert.match(highEffortPrompt, /end your turn immediately/)
  const highDelivery = reminder('schedule-direct-high', highEffortPrompt, '7d1532f1-52b9-4ab2-a11d-7fd141a01010')
  await listener(
    { id: 'session-direct-2', model: { select(sel: Record<string, unknown>) { selectedModels.push(sel) } } },
    { id: highDelivery.id, content: [{ type: 'text', text: highDelivery.text }] },
  )
  await new Promise(resolve => setTimeout(resolve, 20))
  assert.equal(selectedModels.length, 1)
  assert.equal(selectedModels[0]?.provider, 'native')
  assert.equal(selectedModels[0]?.model, 'coordinator')
  assert.equal(selectedModels[0]?.reasoningEffort, 'low')
  assert.equal(dispatchedActions.length, 1)
})

test('S/A pipeline modal remembers the last saved configuration', () => {
  const store = new Map<string, string>()
  const storage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => { store.set(key, value) },
  }
  assert.equal(readRememberedScheduledPipeline(storage), null)
  saveRememberedScheduledPipeline(savedPipeline, storage)
  assert.deepEqual(readRememberedScheduledPipeline(storage), savedPipeline)
  // Malformed stored payload fails safe without throwing.
  store.set('vc:scheduled-pipeline:last-config:v1', '{bad-json')
  assert.equal(readRememberedScheduledPipeline(storage), null)
})

const imageRoute = { imageProvider: 'visual-curator-openai', imageSourceId: 'key-1', imageModel: 'image-1' }

function pipelineOptionResponse(operation: string) {
  switch (operation) {
    case 'search-launch-options': return {
      workspaces: [{ id: 'ws-1', title: 'Main', path: 'C:\\ws' }],
      conversationModels: [{ provider: 'native', model: 'coordinator', label: 'Coordinator' }],
      defaultConversationModel: { provider: 'native', model: 'coordinator' },
      visionModels: [{ provider: 'native', providerName: 'Native', id: 'vision', name: 'Vision' }],
      defaultTargetCount: 4, maxTargetCount: 20, agentBatchExecution: true, previewSearch: true,
    }
    case 'config-read': return { vision: { provider: 'native', model: 'vision' }, visionConfigured: true, wallpaperImage: imageRoute }
    case 'wallpaper-options': return {
      settings: imageRoute, providers: [{ id: 'visual-curator-openai', name: 'API key', models: [{ id: 'image-1', name: 'Image' }], sources: [{ id: 'key-1', name: 'Saved key', available: true }] }],
      models: [{ id: 'image-1', name: 'Image' }],
    }
    default: throw new Error(`Unexpected pipeline options operation ${operation}`)
  }
}

test('S/A pipeline options share pending prefetches with reopened forms and isolate subscriber cancellation', async () => {
  const calls: [string, object][] = []
  const cache = createScheduledPipelineOptionsCache()
  const baseGate = Promise.withResolvers<void>()
  const imageGate = Promise.withResolvers<void>()
  const invoke = async (operation: string, args: object, signal?: AbortSignal) => {
    calls.push([operation, args])
    await (operation === 'wallpaper-options' ? imageGate.promise : baseGate.promise)
    signal?.throwIfAborted()
    return pipelineOptionResponse(operation)
  }
  const form = new AbortController()
  const opening = cache.loadBase(invoke, form.signal)
  form.abort()
  await assert.rejects(opening, { name: 'AbortError' })
  const reopening = cache.loadBase(invoke)
  const forced = cache.loadBase(invoke, undefined, { force: true })
  assert.deepEqual(calls, [['search-launch-options', { executionMode: 'agent-batch' }], ['config-read', {}]])
  const images = cache.loadImageOptions(invoke)
  const concurrentImages = cache.loadImageOptions(invoke)
  baseGate.resolve()
  const base = await reopening
  assert.equal(await forced, base)
  assert.equal(cache.getBaseSnapshot(), base)
  assert.deepEqual(base.configuration.wallpaperImage, imageRoute)
  assert.equal(cache.getImageOptionsSnapshot(), null)
  imageGate.resolve()
  const catalog = await images
  assert.equal(await concurrentImages, catalog)
  assert.equal(cache.getImageOptionsSnapshot(), catalog)
  assert.deepEqual(calls.slice(2), [['wallpaper-options', {}]])
})

test('S/A pipeline options refresh expired groups independently and retain stale values through failed revalidation', async () => {
  let now = 0
  const cache = createScheduledPipelineOptionsCache(() => now)
  const calls: string[] = []
  const invoke = async (operation: string) => { calls.push(operation); return pipelineOptionResponse(operation) }
  const first = await cache.loadBase(invoke)
  now += 10_000
  const images = await cache.loadImageOptions(invoke)
  assert.equal(await cache.loadBase(invoke), first)
  now += 6_000
  assert.equal(await cache.loadImageOptions(invoke), images)
  assert.deepEqual(calls, ['search-launch-options', 'config-read', 'wallpaper-options'])
  const latest = await cache.loadBase(invoke)
  assert.notEqual(latest, first)
  assert.deepEqual(calls.slice(3), ['search-launch-options', 'config-read'])
  cache.invalidate()
  assert.equal(cache.getBaseSnapshot(), latest)
  assert.equal(cache.getImageOptionsSnapshot(), images)
  const refresh = Promise.withResolvers<void>()
  const pending = cache.loadBase(async operation => { await refresh.promise; return pipelineOptionResponse(operation) })
  assert.equal(cache.getBaseSnapshot(), latest)
  refresh.reject(new Error('offline'))
  await assert.rejects(pending, /offline/)
  assert.equal(cache.getBaseSnapshot(), latest)
  assert.notEqual(await cache.loadBase(invoke), latest)
  assert.notEqual(await cache.loadImageOptions(invoke), images)
})

test('S/A pipeline options clear both snapshots and discard late completions from the previous scope', async () => {
  const cache = createScheduledPipelineOptionsCache()
  const invoke = async (operation: string) => pipelineOptionResponse(operation)
  await Promise.all([cache.loadBase(invoke), cache.loadImageOptions(invoke)])
  cache.invalidate()
  const oldGate = Promise.withResolvers<void>()
  const oldRead = async (operation: string) => { await oldGate.promise; return pipelineOptionResponse(operation) }
  const obsolete = Promise.allSettled([cache.loadBase(oldRead), cache.loadImageOptions(oldRead)])
  cache.clear()
  assert.equal(cache.getBaseSnapshot(), null)
  assert.equal(cache.getImageOptionsSnapshot(), null)
  const newBase = await cache.loadBase(invoke)
  oldGate.resolve()
  for (const outcome of await obsolete) {
    assert.equal(outcome.status, 'rejected')
    assert.equal(outcome.reason.name, 'AbortError')
  }
  assert.equal(cache.getBaseSnapshot(), newBase)
  assert.equal(cache.getImageOptionsSnapshot(), null)
})

test('ScheduledPipelines pulls S/A only (S first), creates 1 dataset per image via real analysis, runs search -> partial direct crop, leaves upload pending, and keeps incomplete work eligible on rerun', async t => {
  let imageBytes = Buffer.alloc(0)
  const rows = [
    { item_id: 'img-b', type_name: 'Grade B Image', img_url: `${bucket}/b.png`, grade: 'B', avg_score: '9.9' },
    { item_id: 'img-a', type_name: 'Grade A Sunset', img_url: `${bucket}/a.png`, grade: 'A', avg_score: '8.5' },
    { item_id: 'img-s', type_name: 'Grade S Fox', img_url: `${bucket}/s.png`, grade: 'S', avg_score: '9.5' },
  ]
  const serverHttp: HttpClient = {
    async request(raw) {
      const url = new URL(raw)
      if (url.origin === bucket) return { status: 200, headers: { 'content-type': 'image/png' }, bytes: imageBytes }
      return {
        status: 200,
        headers: { 'content-type': 'application/json' },
        bytes: Buffer.from(JSON.stringify({ code: 200, data: { page: 1, pageSize: 200, total: rows.length, language: 'en', start_time: '2026-11-25', end_time: '2026-11-26', rows } })),
      }
    },
  }

  const f = await serviceFixture(undefined, { pollIntervalMs: 500 }, { serverReferenceHttp: serverHttp })
  t.after(() => f.cleanup())
  await f.service.initialize()
  imageBytes = Buffer.from(f.referenceImage)
  f.host.credentials.resolve = async ref => ref === serverReferenceCredential ? { value: token, source: 'fixture' } : undefined

  const serverReferences = new ServerReferences(() => f.domain, f.files, f.host.credentials, () => f.service.config, serverHttp)
  const controller = new AbortController()
  t.after(() => controller.abort())

  const startedSearches: Array<Record<string, unknown>> = []
  const startedCrops: Array<Record<string, unknown>> = []
  const searchLaunchViews = new Map<string, { id: string; sessionId: string; status: string; runIds: string[]; qualified: number }>()
  let runSeq = 0

  const commitRun = async (run: RunRecord) => {
    await f.repository.commit({
      aggregateId: `run:${run.id}`,
      expectedRevision: 0,
      operationId: `test-run:${run.id}`,
      request: toJson({ runId: run.id }),
      records: [run],
      state: toJson({ status: run.status }),
    })
  }

  const pipelines = new ScheduledPipelines({
    domain: f.domain,
    engine: {} as never,
    serverReferences,
    launches: {
      start: async (input: Record<string, unknown>) => {
        startedSearches.push(input)
        const searchRunId = `search-run-${++runSeq}`
        const spec = executionSchema.parse({
          kind: 'search',
          config: f.service.config,
          input: { taskBrief: input.taskBrief as string, targetCount: input.targetCount as number },
          fixed: { directCropAuto: true, directCropAllowPartial: true },
          specDigest: contentDigest({ searchRunId }),
        })
        await commitRun(runSchema.parse({
          schemaVersion: 1,
          profileId: f.profileId,
          id: searchRunId,
          createdAt: new Date().toISOString(),
          kind: 'run',
          revision: 1,
          owner: { kind: 'profile' },
          status: 'completed',
          stage: 'finalizing',
          outcome: 'source-exhausted',
          spec: toJson(spec),
          data: toJson({ attemptId: 'att-1', attempts: 1, checkpoint: {}, counts: {}, resultIds: [], requestIds: [], warnings: [], budget: { vision: 0, search: 0, downloadBytes: 0, deadlineAt: Date.now() + 60_000 } }),
        }))
        const launchId = String(input.operationId)
        const view = { id: launchId, sessionId: `search-sess-${runSeq}`, status: 'accepted', runIds: [searchRunId], qualified: 2 }
        searchLaunchViews.set(launchId, view)
        return view
      },
      forSession: (sessionId: string) => [...searchLaunchViews.values()].find(view => view.sessionId === sessionId),
      list: () => { throw new Error('Single-image progress must not rebuild all historical launch views.') },
    } as never,
    directCrop: {
      start: async (input: Record<string, unknown>) => {
        startedCrops.push(input)
        const cropRunId = `crop-run-${++runSeq}`
        const sourceRunId = (input.source as { runId: string }).runId
        const wpSettings = wallpaperSettingsSchema.parse({})
        const passAttempt = (imageVersionId: string) => ({
          revision: 1,
          plan: {
            version: 1 as const,
            imageVersionId,
            mode: 'scene' as const,
            subject: 'Landscape',
            evidence: 'Clean composition.',
            priorities: [],
            anchors: [],
            truncations: [],
            uncertainties: [],
            regions: [],
            reason: 'Direct crop passed.',
            editPrompt: 'None.',
            placement: { left: 0, top: 0, scale: 1 },
          },
          needsOutpaint: false,
          checks: [],
        })
        const wpState = wallpaperStateSchema.parse({
          version: 2,
          sourceRunId,
          skillVersion: 'test-skill-v1',
          items: [
            { imageVersionId: 'iv-1', familyId: 'fam-1', status: 'passed', edits: 0, attempts: [passAttempt('iv-1')] },
            { imageVersionId: 'iv-2', familyId: 'fam-2', status: 'passed', edits: 0, attempts: [passAttempt('iv-2')] },
          ],
          budgetStopped: false,
        })
        const spec = executionSchema.parse({
          kind: 'crop',
          config: f.service.config,
          input: { workflow: 'wallpaper-direct-v1', sourceRunId },
          fixed: { wallpaper: toJson(wpSettings), sourceRunId },
          specDigest: contentDigest({ cropRunId }),
        })
        await commitRun(runSchema.parse({
          schemaVersion: 1,
          profileId: f.profileId,
          id: cropRunId,
          createdAt: new Date().toISOString(),
          kind: 'run',
          revision: 1,
          owner: { kind: 'profile' },
          status: 'completed',
          stage: 'finalizing',
          outcome: 'target-met',
          spec: toJson(spec),
          data: toJson({ attemptId: 'att-1', attempts: 1, checkpoint: { wallpaper: toJson(wpState) }, counts: {}, resultIds: [], requestIds: [], warnings: [], budget: { vision: 0, search: 0, downloadBytes: 0, deadlineAt: Date.now() + 60_000 } }),
        }))
        return { runId: cropRunId }
      },
    } as never,
    signal: controller.signal,
    pollIntervalMs: () => 50,
    maxConcurrency: () => 2,
    resolveOrchestrationEffort: async () => 'low',
    recipe: (seed, visionModel) => {
      const effectiveConfig = visionModel
        ? resolveCurrentConfig({ ...f.service.config, vision: { ...f.service.config.vision, provider: visionModel.provider, model: visionModel.model, vendorVersion: null, reasoningEffort: visionModel.reasoningEffort ?? null, useModelDefaults: f.service.config.vision.backend === 'native' ? true : f.service.config.vision.useModelDefaults, supportsMultipleImages: true, supportsJson: true, supportsStreaming: true } })
        : f.service.config
      return recipeSchema.parse({
        schemaVersion: 1,
        profileId: f.profileId,
        id: `recipe-${contentDigest({ config: effectiveConfig, operationId: seed }).slice(10, 42)}`,
        createdAt: new Date().toISOString(),
        kind: 'recipe',
        visionRevision: reviewerRevision(effectiveConfig),
        model: effectiveConfig.vision.model,
        vendorVersion: effectiveConfig.vision.vendorVersion,
        promptVersion: 'visual-curator-v1',
        outputSchemaVersion: '1',
        preprocessingVersion: f.files.processorVersion,
        referenceStrategy: { maxImages: effectiveConfig.limits.maxReferenceImages, maxBytes: effectiveConfig.limits.maxReferenceBytes },
        preferenceScale: { min: 0, max: 1, weights: { color: 1 / 7, lighting: 1 / 7, texture: 1 / 7, subject: 1 / 7, composition: 1 / 7, density: 1 / 7, depth: 1 / 7 } },
        unknownPolicy: 'needs-review',
        tieBreak: 'stable-id',
      })
    },
    startAnalysis: async ({ visionModel, ...rest }, actor, signal) => z.object({ runId: z.string() }).parse(
      await f.service.action({ operation: 'reference-analyze', args: { ...rest, ...(visionModel ? { visionModel: toJson(visionModel) } : {}), buildDataset: true, analysisMode: 'pending', analysisScope: 'all' } }, actor, signal),
    ),
  })

  // First scheduled delivery runs S first, then A, skipping B entirely.
  const firstLaunch = scheduledPipelineRequest('schedule-sa', reminder('schedule-sa'), 'session-coord')
  await pipelines.startScheduled(firstLaunch)
  await pipelines.drain()

  const firstView = pipelines.progress('schedule-sa').entries[0]
  assert.ok(firstView)
  assert.equal(firstView.status, 'awaiting-upload', JSON.stringify(firstView))
  assert.equal(firstView.totalMatched, 2)
  assert.equal(firstView.skippedExisting, 0)
  assert.deepEqual(firstView.items.map(item => item.itemId), ['img-s', 'img-a'])
  assert.equal(startedSearches.length, 2)
  assert.equal(startedSearches[0]?.directCropAllowPartial, true)
  assert.equal(startedSearches[0]?.directCropReasoningEffort, 'high')
  assert.deepEqual(startedSearches[0]?.directCropImageRoute, savedPipeline.imageRoute)
  assert.ok(startedCrops.every(input => JSON.stringify(input.imageRoute) === JSON.stringify(savedPipeline.imageRoute)))
  // Search orchestration runs at low effort while direct cropping preserves the modal's high reasoningEffort.
  assert.deepEqual(startedSearches[0]?.conversationModel, { provider: 'native', model: 'coordinator', reasoningEffort: 'low' })
  // Analysis run adopted the modal-selected visionModel + low orchestration effort instead of global defaults.
  const firstAnalysisRun = f.domain.require('run', firstView.items[0]!.analysisRunId!)
  assert.equal((firstAnalysisRun.spec as { config: { vision: { provider: string; model: string; reasoningEffort: string | null } } }).config.vision.model, 'vision')
  assert.equal((firstAnalysisRun.spec as { config: { vision: { provider: string; model: string; reasoningEffort: string | null } } }).config.vision.reasoningEffort, 'low')
  // Distinct dedicated style & dataset created per single image.
  assert.ok(firstView.items[0]?.styleId && firstView.items[1]?.styleId)
  assert.notEqual(firstView.items[0]?.styleId, firstView.items[1]?.styleId)
  assert.ok(firstView.items[0]?.datasetId && firstView.items[1]?.datasetId)
  assert.notEqual(firstView.items[0]?.datasetId, firstView.items[1]?.datasetId)
  // Partial search match (2/4) still triggered direct crop for both items and settled with partialSummary.
  assert.equal(startedCrops.length, 2)
  assert.equal(firstView.items[0]?.stage, 'awaiting-upload')
  assert.equal(firstView.items[0]?.qualifiedCount, 2)
  assert.equal(firstView.items[0]?.cropTotalCount, 2)
  assert.equal(firstView.items[0]?.cropPassedCount, 2)
  assert.equal(firstView.items[0]?.uploadStatus, 'not-configured')
  assert.deepEqual(firstView.items[0]?.partialSummary, { qualifiedCount: 2, targetCount: 4, cropPassedCount: 2, cropTotalCount: 2 })
  assert.equal(firstView.items[1]?.stage, 'awaiting-upload')
  assert.equal(firstView.items[1]?.uploadStatus, 'not-configured')

  // Partial results accepted under allowPartialDirectCrop + uploadPolicy: 'disabled' are skipped on rerun.
  const secondLaunch = scheduledPipelineRequest('schedule-sa', reminder('schedule-sa', scheduledPipelinePrompt(savedPipeline), '9b8e072b-7d19-492d-a727-cb55e9807f29'), 'session-coord-2')
  await pipelines.startScheduled(secondLaunch)
  await pipelines.drain()

  const secondView = pipelines.progress('schedule-sa').entries[0]
  assert.ok(secondView)
  assert.equal(secondView.id, secondLaunch.operationId)
  assert.equal(secondView.status, 'completed')
  assert.equal(secondView.totalMatched, 2)
  assert.equal(secondView.skippedExisting, 2)
  assert.equal(secondView.items.length, 0)
  assert.equal(startedSearches.length, 2)
  assert.equal(startedCrops.length, 2)
})

test('stopSessionTasks cancels running S/A pipeline for its coordinator session and stops active child runs', async t => {
  let imageBytes = Buffer.alloc(0)
  let releaseImport!: () => void
  const importEntered = new Promise<void>(resolve => { releaseImport = resolve })
  const rows = [
    { item_id: 'img-s1', type_name: 'Grade S One', img_url: `${bucket}/s1.png`, grade: 'S', avg_score: '9.5' },
    { item_id: 'img-s2', type_name: 'Grade S Two', img_url: `${bucket}/s2.png`, grade: 'S', avg_score: '9.2' },
  ]
  const serverHttp: HttpClient = {
    async request(raw, init) {
      const url = new URL(raw)
      if (url.origin === bucket) {
        releaseImport()
        // Hang the import fetch until aborted by session cancellation.
        await new Promise<void>((_, reject) => {
          if (init?.signal?.aborted) { reject(init.signal.reason ?? new Error('aborted')); return }
          init?.signal?.addEventListener('abort', () => reject(init.signal?.reason ?? new Error('aborted')), { once: true })
        })
        return { status: 200, headers: { 'content-type': 'image/png' }, bytes: imageBytes }
      }
      return {
        status: 200,
        headers: { 'content-type': 'application/json' },
        bytes: Buffer.from(JSON.stringify({ code: 200, data: { page: 1, pageSize: 200, total: rows.length, language: 'en', start_time: '2026-11-25', end_time: '2026-11-26', rows } })),
      }
    },
  }

  const f = await serviceFixture(undefined, { pollIntervalMs: 500 }, { serverReferenceHttp: serverHttp })
  t.after(() => f.cleanup())
  await f.service.initialize()
  imageBytes = Buffer.from(f.referenceImage)
  f.host.credentials.resolve = async ref => ref === serverReferenceCredential ? { value: token, source: 'fixture' } : undefined

  const launch = scheduledPipelineRequest('schedule-cancel-e2e', reminder('schedule-cancel-e2e'), 'session-coord-cancel')
  await f.service.action(
    { operation: 'scheduled-pipeline-start', args: { input: toJson(launch) } },
    { kind: 'agent', id: 'session-coord-cancel', profileId: f.profileId, sessionId: 'session-coord-cancel' },
    new AbortController().signal,
  )
  await importEntered

  // User clicks Stop in the coordinator session -> stopSessionTasks must stop the S/A pipeline.
  await f.service.stopSessionTasks('session-coord-cancel' as never)

  const progress = await f.service.action(
    { operation: 'scheduled-pipeline-progress', args: { scheduleId: 'schedule-cancel-e2e' } },
    { kind: 'human', id: 'profile-owner', profileId: f.profileId },
    new AbortController().signal,
  ) as { entries: Array<{ status: string; stage: string }> }
  assert.equal(progress.entries.length, 1)
  assert.equal(progress.entries[0]?.status, 'stopped')
  assert.equal(progress.entries[0]?.stage, 'stopped')

  // Also verify ScheduledPipelines.stopForSession cancels active child search launches.
  const cancelledLaunches: string[] = []
  let launchStartedResolve!: () => void
  const launchStarted = new Promise<void>(resolve => { launchStartedResolve = resolve })
  const serverReferences = new ServerReferences(() => f.domain, f.files, f.host.credentials, () => f.service.config, {
    async request(raw) {
      const url = new URL(raw)
      if (url.origin === bucket) return { status: 200, headers: { 'content-type': 'image/png' }, bytes: imageBytes }
      return {
        status: 200,
        headers: { 'content-type': 'application/json' },
        bytes: Buffer.from(JSON.stringify({ code: 200, data: { page: 1, pageSize: 200, total: 1, language: 'en', start_time: '2026-11-25', end_time: '2026-11-26', rows: [rows[0]] } })),
      }
    },
  })
  const controller = new AbortController()
  t.after(() => controller.abort())
  let activeSearchView: { id: string; sessionId: string; status: string; runStatus: string; runIds: string[]; qualified: number } | undefined
  const pipelines = new ScheduledPipelines({
    domain: f.domain,
    engine: { control: async () => ({ status: 'cancelled' }) } as never,
    serverReferences,
    launches: {
      start: async (input: Record<string, unknown>) => {
        activeSearchView = { id: String(input.operationId), sessionId: 'child-search-sess', status: 'working', runStatus: 'running', runIds: [], qualified: 0 }
        launchStartedResolve()
        return activeSearchView
      },
      forSession: (sessionId: string) => activeSearchView?.sessionId === sessionId ? activeSearchView : undefined,
      list: () => (activeSearchView ? [activeSearchView] : []),
      stop: async (id: string) => {
        cancelledLaunches.push(id)
        if (activeSearchView && activeSearchView.id === id) activeSearchView = { ...activeSearchView, status: 'stopped', runStatus: 'cancelled' }
        return activeSearchView!
      },
    } as never,
    directCrop: { start: async () => ({ runId: 'unused' }) } as never,
    signal: controller.signal,
    pollIntervalMs: () => 50,
    maxConcurrency: () => 2,
    resolveOrchestrationEffort: async () => 'low',
    recipe: (seed, visionModel) => {
      const effectiveConfig = visionModel
        ? resolveCurrentConfig({ ...f.service.config, vision: { ...f.service.config.vision, provider: visionModel.provider, model: visionModel.model, vendorVersion: null, reasoningEffort: visionModel.reasoningEffort ?? null, useModelDefaults: f.service.config.vision.backend === 'native' ? true : f.service.config.vision.useModelDefaults, supportsMultipleImages: true, supportsJson: true, supportsStreaming: true } })
        : f.service.config
      return recipeSchema.parse({
        schemaVersion: 1,
        profileId: f.profileId,
        id: `recipe-${contentDigest({ config: effectiveConfig, operationId: seed }).slice(10, 42)}`,
        createdAt: new Date().toISOString(),
        kind: 'recipe',
        visionRevision: reviewerRevision(effectiveConfig),
        model: effectiveConfig.vision.model,
        vendorVersion: effectiveConfig.vision.vendorVersion,
        promptVersion: 'visual-curator-v1',
        outputSchemaVersion: '1',
        preprocessingVersion: f.files.processorVersion,
        referenceStrategy: { maxImages: effectiveConfig.limits.maxReferenceImages, maxBytes: effectiveConfig.limits.maxReferenceBytes },
        preferenceScale: { min: 0, max: 1, weights: { color: 1 / 7, lighting: 1 / 7, texture: 1 / 7, subject: 1 / 7, composition: 1 / 7, density: 1 / 7, depth: 1 / 7 } },
        unknownPolicy: 'needs-review',
        tieBreak: 'stable-id',
      })
    },
    startAnalysis: async ({ visionModel, ...rest }, actor, signal) => z.object({ runId: z.string() }).parse(
      await f.service.action({ operation: 'reference-analyze', args: { ...rest, ...(visionModel ? { visionModel: toJson(visionModel) } : {}), buildDataset: true, analysisMode: 'pending', analysisScope: 'all' } }, actor, signal),
    ),
  })

  const childLaunch = scheduledPipelineRequest('schedule-cancel-child', reminder('schedule-cancel-child', scheduledPipelinePrompt(savedPipeline), 'd64024f6-8f8a-4e43-8a8d-7d5d2b220001'), 'session-coord-child')
  await pipelines.startScheduled(childLaunch)
  await launchStarted
  await pipelines.stopForSession('session-coord-child')
  await pipelines.drain()

  assert.equal(cancelledLaunches.length, 1)
  const stoppedChild = pipelines.progress('schedule-cancel-child').entries[0]
  assert.equal(stoppedChild?.status, 'stopped')
  assert.equal(stoppedChild?.stage, 'stopped')
})

test('ScheduledPipelines recreates an active style when a prior uncompleted style for the same S/A image was archived', async t => {
  let imageBytes = Buffer.alloc(0)
  const row = { item_id: '902936', type_name: 'Sports', img_url: `${bucket}/sports.png`, grade: 'S', avg_score: '0.71' }
  const serverHttp: HttpClient = {
    async request(raw) {
      const url = new URL(raw)
      if (url.origin === bucket) return { status: 200, headers: { 'content-type': 'image/png' }, bytes: imageBytes }
      return {
        status: 200,
        headers: { 'content-type': 'application/json' },
        bytes: Buffer.from(JSON.stringify({ code: 200, data: { page: 1, pageSize: 200, total: 1, language: 'en', start_time: '2026-10-28', end_time: '2026-11-26', rows: [row] } })),
      }
    },
  }

  const f = await serviceFixture(undefined, { pollIntervalMs: 500 }, { serverReferenceHttp: serverHttp })
  t.after(() => f.cleanup())
  await f.service.initialize()
  imageBytes = Buffer.from(f.referenceImage)
  f.host.credentials.resolve = async ref => ref === serverReferenceCredential ? { value: token, source: 'fixture' } : undefined

  const serverReferences = new ServerReferences(() => f.domain, f.files, f.host.credentials, () => f.service.config, serverHttp)
  const actor = { kind: 'human' as const, id: 'profile-owner', profileId: f.profileId }
  // Simulate an earlier stopped run that created the deterministic style and saved an incomplete item record, followed by the owner archiving that style.
  const catalog = await serverReferences.list(actor, new AbortController().signal)
  const key = catalog.items[0]!.key
  const archivedStyle = await f.domain.createStyle({ operationId: `sa-pipeline-style:${key}`, name: '[S] Sports · 902936' }, actor)
  await f.domain.archiveStyle({ operationId: `archive:${archivedStyle.id}`, styleId: archivedStyle.id, expectedRevision: archivedStyle.revision }, actor)
  await f.repository.commit({
    aggregateId: `scheduled-pipeline-item:${key}`,
    expectedRevision: 0,
    operationId: `scheduled-pipeline-item:${key}:1`,
    request: toJson({ key }),
    records: [],
    state: toJson({ version: 1, key, itemId: '902936', grade: 'S', styleId: archivedStyle.id, lastPipelineId: '00000000-0000-4000-8000-000000000001' }),
  })
  assert.equal(f.domain.require('style', archivedStyle.id).archived, true)
  assert.equal(f.domain.require('style', archivedStyle.id).revision, 2)

  const controller = new AbortController()
  t.after(() => controller.abort())
  let runSeq = 0
  const searchLaunchViews = new Map<string, { id: string; sessionId: string; status: string; runIds: string[]; qualified: number }>()
  const pipelines = new ScheduledPipelines({
    domain: f.domain,
    engine: {} as never,
    serverReferences,
    launches: {
      start: async (input: Record<string, unknown>) => {
        const searchRunId = `search-archived-${++runSeq}`
        const spec = executionSchema.parse({ kind: 'search', config: f.service.config, input: { taskBrief: input.taskBrief as string, targetCount: input.targetCount as number }, fixed: {}, specDigest: contentDigest({ searchRunId }) })
        await f.repository.commit({
          aggregateId: `run:${searchRunId}`,
          expectedRevision: 0,
          operationId: `test-run:${searchRunId}`,
          request: toJson({ runId: searchRunId }),
          records: [runSchema.parse({ schemaVersion: 1, profileId: f.profileId, id: searchRunId, createdAt: new Date().toISOString(), kind: 'run', revision: 1, owner: { kind: 'profile' }, status: 'completed', stage: 'finalizing', outcome: 'source-exhausted', spec: toJson(spec), data: toJson({ attemptId: 'att-1', attempts: 1, checkpoint: {}, counts: {}, resultIds: [], requestIds: [], warnings: [], budget: { vision: 0, search: 0, downloadBytes: 0, deadlineAt: Date.now() + 60_000 } }) })],
          state: toJson({ status: 'completed' }),
        })
        const launchId = String(input.operationId)
        const view = { id: launchId, sessionId: `search-sess-${runSeq}`, status: 'accepted', runIds: [searchRunId], qualified: 0 }
        searchLaunchViews.set(launchId, view)
        return view
      },
      forSession: (sessionId: string) => [...searchLaunchViews.values()].find(view => view.sessionId === sessionId),
      list: () => { throw new Error('Single-image progress must not rebuild all historical launch views.') },
    } as never,
    directCrop: { start: async () => ({ runId: 'unused' }) } as never,
    signal: controller.signal,
    pollIntervalMs: () => 50,
    recipe: (seed, visionModel) => {
      const effectiveConfig = visionModel
        ? resolveCurrentConfig({ ...f.service.config, vision: { ...f.service.config.vision, provider: visionModel.provider, model: visionModel.model, vendorVersion: null, reasoningEffort: visionModel.reasoningEffort ?? null, useModelDefaults: f.service.config.vision.backend === 'native' ? true : f.service.config.vision.useModelDefaults, supportsMultipleImages: true, supportsJson: true, supportsStreaming: true } })
        : f.service.config
      return recipeSchema.parse({
        schemaVersion: 1,
        profileId: f.profileId,
        id: `recipe-${contentDigest({ config: effectiveConfig, operationId: seed }).slice(10, 42)}`,
        createdAt: new Date().toISOString(),
        kind: 'recipe',
        visionRevision: reviewerRevision(effectiveConfig),
        model: effectiveConfig.vision.model,
        vendorVersion: effectiveConfig.vision.vendorVersion,
        promptVersion: 'visual-curator-v1',
        outputSchemaVersion: '1',
        preprocessingVersion: f.files.processorVersion,
        referenceStrategy: { maxImages: effectiveConfig.limits.maxReferenceImages, maxBytes: effectiveConfig.limits.maxReferenceBytes },
        preferenceScale: { min: 0, max: 1, weights: { color: 1 / 7, lighting: 1 / 7, texture: 1 / 7, subject: 1 / 7, composition: 1 / 7, density: 1 / 7, depth: 1 / 7 } },
        unknownPolicy: 'needs-review',
        tieBreak: 'stable-id',
      })
    },
    startAnalysis: async ({ visionModel, ...rest }, analysisActor, signal) => z.object({ runId: z.string() }).parse(
      await f.service.action({ operation: 'reference-analyze', args: { ...rest, ...(visionModel ? { visionModel: toJson(visionModel) } : {}), buildDataset: true, analysisMode: 'pending', analysisScope: 'all' } }, analysisActor, signal),
    ),
  })

  const launch = scheduledPipelineRequest('schedule-recreate', reminder('schedule-recreate', scheduledPipelinePrompt({ ...savedPipeline, directCrop: false }), 'e1a32a5c-5d6f-41b3-90e8-f1d8c6a1b202'), 'session-recreate')
  await pipelines.startScheduled(launch)
  await pipelines.drain()

  const view = pipelines.progress('schedule-recreate').entries[0]
  assert.ok(view)
  assert.equal(view.status, 'awaiting-upload', JSON.stringify(view))
  assert.equal(view.items.length, 1)
  assert.equal(view.items[0]?.stage, 'awaiting-upload')
  assert.ok(view.items[0]?.styleId)
  assert.notEqual(view.items[0]?.styleId, archivedStyle.id)
  assert.equal(f.domain.require('style', view.items[0]!.styleId!).archived, false)
  assert.ok(view.items[0]?.datasetId)
})

for (const scenario of ['cancelled', 'partial-failure', 'all-failed'] as const) test(`ScheduledPipelines isolates ${scenario} search outcomes while preserving concurrent crops`, async t => {
  const tZh = (key: keyof typeof zh) => zh[key]
  // Parallel summary format when >= 2 items are actively running.
  const parallelSummary = formatScheduledPipelineSummary(tZh, {
    version: 1, id: '2a14f6c4-3f68-4f6a-a731-5fd510000001', scheduleId: 'sched-par', coordinatorSessionId: 'sess-par',
    config: savedPipeline, status: 'running', stage: 'processing', totalMatched: 3, skippedExisting: 0,
    items: [
      { key: 'k1', itemId: '1', name: 'One', grade: 'S', score: 9, stage: 'searching', qualifiedCount: 0, cropPassedCount: 0, cropTotalCount: 0, uploadStatus: 'not-configured' },
      { key: 'k2', itemId: '2', name: 'Two', grade: 'S', score: 8, stage: 'analyzing', qualifiedCount: 0, cropPassedCount: 0, cropTotalCount: 0, uploadStatus: 'not-configured' },
      { key: 'k3', itemId: '3', name: 'Three', grade: 'A', score: 7, stage: 'queued', qualifiedCount: 0, cropPassedCount: 0, cropTotalCount: 0, uploadStatus: 'not-configured' },
    ],
    createdAt: '2026-11-26T00:00:00Z', updatedAt: '2026-11-26T00:00:00Z',
  })
  assert.equal(parallelSummary, '并行 2 项（已完成 0/3）· 按图找图中')

  let imageBytes = Buffer.alloc(0)
  const rows = [
    { item_id: 'par-1', type_name: 'Parallel One', img_url: `${bucket}/p1.png`, grade: 'S', avg_score: '9.5' },
    { item_id: 'par-2', type_name: 'Parallel Two', img_url: `${bucket}/p2.png`, grade: 'S', avg_score: '9.1' },
  ]
  let listCalls = 0
  const serverHttp: HttpClient = {
    async request(raw) {
      const url = new URL(raw)
      if (url.origin === bucket) return { status: 200, headers: { 'content-type': 'image/png' }, bytes: imageBytes }
      listCalls += 1
      return {
        status: 200,
        headers: { 'content-type': 'application/json' },
        bytes: Buffer.from(JSON.stringify({ code: 200, data: { page: 1, pageSize: 200, total: rows.length, language: 'en', start_time: '2026-11-25', end_time: '2026-11-26', rows } })),
      }
    },
  }

  const f = await serviceFixture(undefined, { pollIntervalMs: 500 }, { serverReferenceHttp: serverHttp })
  t.after(() => f.cleanup())
  await f.service.initialize()
  imageBytes = Buffer.from(f.referenceImage)
  f.host.credentials.resolve = async ref => ref === serverReferenceCredential ? { value: token, source: 'fixture' } : undefined

  const serverReferences = new ServerReferences(() => f.domain, f.files, f.host.credentials, () => f.service.config, serverHttp)
  // Simulate an expired snapshot on the first import attempt to verify automatic snapshot refresh + retry.
  let forcedExpireOnce = true
  const originalImport = serverReferences.import.bind(serverReferences)
  serverReferences.import = async (args, actor, signal) => {
    if (forcedExpireOnce) {
      forcedExpireOnce = false
      const parsed = args as Record<string, unknown>
      return originalImport({ ...parsed, snapshotId: '00000000-0000-4000-8000-000000000000' }, actor, signal)
    }
    return originalImport(args, actor, signal)
  }

  const controller = new AbortController()
  t.after(() => controller.abort())
  let inFlight = 0
  let peakConcurrent = 0
  let releaseBoth!: () => void
  const bothArrived = new Promise<void>(resolve => { releaseBoth = resolve })
  let searchSeq = 0
  let cropSeq = 0
  const cropPayloads: Array<Record<string, unknown>> = []
  const searchLaunchViews = new Map<string, { id: string; sessionId: string; status: string; runStatus: string; runIds: string[]; qualified: number }>()

  const pipelines = new ScheduledPipelines({
    domain: f.domain,
    engine: {} as never,
    serverReferences,
    launches: {
      start: async (input: Record<string, unknown>) => {
        inFlight += 1
        peakConcurrent = Math.max(peakConcurrent, inFlight)
        if (inFlight >= 2) releaseBoth()
        else await Promise.race([bothArrived, new Promise(resolve => setTimeout(resolve, 2000))])
        const seq = ++searchSeq
        const searchRunId = `par-search-run-${seq}`
        // Launch acceptance does not imply that its search produced usable results.
        const noResults = scenario === 'all-failed' || seq === 2
        const cancelled = scenario === 'cancelled' && noResults
        const spec = executionSchema.parse({ kind: 'search', config: f.service.config, input: { taskBrief: input.taskBrief as string, targetCount: input.targetCount as number }, fixed: { directCropAuto: true, directCropAllowPartial: true }, specDigest: contentDigest({ searchRunId }) })
        await f.repository.commit({
          aggregateId: `run:${searchRunId}`, expectedRevision: 0, operationId: `op:${searchRunId}`, request: toJson({ searchRunId }),
          records: [runSchema.parse({ schemaVersion: 1, profileId: f.profileId, id: searchRunId, createdAt: new Date().toISOString(), kind: 'run', revision: 1, owner: { kind: 'profile' }, status: cancelled ? 'cancelled' : 'completed', stage: 'finalizing', ...(cancelled ? {} : { outcome: noResults ? 'partial-failure' : 'source-exhausted' }), spec: toJson(spec), data: toJson({ attemptId: 'att-1', attempts: 1, checkpoint: {}, counts: {}, resultIds: [], requestIds: [], warnings: [], budget: { vision: 0, search: 0, downloadBytes: 0, deadlineAt: Date.now() + 60_000 } }) })],
          state: toJson({ status: cancelled ? 'cancelled' : 'completed' }),
        })
        inFlight -= 1
        const launchId = String(input.operationId)
        const view = { id: launchId, sessionId: `par-sess-${seq}`, status: 'accepted', runStatus: cancelled ? 'cancelled' : 'completed', runIds: [searchRunId], qualified: noResults ? 0 : 1 }
        searchLaunchViews.set(launchId, view)
        return view
      },
      resume: async (id: string) => {
        const view = searchLaunchViews.get(id)!
        const run = f.domain.require('run', view.runIds[0]!)
        await f.repository.commit({ aggregateId: `run:${run.id}`, expectedRevision: run.revision, operationId: `resume:${run.id}`,
          request: toJson({ runId: run.id }), records: [{ ...run, revision: run.revision + 1, status: 'completed', outcome: 'source-exhausted' }], state: toJson({ status: 'completed' }) })
        const resumed = { ...view, status: 'accepted', runStatus: 'completed', qualified: savedPipeline.targetCountPerImage }
        searchLaunchViews.set(id, resumed)
        return resumed
      },
      forSession: (sessionId: string) => [...searchLaunchViews.values()].find(view => view.sessionId === sessionId),
      list: () => { throw new Error('Single-image progress must not rebuild all historical launch views.') },
    } as never,
    directCrop: {
      start: async (input: Record<string, unknown>) => {
        cropPayloads.push(input)
        const cropRunId = `par-crop-run-${++cropSeq}`
        const sourceRunId = (input.source as { runId: string }).runId
        const wpSettings = wallpaperSettingsSchema.parse({})
        const wpState = wallpaperStateSchema.parse({ version: 2, sourceRunId, skillVersion: 'test-v1', items: [], budgetStopped: false })
        const spec = executionSchema.parse({ kind: 'crop', config: f.service.config, input: { workflow: 'wallpaper-direct-v1', sourceRunId, imageVersionIds: [], targetCount: 0, taskBrief: input.name as string }, fixed: { wallpaper: toJson(wpSettings), directCrop: { version: 'direct-crop-v1', name: input.name as string, origin: 'search', inputDigest: 'd' } }, specDigest: contentDigest({ cropRunId }) })
        await f.repository.commit({
          aggregateId: `run:${cropRunId}`, expectedRevision: 0, operationId: `op:${cropRunId}`, request: toJson({ cropRunId }),
          records: [runSchema.parse({ schemaVersion: 1, profileId: f.profileId, id: cropRunId, createdAt: new Date().toISOString(), kind: 'run', revision: 1, owner: { kind: 'profile' }, status: 'completed', stage: 'finalizing', outcome: 'target-met', spec: toJson(spec), data: toJson({ attemptId: 'att-1', attempts: 1, checkpoint: { wallpaper: toJson(wpState) }, counts: {}, resultIds: [], requestIds: [], warnings: [], budget: { vision: 0, search: 0, downloadBytes: 0, deadlineAt: Date.now() + 60_000 } }) })],
          state: toJson({ status: 'completed' }),
        })
        return { runId: cropRunId }
      },
    } as never,
    signal: controller.signal,
    pollIntervalMs: () => 50,
    maxConcurrency: () => 2,
    resolveOrchestrationEffort: async () => 'low',
    recipe: (seed, visionModel) => {
      const effectiveConfig = visionModel
        ? resolveCurrentConfig({ ...f.service.config, vision: { ...f.service.config.vision, provider: visionModel.provider, model: visionModel.model, vendorVersion: null, reasoningEffort: visionModel.reasoningEffort ?? null, useModelDefaults: f.service.config.vision.backend === 'native' ? true : f.service.config.vision.useModelDefaults, supportsMultipleImages: true, supportsJson: true, supportsStreaming: true } })
        : f.service.config
      return recipeSchema.parse({
        schemaVersion: 1, profileId: f.profileId, id: `recipe-${contentDigest({ config: effectiveConfig, operationId: seed }).slice(10, 42)}`,
        createdAt: new Date().toISOString(), kind: 'recipe', visionRevision: reviewerRevision(effectiveConfig), model: effectiveConfig.vision.model,
        vendorVersion: effectiveConfig.vision.vendorVersion, promptVersion: 'visual-curator-v1', outputSchemaVersion: '1', preprocessingVersion: f.files.processorVersion,
        referenceStrategy: { maxImages: effectiveConfig.limits.maxReferenceImages, maxBytes: effectiveConfig.limits.maxReferenceBytes },
        preferenceScale: { min: 0, max: 1, weights: { color: 1 / 7, lighting: 1 / 7, texture: 1 / 7, subject: 1 / 7, composition: 1 / 7, density: 1 / 7, depth: 1 / 7 } },
        unknownPolicy: 'needs-review', tieBreak: 'stable-id',
      })
    },
    startAnalysis: async ({ visionModel, ...rest }, analysisActor, signal) => z.object({ runId: z.string() }).parse(
      await f.service.action({ operation: 'reference-analyze', args: { ...rest, ...(visionModel ? { visionModel: toJson(visionModel) } : {}), buildDataset: true, analysisMode: 'pending', analysisScope: 'all' } }, analysisActor, signal),
    ),
  })

  const launch = scheduledPipelineRequest('schedule-par', reminder('schedule-par', scheduledPipelinePrompt(savedPipeline), '4b9c23f4-1a23-4c8d-9e70-2a3b4c5d6e7f'), 'session-par')
  await pipelines.startScheduled(launch)
  await pipelines.drain()

  const view = pipelines.progress('schedule-par').entries[0]
  assert.ok(view)
  assert.equal(view.status, 'failed', JSON.stringify(view))
  // Both workers executed concurrently.
  assert.equal(peakConcurrent, 2)
  // Expired snapshot triggered exactly one refresh + retry (1 initial list + 1 refresh = 2).
  assert.equal(listCalls, 2)
  // Direct crop payload name matches service.ts workflowCompleted() exactly (taskBrief.slice(0, 160)) to avoid operation-conflict.
  assert.equal(cropPayloads.length, scenario === 'all-failed' ? 0 : 1)
  if (scenario !== 'all-failed') assert.equal(cropPayloads[0]?.name, savedPipeline.taskBrief.slice(0, 160))
  if (scenario !== 'all-failed') assert.equal(cropPayloads[0]?.reasoningEffort, 'high')
  // Failed image outcomes cannot become completed items or deduplication successes.
  assert.equal(view.items.filter(item => item.stage === 'completed').length, 0)
  assert.equal(view.items.filter(item => item.stage === 'failed').length, 2)
  const failedItem = view.items.find(item => item.stage === 'failed' && item.qualifiedCount === 0)!
  if (scenario !== 'cancelled') assert.equal(z.object({ code: z.string() }).parse(failedItem.error).code, 'SOURCE_SEARCH_FAILED')
  const processedManifest = f.repository.manifest(`scheduled-pipeline-item:${failedItem.key}`)?.state as { completedAt?: string } | undefined
  assert.equal(processedManifest?.completedAt, undefined)
  if (scenario === 'all-failed') {
    const preserved = view.items.filter(item => item.key !== failedItem.key)
    const originalSearch = f.domain.require('run', failedItem.searchRunId!)
    await pipelines.retry(view.id, failedItem.key, true)
    await pipelines.drain()
    const retried = pipelines.progress('schedule-par').entries[0]!
    assert.equal(searchSeq, 2, 'A failed search resumes its checkpoint instead of starting a duplicate search')
    assert.equal(retried.items.find(item => item.key === failedItem.key)?.searchRunId, originalSearch.id)
    assert.equal(retried.items.find(item => item.key === failedItem.key)?.qualifiedCount, savedPipeline.targetCountPerImage)
    assert.deepEqual(retried.items.filter(item => item.key !== failedItem.key), preserved)
    assert.equal(f.domain.require('run', originalSearch.id).revision, originalSearch.revision + 1)
  }
})

test('ScheduledPipelines retries transient pulling timeouts and resumes failed runs via retry()', async t => {
  const f = await serviceFixture()
  const controller = new AbortController()
  t.after(async () => { controller.abort(); await f.cleanup() })
  await f.service.initialize()

  let pullAttempts = 0
  let shouldFailPull = true
  const mockServerReferences = {
    async list() {
      pullAttempts += 1
      if (shouldFailPull && pullAttempts === 1) {
        throw Object.assign(new Error('The remote request timed out.'), { code: 'remote-timeout', retryable: true })
      }
      if (shouldFailPull && pullAttempts === 2) {
        return { snapshotId: 'snap-empty', startDate: '2026-11-01', endDate: '2026-11-27', ignored: 0, items: [] }
      }
      return { snapshotId: 'snap-recovered', startDate: '2026-11-01', endDate: '2026-11-27', ignored: 0, items: [] }
    },
  } as never

  let retryBudget = 1
  const pipelines = new ScheduledPipelines({
    domain: f.domain,
    engine: {} as never,
    serverReferences: mockServerReferences,
    launches: { list: () => [] } as never,
    directCrop: {} as never,
    signal: controller.signal,
    pollIntervalMs: () => 50,
    pullRetryPolicy: () => ({ attempts: retryBudget, delayMs: 1 }),
    recipe: () => recipeSchema.parse({
      schemaVersion: 1, profileId: f.profileId, id: 'recipe-retry-test', createdAt: new Date().toISOString(), kind: 'recipe',
      visionRevision: reviewerRevision(f.service.config), model: f.service.config.vision.model, vendorVersion: null,
      promptVersion: 'visual-curator-v1', outputSchemaVersion: '1', preprocessingVersion: f.files.processorVersion,
      referenceStrategy: { maxImages: 1, maxBytes: 1024 },
      preferenceScale: { min: 0, max: 1, weights: { color: 1 / 7, lighting: 1 / 7, texture: 1 / 7, subject: 1 / 7, composition: 1 / 7, density: 1 / 7, depth: 1 / 7 } },
      unknownPolicy: 'needs-review', tieBreak: 'stable-id',
    }),
    startAnalysis: async () => ({ runId: 'unused' }),
  })

  // Case 1: transient timeout on pulling recovers automatically within pullRetryPolicy.
  const launch1 = scheduledPipelineRequest('schedule-pull-retry', reminder('schedule-pull-retry', scheduledPipelinePrompt(savedPipeline), '7e53f2f0-1a23-4c8d-9e70-2a3b4c5d6e7f'), 'session-pull-retry')
  await pipelines.startScheduled(launch1)
  await pipelines.drain()
  const view1 = pipelines.progress('schedule-pull-retry').entries[0]
  assert.equal(pullAttempts, 2)
  assert.equal(view1?.status, 'completed')

  // Case 2: exhausted pulling failure can be manually resumed via retry().
  retryBudget = 0
  pullAttempts = 0
  shouldFailPull = false
  const failingServerReferences = {
    async list() {
      pullAttempts += 1
      if (pullAttempts === 1) throw Object.assign(new Error('The remote request timed out.'), { code: 'remote-timeout', retryable: true })
      return { snapshotId: 'snap-ok', startDate: '2026-11-01', endDate: '2026-11-27', ignored: 0, items: [] }
    },
  }
  Object.assign(mockServerReferences, failingServerReferences)

  const launch2 = scheduledPipelineRequest('schedule-manual-retry', reminder('schedule-manual-retry', scheduledPipelinePrompt(savedPipeline), '8f64a3e1-1a23-4c8d-9e70-2a3b4c5d6e7f'), 'session-manual-retry')
  await pipelines.startScheduled(launch2)
  await pipelines.drain()
  const failedView = pipelines.progress('schedule-manual-retry').entries[0]
  assert.equal(failedView?.status, 'failed')

  const resumed = await pipelines.retry(failedView!.id)
  assert.equal(resumed.status, 'running')
  await pipelines.drain()
  const recovered = pipelines.progress('schedule-manual-retry').entries[0]
  assert.equal(recovered?.status, 'completed')
  assert.equal(pullAttempts, 2)
})

test('ScheduledPipelines pre-creates styles with previewPath, shares one analysis coordinator, decouples search/crop handoff, and retries a single failed item', async t => {
  let imageBytes = Buffer.alloc(0)
  const bucket = 'https://shengbo-xjp.oss-ap-southeast-1.aliyuncs.com'
  const rows = [
    { item_id: 'item-a', type_name: 'Forest Mist', img_url: `${bucket}/a.png`, grade: 'S', avg_score: '9.8' },
    { item_id: 'item-b', type_name: 'Alpine Lake', img_url: `${bucket}/b.png`, grade: 'A', avg_score: '8.9' },
  ]
  const serverHttp: HttpClient = {
    async request(raw) {
      const url = new URL(raw)
      if (url.origin === bucket) return { status: 200, headers: { 'content-type': 'image/png' }, bytes: imageBytes }
      return {
        status: 200,
        headers: { 'content-type': 'application/json' },
        bytes: Buffer.from(JSON.stringify({ code: 200, data: { page: 1, pageSize: 200, total: rows.length, language: 'en', start_time: '2026-11-26', end_time: '2026-11-27', rows } })),
      }
    },
  }

  const f = await serviceFixture(undefined, { pollIntervalMs: 500 }, { serverReferenceHttp: serverHttp })
  const controller = new AbortController()
  t.after(async () => { controller.abort(); await f.cleanup() })
  await f.service.initialize()
  imageBytes = Buffer.from(f.referenceImage)
  f.host.credentials.resolve = async ref => ref === serverReferenceCredential ? { value: token, source: 'fixture' } : undefined

  const serverReferences = new ServerReferences(() => f.domain, f.files, f.host.credentials, () => f.service.config, serverHttp)
  const events: string[] = []
  let coordinatorPrepares = 0
  let coordinatorReleases = 0
  let failItemBFirstAnalyze = true
  let itemBAnalyzedDone = false
  let itemASearchStartedWhileItemBAnalyzing = false
  let resolveItemASearch!: () => void
  const itemASearchArrived = new Promise<void>(resolve => { resolveItemASearch = resolve })
  const activeLaunches = new Map<string, { id: string; sessionId: string; status: string; runStatus: string; runIds: string[]; qualified: number }>()

  const pipelines = new ScheduledPipelines({
    domain: f.domain,
    engine: {} as never,
    serverReferences,
    launches: {
      forSession: (sessionId: string) => [...activeLaunches.values()].find(view => view.sessionId === sessionId),
      start: async (input: Record<string, unknown>) => {
        if (!itemBAnalyzedDone) itemASearchStartedWhileItemBAnalyzing = true
        resolveItemASearch()
        const launchId = String(input.operationId)
        const searchRunId = `dec-search-${launchId}`
        const modelProfile = f.repository.get('modelProfile', String(input.modelProfileId))
        const style = modelProfile ? f.repository.get('style', modelProfile.styleId) : undefined
        events.push(`search:${style?.name.includes('item-b') ? 'item-b' : 'item-a'}`)
        const spec = executionSchema.parse({ kind: 'search', config: f.service.config, input: { taskBrief: input.taskBrief as string, targetCount: input.targetCount as number }, fixed: {}, specDigest: contentDigest({ searchRunId }) })
        await f.repository.commit({
          aggregateId: `run:${searchRunId}`, expectedRevision: 0, operationId: `op:${searchRunId}`, request: toJson({ searchRunId }),
          records: [runSchema.parse({ schemaVersion: 1, profileId: f.profileId, id: searchRunId, createdAt: new Date().toISOString(), kind: 'run', revision: 1, owner: { kind: 'profile' }, status: 'completed', stage: 'finalizing', outcome: 'source-exhausted', spec: toJson(spec), data: toJson({ attemptId: 'att-1', attempts: 1, checkpoint: {}, counts: {}, resultIds: [], requestIds: [], warnings: [], budget: { vision: 0, search: 0, downloadBytes: 0, deadlineAt: Date.now() + 60_000 } }) })],
          state: toJson({ status: 'completed' }),
        })
        const view = { id: launchId, sessionId: `dec-sess-${launchId}`, status: 'accepted', runStatus: 'completed', runIds: [searchRunId], qualified: 0 }
        activeLaunches.set(launchId, view)
        return view
      },
    } as never,
    directCrop: { start: async () => ({ runId: 'unused' }) } as never,
    signal: controller.signal,
    pollIntervalMs: () => 10,
    maxConcurrency: () => 2,
    resolveOrchestrationEffort: async () => 'low',
    recipe: (seed, visionModel) => {
      const effectiveConfig = visionModel
        ? resolveCurrentConfig({ ...f.service.config, vision: { ...f.service.config.vision, provider: visionModel.provider, model: visionModel.model, vendorVersion: null, reasoningEffort: visionModel.reasoningEffort ?? null, useModelDefaults: f.service.config.vision.backend === 'native' ? true : f.service.config.vision.useModelDefaults, supportsMultipleImages: true, supportsJson: true, supportsStreaming: true } })
        : f.service.config
      return recipeSchema.parse({
        schemaVersion: 1, profileId: f.profileId, id: `recipe-${contentDigest({ config: effectiveConfig, operationId: seed }).slice(10, 42)}`,
        createdAt: new Date().toISOString(), kind: 'recipe', visionRevision: reviewerRevision(effectiveConfig), model: effectiveConfig.vision.model,
        vendorVersion: effectiveConfig.vision.vendorVersion, promptVersion: 'visual-curator-v1', outputSchemaVersion: '1', preprocessingVersion: f.files.processorVersion,
        referenceStrategy: { maxImages: effectiveConfig.limits.maxReferenceImages, maxBytes: effectiveConfig.limits.maxReferenceBytes },
        preferenceScale: { min: 0, max: 1, weights: { color: 1 / 7, lighting: 1 / 7, texture: 1 / 7, subject: 1 / 7, composition: 1 / 7, density: 1 / 7, depth: 1 / 7 } },
        unknownPolicy: 'needs-review', tieBreak: 'stable-id',
      })
    },
    async prepareSharedAnalysisCoordinator() {
      coordinatorPrepares += 1
      return { version: 'native-batch-agent-v1', sessionId: 'shared-analysis-coord', workspaceId: 'default', workspacePath: 'd:/tmp', provider: 'deepseek', model: 'deepseek-chat', maxActiveSubagents: 2 }
    },
    async releaseSharedAnalysisCoordinator() {
      coordinatorReleases += 1
    },
    async startAnalysis({ styleId, sharedAnalysisBinding, visionModel, ...rest }, actor, signal) {
      assert.ok(sharedAnalysisBinding, 'expected sharedAnalysisBinding to be forwarded to startAnalysis')
      assert.equal(f.repository.list('style').filter(s => !s.archived).length, 2, 'expected both styles pre-created upfront before analysis')
      const style = f.repository.get('style', styleId)!
      const isItemB = style.name.includes('item-b')
      events.push(`analyze:${isItemB ? 'item-b' : 'item-a'}`)
      if (isItemB && failItemBFirstAnalyze) {
        await Promise.race([itemASearchArrived, new Promise(resolve => setTimeout(resolve, 2000))])
        failItemBFirstAnalyze = false
        itemBAnalyzedDone = true
        throw new Error('Injected transient item-b failure')
      }
      return z.object({ runId: z.string() }).parse(
        await f.service.action({ operation: 'reference-analyze', args: { styleId, ...rest, ...(visionModel ? { visionModel: toJson(visionModel) } : {}), ...(sharedAnalysisBinding ? { sharedAnalysisBinding } : {}), buildDataset: true, analysisMode: 'pending', analysisScope: 'all' } }, actor, signal),
      )
    },
  })

  const launch = scheduledPipelineRequest('schedule-decoupled', reminder('schedule-decoupled', scheduledPipelinePrompt({ ...savedPipeline, directCrop: false }), '9a75b4f2-1a23-4c8d-9e70-2a3b4c5d6e7f'), 'session-decoupled')
  await pipelines.startScheduled(launch)
  await pipelines.drain()
  const partialView = pipelines.progress('schedule-decoupled').entries[0]!
  assert.equal(coordinatorPrepares, 1)
  assert.equal(coordinatorReleases, 1)
  assert.equal(itemASearchStartedWhileItemBAnalyzing, true, 'item-a should start searching before item-b finishes analyzing')
  assert.ok(partialView.items.every(item => item.previewPath === `/api/visual-curator/resource?serverReferenceKey=${item.key}`))
  assert.equal(partialView.items.find(item => item.itemId === 'item-a')?.stage, 'awaiting-upload')
  const itemB = partialView.items.find(item => item.itemId === 'item-b')
  assert.equal(itemB?.stage, 'failed')

  // Retry ONLY failed item-b; item-a should NOT re-run analysis or search.
  const itemAEventsBeforeRetry = events.filter(event => event.endsWith(':item-a')).length
  await pipelines.retry(partialView.id, itemB!.key)
  await pipelines.drain()
  const finalView = pipelines.progress('schedule-decoupled').entries[0]!
  assert.equal(finalView.status, 'awaiting-upload')
  assert.equal(finalView.items.find(item => item.itemId === 'item-b')?.stage, 'awaiting-upload')
  assert.equal(events.filter(event => event.endsWith(':item-a')).length, itemAEventsBeforeRetry)
})


test('only target-met crops with a successful upload are complete; legacy partial flags are projected as unfinished', async () => {
  const f = await serviceFixture()
  try {
    await f.service.initialize()
    const cases = z.object({ completion: z.array(z.object({ passed: z.number(), uploaded: z.boolean(), expected: z.enum(['failed', 'awaiting-upload', 'completed']) })) }).parse(JSON.parse(await readFile(new URL('./fixtures/storage-recovery.expected.json', import.meta.url), 'utf8'))).completion
    for (const [index, current] of cases.entries()) {
      const id = `5f25be01-8f80-4bcd-bae5-${String(index).padStart(12, '0')}`, runId = `completion-crop-${index}`, now = '2026-11-28T05:00:00.000Z'
      const items = Array.from({ length: 10 }, (_, image) => ({ imageVersionId: `image-${index}-${image}`, familyId: `family-${image}`, originalId: `original-${index}-${image}`, status: image < current.passed ? 'passed' : 'technical-failed', edits: 0, attempts: [] }))
      const state = wallpaperStateSchema.parse({ version: 2, sourceRunId: `search-${index}`, skillVersion: 'fixture', budgetStopped: current.passed < 10, items })
      const spec = executionSchema.parse({ kind: 'crop', config: f.service.config, input: { workflow: 'wallpaper-direct-v1', sourceRunId: `search-${index}`, targetCount: 10, imageVersionIds: items.map(item => item.imageVersionId) }, fixed: { wallpaper: toJson(wallpaperSettingsSchema.parse({})) }, specDigest: contentDigest({ runId }) })
      await f.repository.commit({ aggregateId: `run:${runId}`, expectedRevision: 0, operationId: runId, request: {}, records: [runSchema.parse({ schemaVersion: 1, profileId: f.profileId, id: runId, createdAt: now, kind: 'run', revision: 1, owner: { kind: 'profile' }, status: 'completed', stage: 'finalizing', outcome: current.passed < 10 ? 'budget-exhausted' : 'target-met', spec: toJson(spec), data: toJson({ attemptId: 'fixture', attempts: 1, checkpoint: { wallpaper: toJson(state) }, counts: {}, resultIds: [], requestIds: [], warnings: [], budget: { vision: 0, search: 0, downloadBytes: 0, deadlineAt: Date.now() + 60000 } }) })], state: {} })
      await f.repository.commit({ aggregateId: `scheduled-pipeline:${id}`, expectedRevision: 0, operationId: id, request: {}, records: [], state: toJson({ version: 1, id, scheduleId: `completion-${index}`, coordinatorSessionId: `coordinator-${index}`, config: { ...savedPipeline, allowPartialDirectCrop: false, targetCountPerImage: 10 }, status: 'completed', stage: 'completed', totalMatched: 1, skippedExisting: 0, createdAt: now, updatedAt: now, deliveryMessageId: messageId, requestDigest: 'fixture', items: [{ key: `key-${index}`, itemId: `item-${index}`, name: 'Completion fixture', grade: 'S', score: 9, stage: 'completed', qualifiedCount: 10, cropRunId: runId, cropPassedCount: current.passed, cropTotalCount: 10, uploadStatus: current.uploaded ? 'uploaded' : 'not-configured' }] }) })
      const view = scheduledPipelineProgressSchema.parse(await f.action('scheduled-pipeline-progress', { scheduleId: `completion-${index}` })).entries[0]
      assert.equal(view?.status, current.expected)
      assert.equal(view?.items[0]?.stage, current.expected)
      assert.equal(view?.items[0]?.cropPassedCount, current.passed)
    }
    const views = scheduledPipelineProgressSchema.parse(await f.action('scheduled-pipeline-progress')).entries
    const awaiting = views.find(view => view.scheduleId === 'completion-1')!, completed = views.find(view => view.scheduleId === 'completion-2')!, failed = views.find(view => view.scheduleId === 'completion-0')!
    const unchanged = scheduledPipelineProgressSchema.shape.entries.element.parse(await f.action('scheduled-pipeline-retry', { id: awaiting.id, failedOnly: true }))
    assert.equal(unchanged.status, 'awaiting-upload')
    const retained = [awaiting.items[0]!, completed.items[0]!].map(item => ({ ...item, previewPath: '/api/visual-curator/resource?serverReferenceKey=' + item.key }))
    const manifest = f.repository.manifest(`scheduled-pipeline:${failed.id}`)!
    const record = z.record(z.string(), z.json()).parse(manifest.state)
    record.items = toJson([{ ...failed.items[0]!, previewPath: '/api/visual-curator/resource?serverReferenceKey=key-0' }, ...retained])
    record.totalMatched = 3
    await f.repository.commit({ aggregateId: manifest.aggregateId, expectedRevision: manifest.revision, operationId: 'failed-only-selection', request: {}, records: [], state: toJson(record) })
    const acceptedRun = f.domain.require('run', completed.items[0]!.cropRunId!)
    const retried = scheduledPipelineProgressSchema.shape.entries.element.parse(await f.action('scheduled-pipeline-retry', { id: failed.id, failedOnly: true }))
    assert.deepEqual(retried.items.slice(1), retained)
    assert.deepEqual(f.domain.require('run', completed.items[0]!.cropRunId!), acceptedRun)
  } finally { await f.cleanup() }
})


test('retrying a failed pipeline restores cleared references, creates a fresh analysis attempt and preserves underlying failures', async () => {
  const f = await serviceFixture(undefined, { pollIntervalMs: 500 }, { serverReferenceHttp: { async request(raw) {
    if (new URL(raw).pathname.endsWith('.png')) return { status: 200, headers: {}, bytes: f.referenceImage }
    return { status: 200, headers: {}, bytes: Buffer.from(JSON.stringify({ code: 200, data: { page: 1, pageSize: 200, total: 1, language: 'en', start_time: '2026-11-01', end_time: '2026-11-28', rows: [{ item_id: 'restore', type_name: 'Fixture', img_url: `${bucket}/restore.png`, grade: 'S', avg_score: '9' }] } })) }
  } } })
  try {
    await f.service.initialize()
    f.host.credentials.resolve = async ref => ref === serverReferenceCredential ? { value: 'isolated', source: 'fixture' } : undefined
    f.http.mode = 'bad-json'
    const id = '73d60bf5-ac4e-4d4f-87d8-7fc55d4c61a1', scheduleId = 'reference-recovery'
    const config = { ...savedPipeline, grades: ['S'], maxImagesPerRun: 1, targetCountPerImage: 1, workspaceId: 'default', conversationModel: { provider: 'fixture', model: 'fixture' }, visionModel: { provider: 'fixture', model: 'fixture' }, directCrop: false }
    await f.service.action({ operation: 'scheduled-pipeline-start', args: { input: toJson({ operationId: id, pipeline: config, automation: { scheduleId, deliveryMessageId: messageId, coordinatorSessionId: 'fixture-session' } }) } }, { kind: 'agent', id: 'fixture-agent', profileId: f.profileId, sessionId: 'fixture-session' }, new AbortController().signal)
    const settle = async () => {
      const deadline = Date.now() + 5000
      while (Date.now() < deadline) {
        const view = scheduledPipelineProgressSchema.parse(await f.action('scheduled-pipeline-progress', { scheduleId })).entries[0]
        if (view && view.status !== 'running') return view
        await new Promise(resolve => setTimeout(resolve, 20))
      }
      throw new Error('The isolated pipeline did not settle')
    }
    const first = await settle(), failed = first.items[0]!
    assert.equal(first.status, 'failed')
    assert.equal(z.object({ code: z.string(), stage: z.string() }).parse(failed.error).code, 'vision-invalid-output')
    assert.match(scheduledPipelineErrorMessage(failed.error, key => zh[key])!, /reviewing · vision-invalid-output/u)
    const manifest = f.repository.manifest(`scheduled-pipeline:${id}`)!
    const record = z.object({ items: z.array(z.record(z.string(), z.json())) }).passthrough().parse(manifest.state)
    record.items[0]!.error = { code: 'constraint-conflict', stage: 'scheduled-pipeline-analyze', retryable: false, safeMessage: 'Single-image analysis ended with status failed.', suggestedAction: 'Retry' }
    await f.repository.commit({ aggregateId: manifest.aggregateId, expectedRevision: manifest.revision, operationId: 'legacy-error', request: {}, records: [], state: toJson(record) })
    const projected = await settle()
    assert.equal(z.object({ code: z.string() }).parse(projected.items[0]!.error).code, 'vision-invalid-output')
    await f.jobs.drain()
    const references = f.repository.list('reference'), versions = f.repository.list('imageVersion')
    const usage = z.object({ revision: z.string() }).parse(await f.action('image-storage-read'))
    await f.action('image-storage-delete', { revision: usage.revision, all: true, confirm: true, confirmation: 'DELETE' })
    assert.equal((await f.files.storageFiles()).length, 0)
    f.http.mode = 'pass'
    await f.action('scheduled-pipeline-retry', { id })
    const next = await settle(), item = next.items[0]!
    assert.notEqual(item.analysisRunId, failed.analysisRunId)
    assert.equal(f.domain.require('run', item.analysisRunId!).status, 'completed')
    assert.equal(f.domain.require('run', failed.analysisRunId!).status, 'failed')
    assert.ok(item.datasetId)
    assert.deepEqual(f.repository.list('reference'), references)
    assert.deepEqual(f.repository.list('imageVersion'), versions)
    for (const image of versions) await f.files.verifyReference(image.blob)
    // This fixture has no native search Session service; reaching its explicit failure establishes the analysis-to-search handoff.
    assert.equal(z.object({ stage: z.string() }).parse(item.error).stage, 'search-launch')
    assert.equal(scheduledPipelineErrorMessage({ code: 'reference-unavailable', stage: 'media', safeMessage: 'Missing' }, key => zh[key]), `${zh.scheduledPipelineMissingReference} (media · reference-unavailable)`)
  } finally { await f.cleanup() }
})

test('ScheduledPipelines skips completed awaiting-upload items when upload is disabled, surfaces live crop progress, and attributes partial-search failures accurately', async t => {
  let imageBytes = Buffer.alloc(0)
  const rows = [
    { item_id: 'img-full', type_name: 'Full Match', img_url: `${bucket}/full.png`, grade: 'S', avg_score: '9.8' },
    { item_id: 'img-part', type_name: 'Partial Match', img_url: `${bucket}/part.png`, grade: 'S', avg_score: '9.1' },
  ]
  const serverHttp: HttpClient = {
    async request(raw) {
      const url = new URL(raw)
      if (url.origin === bucket) return { status: 200, headers: { 'content-type': 'image/png' }, bytes: imageBytes }
      return {
        status: 200,
        headers: { 'content-type': 'application/json' },
        bytes: Buffer.from(JSON.stringify({ code: 200, data: { page: 1, pageSize: 200, total: rows.length, language: 'en', start_time: '2026-11-25', end_time: '2026-11-26', rows } })),
      }
    },
  }

  const f = await serviceFixture(undefined, { pollIntervalMs: 500 }, { serverReferenceHttp: serverHttp })
  t.after(() => f.cleanup())
  await f.service.initialize()
  imageBytes = Buffer.from(f.referenceImage)
  f.host.credentials.resolve = async ref => ref === serverReferenceCredential ? { value: token, source: 'fixture' } : undefined

  const serverReferences = new ServerReferences(() => f.domain, f.files, f.host.credentials, () => f.service.config, serverHttp)
  const controller = new AbortController()
  t.after(() => controller.abort())

  const startedSearches: string[] = []
  const searchOperationIds: string[] = []
  const cropNames: string[] = []
  const searchLaunchViews = new Map<string, { id: string; sessionId: string; status: string; runStatus?: string; runIds: string[]; qualified: number }>()
  let runSeq = 0
  let cropRelease = Promise.withResolvers<void>()
  let cropStartedGate = Promise.withResolvers<void>()

  const commitRun = async (run: RunRecord, expectedRevision = 0) => {
    await f.repository.commit({
      aggregateId: `run:${run.id}`,
      expectedRevision,
      operationId: `test-run:${run.id}:${expectedRevision}`,
      request: toJson({ runId: run.id }),
      records: [run],
      state: toJson({ status: run.status }),
    })
  }

  const makeCropState = (sourceRunId: string, total: number, passedCount: number) => {
    const passAttempt = (imageVersionId: string) => ({
      revision: 1,
      plan: {
        version: 1 as const, imageVersionId, mode: 'scene' as const, subject: 'Landscape', evidence: 'Clean.',
        priorities: [], anchors: [], truncations: [], uncertainties: [], regions: [], reason: 'Passed.', editPrompt: 'None.',
        placement: { left: 0, top: 0, scale: 1 },
      },
      needsOutpaint: false,
      checks: [],
    })
    return wallpaperStateSchema.parse({
      version: 2,
      sourceRunId,
      skillVersion: 'test-skill-v1',
      items: Array.from({ length: total }, (_, idx) => ({
        imageVersionId: `iv-${idx}`,
        familyId: `fam-${idx}`,
        status: idx < passedCount ? 'passed' : 'rendering',
        edits: 0,
        attempts: idx < passedCount ? [passAttempt(`iv-${idx}`)] : [],
      })),
      budgetStopped: false,
    })
  }

  const pipelines = new ScheduledPipelines({
    domain: f.domain,
    engine: {} as never,
    serverReferences,
    launches: {
      start: async (input: Record<string, unknown>) => {
        const brief = String(input.taskBrief)
        startedSearches.push(brief)
        searchOperationIds.push(String(input.operationId))
        const modelProfile = f.domain.require('modelProfile', String(input.modelProfileId))
        const style = f.repository.list('style').find(s => s.id === modelProfile.styleId)
        const isFull = Boolean(style?.name.includes('img-full') || style?.name.includes('Full Match'))
        const qualified = isFull ? 4 : 2
        const searchRunId = `search-run-live-${++runSeq}`
        const spec = executionSchema.parse({
          kind: 'search',
          config: f.service.config,
          input: { taskBrief: brief, targetCount: Number(input.targetCount) },
          fixed: { release: { styleId: modelProfile.styleId }, directCropAuto: true, directCropAllowPartial: true },
          specDigest: contentDigest({ searchRunId }),
        })
        await commitRun(runSchema.parse({
          schemaVersion: 1, profileId: f.profileId, id: searchRunId, createdAt: new Date().toISOString(),
          kind: 'run', revision: 1, owner: { kind: 'profile' }, status: 'completed', stage: 'finalizing',
          outcome: isFull ? 'target-met' : 'source-exhausted',
          spec: toJson(spec),
          data: toJson({ attemptId: 'att-1', attempts: 1, checkpoint: {}, counts: {}, resultIds: [], requestIds: [], warnings: [], budget: { vision: 0, search: 0, downloadBytes: 0, deadlineAt: Date.now() + 60_000 } }),
        }))
        const launchId = String(input.operationId)
        const view = { id: launchId, sessionId: `search-sess-live-${runSeq}`, status: 'accepted', runStatus: 'completed', runIds: [searchRunId], qualified }
        searchLaunchViews.set(launchId, view)
        return view
      },
      forSession: (sessionId: string) => [...searchLaunchViews.values()].find(view => view.sessionId === sessionId),
      list: () => [],
    } as never,
    directCrop: {
      start: async (input: Record<string, unknown>) => {
        cropNames.push(String(input.name))
        const cropRunId = `crop-run-live-${++runSeq}`
        const sourceRunId = (input.source as { runId: string }).runId
        const sourceRun = f.domain.require('run', sourceRunId)
        const isFull = sourceRun.outcome === 'target-met'
        const total = isFull ? 4 : 2
        const wpSettings = wallpaperSettingsSchema.parse({})
        const spec = executionSchema.parse({
          kind: 'crop',
          config: f.service.config,
          input: { workflow: 'wallpaper-direct-v1', sourceRunId },
          fixed: {
            wallpaper: toJson(wpSettings),
            sourceRunId,
            wallpaperBatchAgent: toJson({
              version: 'native-batch-agent-v1', sessionId: `crop-sess-${runSeq}`, workspaceId: 'ws-1', workspacePath: process.cwd(),
              provider: 'native', model: 'vision', maxActiveSubagents: 2,
            }),
          },
          specDigest: contentDigest({ cropRunId }),
        })
        const initialRun = runSchema.parse({
          schemaVersion: 1, profileId: f.profileId, id: cropRunId, createdAt: new Date().toISOString(),
          kind: 'run', revision: 1, owner: { kind: 'profile' }, status: 'running', stage: 'cropping',
          spec: toJson(spec),
          data: toJson({ attemptId: 'att-1', attempts: 1, checkpoint: { wallpaper: toJson(makeCropState(sourceRunId, total, 1)) }, counts: {}, resultIds: [], requestIds: [], warnings: [], budget: { vision: 0, search: 0, downloadBytes: 0, deadlineAt: Date.now() + 60_000 } }),
        })
        await commitRun(initialRun, 0)
        if (isFull) {
          cropStartedGate.resolve()
          void cropRelease.promise.then(async () => {
            await commitRun(runSchema.parse({
              ...initialRun,
              revision: 2,
              status: 'completed',
              stage: 'finalizing',
              outcome: 'target-met',
              data: toJson({ attemptId: 'att-1', attempts: 1, checkpoint: { wallpaper: toJson(makeCropState(sourceRunId, total, total)) }, counts: {}, resultIds: [], requestIds: [], warnings: [], budget: { vision: 0, search: 0, downloadBytes: 0, deadlineAt: Date.now() + 60_000 } }),
            }), 1)
          })
        } else {
          await commitRun(runSchema.parse({
            ...initialRun,
            revision: 2,
            status: 'completed',
            stage: 'finalizing',
            outcome: 'target-met',
            data: toJson({ attemptId: 'att-1', attempts: 1, checkpoint: { wallpaper: toJson(makeCropState(sourceRunId, total, total)) }, counts: {}, resultIds: [], requestIds: [], warnings: [], budget: { vision: 0, search: 0, downloadBytes: 0, deadlineAt: Date.now() + 60_000 } }),
          }), 1)
        }
        return { runId: cropRunId }
      },
    } as never,
    signal: controller.signal,
    pollIntervalMs: () => 50,
    maxConcurrency: () => 1,
    resolveOrchestrationEffort: async () => 'low',
    recipe: (seed, visionModel) => {
      const effectiveConfig = visionModel
        ? resolveCurrentConfig({ ...f.service.config, vision: { ...f.service.config.vision, provider: visionModel.provider, model: visionModel.model, vendorVersion: null, reasoningEffort: visionModel.reasoningEffort ?? null, useModelDefaults: f.service.config.vision.backend === 'native' ? true : f.service.config.vision.useModelDefaults, supportsMultipleImages: true, supportsJson: true, supportsStreaming: true } })
        : f.service.config
      return recipeSchema.parse({
        schemaVersion: 1, profileId: f.profileId, id: `recipe-${contentDigest({ config: effectiveConfig, operationId: seed }).slice(10, 42)}`,
        createdAt: new Date().toISOString(), kind: 'recipe', visionRevision: reviewerRevision(effectiveConfig),
        model: effectiveConfig.vision.model, vendorVersion: effectiveConfig.vision.vendorVersion, promptVersion: 'visual-curator-v1', outputSchemaVersion: '1',
        preprocessingVersion: f.files.processorVersion, referenceStrategy: { maxImages: effectiveConfig.limits.maxReferenceImages, maxBytes: effectiveConfig.limits.maxReferenceBytes },
        preferenceScale: { min: 0, max: 1, weights: { color: 1 / 7, lighting: 1 / 7, texture: 1 / 7, subject: 1 / 7, composition: 1 / 7, density: 1 / 7, depth: 1 / 7 } },
        unknownPolicy: 'needs-review', tieBreak: 'stable-id',
      })
    },
    startAnalysis: async ({ visionModel, ...rest }, actor, signal) => z.object({ runId: z.string() }).parse(
      await f.service.action({ operation: 'reference-analyze', args: { ...rest, ...(visionModel ? { visionModel: toJson(visionModel) } : {}), buildDataset: true, analysisMode: 'pending', analysisScope: 'all' } }, actor, signal),
    ),
  })

  const config = { ...savedPipeline, grades: ['S'] as ('A' | 'S')[], maxImagesPerRun: 2, targetCountPerImage: 4 }
  const launch1 = scheduledPipelineRequest('schedule-live-skip', reminder('schedule-live-skip', scheduledPipelinePrompt(config)), 'session-coord-1')
  await pipelines.startScheduled(launch1)
  await Promise.race([
    cropStartedGate.promise,
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`cropStartedGate timed out: ${JSON.stringify(pipelines.progress('schedule-live-skip'))}`)), 4000)),
  ])
  await new Promise(resolve => setTimeout(resolve, 60))

  // While img-full is still cropping, progress() must already expose live cropSessionId and 1/4 count.
  const midView = pipelines.progress('schedule-live-skip').entries[0]
  const liveFull = midView?.items.find(item => item.itemId === 'img-full')
  assert.equal(liveFull?.stage, 'cropping')
  assert.ok(liveFull?.cropSessionId?.startsWith('crop-sess-'))
  assert.equal(liveFull?.cropTotalCount, 4)
  assert.equal(liveFull?.cropPassedCount, 1)

  cropRelease.resolve()
  await pipelines.drain()

  const settled = pipelines.progress('schedule-live-skip').entries[0]!
  const fullItem = settled.items.find(item => item.itemId === 'img-full')!
  const partItem = settled.items.find(item => item.itemId === 'img-part')!
  assert.equal(fullItem.stage, 'awaiting-upload')
  assert.equal(fullItem.partialSummary, undefined)
  assert.equal(fullItem.cropPassedCount, 4)
  assert.equal(partItem.stage, 'awaiting-upload')
  assert.deepEqual(partItem.partialSummary, { qualifiedCount: 2, targetCount: 4, cropPassedCount: 2, cropTotalCount: 2 })

  assert.ok(cropNames.includes('[S] Full Match · img-full'))

  // Explicit single-item retry on a partial awaiting-upload item still generates a fresh search operationId.
  await pipelines.retry(settled.id, partItem.key)
  await pipelines.drain()
  assert.equal(searchOperationIds.length, 3)
  assert.equal(new Set(searchOperationIds).size, 3)

  // Next scheduled delivery with uploadPolicy: 'disabled' skips both completed and partial awaiting-upload items.
  startedSearches.length = 0
  searchOperationIds.length = 0
  cropStartedGate = Promise.withResolvers<void>()
  cropRelease = Promise.withResolvers<void>()
  cropRelease.resolve()
  const launch2 = scheduledPipelineRequest('schedule-live-skip', reminder('schedule-live-skip', scheduledPipelinePrompt(config), '7d1532f1-52b9-4ab2-a11d-7fd141a01099'), 'session-coord-2')
  await pipelines.startScheduled(launch2)
  await pipelines.drain()

  const rerun = pipelines.progress('schedule-live-skip').entries[0]!
  assert.equal(rerun.skippedExisting, 2)
  assert.deepEqual(rerun.items, [])
  assert.equal(startedSearches.length, 0)

  // Pinning a specific image key in selectedImageKeys processes ONLY that image even if it completed earlier.
  const fullKey = rerun.items[0] ? fullItem.key : fullItem.key
  const pinnedConfig = scheduledPipelineSchema.parse({
    ...savedPipeline,
    grades: ['S'],
    selectedImageKeys: [fullKey],
    maxImagesPerRun: 1,
    targetCountPerImage: 4,
  })
  assert.deepEqual(readScheduledPipeline(scheduledPipelinePrompt(pinnedConfig)).selectedImageKeys, [fullKey])
  assert.throws(() => scheduledPipelineSchema.parse({ ...pinnedConfig, selectedImageKeys: [] }))
  assert.throws(() => scheduledPipelineSchema.parse({ ...pinnedConfig, selectedImageKeys: [fullKey, fullKey] }))

  startedSearches.length = 0
  const pinnedLaunch = scheduledPipelineRequest('schedule-live-pinned', reminder('schedule-live-pinned', scheduledPipelinePrompt(pinnedConfig), '9c1532f1-52b9-4ab2-a11d-7fd141a010aa'), 'session-coord-3')
  await pipelines.startScheduled(pinnedLaunch)
  await pipelines.drain()
  const pinnedResult = pipelines.progress('schedule-live-pinned').entries[0]!
  assert.equal(pinnedResult.skippedExisting, 0)
  assert.deepEqual(pinnedResult.items.map(item => item.itemId), ['img-full'])
  assert.equal(pinnedResult.items[0]?.stage, 'awaiting-upload')
  assert.equal(startedSearches.length, 1)
})

test('ScheduledPipelines automatically re-pulls missing local reference files on storage clear, external deletion, and retry while reusing the existing dataset', async t => {
  let imageBytes = Buffer.alloc(0)
  const rows = [
    { item_id: '881129', type_name: 'Lifestyle', img_url: `${bucket}/881129.png`, grade: 'S', avg_score: '9.9' },
  ]
  const serverHttp: HttpClient = {
    async request(raw) {
      const url = new URL(raw)
      if (url.origin === bucket) return { status: 200, headers: { 'content-type': 'image/png' }, bytes: imageBytes }
      return {
        status: 200,
        headers: { 'content-type': 'application/json' },
        bytes: Buffer.from(JSON.stringify({ code: 200, data: { page: 1, pageSize: 200, total: rows.length, language: 'en', start_time: '2026-11-25', end_time: '2026-11-26', rows } })),
      }
    },
  }

  const f = await serviceFixture(undefined, { pollIntervalMs: 500 }, { serverReferenceHttp: serverHttp })
  t.after(() => f.cleanup())
  await f.service.initialize()
  imageBytes = Buffer.from(f.referenceImage)
  f.host.credentials.resolve = async ref => ref === serverReferenceCredential ? { value: token, source: 'fixture' } : undefined

  const serverReferences = new ServerReferences(() => f.domain, f.files, f.host.credentials, () => f.service.config, serverHttp)
  const controller = new AbortController()
  t.after(() => controller.abort())

  const searchLaunchViews = new Map<string, { id: string; sessionId: string; status: string; runStatus?: string; runIds: string[]; qualified: number; modelProfileId: string; targetCount: number; taskBrief: string }>()
  let runSeq = 0
  let analysisCalls = 0
  let failNextSearch = false
  const blobsVerifiedBeforeSearch: boolean[] = []

  const commitRun = async (run: RunRecord, expectedRevision = 0) => {
    await f.repository.commit({
      aggregateId: `run:${run.id}`,
      expectedRevision,
      operationId: `test-restore-run:${run.id}:${expectedRevision}`,
      request: toJson({ runId: run.id }),
      records: [run],
      state: toJson({ status: run.status }),
    })
  }

  const verifyAllStoredBlobs = async (): Promise<boolean> => {
    const versions = f.repository.list('imageVersion')
    if (!versions.length) return false
    for (const version of versions) await f.files.verifyReference(version.blob)
    return true
  }

  const createCompletedSearchRun = async (modelProfileId: string, targetCount: number, taskBrief: string, failed: boolean) => {
    const modelProfile = f.domain.require('modelProfile', modelProfileId)
    const searchRunId = `search-run-restore-${++runSeq}`
    const spec = executionSchema.parse({
      kind: 'search',
      config: f.service.config,
      input: { taskBrief, targetCount },
      fixed: { release: { styleId: modelProfile.styleId } },
      specDigest: contentDigest({ searchRunId }),
    })
    await commitRun(runSchema.parse({
      schemaVersion: 1, profileId: f.profileId, id: searchRunId, createdAt: new Date().toISOString(),
      kind: 'run', revision: 1, owner: { kind: 'profile' },
      status: failed ? 'failed' : 'completed', stage: 'finalizing',
      outcome: failed ? undefined : 'target-met',
      spec: toJson(spec),
      data: toJson({
        attemptId: 'att-1', attempts: 1, checkpoint: {}, counts: {}, resultIds: [], requestIds: [], warnings: [],
        ...(failed ? { error: { code: 'reference-unavailable', stage: 'media', retryable: false, safeMessage: 'Missing local image.' } } : {}),
        budget: { vision: 0, search: 0, downloadBytes: 0, deadlineAt: Date.now() + 60_000 },
      }),
    }))
    return searchRunId
  }

  const pipelines = new ScheduledPipelines({
    domain: f.domain,
    engine: {} as never,
    serverReferences,
    launches: {
      start: async (input: Record<string, unknown>) => {
        blobsVerifiedBeforeSearch.push(await verifyAllStoredBlobs())
        const launchId = String(input.operationId)
        const modelProfileId = String(input.modelProfileId)
        const targetCount = Number(input.targetCount)
        const taskBrief = String(input.taskBrief)
        const failed = failNextSearch
        failNextSearch = false
        const searchRunId = await createCompletedSearchRun(modelProfileId, targetCount, taskBrief, failed)
        const view = {
          id: launchId,
          sessionId: `search-sess-restore-${runSeq}`,
          status: failed ? 'failed' : 'accepted',
          runStatus: failed ? 'failed' : 'completed',
          runIds: [searchRunId],
          qualified: failed ? 0 : targetCount,
          modelProfileId,
          targetCount,
          taskBrief,
        }
        searchLaunchViews.set(launchId, view)
        return view
      },
      resume: async (launchId: string) => {
        blobsVerifiedBeforeSearch.push(await verifyAllStoredBlobs())
        const prev = searchLaunchViews.get(launchId)!
        const searchRunId = await createCompletedSearchRun(prev.modelProfileId, prev.targetCount, prev.taskBrief, false)
        const next = { ...prev, status: 'accepted', runStatus: 'completed', runIds: [...prev.runIds, searchRunId], qualified: prev.targetCount }
        searchLaunchViews.set(launchId, next)
        return next
      },
      forSession: (sessionId: string) => [...searchLaunchViews.values()].find(view => view.sessionId === sessionId),
      list: () => [],
    } as never,
    directCrop: {} as never,
    signal: controller.signal,
    pollIntervalMs: () => 50,
    maxConcurrency: () => 1,
    resolveOrchestrationEffort: async () => 'low',
    recipe: (seed, visionModel) => {
      const effectiveConfig = visionModel
        ? resolveCurrentConfig({ ...f.service.config, vision: { ...f.service.config.vision, provider: visionModel.provider, model: visionModel.model, vendorVersion: null, reasoningEffort: visionModel.reasoningEffort ?? null, useModelDefaults: f.service.config.vision.backend === 'native' ? true : f.service.config.vision.useModelDefaults, supportsMultipleImages: true, supportsJson: true, supportsStreaming: true } })
        : f.service.config
      return recipeSchema.parse({
        schemaVersion: 1, profileId: f.profileId, id: `recipe-${contentDigest({ config: effectiveConfig, operationId: seed }).slice(10, 42)}`,
        createdAt: new Date().toISOString(), kind: 'recipe', visionRevision: reviewerRevision(effectiveConfig),
        model: effectiveConfig.vision.model, vendorVersion: effectiveConfig.vision.vendorVersion, promptVersion: 'visual-curator-v1', outputSchemaVersion: '1',
        preprocessingVersion: f.files.processorVersion, referenceStrategy: { maxImages: effectiveConfig.limits.maxReferenceImages, maxBytes: effectiveConfig.limits.maxReferenceBytes },
        preferenceScale: { min: 0, max: 1, weights: { color: 1 / 7, lighting: 1 / 7, texture: 1 / 7, subject: 1 / 7, composition: 1 / 7, density: 1 / 7, depth: 1 / 7 } },
        unknownPolicy: 'needs-review', tieBreak: 'stable-id',
      })
    },
    startAnalysis: async ({ visionModel, ...rest }, actor, signal) => {
      analysisCalls += 1
      return z.object({ runId: z.string() }).parse(
        await f.service.action({ operation: 'reference-analyze', args: { ...rest, ...(visionModel ? { visionModel: toJson(visionModel) } : {}), buildDataset: true, analysisMode: 'pending', analysisScope: 'all' } }, actor, signal),
      )
    },
  })

  const catalog = await serverReferences.list(f.actor, controller.signal)
  const key = catalog.items[0]!.key
  const pinnedConfig = scheduledPipelineSchema.parse({
    ...savedPipeline,
    grades: ['S'],
    selectedImageKeys: [key],
    maxImagesPerRun: 1,
    targetCountPerImage: 1,
    directCrop: false,
  })

  // Initial run imports and analyzes once.
  await pipelines.startScheduled(scheduledPipelineRequest('sched-restore-1', reminder('sched-restore-1', scheduledPipelinePrompt(pinnedConfig), '11111111-1111-4111-8111-111111111111'), 'sess-1'))
  await pipelines.drain()
  const firstRun = pipelines.progress('sched-restore-1').entries[0]!
  assert.equal(firstRun.items[0]?.stage, 'awaiting-upload')
  assert.equal(analysisCalls, 1)
  const styleId = firstRun.items[0]!.styleId!
  const datasetId = firstRun.items[0]!.datasetId!

  // Case 1: UI storage cleared (invalidateStorage + deleted blobs) -> auto re-pull & reuse dataset.
  await f.jobs.drain()
  const usage = z.object({ revision: z.string() }).parse(await f.action('image-storage-read'))
  await f.action('image-storage-delete', { revision: usage.revision, all: true, confirm: true, confirmation: 'DELETE' })
  assert.equal((await f.files.storageFiles()).length, 0)
  assert.equal(z.object({ available: z.boolean() }).parse(f.repository.manifest(`server-reference-image:${key}`)!.state).available, false)

  await pipelines.startScheduled(scheduledPipelineRequest('sched-restore-2', reminder('sched-restore-2', scheduledPipelinePrompt(pinnedConfig), '22222222-2222-4222-8222-222222222222'), 'sess-2'))
  await pipelines.drain()
  const afterClear = pipelines.progress('sched-restore-2').entries[0]!
  assert.equal(afterClear.items[0]?.stage, 'awaiting-upload')
  assert.equal(afterClear.items[0]?.styleId, styleId)
  assert.equal(afterClear.items[0]?.datasetId, datasetId)
  assert.equal(analysisCalls, 1)
  assert.equal(z.object({ available: z.boolean() }).parse(f.repository.manifest(`server-reference-image:${key}`)!.state).available, true)
  assert.deepEqual(blobsVerifiedBeforeSearch, [true, true])

  // Case 2: External blob deletion on disk (available remains true) -> hasAvailableImage catches it & restores.
  const firstVersion = f.repository.list('imageVersion')[0]!
  await unlink(join(f.files.root, firstVersion.blob.storageRef))
  await assert.rejects(f.files.verifyReference(firstVersion.blob))

  await pipelines.startScheduled(scheduledPipelineRequest('sched-restore-3', reminder('sched-restore-3', scheduledPipelinePrompt(pinnedConfig), '33333333-3333-4333-8333-333333333333'), 'sess-3'))
  await pipelines.drain()
  const afterExternal = pipelines.progress('sched-restore-3').entries[0]!
  assert.equal(afterExternal.items[0]?.stage, 'awaiting-upload')
  assert.equal(analysisCalls, 1)
  assert.deepEqual(blobsVerifiedBeforeSearch, [true, true, true])

  // Case 3: Retrying a failed search item after storage clear restores blobs before resuming search.
  failNextSearch = true
  await pipelines.startScheduled(scheduledPipelineRequest('sched-restore-4', reminder('sched-restore-4', scheduledPipelinePrompt(pinnedConfig), '44444444-4444-4444-8444-444444444444'), 'sess-4'))
  await pipelines.drain()
  const failedRun = pipelines.progress('sched-restore-4').entries[0]!
  assert.equal(failedRun.items[0]?.stage, 'failed')

  await f.jobs.drain()
  const usage2 = z.object({ revision: z.string() }).parse(await f.action('image-storage-read'))
  await f.action('image-storage-delete', { revision: usage2.revision, all: true, confirm: true, confirmation: 'DELETE' })
  assert.equal((await f.files.storageFiles()).length, 0)

  await pipelines.retry(failedRun.id, failedRun.items[0]!.key)
  await pipelines.drain()
  const retriedRun = pipelines.progress('sched-restore-4').entries[0]!
  assert.equal(retriedRun.items[0]?.stage, 'awaiting-upload')
  assert.equal(analysisCalls, 1)
  assert.deepEqual(blobsVerifiedBeforeSearch, [true, true, true, true, true])
})

test('ScheduledPipelines settles 7/8 direct crop as awaiting-upload with partialSummary when allowPartialDirectCrop is enabled and fails when disabled', async t => {
  let imageBytes = Buffer.alloc(0)
  const rows = [
    { item_id: 'img-881129', type_name: 'Lifestyle', img_url: `${bucket}/img-881129.png`, grade: 'S', avg_score: '9.8' },
  ]
  const serverHttp: HttpClient = {
    async request(raw) {
      const url = new URL(raw)
      if (url.origin === bucket) return { status: 200, headers: { 'content-type': 'image/png' }, bytes: imageBytes }
      return { status: 200, headers: { 'content-type': 'application/json' }, bytes: Buffer.from(JSON.stringify({ code: 200, data: { page: 1, pageSize: 200, total: rows.length, language: 'en', start_time: '2026-11-25', end_time: '2026-11-26', rows } })) }
    },
  }
  const f = await serviceFixture(undefined, { pollIntervalMs: 500 }, { serverReferenceHttp: serverHttp })
  t.after(() => f.cleanup())
  await f.service.initialize()
  imageBytes = Buffer.from(f.referenceImage)
  f.host.credentials.resolve = async ref => ref === serverReferenceCredential ? { value: token, source: 'fixture' } : undefined
  const serverReferences = new ServerReferences(() => f.domain, f.files, f.host.credentials, () => f.service.config, serverHttp)
  const controller = new AbortController()
  t.after(() => controller.abort())

  let seq = 0
  const searchViews = new Map<string, { id: string; sessionId: string; status: string; runStatus?: string; runIds: string[]; qualified: number }>()
  const commitRun = (run: RunRecord) => f.repository.commit({ aggregateId: `run:${run.id}`, expectedRevision: 0, operationId: `op:${run.id}`, request: toJson({}), records: [run], state: toJson({ status: run.status }) })
  const pipelines = new ScheduledPipelines({
    domain: f.domain, engine: {} as never, serverReferences, signal: controller.signal, pollIntervalMs: () => 50, maxConcurrency: () => 1, resolveOrchestrationEffort: async () => 'low',
    launches: {
      start: async (input: Record<string, unknown>) => {
        const searchRunId = `sr-${++seq}`, modelProfile = f.domain.require('modelProfile', String(input.modelProfileId))
        const spec = executionSchema.parse({ kind: 'search', config: f.service.config, input: { taskBrief: String(input.taskBrief), targetCount: Number(input.targetCount) }, fixed: { release: { styleId: modelProfile.styleId } }, specDigest: contentDigest({ searchRunId }) })
        await commitRun(runSchema.parse({ schemaVersion: 1, profileId: f.profileId, id: searchRunId, createdAt: new Date().toISOString(), kind: 'run', revision: 1, owner: { kind: 'profile' }, status: 'completed', stage: 'finalizing', outcome: 'source-exhausted', spec: toJson(spec), data: toJson({ attemptId: 'att', attempts: 1, checkpoint: {}, counts: {}, resultIds: [], requestIds: [], warnings: [], budget: { vision: 0, search: 0, downloadBytes: 0, deadlineAt: Date.now() + 60_000 } }) }))
        const view = { id: String(input.operationId), sessionId: `ss-${seq}`, status: 'accepted', runStatus: 'completed', runIds: [searchRunId], qualified: 8 }
        searchViews.set(view.id, view); return view
      },
      forSession: (sessionId: string) => [...searchViews.values()].find(item => item.sessionId === sessionId),
      list: () => [],
    } as never,
    directCrop: {
      start: async (input: Record<string, unknown>) => {
        const cropRunId = `cr-${++seq}`, sourceRunId = (input.source as { runId: string }).runId
        const spec = executionSchema.parse({ kind: 'crop', config: f.service.config, input: { workflow: 'wallpaper-direct-v1', sourceRunId, searchSourceRunId: sourceRunId }, fixed: { wallpaper: toJson(wallpaperSettingsSchema.parse({})), sourceRunId }, specDigest: contentDigest({ cropRunId }) })
        const passAttempt = (id: string) => ({ revision: 1, plan: { version: 1 as const, imageVersionId: id, mode: 'scene' as const, subject: 'Landscape', evidence: 'Clean.', priorities: [], anchors: [], truncations: [], uncertainties: [], regions: [], reason: 'Passed.', editPrompt: 'None.', placement: { left: 0, top: 0, scale: 1 } }, needsOutpaint: false, checks: [] })
        const items = Array.from({ length: 8 }, (_, idx) => ({
          imageVersionId: `iv-${idx}`, familyId: `fam-${idx}`, status: idx < 7 ? 'passed' as const : 'technical-failed' as const, edits: idx < 7 ? 0 : 2,
          attempts: idx < 7 ? [passAttempt(`iv-${idx}`)] : [], ...(idx < 7 ? {} : { errorCode: 'source-frame-lost', reason: 'source-frame-lost:bottom:Subject' }),
        }))
        const wpState = wallpaperStateSchema.parse({ version: 2, sourceRunId, skillVersion: 's1', items, budgetStopped: false })
        await commitRun(runSchema.parse({ schemaVersion: 1, profileId: f.profileId, id: cropRunId, createdAt: new Date().toISOString(), kind: 'run', revision: 1, owner: { kind: 'profile' }, status: 'completed', stage: 'finalizing', outcome: 'partial-failure', spec: toJson(spec), data: toJson({ attemptId: 'att', attempts: 1, checkpoint: { wallpaper: toJson(wpState) }, counts: {}, resultIds: [], requestIds: [], warnings: [], budget: { vision: 0, search: 0, downloadBytes: 0, deadlineAt: Date.now() + 60_000 } }) }))
        return { runId: cropRunId }
      },
    } as never,
    recipe: (seed, visionModel) => {
      const effectiveConfig = visionModel
        ? resolveCurrentConfig({ ...f.service.config, vision: { ...f.service.config.vision, provider: visionModel.provider, model: visionModel.model, vendorVersion: null, reasoningEffort: visionModel.reasoningEffort ?? null, useModelDefaults: f.service.config.vision.backend === 'native' ? true : f.service.config.vision.useModelDefaults, supportsMultipleImages: true, supportsJson: true, supportsStreaming: true } })
        : f.service.config
      return recipeSchema.parse({
        schemaVersion: 1, profileId: f.profileId, id: `rec-${contentDigest({ config: effectiveConfig, operationId: seed }).slice(10, 42)}`,
        createdAt: new Date().toISOString(), kind: 'recipe', visionRevision: reviewerRevision(effectiveConfig),
        model: effectiveConfig.vision.model, vendorVersion: effectiveConfig.vision.vendorVersion, promptVersion: 'visual-curator-v1', outputSchemaVersion: '1',
        preprocessingVersion: f.files.processorVersion, referenceStrategy: { maxImages: effectiveConfig.limits.maxReferenceImages, maxBytes: effectiveConfig.limits.maxReferenceBytes },
        preferenceScale: { min: 0, max: 1, weights: { color: 1 / 7, lighting: 1 / 7, texture: 1 / 7, subject: 1 / 7, composition: 1 / 7, density: 1 / 7, depth: 1 / 7 } },
        unknownPolicy: 'needs-review', tieBreak: 'stable-id',
      })
    },
    startAnalysis: async ({ visionModel, ...rest }, actor, signal) => z.object({ runId: z.string() }).parse(await f.service.action({ operation: 'reference-analyze', args: { ...rest, ...(visionModel ? { visionModel: toJson(visionModel) } : {}), buildDataset: true, analysisMode: 'pending', analysisScope: 'all' } }, actor, signal)),
  })

  const partialCfg = scheduledPipelineSchema.parse({ ...savedPipeline, targetCountPerImage: 10, maxImagesPerRun: 1, directCrop: true, allowPartialDirectCrop: true })
  await pipelines.startScheduled(scheduledPipelineRequest('sched-partial-ok', reminder('sched-partial-ok', scheduledPipelinePrompt(partialCfg), 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'), 'sess-p1'))
  await pipelines.drain()
  const partialView = pipelines.progress('sched-partial-ok').entries[0]!
  assert.equal(partialView.status, 'awaiting-upload', JSON.stringify(partialView))
  assert.equal(partialView.items[0]?.stage, 'awaiting-upload')
  assert.deepEqual(partialView.items[0]?.partialSummary, { qualifiedCount: 8, targetCount: 10, cropPassedCount: 7, cropTotalCount: 8 })

  const strictCfg = scheduledPipelineSchema.parse({ ...savedPipeline, targetCountPerImage: 8, maxImagesPerRun: 1, directCrop: true, allowPartialDirectCrop: false })
  await pipelines.startScheduled(scheduledPipelineRequest('sched-partial-strict', reminder('sched-partial-strict', scheduledPipelinePrompt(strictCfg), 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'), 'sess-p2'))
  await pipelines.drain()
  const strictView = pipelines.progress('sched-partial-strict').entries[0]!
  assert.equal(strictView.status, 'failed')
  assert.equal(strictView.items[0]?.stage, 'failed')
  assert.equal((strictView.items[0]?.error as { stage: string; code: string }).stage, 'scheduled-pipeline-crop')
  assert.equal((strictView.items[0]?.error as { code: string }).code, 'constraint-conflict')
})

test('scheduled pipeline supports per-card pause/resume from checkpoint, global pause-then-stop, timeline entries, and token usage telemetry', async t => {
  const token = 'pause-test-token'
  let imageBytes = Buffer.from([1])
  const serverHttp: HttpClient = {
    async request(raw) {
      const url = new URL(raw)
      if (url.origin === bucket) return { status: 200, headers: { 'content-type': 'image/png' }, bytes: imageBytes }
      const rows = [{ item_id: '991001', type_name: 'Minimalist', img_url: `${bucket}/p1.png`, grade: 'S', avg_score: '0.97' }]
      return { status: 200, headers: { 'content-type': 'application/json' }, bytes: Buffer.from(JSON.stringify({ code: 200, data: { page: 1, pageSize: 200, total: rows.length, language: 'en', start_time: '2026-10-28', end_time: '2026-11-26', rows } })) }
    },
  }
  const f = await serviceFixture(undefined, { pollIntervalMs: 500 }, { serverReferenceHttp: serverHttp })
  t.after(() => f.cleanup())
  await f.service.initialize()
  imageBytes = Buffer.from(f.referenceImage)
  f.host.credentials.resolve = async ref => ref === serverReferenceCredential ? { value: token, source: 'fixture' } : undefined
  const serverReferences = new ServerReferences(() => f.domain, f.files, f.host.credentials, () => f.service.config, serverHttp)
  const controller = new AbortController()
  t.after(() => controller.abort())

  let pauseCropCalled = 0, resumeCropCalled = 0, stopCropCalled = 0
  let cropStatus: 'running' | 'paused' | 'completed' = 'running'
  let searchRunId = 'sr-pause-1'
  let cropRunId = 'cr-pause-1'
  const commitRun = async (run: RunRecord, expectedRevision = 0) => f.repository.commit({ aggregateId: `run:${run.id}`, expectedRevision, operationId: `op:${run.id}:${expectedRevision}`, request: toJson({}), records: [run], state: toJson({ status: run.status }) })
  const pipelines = new ScheduledPipelines({
    domain: f.domain, engine: {} as never, serverReferences, signal: controller.signal, pollIntervalMs: () => 25, maxConcurrency: () => 1, resolveOrchestrationEffort: async () => 'low',
    launches: {
      start: async (input: Record<string, unknown>) => {
        const modelProfile = f.domain.require('modelProfile', String(input.modelProfileId))
        const spec = executionSchema.parse({ kind: 'search', config: f.service.config, input: { taskBrief: String(input.taskBrief), targetCount: Number(input.targetCount) }, fixed: { release: { styleId: modelProfile.styleId } }, specDigest: contentDigest({ searchRunId }) })
        await commitRun(runSchema.parse({ schemaVersion: 1, profileId: f.profileId, id: searchRunId, createdAt: new Date().toISOString(), kind: 'run', revision: 1, owner: { kind: 'profile' }, status: 'completed', stage: 'finalizing', outcome: 'target-met', spec: toJson(spec), data: toJson({ attemptId: 'att', attempts: 1, checkpoint: {}, counts: {}, resultIds: [], requestIds: [], warnings: [], budget: { vision: 0, search: 0, downloadBytes: 0, deadlineAt: Date.now() + 60_000 } }) }))
        return { id: String(input.operationId), sessionId: 'ss-pause-1', status: 'accepted', runStatus: 'completed', runIds: [searchRunId], qualified: 2 }
      },
      forSession: () => ({ id: 'op', sessionId: 'ss-pause-1', status: 'accepted', runStatus: 'completed', runIds: [searchRunId], qualified: 2 }),
      list: () => [],
    } as never,
    directCrop: {
      start: async (input: Record<string, unknown>) => {
        const sourceRunId = (input.source as { runId: string }).runId
        const spec = executionSchema.parse({ kind: 'crop', config: f.service.config, input: { workflow: 'wallpaper-direct-v1', sourceRunId, searchSourceRunId: sourceRunId }, fixed: { wallpaper: toJson(wallpaperSettingsSchema.parse({})), sourceRunId }, specDigest: contentDigest({ cropRunId }) })
        const wpState = wallpaperStateSchema.parse({ version: 2, sourceRunId, skillVersion: 's1', items: [{ imageVersionId: 'iv-0', familyId: 'fam-0', status: 'queued', edits: 0, attempts: [] }], budgetStopped: false })
        await commitRun(runSchema.parse({ schemaVersion: 1, profileId: f.profileId, id: cropRunId, createdAt: new Date().toISOString(), kind: 'run', revision: 1, owner: { kind: 'profile' }, status: 'running', stage: 'cropping', spec: toJson(spec), data: toJson({ attemptId: 'att', attempts: 1, checkpoint: { wallpaper: toJson(wpState) }, counts: {}, resultIds: [], requestIds: [], warnings: [], budget: { vision: 0, search: 0, downloadBytes: 0, deadlineAt: Date.now() + 60_000 } }) }))
        return { runId: cropRunId }
      },
    } as never,
    pauseDirectCrop: async run => {
      pauseCropCalled += 1
      cropStatus = 'paused'
      await commitRun({ ...run, revision: run.revision + 1, status: 'paused' }, run.revision)
    },
    resumeDirectCrop: async runId => {
      resumeCropCalled += 1
      cropStatus = 'completed'
      const run = f.domain.require('run', runId)
      const wpState = wallpaperStateSchema.parse({ version: 2, sourceRunId: searchRunId, skillVersion: 's1', items: [{ imageVersionId: 'iv-0', familyId: 'fam-0', status: 'passed', edits: 0, attempts: [{ revision: 1, plan: { version: 1, imageVersionId: 'iv-0', mode: 'scene', subject: 'Landscape', evidence: 'Clean.', priorities: [], anchors: [], truncations: [], uncertainties: [], regions: [], reason: 'Passed.', editPrompt: 'None.', placement: { left: 0, top: 0, scale: 1 } }, needsOutpaint: false, checks: [] }] }], budgetStopped: false })
      await commitRun({ ...run, revision: run.revision + 1, status: 'completed', outcome: 'target-met', data: toJson({ attemptId: 'att', attempts: 1, checkpoint: { wallpaper: toJson(wpState) }, counts: {}, resultIds: [], requestIds: [], warnings: [], budget: { vision: 0, search: 0, downloadBytes: 0, deadlineAt: Date.now() + 60_000 } }) }, run.revision)
    },
    stopDirectCrop: async () => { stopCropCalled += 1 },
    tokenUsageForSessions: ids => ids.includes('ss-pause-1') ? { inputTokens: 420, outputTokens: 85, cacheHitTokens: 120, totalTokens: 505, calls: 3 } : undefined,
    recipe: (seed, visionModel) => {
      const effectiveConfig = visionModel
        ? resolveCurrentConfig({ ...f.service.config, vision: { ...f.service.config.vision, provider: visionModel.provider, model: visionModel.model, vendorVersion: null, reasoningEffort: visionModel.reasoningEffort ?? null, useModelDefaults: f.service.config.vision.backend === 'native' ? true : f.service.config.vision.useModelDefaults, supportsMultipleImages: true, supportsJson: true, supportsStreaming: true } })
        : f.service.config
      return recipeSchema.parse({
        schemaVersion: 1, profileId: f.profileId, id: `rec-${contentDigest({ config: effectiveConfig, operationId: seed }).slice(10, 42)}`,
        createdAt: new Date().toISOString(), kind: 'recipe', visionRevision: reviewerRevision(effectiveConfig),
        model: effectiveConfig.vision.model, vendorVersion: effectiveConfig.vision.vendorVersion, promptVersion: 'visual-curator-v1', outputSchemaVersion: '1',
        preprocessingVersion: f.files.processorVersion, referenceStrategy: { maxImages: effectiveConfig.limits.maxReferenceImages, maxBytes: effectiveConfig.limits.maxReferenceBytes },
        preferenceScale: { min: 0, max: 1, weights: { color: 1 / 7, lighting: 1 / 7, texture: 1 / 7, subject: 1 / 7, composition: 1 / 7, density: 1 / 7, depth: 1 / 7 } },
        unknownPolicy: 'needs-review', tieBreak: 'stable-id',
      })
    },
    startAnalysis: async ({ visionModel, ...rest }, actor, signal) => z.object({ runId: z.string() }).parse(await f.service.action({ operation: 'reference-analyze', args: { ...rest, ...(visionModel ? { visionModel: toJson(visionModel) } : {}), buildDataset: true, analysisMode: 'pending', analysisScope: 'all' } }, actor, signal)),
  })

  const cfg = scheduledPipelineSchema.parse({ ...savedPipeline, targetCountPerImage: 1, maxImagesPerRun: 1, directCrop: true })
  const started = await pipelines.startScheduled(scheduledPipelineRequest('sched-pause-1', reminder('sched-pause-1', scheduledPipelinePrompt(cfg), 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'), 'sess-pause-main'))

  // Wait until item enters cropping stage
  for (let i = 0; i < 80; i++) {
    const view = pipelines.progress('sched-pause-1').entries[0]
    if (view?.items[0]?.stage === 'cropping') break
    await new Promise(r => setTimeout(r, 25))
  }
  assert.equal(pipelines.progress('sched-pause-1').entries[0]?.items[0]?.stage, 'cropping')
  const itemKey = pipelines.progress('sched-pause-1').entries[0]!.items[0]!.key

  // Pause per-card & wait for paused state
  const pausedView = await pipelines.pause(started.id, itemKey)
  assert.equal(pausedView.status, 'paused')
  assert.equal(pausedView.items[0]?.stage, 'paused')
  assert.equal(pausedView.items[0]?.pausedFromStage, 'cropping')
  assert.equal(pauseCropCalled, 1)
  assert.ok((pausedView.items[0]?.timeline?.length ?? 0) >= 3)
  assert.deepEqual(pausedView.tokenUsage, { inputTokens: 420, outputTokens: 85, cacheHitTokens: 120, totalTokens: 505, calls: 3 })
  assert.equal(cropStatus, 'paused')

  // Stop directly from paused state cancels the paused crop run once without hanging or rejecting
  const stoppedFromPaused = await pipelines.stop(started.id)
  assert.equal(stoppedFromPaused.status, 'stopped')
  assert.equal(stopCropCalled, 1)

  // Now test resume from paused in a fresh run
  const cfg2 = scheduledPipelineSchema.parse({ ...savedPipeline, targetCountPerImage: 1, maxImagesPerRun: 1, directCrop: true })
  searchRunId = 'sr-pause-2'
  cropRunId = 'cr-pause-2'
  cropStatus = 'running'
  const started2 = await pipelines.startScheduled(scheduledPipelineRequest('sched-pause-2', reminder('sched-pause-2', scheduledPipelinePrompt(cfg2), 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'), 'sess-pause-main-2'))
  for (let i = 0; i < 80; i++) {
    const view = pipelines.progress('sched-pause-2').entries[0]
    if (view?.items[0]?.stage === 'cropping') break
    await new Promise(r => setTimeout(r, 25))
  }
  await pipelines.pause(started2.id, itemKey)
  await pipelines.resume(started2.id, itemKey)
  await pipelines.drain()
  const finalView = pipelines.progress('sched-pause-2').entries[0]!
  assert.equal(resumeCropCalled, 1)
  assert.equal(finalView.status, 'awaiting-upload')
  assert.equal(finalView.items[0]?.stage, 'awaiting-upload')
  assert.ok((finalView.items[0]?.timeline?.some(entry => entry.action === 'paused') ?? false))
  assert.ok((finalView.items[0]?.timeline?.some(entry => entry.action === 'resumed') ?? false))
})

test('ScheduledPipelines persists item and pipeline tokenUsage across host restarts', async t => {
  let imageBytes = Buffer.alloc(0)
  const serverHttp: HttpClient = {
    async request(raw) {
      const url = new URL(raw)
      if (url.origin === bucket) return { status: 200, headers: { 'content-type': 'image/png' }, bytes: imageBytes }
      const rows = [{ item_id: '991002', type_name: 'Minimalist', img_url: `${bucket}/p2.png`, grade: 'S', avg_score: '0.98' }]
      return { status: 200, headers: { 'content-type': 'application/json' }, bytes: Buffer.from(JSON.stringify({ code: 200, data: { page: 1, pageSize: 200, total: rows.length, language: 'en', start_time: '2026-10-28', end_time: '2026-11-26', rows } })) }
    },
  }
  const f = await serviceFixture(undefined, { pollIntervalMs: 500 }, { serverReferenceHttp: serverHttp })
  t.after(() => f.cleanup())
  await f.service.initialize()
  imageBytes = Buffer.from(f.referenceImage)
  f.host.credentials.resolve = async ref => ref === serverReferenceCredential ? { value: token, source: 'fixture' } : undefined
  const serverReferences = new ServerReferences(() => f.domain, f.files, f.host.credentials, () => f.service.config, serverHttp)
  const controller = new AbortController()
  t.after(() => controller.abort())

  let liveTelemetryAvailable = true
  const liveUsage = { inputTokens: 1200, outputTokens: 340, cacheHitTokens: 600, totalTokens: 1540, calls: 7 }
  const commitRun = async (run: RunRecord, expectedRevision = 0) => f.repository.commit({ aggregateId: `run:${run.id}`, expectedRevision, operationId: `op:${run.id}:${expectedRevision}`, request: toJson({}), records: [run], state: toJson({ status: run.status }) })
  const pipelines = new ScheduledPipelines({
    domain: f.domain, engine: {} as never, serverReferences, signal: controller.signal, pollIntervalMs: () => 25, maxConcurrency: () => 1, resolveOrchestrationEffort: async () => 'low',
    launches: {
      start: async (input: Record<string, unknown>) => {
        const modelProfile = f.domain.require('modelProfile', String(input.modelProfileId))
        const spec = executionSchema.parse({ kind: 'search', config: f.service.config, input: { taskBrief: String(input.taskBrief), targetCount: Number(input.targetCount) }, fixed: { release: { styleId: modelProfile.styleId } }, specDigest: contentDigest({ searchRunId: 'sr-token-persist' }) })
        await commitRun(runSchema.parse({ schemaVersion: 1, profileId: f.profileId, id: 'sr-token-persist', createdAt: new Date().toISOString(), kind: 'run', revision: 1, owner: { kind: 'profile' }, status: 'completed', stage: 'finalizing', outcome: 'target-met', spec: toJson(spec), data: toJson({ attemptId: 'att', attempts: 1, checkpoint: {}, counts: {}, resultIds: [], requestIds: [], warnings: [], budget: { vision: 0, search: 0, downloadBytes: 0, deadlineAt: Date.now() + 60_000 } }) }))
        return { id: String(input.operationId), sessionId: 'ss-token-persist', status: 'accepted', runStatus: 'completed', runIds: ['sr-token-persist'], qualified: 1 }
      },
      forSession: () => ({ id: 'op', sessionId: 'ss-token-persist', status: 'accepted', runStatus: 'completed', runIds: ['sr-token-persist'], qualified: 1 }),
      list: () => [],
    } as never,
    directCrop: {} as never,
    tokenUsageForSessions: ids => liveTelemetryAvailable && ids.includes('ss-token-persist') ? liveUsage : undefined,
    recipe: (seed, visionModel) => {
      const effectiveConfig = visionModel
        ? resolveCurrentConfig({ ...f.service.config, vision: { ...f.service.config.vision, provider: visionModel.provider, model: visionModel.model, vendorVersion: null, reasoningEffort: visionModel.reasoningEffort ?? null, useModelDefaults: f.service.config.vision.backend === 'native' ? true : f.service.config.vision.useModelDefaults, supportsMultipleImages: true, supportsJson: true, supportsStreaming: true } })
        : f.service.config
      return recipeSchema.parse({
        schemaVersion: 1, profileId: f.profileId, id: `rec-${contentDigest({ config: effectiveConfig, operationId: seed }).slice(10, 42)}`,
        createdAt: new Date().toISOString(), kind: 'recipe', visionRevision: reviewerRevision(effectiveConfig),
        model: effectiveConfig.vision.model, vendorVersion: effectiveConfig.vision.vendorVersion, promptVersion: 'visual-curator-v1', outputSchemaVersion: '1',
        preprocessingVersion: f.files.processorVersion, referenceStrategy: { maxImages: effectiveConfig.limits.maxReferenceImages, maxBytes: effectiveConfig.limits.maxReferenceBytes },
        preferenceScale: { min: 0, max: 1, weights: { color: 1 / 7, lighting: 1 / 7, texture: 1 / 7, subject: 1 / 7, composition: 1 / 7, density: 1 / 7, depth: 1 / 7 } },
        unknownPolicy: 'needs-review', tieBreak: 'stable-id',
      })
    },
    startAnalysis: async ({ visionModel, ...rest }, actor, signal) => z.object({ runId: z.string() }).parse(await f.service.action({ operation: 'reference-analyze', args: { ...rest, ...(visionModel ? { visionModel: toJson(visionModel) } : {}), buildDataset: true, analysisMode: 'pending', analysisScope: 'all' } }, actor, signal)),
  })

  const cfg = scheduledPipelineSchema.parse({ ...savedPipeline, targetCountPerImage: 1, maxImagesPerRun: 1, directCrop: false })
  await pipelines.startScheduled(scheduledPipelineRequest('sched-token-persist', reminder('sched-token-persist', scheduledPipelinePrompt(cfg), 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'), 'sess-token-main'))
  await pipelines.drain()

  liveTelemetryAvailable = false
  const persistedView = pipelines.progress('sched-token-persist').entries[0]!
  assert.deepEqual(persistedView.tokenUsage, liveUsage)
  assert.deepEqual(persistedView.items[0]?.tokenUsage, liveUsage)
})

test('ScheduledPipelines supports dedupePolicy skip-processed (default) and allow-repeat', async t => {
  let imageBytes = Buffer.alloc(0)
  const serverHttp: HttpClient = {
    async request(raw) {
      const url = new URL(raw)
      if (url.origin === bucket) return { status: 200, headers: { 'content-type': 'image/png' }, bytes: imageBytes }
      const rows = [{ item_id: '771001', type_name: 'Sports', img_url: `${bucket}/r1.png`, grade: 'S', avg_score: '0.99' }]
      return { status: 200, headers: { 'content-type': 'application/json' }, bytes: Buffer.from(JSON.stringify({ code: 200, data: { page: 1, pageSize: 200, total: rows.length, language: 'en', start_time: '2026-10-28', end_time: '2026-11-26', rows } })) }
    },
  }
  const f = await serviceFixture(undefined, { pollIntervalMs: 500 }, { serverReferenceHttp: serverHttp })
  t.after(() => f.cleanup())
  await f.service.initialize()
  imageBytes = Buffer.from(f.referenceImage)
  f.host.credentials.resolve = async ref => ref === serverReferenceCredential ? { value: token, source: 'fixture' } : undefined
  const serverReferences = new ServerReferences(() => f.domain, f.files, f.host.credentials, () => f.service.config, serverHttp)
  const controller = new AbortController()
  t.after(() => controller.abort())

  let searchCount = 0
  const searchViews = new Map<string, { id: string; sessionId: string; status: string; runStatus: string; runIds: string[]; qualified: number }>()
  const commitRun = async (run: RunRecord, expectedRevision = 0) => f.repository.commit({ aggregateId: `run:${run.id}`, expectedRevision, operationId: `op:${run.id}:${expectedRevision}`, request: toJson({}), records: [run], state: toJson({ status: run.status }) })
  const pipelines = new ScheduledPipelines({
    domain: f.domain, engine: {} as never, serverReferences, signal: controller.signal, pollIntervalMs: () => 25, maxConcurrency: () => 1, resolveOrchestrationEffort: async () => 'low',
    launches: {
      start: async (input: Record<string, unknown>) => {
        searchCount += 1
        const searchRunId = `sr-dedupe-${searchCount}`
        const sessionId = `ss-dedupe-${searchCount}`
        const modelProfile = f.domain.require('modelProfile', String(input.modelProfileId))
        const spec = executionSchema.parse({ kind: 'search', config: f.service.config, input: { taskBrief: String(input.taskBrief), targetCount: Number(input.targetCount) }, fixed: { release: { styleId: modelProfile.styleId } }, specDigest: contentDigest({ searchRunId }) })
        await commitRun(runSchema.parse({ schemaVersion: 1, profileId: f.profileId, id: searchRunId, createdAt: new Date().toISOString(), kind: 'run', revision: 1, owner: { kind: 'profile' }, status: 'completed', stage: 'finalizing', outcome: 'target-met', spec: toJson(spec), data: toJson({ attemptId: 'att', attempts: 1, checkpoint: {}, counts: {}, resultIds: [], requestIds: [], warnings: [], budget: { vision: 0, search: 0, downloadBytes: 0, deadlineAt: Date.now() + 60_000 } }) }))
        const view = { id: String(input.operationId), sessionId, status: 'accepted', runStatus: 'completed', runIds: [searchRunId], qualified: 1 }
        searchViews.set(sessionId, view)
        return view
      },
      forSession: (sessionId: string) => searchViews.get(sessionId),
      list: () => [],
    } as never,
    directCrop: {} as never,
    recipe: (seed, visionModel) => {
      const effectiveConfig = visionModel
        ? resolveCurrentConfig({ ...f.service.config, vision: { ...f.service.config.vision, provider: visionModel.provider, model: visionModel.model, vendorVersion: null, reasoningEffort: visionModel.reasoningEffort ?? null, useModelDefaults: f.service.config.vision.backend === 'native' ? true : f.service.config.vision.useModelDefaults, supportsMultipleImages: true, supportsJson: true, supportsStreaming: true } })
        : f.service.config
      return recipeSchema.parse({
        schemaVersion: 1, profileId: f.profileId, id: `rec-${contentDigest({ config: effectiveConfig, operationId: seed }).slice(10, 42)}`,
        createdAt: new Date().toISOString(), kind: 'recipe', visionRevision: reviewerRevision(effectiveConfig),
        model: effectiveConfig.vision.model, vendorVersion: effectiveConfig.vision.vendorVersion, promptVersion: 'visual-curator-v1', outputSchemaVersion: '1',
        preprocessingVersion: f.files.processorVersion, referenceStrategy: { maxImages: effectiveConfig.limits.maxReferenceImages, maxBytes: effectiveConfig.limits.maxReferenceBytes },
        preferenceScale: { min: 0, max: 1, weights: { color: 1 / 7, lighting: 1 / 7, texture: 1 / 7, subject: 1 / 7, composition: 1 / 7, density: 1 / 7, depth: 1 / 7 } },
        unknownPolicy: 'needs-review', tieBreak: 'stable-id',
      })
    },
    startAnalysis: async ({ visionModel, ...rest }, actor, signal) => z.object({ runId: z.string() }).parse(await f.service.action({ operation: 'reference-analyze', args: { ...rest, ...(visionModel ? { visionModel: toJson(visionModel) } : {}), buildDataset: true, analysisMode: 'pending', analysisScope: 'all' } }, actor, signal)),
  })

  // Legacy payloads default to skip-processed.
  const cfgDefault = scheduledPipelineSchema.parse({ ...savedPipeline, targetCountPerImage: 1, maxImagesPerRun: 1, directCrop: false })
  assert.equal(cfgDefault.dedupePolicy, 'skip-processed')
  assert.equal(readScheduledPipeline(scheduledPipelinePrompt(cfgDefault)).dedupePolicy, 'skip-processed')

  // First run executes the S image.
  await pipelines.startScheduled(scheduledPipelineRequest('sched-dedupe-1', reminder('sched-dedupe-1', scheduledPipelinePrompt(cfgDefault), 'f1111111-1111-4111-8111-111111111111'), 'sess-dedupe-1'))
  await pipelines.drain()
  assert.equal(searchCount, 1)

  // Second run with skip-processed skips the already-satisfied image.
  await pipelines.startScheduled(scheduledPipelineRequest('sched-dedupe-2', reminder('sched-dedupe-2', scheduledPipelinePrompt(cfgDefault), 'f2222222-2222-4222-8222-222222222222'), 'sess-dedupe-2'))
  await pipelines.drain()
  const skippedView = pipelines.progress('sched-dedupe-2').entries[0]!
  assert.equal(skippedView.skippedExisting, 1)
  assert.equal(skippedView.items.length, 0)
  assert.equal(searchCount, 1)

  // Third run with allow-repeat re-runs the S image despite prior history.
  const cfgRepeat = scheduledPipelineSchema.parse({ ...savedPipeline, targetCountPerImage: 1, maxImagesPerRun: 1, directCrop: false, dedupePolicy: 'allow-repeat' })
  assert.equal(readScheduledPipeline(scheduledPipelinePrompt(cfgRepeat)).dedupePolicy, 'allow-repeat')
  await pipelines.startScheduled(scheduledPipelineRequest('sched-dedupe-3', reminder('sched-dedupe-3', scheduledPipelinePrompt(cfgRepeat), 'f3333333-3333-4333-8333-333333333333'), 'sess-dedupe-3'))
  await pipelines.drain()
  const repeatView = pipelines.progress('sched-dedupe-3').entries[0]!
  assert.equal(repeatView.skippedExisting, 0)
  assert.equal(repeatView.items.length, 1)
  assert.equal(repeatView.items[0]?.stage, 'awaiting-upload')
  assert.equal(searchCount, 2)
})
