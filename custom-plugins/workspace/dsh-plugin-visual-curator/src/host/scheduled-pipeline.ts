/** Durable end-to-end orchestrator: pull S/A server references -> one dataset per image -> search -> direct crop -> upload hook (placeholder). */
import { createHash, randomUUID } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import { z } from 'zod'
import type { CuratorDomain } from '../domain/curator.ts'
import { ModelProfiles } from '../domain/model-profile.ts'
import { removedDatasetIds } from '../domain/dataset-removal.ts'
import { contentDigest } from '../domain/repository.ts'
import { CuratorError, curatorFailureSchema } from '../shared/errors.ts'
import { MediaError } from '../media/errors.ts'
import type { DomainActor, Json, RunRecord } from '../shared/model.ts'
import { groupServerReferences, type ServerReferenceKey } from '../shared/server-references.ts'
import {
  scheduledPipelineItemSchema, scheduledPipelineLaunchSchema, scheduledPipelineViewSchema,
  type ScheduledPipeline, type ScheduledPipelineItem, type ScheduledPipelineLaunch, type ScheduledPipelineTokenUsage, type ScheduledPipelineView,
} from '../shared/scheduled-pipeline.ts'
import type { SearchLaunchView } from '../shared/search-launch.ts'
import { wallpaperProgress, wallpaperWorkImage } from '../shared/wallpaper.ts'
import { wallpaperBatchAgentBindingSchema } from './native-wallpaper-batch-agent.ts'
import type { DirectCropTasks } from './direct-crop.ts'
import { readDatasetDirectory } from './datasets.ts'
import { planReferenceAnalysis } from './reference-state.ts'
import { runFailure, safeFailure, specOf, toJson, type RunEngine } from './runtime.ts'
import type { SearchLaunches } from './search-launch.ts'
import type { ServerReferences } from './server-references.ts'
import { wallpaperRunState, wallpaperSearchRunId } from './wallpaper-state.ts'

const pipelineRecordSchema = scheduledPipelineViewSchema.extend({
  deliveryMessageId: z.string().uuid(),
  requestDigest: z.string(),
  snapshotId: z.string().optional(),
  stopRequested: z.boolean().optional(),
  pauseRequested: z.boolean().optional(),
})
type PipelineRecord = z.infer<typeof pipelineRecordSchema>

/** @param domain Curator domain for style lookup. @param searchRun Completed search run handed to direct cropping. @returns S/A style title when applicable, otherwise the truncated task brief. */
export function automaticDirectCropName(domain: CuratorDomain, searchRun: RunRecord): string {
  const spec = specOf(searchRun)
  const release = spec.fixed.release
  const styleId = release && typeof release === 'object' && !Array.isArray(release) && typeof release.styleId === 'string' ? release.styleId : undefined
  const styleName = styleId ? domain.repository.get('style', styleId)?.name.trim() : undefined
  if (styleName && /^\[(?:S|A)\]\s/.test(styleName)) return styleName.slice(0, 160)
  return String(spec.input.taskBrief).slice(0, 160)
}

function savedFailureError(failure: z.infer<typeof curatorFailureSchema>) {
  return Object.assign(new MediaError(failure.code, failure.stage, failure.retryable, failure.safeMessage, failure.suggestedAction), failure)
}

function mergeTokenUsage(
  persisted: ScheduledPipelineTokenUsage | undefined,
  live: ScheduledPipelineTokenUsage | undefined,
): ScheduledPipelineTokenUsage | undefined {
  if (!live) return persisted
  if (!persisted || live.calls >= persisted.calls) return live
  return persisted
}

const processedItemSchema = z.strictObject({
  version: z.literal(1),
  key: z.string().min(1),
  itemId: z.string().min(1),
  grade: z.enum(['S', 'A']),
  styleId: z.string().min(1),
  datasetId: z.string().optional(),
  modelProfileId: z.string().optional(),
  lastPipelineId: z.string().uuid(),
  completedAt: z.string().optional(),
  needsReanalysis: z.boolean().optional(),
})

function deterministicUuid(seed: string): string {
  const digest = createHash('sha256').update(seed).digest('hex')
  return `${digest.slice(0, 8)}-${digest.slice(8, 12)}-8${digest.slice(13, 16)}-a${digest.slice(17, 20)}-${digest.slice(20, 32)}`
}

async function sleep(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) throw signal.reason ?? new Error('aborted')
  await new Promise<void>((resolve, reject) => {
    const onAbort = () => { clearTimeout(timer); reject(signal.reason ?? new Error('aborted')) }
    const timer = setTimeout(() => { signal.removeEventListener('abort', onAbort); resolve() }, ms)
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

export type PipelineVisionModelOverride = NonNullable<SearchLaunchView['input']['visionModel']>

export interface ScheduledPipelineDependencies {
  domain: CuratorDomain
  engine: RunEngine
  serverReferences: ServerReferences
  launches: SearchLaunches
  directCrop: DirectCropTasks
  /** Resume saved unfinished images without replacing accepted results. */
  continueCrop?(runId: string, actor: DomainActor, signal: AbortSignal): Promise<{ runId: string }>
  signal: AbortSignal
  pollIntervalMs(): number
  idlePollIntervalMs?(): number
  /** Resolve the profile image route once when a legacy template starts a new pipeline. */
  defaultImageRoute?(): ScheduledPipeline['imageRoute']
  /** Bounded per-pipeline image concurrency; defaults to 1 when omitted in minimal fixtures. */
  maxConcurrency?(): number
  /** Retry policy for transient server-reference catalog pulling errors. */
  pullRetryPolicy?(): { attempts: number; delayMs: number }
  /** Resolve a lightweight reasoning effort ('low') for analysis/search orchestration when supported by the selected model. */
  resolveOrchestrationEffort?(route: { provider: string; model: string }, signal: AbortSignal): Promise<'low' | 'medium' | undefined>
  recipe(seed?: unknown, visionModel?: PipelineVisionModelOverride): import('../shared/model.ts').EvaluationRecipe
  startAnalysis(args: { styleId: string; operationId: string; workspaceId: string; planDigest: string; visionModel?: PipelineVisionModelOverride; sharedAnalysisBinding?: Json }, actor: DomainActor, signal: AbortSignal): Promise<{ runId: string }>
  /** Prepare one shared coordinator session for all single-image analysis subagents in a pipeline batch. */
  prepareSharedAnalysisCoordinator?(visionModel: PipelineVisionModelOverride | undefined, workspaceId: string, title: string, signal: AbortSignal): Promise<Json | undefined>
  /** Release the shared analysis coordinator once the batch's analysis stage finishes. */
  releaseSharedAnalysisCoordinator?(binding: Json, signal: AbortSignal): Promise<void>
  /** Cancel a direct-crop / wallpaper batch Run together with its native batch agent sessions. */
  stopDirectCrop?(run: RunRecord, actor: DomainActor): Promise<void>
  /** Pause an active direct-crop / wallpaper batch Run from its durable checkpoint. */
  pauseDirectCrop?(run: RunRecord, actor: DomainActor): Promise<void>
  /** Resume a paused or interrupted direct-crop Run in-place from its checkpoint. */
  resumeDirectCrop?(runId: string, actor: DomainActor, signal: AbortSignal): Promise<void>
  /** Resume a paused or interrupted analysis Run from its checkpoint. */
  resumeAnalysis?(runId: string, actor: DomainActor, signal: AbortSignal): Promise<void>
  /** Aggregate child-session token usage across execution sessions for pipeline telemetry. */
  tokenUsageForSessions?(sessionIds: readonly string[]): ScheduledPipelineTokenUsage | undefined
  /** Future upload integration seam; omitted while uploadPolicy === 'disabled'. */
  uploadCropResult?(input: { pipelineId: string; item: ScheduledPipelineItem; cropRunId: string }, signal: AbortSignal): Promise<'uploaded' | 'failed'>
  /** Optional hook invoked after a pipeline step or run settles, e.g. to trigger incremental orphan pruning. */
  onWorkSettled?(): void
}

const terminalRunStatuses = new Set(['completed', 'failed', 'cancelled'])
const isRetryableError = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && 'retryable' in error && error.retryable === true

interface AsyncWorkQueue<T> {
  push(value: T): void
  finish(): void
  next(signal?: AbortSignal): Promise<T | undefined>
}

function createAsyncQueue<T>(): AsyncWorkQueue<T> {
  const buffered: T[] = []
  const waiters: Array<(value: T | undefined) => void> = []
  let closed = false
  return {
    push(value) {
      if (closed) return
      const waiter = waiters.shift()
      if (waiter) waiter(value)
      else buffered.push(value)
    },
    finish() {
      if (closed) return
      closed = true
      while (waiters.length) waiters.shift()!(undefined)
    },
    next(signal) {
      if (buffered.length) return Promise.resolve(buffered.shift()!)
      if (closed) return Promise.resolve(undefined)
      return new Promise<T | undefined>(resolve => {
        const onAbort = () => {
          const idx = waiters.indexOf(onValue)
          if (idx >= 0) waiters.splice(idx, 1)
          resolve(undefined)
        }
        const onValue = (value: T | undefined) => {
          signal?.removeEventListener('abort', onAbort)
          resolve(value)
        }
        waiters.push(onValue)
        signal?.addEventListener('abort', onAbort, { once: true })
      })
    },
  }
}

/** Orchestrates S/A server-reference pulling, per-image dataset creation, search and direct-crop handoff. */
export class ScheduledPipelines {
  private readonly running = new Map<string, Promise<void>>()
  private readonly controllers = new Map<string, AbortController>()
  private readonly starting = new Map<string, Promise<ScheduledPipelineView>>()
  private readonly stopping = new Set<string>()
  private readonly stopWork = new Map<string, Promise<ScheduledPipelineView>>()
  private readonly pausing = new Set<string>()
  private readonly pauseWork = new Map<string, Promise<ScheduledPipelineView>>()
  private readonly writes = new Map<string, Promise<void>>()
  private readonly snapshotRefreshes = new Map<string, Promise<string>>()
  private readonly activeQueues = new Map<string, (itemKey: string) => Promise<boolean>>()
  private readonly liveRecords = new Map<string, PipelineRecord>()
  private readonly itemControllers = new Map<string, AbortController>()
  private readonly pausedItemReasons = new Set<string>()
  private readonly liveDownloadProgress = new Map<string, { phase: 'locating' | 'downloading' | 'saving' | 'done'; receivedBytes: number; totalBytes?: number }>()

  constructor(private readonly deps: ScheduledPipelineDependencies) {}

  private itemKeyId(pipelineId: string, itemKey: string): string {
    return `${pipelineId}:${itemKey}`
  }

  private itemSignal(pipelineId: string, itemKey: string, pipelineSignal: AbortSignal): AbortSignal {
    const key = this.itemKeyId(pipelineId, itemKey)
    let controller = this.itemControllers.get(key)
    if (!controller || controller.signal.aborted) {
      controller = new AbortController()
      this.itemControllers.set(key, controller)
    }
    return AbortSignal.any([pipelineSignal, controller.signal])
  }

  private appendTimeline(item: ScheduledPipelineItem, stage: string, action: string, detail?: string): void {
    const timeline = (item.timeline ??= [])
    const prev = timeline.at(-1)
    if (prev && prev.stage === stage && prev.action === action && prev.detail === detail) return
    timeline.push({ at: new Date().toISOString(), stage, action, ...(detail ? { detail } : {}) })
    if (timeline.length > 60) timeline.splice(0, timeline.length - 60)
  }

  /** Whether admission or an executing pipeline can still read or write image files. */
  get active(): boolean { return this.starting.size > 0 || this.running.size > 0 }

  private humanActor(): DomainActor {
    return { kind: 'human', id: 'profile-owner', profileId: this.deps.domain.profileId }
  }

  private activeStyle(styleId: string | undefined) {
    if (!styleId) return undefined
    const style = this.deps.domain.repository.get('style', styleId)
    return style && !style.archived ? style : undefined
  }

  private read(id: string): PipelineRecord {
    const state = this.deps.domain.repository.manifestState(`scheduled-pipeline:${id}`)?.state
    if (!state) throw new CuratorError('reference-unavailable', 'scheduled-pipeline', 'The saved S/A pipeline run is unavailable.')
    return pipelineRecordSchema.parse(state)
  }

  private all(): PipelineRecord[] {
    return this.deps.domain.repository.manifestStates('scheduled-pipeline:')
      .map(manifest => pipelineRecordSchema.parse(manifest.state))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))
  }

  private cropSnapshot(cropRunId: string): { cropTotalCount: number; cropPassedCount: number; cropSessionId?: string } {
    const run = this.deps.domain.repository.get('run', cropRunId)
    if (!run) return { cropTotalCount: 0, cropPassedCount: 0 }
    const state = wallpaperRunState(this.deps.domain, run)
    const spec = specOf(run)
    const progress = wallpaperProgress(state, wallpaperWorkImage(spec.input), run.status)
    const cropSessionId = spec.fixed.wallpaperBatchAgent
      ? wallpaperBatchAgentBindingSchema.parse(spec.fixed.wallpaperBatchAgent).sessionId
      : undefined
    return {
      cropTotalCount: state.items.length,
      cropPassedCount: progress.passed ?? 0,
      ...(cropSessionId ? { cropSessionId } : {}),
    }
  }

  private resetItemForRetry(record: PipelineRecord, item: ScheduledPipelineItem): void {
    item.stage = 'queued'
    delete item.error
    delete item.partialSummary
    if (item.qualifiedCount < record.config.targetCountPerImage && item.searchRunId) {
      const priorRun = this.deps.domain.repository.get('run', item.searchRunId)
      if (priorRun && terminalRunStatuses.has(priorRun.status) && priorRun.status !== 'failed' && priorRun.outcome !== 'partial-failure') {
        item.searchLaunchId = randomUUID()
        delete item.searchSessionId
        delete item.searchRunId
        delete item.cropRunId
        delete item.cropSessionId
        item.qualifiedCount = 0
        item.cropPassedCount = 0
        item.cropTotalCount = 0
      }
    }
  }

  private toView(record: PipelineRecord): ScheduledPipelineView {
    const { deliveryMessageId: _delivery, requestDigest: _digest, snapshotId: _snapshot, stopRequested: _stop, pauseRequested: _pause, ...view } = record
    const items = view.items.map(item => {
      const liveDownload = item.stage === 'importing' ? this.liveDownloadProgress.get(this.itemKeyId(record.id, item.key)) : undefined
      const baseItem = liveDownload ? { ...item, downloadProgress: liveDownload } : item.stage === 'importing' ? item : (({ downloadProgress: _dp, ...rest }) => rest)(item)
      if (view.status === 'running' && baseItem.stage === 'searching' && baseItem.searchSessionId) {
        const liveSearch = this.deps.launches.forSession(baseItem.searchSessionId)
        if (liveSearch) {
          const liveRunId = liveSearch.runIds.at(-1)
          return { ...baseItem, qualifiedCount: liveSearch.qualified, ...(liveRunId ? { searchRunId: liveRunId } : {}) }
        }
      }
      if (view.status === 'running' && baseItem.stage === 'cropping' && baseItem.cropRunId) {
        return { ...baseItem, ...this.cropSnapshot(baseItem.cropRunId) }
      }
      if (baseItem.stage === 'failed' && baseItem.analysisRunId) {
        const error = curatorFailureSchema.safeParse(baseItem.error)
        const run = error.success && error.data.stage === 'scheduled-pipeline-analyze' ? this.deps.domain.repository.get('run', baseItem.analysisRunId) : undefined
        const failure = run ? runFailure(run) : undefined
        if (failure) return { ...baseItem, error: toJson(failure) }
      }
      if (baseItem.stage !== 'completed' || this.itemComplete(record.config, baseItem)) return baseItem
      if (this.processingComplete(record.config, baseItem)) {
        const partialSummary = this.isPartialCompletion(record.config, baseItem)
          ? baseItem.partialSummary ?? { qualifiedCount: baseItem.qualifiedCount, targetCount: record.config.targetCountPerImage, cropPassedCount: baseItem.cropPassedCount, cropTotalCount: baseItem.cropTotalCount }
          : undefined
        return { ...baseItem, stage: 'awaiting-upload' as const, ...(partialSummary ? { partialSummary } : {}) }
      }
      return { ...baseItem, stage: 'failed' as const, error: { code: 'constraint-conflict', stage: 'scheduled-pipeline-crop', retryable: true, safeMessage: `Saved results are incomplete (${baseItem.cropPassedCount}/${baseItem.cropTotalCount}). Resume the unfinished images.` } }
    }).map(item => {
      const itemSessions = [item.searchSessionId, item.cropSessionId].filter((value): value is string => typeof value === 'string' && value.length > 0)
      const itemUsage = itemSessions.length ? this.deps.tokenUsageForSessions?.(itemSessions) : undefined
      const tokenUsage = mergeTokenUsage(item.tokenUsage, itemUsage)
      return tokenUsage ? { ...item, tokenUsage } : item
    })
    const sessionIds = [...new Set(items.flatMap(item => [item.searchSessionId, item.cropSessionId].filter((value): value is string => typeof value === 'string' && value.length > 0)))]
    const tokenUsage = mergeTokenUsage(view.tokenUsage, sessionIds.length ? this.deps.tokenUsageForSessions?.(sessionIds) : undefined)
    const status = view.status !== 'completed' ? view.status : items.some(item => item.stage === 'failed') ? 'failed' : items.some(item => item.stage === 'paused') ? 'paused' : items.some(item => item.stage === 'awaiting-upload') ? 'awaiting-upload' : 'completed'
    return scheduledPipelineViewSchema.parse({ ...view, items, status, ...(tokenUsage ? { tokenUsage } : {}), ...(view.status === 'completed' ? { stage: status } : {}) })
  }

  private itemComplete(config: ScheduledPipeline, item: ScheduledPipelineItem): boolean {
    return item.uploadStatus === 'uploaded' && this.processingComplete(config, item)
  }

  private itemSatisfiedForSchedule(config: ScheduledPipeline, item: ScheduledPipelineItem): boolean {
    return this.itemComplete(config, item) || (config.uploadPolicy === 'disabled' && this.processingComplete(config, item))
  }

  private isPartialCompletion(config: ScheduledPipeline, item: ScheduledPipelineItem): boolean {
    return item.qualifiedCount < config.targetCountPerImage
      || (config.directCrop && (item.cropTotalCount < config.targetCountPerImage || item.cropPassedCount < item.cropTotalCount))
  }

  private processingComplete(config: ScheduledPipeline, item: ScheduledPipelineItem): boolean {
    if (config.allowPartialDirectCrop) {
      if (item.qualifiedCount <= 0) return false
      if (!config.directCrop) return true
      if (!item.cropRunId) return false
      const run = this.deps.domain.require('run', item.cropRunId)
      const state = wallpaperRunState(this.deps.domain, run)
      return run.status === 'completed' && state.items.length > 0 && state.items.some(image => image.status === 'passed')
    }
    if (item.qualifiedCount < config.targetCountPerImage) return false
    if (!config.directCrop) return true
    if (!item.cropRunId) return false
    const run = this.deps.domain.require('run', item.cropRunId)
    const state = wallpaperRunState(this.deps.domain, run)
    return run.status === 'completed' && run.outcome === 'target-met' && state.items.length >= config.targetCountPerImage && state.items.every(image => image.status === 'passed')
  }

  private save(record: PipelineRecord, options?: { allowResume?: boolean }): Promise<void> {
    const id = record.id, aggregateId = `scheduled-pipeline:${id}`
    const write = async () => {
      const saved = this.deps.domain.repository.manifestState(aggregateId)
      const current = saved ? pipelineRecordSchema.parse(saved.state) : undefined
      // Never let an in-flight execute() snapshot revert an accepted stop or pause back to running.
      if ((!options?.allowResume && current?.stopRequested) || this.stopping.has(id)) {
        record.stopRequested = true
        record.pauseRequested = false
        if (record.status === 'running' || record.status === 'paused') {
          record.status = 'stopped'
          record.stage = 'stopped'
        }
      } else if ((!options?.allowResume && current?.pauseRequested) || this.pausing.has(id)) {
        record.pauseRequested = true
        if (record.status === 'running') {
          record.status = 'paused'
          record.stage = 'paused'
        }
      }
      if (!options?.allowResume) {
        for (const item of record.items) {
          if (this.pausedItemReasons.has(this.itemKeyId(id, item.key)) && item.stage !== 'paused' && item.stage !== 'completed' && item.stage !== 'failed' && item.stage !== 'skipped') {
            item.pausedFromStage ??= ['queued', 'importing', 'analyzing', 'searching', 'cropping'].includes(item.stage)
              ? item.stage as NonNullable<ScheduledPipelineItem['pausedFromStage']>
              : undefined
            item.stage = 'paused'
          }
        }
      }
      for (const item of record.items) {
        const itemSessions = [item.searchSessionId, item.cropSessionId].filter((value): value is string => typeof value === 'string' && value.length > 0)
        const priorItemUsage = item.tokenUsage ?? current?.items.find(row => row.key === item.key)?.tokenUsage
        const mergedItemUsage = mergeTokenUsage(priorItemUsage, itemSessions.length ? this.deps.tokenUsageForSessions?.(itemSessions) : undefined)
        if (mergedItemUsage) item.tokenUsage = mergedItemUsage
      }
      const allSessionIds = [...new Set(record.items.flatMap(item => [item.searchSessionId, item.cropSessionId].filter((value): value is string => typeof value === 'string' && value.length > 0)))]
      const mergedPipelineUsage = mergeTokenUsage(record.tokenUsage ?? current?.tokenUsage, allSessionIds.length ? this.deps.tokenUsageForSessions?.(allSessionIds) : undefined)
      if (mergedPipelineUsage) record.tokenUsage = mergedPipelineUsage
      const revision = saved?.revision ?? 0
      record.updatedAt = new Date().toISOString()
      await this.deps.domain.repository.commit({
        aggregateId,
        expectedRevision: revision,
        operationId: `${aggregateId}:${revision + 1}`,
        request: toJson(record),
        records: [],
        state: toJson(record),
        pruneReceipts: true,
      })
    }
    const pending = this.writes.get(id) ?? Promise.resolve()
    const work = pending.then(write, write).finally(() => { if (this.writes.get(id) === work) this.writes.delete(id) })
    this.writes.set(id, work)
    return work
  }

  private readProcessed(key: string) {
    const raw = this.deps.domain.repository.manifestState(`scheduled-pipeline-item:${key}`)?.state
    return raw ? processedItemSchema.parse(raw) : undefined
  }

  private async saveProcessed(entry: z.infer<typeof processedItemSchema>): Promise<void> {
    const aggregateId = `scheduled-pipeline-item:${entry.key}`
    const saved = this.deps.domain.repository.manifestState(aggregateId)
    const revision = saved?.revision ?? 0
    await this.deps.domain.repository.commit({
      aggregateId,
      expectedRevision: revision,
      operationId: `${aggregateId}:${revision + 1}`,
      request: toJson(entry),
      records: [],
      state: toJson(entry),
      pruneReceipts: true,
    })
  }

  /** @param raw Validated Schedule pipeline delivery. @returns Active overlapping run or newly accepted durable pipeline. */
  async startScheduled(raw: unknown): Promise<ScheduledPipelineView> {
    const input: ScheduledPipelineLaunch = scheduledPipelineLaunchSchema.parse(raw)
    const scheduleId = input.automation.scheduleId
    const pending = this.starting.get(scheduleId)
    if (pending) return pending
    const work = (async () => {
      const prior = this.deps.domain.repository.manifest(`scheduled-pipeline:${input.operationId}`)
      if (prior) {
        const saved = pipelineRecordSchema.parse(prior.state)
        if (saved.requestDigest !== contentDigest(input)) throw new CuratorError('operation-conflict', 'scheduled-pipeline', 'This pipeline identity already belongs to another delivery.')
        if (saved.status === 'running' && !saved.stopRequested) this.schedule(saved.id)
        return this.toView(saved)
      }
      const active = this.all().find(entry => entry.scheduleId === scheduleId && entry.status === 'running' && !entry.stopRequested)
      if (active) {
        this.schedule(active.id)
        return this.toView(active)
      }
      const now = new Date().toISOString()
      const imageRoute = input.pipeline.directCrop ? input.pipeline.imageRoute ?? this.deps.defaultImageRoute?.() : undefined
      const record: PipelineRecord = {
        version: 1,
        id: input.operationId,
        scheduleId,
        coordinatorSessionId: input.automation.coordinatorSessionId,
        deliveryMessageId: input.automation.deliveryMessageId,
        requestDigest: contentDigest(input),
        config: { ...input.pipeline, ...(imageRoute ? { imageRoute } : {}) },
        status: 'running',
        stage: 'pulling',
        totalMatched: 0,
        skippedExisting: 0,
        items: [],
        createdAt: now,
        updatedAt: now,
      }
      await this.save(record)
      this.schedule(record.id)
      return this.toView(record)
    })().finally(() => this.starting.delete(scheduleId))
    this.starting.set(scheduleId, work)
    return work
  }

  /** @param scheduleId Optional filter for one native Schedule task. @returns Latest run per schedule plus poll interval. */
  progress(scheduleId?: string) {
    return this.deps.domain.repository.readSnapshot(() => {
      const projected = this.deps.domain.repository.projectManifestStates('scheduled-pipeline:', entry => {
        const state = entry.state as Record<string, unknown>
        return typeof state.id === 'string' && typeof state.scheduleId === 'string' && typeof state.createdAt === 'string'
          ? { id: state.id, scheduleId: state.scheduleId, createdAt: state.createdAt }
          : undefined
      })
        .filter((item): item is { id: string; scheduleId: string; createdAt: string } => item !== undefined && (!scheduleId || item.scheduleId === scheduleId))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))
      const seen = new Set<string>()
      const entries: ScheduledPipelineView[] = []
      for (const item of projected) {
        if (seen.has(item.scheduleId)) continue
        seen.add(item.scheduleId)
        entries.push(this.toView(this.read(item.id)))
      }
      return { pollIntervalMs: this.deps.pollIntervalMs(), ...(this.deps.idlePollIntervalMs ? { idlePollIntervalMs: this.deps.idlePollIntervalMs() } : {}), entries }
    })
  }

  /** @param sessionId Coordinator Session whose user requested cancellation. @returns After every matching running or paused pipeline and its active child tasks settle as stopped. */
  async stopForSession(sessionId: string): Promise<void> {
    if (this.starting.size) await Promise.allSettled([...this.starting.values()])
    const matching = this.all().filter(entry => entry.coordinatorSessionId === sessionId && (entry.status === 'running' || entry.status === 'paused'))
    if (!matching.length) return
    const results = await Promise.allSettled(matching.map(entry => this.stop(entry.id)))
    const failed = results.find((item): item is PromiseRejectedResult => item.status === 'rejected')
    if (failed) throw failed.reason
  }

  /**
   * Immediately pauses an entire pipeline or a single card, cascading pause signals to active child runs while preserving checkpoints.
   * @param id Pipeline run identity.
   * @param itemKey Optional item key to pause only one card without affecting sibling cards.
   * @returns Updated pipeline view.
   */
  async pause(id: string, itemKey?: string): Promise<ScheduledPipelineView> {
    if (this.stopping.has(id) || this.stopWork.has(id)) {
      await this.stopWork.get(id)
      return this.toView(this.read(id))
    }
    if (!itemKey) {
      const existing = this.pauseWork.get(id)
      if (existing) return existing
      const work = this.pausePipelineNow(id).finally(() => {
        this.pauseWork.delete(id)
        this.pausing.delete(id)
      })
      this.pauseWork.set(id, work)
      return work
    }
    const record = this.liveRecords.get(id) ?? this.read(id)
    const target = record.items.find(item => item.key === itemKey)
    if (!target) throw new CuratorError('invalid-input', 'scheduled-pipeline', 'The selected S/A image could not be found in this pipeline.')
    const activeStages = new Set(['queued', 'importing', 'analyzing', 'searching', 'cropping'])
    if (!activeStages.has(target.stage)) return this.toView(record)
    const keyId = this.itemKeyId(id, itemKey)
    this.pausedItemReasons.add(keyId)
    this.liveDownloadProgress.delete(keyId)
    target.pausedFromStage = target.stage as NonNullable<ScheduledPipelineItem['pausedFromStage']>
    target.stage = 'paused'
    delete target.downloadProgress
    this.appendTimeline(target, 'paused', 'paused')
    const anySiblingActive = record.items.some(item => item.key !== itemKey && activeStages.has(item.stage))
    if (!anySiblingActive && record.status === 'running') {
      record.pauseRequested = true
      record.status = 'paused'
      record.stage = 'paused'
    }
    await this.save(record)
    this.itemControllers.get(keyId)?.abort(new CuratorError('cancelled', 'scheduled-pipeline', 'The S/A card was paused by the owner.'))
    await this.pauseChildren(record, itemKey)
    return this.toView(this.read(id))
  }

  /**
   * Resumes a paused pipeline or a paused single card from its persisted checkpoint.
   * @param id Pipeline run identity.
   * @param itemKey Optional item key to resume only one paused card.
   * @returns Pipeline snapshot after scheduling continuation.
   */
  async resume(id: string, itemKey?: string): Promise<ScheduledPipelineView> {
    if (this.stopping.has(id) || this.stopWork.has(id)) await this.stopWork.get(id)
    if (this.pausing.has(id) || this.pauseWork.has(id)) await this.pauseWork.get(id)
    if (itemKey) {
      const record = this.liveRecords.get(id) ?? this.read(id)
      const target = record.items.find(item => item.key === itemKey)
      if (!target) throw new CuratorError('invalid-input', 'scheduled-pipeline', 'The selected S/A image could not be found in this pipeline.')
      if (target.stage !== 'paused') return this.toView(record)
      const keyId = this.itemKeyId(id, itemKey)
      this.pausedItemReasons.delete(keyId)
      target.stage = 'queued'
      delete target.pausedFromStage
      delete target.error
      this.appendTimeline(target, 'queued', 'resumed')
      const liveEnqueue = this.activeQueues.get(id)
      if (liveEnqueue && record.status === 'running' && !record.stopRequested && !record.pauseRequested) {
        await liveEnqueue(itemKey)
        return this.toView(this.read(id))
      }
      if (this.running.has(id)) await this.running.get(id)
      const fresh = this.liveRecords.get(id) ?? this.read(id)
      const freshTarget = fresh.items.find(item => item.key === itemKey)
      if (freshTarget && freshTarget.stage === 'paused') {
        freshTarget.stage = 'queued'
        delete freshTarget.pausedFromStage
        delete freshTarget.error
        this.appendTimeline(freshTarget, 'queued', 'resumed')
      }
      fresh.pauseRequested = false
      fresh.stopRequested = false
      delete fresh.error
      fresh.status = 'running'
      fresh.stage = 'processing'
      await this.save(fresh, { allowResume: true })
      this.schedule(fresh.id)
      return this.toView(this.read(id))
    }
    if (this.running.has(id)) await this.running.get(id)
    const record = this.read(id)
    const hasPaused = record.items.some(item => item.stage === 'paused')
    if (record.status !== 'paused' && !hasPaused) {
      if (record.status === 'running' && !record.stopRequested) {
        this.schedule(record.id)
        return this.toView(record)
      }
      throw new CuratorError('constraint-conflict', 'scheduled-pipeline', 'Only a paused S/A pipeline can be resumed.')
    }
    record.pauseRequested = false
    record.stopRequested = false
    delete record.error
    record.status = 'running'
    record.stage = record.items.length ? 'processing' : 'pulling'
    for (const item of record.items) {
      if (item.stage === 'paused') {
        this.pausedItemReasons.delete(this.itemKeyId(id, item.key))
        item.stage = 'queued'
        delete item.pausedFromStage
        delete item.error
        this.appendTimeline(item, 'queued', 'resumed')
      }
    }
    await this.save(record, { allowResume: true })
    this.schedule(record.id)
    return this.toView(this.read(id))
  }

  /**
   * Resumes a failed or stopped pipeline run (or a single failed item) from its persisted checkpoint.
   * @param id Pipeline run identity.
   * @param itemKey Optional item key to retry one failed S/A image without restarting sibling items.
   * @param failedOnly Leave accepted and awaiting-upload items untouched; false retains ordinary unfinished-item retry.
   * @returns Pipeline snapshot after scheduling continuation, or unchanged when no failed items remain.
   */
  async retry(id: string, itemKey?: string, failedOnly = false): Promise<ScheduledPipelineView> {
    if (this.stopping.has(id) || this.stopWork.has(id)) await this.stopWork.get(id)
    if (itemKey) {
      if (this.running.has(id) && !this.activeQueues.has(id)) await this.running.get(id)
      const record = this.read(id)
      const target = record.items.find(item => item.key === itemKey)
      if (!target) {
        throw new CuratorError('invalid-input', 'scheduled-pipeline', 'The selected S/A image could not be found in this pipeline.')
      }
      if (target.stage === 'completed' && !this.itemComplete(record.config, target)) target.stage = this.processingComplete(record.config, target) ? 'awaiting-upload' : 'failed'
      if (failedOnly && target.stage !== 'failed') return this.toView(record)
      if (target.stage !== 'failed' && target.stage !== 'awaiting-upload') return this.toView(record)
      const liveEnqueue = this.activeQueues.get(id)
      if (liveEnqueue && record.status === 'running' && !record.stopRequested) {
        await liveEnqueue(itemKey)
        return this.toView(this.read(id))
      }
      if (this.running.has(id)) await this.running.get(id)
      record.stopRequested = false
      delete record.error
      record.status = 'running'
      record.stage = 'processing'
      this.resetItemForRetry(record, target)
      await this.save(record, { allowResume: true })
      this.schedule(record.id)
      return this.toView(this.read(id))
    }
    const record = this.read(id)
    if (record.status === 'running' && !record.stopRequested) {
      this.schedule(record.id)
      return this.toView(record)
    }
    for (const item of record.items) {
      if (item.stage === 'completed' && !this.itemComplete(record.config, item)) item.stage = this.processingComplete(record.config, item) ? 'awaiting-upload' : 'failed'
    }
    const hasFailedItems = record.items.some(item => item.stage === 'failed')
    if (failedOnly && !hasFailedItems) return this.toView(record)
    if (record.status !== 'failed' && record.status !== 'stopped' && record.status !== 'awaiting-upload' && !hasFailedItems) {
      throw new CuratorError('constraint-conflict', 'scheduled-pipeline', 'Only a failed or stopped S/A pipeline can be retried.')
    }
    record.stopRequested = false
    delete record.error
    record.status = 'running'
    record.stage = record.items.length ? 'processing' : 'pulling'
    for (const item of record.items) {
      if (item.stage === 'failed' || !failedOnly && item.stage === 'awaiting-upload') {
        const prior = this.readProcessed(item.key)
        if (prior?.completedAt && prior.lastPipelineId === record.id) {
          const { completedAt: _completedAt, ...unfinished } = prior
          await this.saveProcessed(unfinished)
        }
        this.resetItemForRetry(record, item)
      }
    }
    await this.save(record, { allowResume: true })
    this.schedule(record.id)
    return this.toView(this.read(id))
  }

  /** @param id Pipeline run identity. @returns Stopped durable view after cancelling active child analysis, search and crop work. */
  async stop(id: string): Promise<ScheduledPipelineView> {
    const existing = this.stopWork.get(id)
    if (existing) return existing
    const work = this.stopNow(id).finally(() => {
      this.stopWork.delete(id)
      this.stopping.delete(id)
    })
    this.stopWork.set(id, work)
    return work
  }

  private async cancelChildren(
    record: PipelineRecord,
    filterItemKey?: string,
    seenRuns = new Set<string>(),
    seenLaunches = new Set<string>(),
  ): Promise<void> {
    const actor = this.humanActor()
    const tasks: Promise<unknown>[] = []
    const cancelRun = (runId: string | undefined, isCrop: boolean) => {
      if (!runId || seenRuns.has(runId)) return
      seenRuns.add(runId)
      const run = this.deps.domain.repository.get('run', runId)
      if (!run || terminalRunStatuses.has(run.status)) return
      const runActor: DomainActor = run.owner.kind === 'session'
        ? { kind: 'agent', id: run.owner.sessionId, sessionId: run.owner.sessionId, profileId: this.deps.domain.profileId }
        : actor
      tasks.push(
        isCrop && this.deps.stopDirectCrop
          ? this.deps.stopDirectCrop(run, actor)
          : this.deps.engine.control(run.id, 'cancel', runActor),
      )
    }
    const launches = this.deps.launches.list()
    for (const item of record.items) {
      if (filterItemKey && item.key !== filterItemKey) continue
      cancelRun(item.analysisRunId, false)
      if (item.searchLaunchId && !seenLaunches.has(item.searchLaunchId)) {
        seenLaunches.add(item.searchLaunchId)
        const view = launches.find(entry => entry.id === item.searchLaunchId)
        if (view !== undefined && view.status !== 'stopped') {
          tasks.push(this.deps.launches.stop(item.searchLaunchId, true, false))
        }
      }
      cancelRun(item.cropRunId, true)
    }
    if (tasks.length) await Promise.allSettled(tasks)
  }

  private async pauseChildren(record: PipelineRecord, filterItemKey?: string): Promise<void> {
    const actor = this.humanActor()
    const tasks: Promise<unknown>[] = []
    const seenRuns = new Set<string>()
    const seenLaunches = new Set<string>()
    const pauseRun = (runId: string | undefined, isCrop: boolean) => {
      if (!runId || seenRuns.has(runId)) return
      seenRuns.add(runId)
      const run = this.deps.domain.repository.get('run', runId)
      if (!run || terminalRunStatuses.has(run.status) || run.status === 'paused' || run.status === 'pausing') return
      const runActor: DomainActor = run.owner.kind === 'session'
        ? { kind: 'agent', id: run.owner.sessionId, sessionId: run.owner.sessionId, profileId: this.deps.domain.profileId }
        : actor
      tasks.push(
        isCrop && this.deps.pauseDirectCrop
          ? this.deps.pauseDirectCrop(run, actor)
          : this.deps.engine.control(run.id, 'pause', runActor),
      )
    }
    const launches = this.deps.launches.list()
    for (const item of record.items) {
      if (filterItemKey && item.key !== filterItemKey) continue
      pauseRun(item.analysisRunId, false)
      if (item.searchLaunchId && !seenLaunches.has(item.searchLaunchId)) {
        seenLaunches.add(item.searchLaunchId)
        const view = launches.find(entry => entry.id === item.searchLaunchId)
        if (view !== undefined && view.status !== 'stopped' && typeof (this.deps.launches as { pause?: unknown }).pause === 'function') {
          tasks.push((this.deps.launches as { pause(id: string): Promise<unknown> }).pause(item.searchLaunchId))
        } else {
          pauseRun(item.searchRunId, false)
        }
      }
      pauseRun(item.cropRunId, true)
    }
    if (tasks.length) await Promise.allSettled(tasks)
  }

  private async pausePipelineNow(id: string): Promise<ScheduledPipelineView> {
    this.pausing.add(id)
    const activeStages = new Set(['queued', 'importing', 'analyzing', 'searching', 'cropping'])
    const record = this.liveRecords.get(id) ?? this.read(id)
    record.pauseRequested = true
    if (record.status === 'running') {
      record.status = 'paused'
      record.stage = 'paused'
    }
    for (const item of record.items) {
      if (activeStages.has(item.stage)) {
        item.pausedFromStage ??= item.stage as NonNullable<ScheduledPipelineItem['pausedFromStage']>
        item.stage = 'paused'
        delete item.downloadProgress
        this.pausedItemReasons.add(this.itemKeyId(id, item.key))
        this.liveDownloadProgress.delete(this.itemKeyId(id, item.key))
        this.appendTimeline(item, 'paused', 'paused')
      }
    }
    await this.save(record)
    this.controllers.get(id)?.abort(new CuratorError('cancelled', 'scheduled-pipeline', 'The S/A automation pipeline was paused by the owner.'))
    for (const [keyId, controller] of this.itemControllers) {
      if (keyId.startsWith(`${id}:`)) controller.abort(new CuratorError('cancelled', 'scheduled-pipeline', 'The S/A automation pipeline was paused by the owner.'))
    }
    await this.pauseChildren(record)
    await this.running.get(id)
    const latest = this.read(id)
    await this.pauseChildren(latest)
    let dirty = false
    for (const item of latest.items) {
      if (activeStages.has(item.stage)) {
        item.pausedFromStage ??= item.stage as NonNullable<ScheduledPipelineItem['pausedFromStage']>
        item.stage = 'paused'
        this.appendTimeline(item, 'paused', 'paused')
        dirty = true
      }
    }
    if (!latest.stopRequested && (latest.status === 'running' || !latest.pauseRequested || dirty)) {
      latest.pauseRequested = true
      if (latest.status === 'running') {
        latest.status = 'paused'
        latest.stage = 'paused'
      }
      await this.save(latest)
    }
    return this.toView(this.read(id))
  }

  private async stopNow(id: string): Promise<ScheduledPipelineView> {
    this.stopping.add(id)
    const activeStages = new Set(['queued', 'importing', 'analyzing', 'searching', 'cropping', 'paused'])
    const record = this.liveRecords.get(id) ?? this.read(id)
    record.stopRequested = true
    record.pauseRequested = false
    if (record.status === 'running' || record.status === 'paused') {
      record.status = 'stopped'
      record.stage = 'stopped'
    }
    for (const item of record.items) {
      this.pausedItemReasons.delete(this.itemKeyId(id, item.key))
      this.liveDownloadProgress.delete(this.itemKeyId(id, item.key))
      if (activeStages.has(item.stage)) this.appendTimeline(item, item.stage, 'stopped')
    }
    await this.save(record)
    this.controllers.get(id)?.abort(new CuratorError('cancelled', 'scheduled-pipeline', 'The S/A automation pipeline was stopped by the owner.'))
    for (const [keyId, controller] of this.itemControllers) {
      if (keyId.startsWith(`${id}:`)) controller.abort(new CuratorError('cancelled', 'scheduled-pipeline', 'The S/A automation pipeline was stopped by the owner.'))
    }
    const seenRuns = new Set<string>()
    const seenLaunches = new Set<string>()
    await this.cancelChildren(record, undefined, seenRuns, seenLaunches)
    await this.running.get(id)
    // Re-read after the loop exits so any child admitted just before abort is also cancelled.
    const latest = this.read(id)
    await this.cancelChildren(latest, undefined, seenRuns, seenLaunches)
    if (latest.status === 'running' || latest.status === 'paused' || !latest.stopRequested) {
      latest.stopRequested = true
      latest.pauseRequested = false
      if (latest.status === 'running' || latest.status === 'paused') {
        latest.status = 'stopped'
        latest.stage = 'stopped'
      }
      await this.save(latest)
    }
    return this.toView(this.read(id))
  }

  /** Resume interrupted running pipelines after Host restart or batch-agent readiness. */
  recover(): void {
    if (this.deps.signal.aborted) return
    for (const record of this.all()) {
      if (record.status === 'running' && !record.stopRequested && !record.pauseRequested) this.schedule(record.id)
    }
  }

  /** Wait for in-flight pipeline loops, starts and stops to exit during Host shutdown. */
  async drain(): Promise<void> {
    await Promise.allSettled([...this.starting.values(), ...this.pauseWork.values(), ...this.stopWork.values(), ...this.running.values()])
    await Promise.allSettled([...this.writes.values()])
  }

  private schedule(id: string): void {
    if (this.running.has(id) || this.deps.signal.aborted) return
    const controller = new AbortController()
    this.controllers.set(id, controller)
    const linked = AbortSignal.any([controller.signal, this.deps.signal])
    const work = this.execute(id, linked)
      .catch(() => {})
      .finally(() => {
        this.running.delete(id)
        this.controllers.delete(id)
      })
    this.running.set(id, work)
  }

  private async pullCatalog(id: string, actor: DomainActor, signal: AbortSignal) {
    const policy = this.deps.pullRetryPolicy?.() ?? { attempts: 0, delayMs: 0 }
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.deps.serverReferences.list(actor, signal)
      } catch (error) {
        const retryable = isRetryableError(error) || (error instanceof CuratorError && error.code === 'source-protocol-error')
        if (signal.aborted || this.read(id).stopRequested || !retryable || attempt >= policy.attempts) throw error
        await wait(policy.delayMs * 2 ** attempt, undefined, { signal })
      }
    }
  }

  private async execute(id: string, signal: AbortSignal): Promise<void> {
    const record = this.read(id)
    this.liveRecords.set(id, record)
    const actor = this.humanActor()
    try {
      if (record.stopRequested || record.pauseRequested || record.status !== 'running') return
      // Stage 1: Pull S/A server reference images and pre-create single-image style collections upfront.
      if (!record.items.length && record.stage === 'pulling') {
        const catalog = await this.pullCatalog(id, actor, signal)
        signal.throwIfAborted()
        const pinnedKeys = record.config.selectedImageKeys
        const ordered = (() => {
          if (pinnedKeys?.length) {
            const byKey = new Map<string, (typeof catalog.items)[number]>(catalog.items.filter(item => item.grade === 'S' || item.grade === 'A').map(item => [item.key, item]))
            return pinnedKeys.flatMap(key => {
              const found = byKey.get(key)
              return found ? [found] : []
            })
          }
          const allowedGrades = new Set<string>(record.config.grades)
          const grouped = groupServerReferences(catalog.items.filter(item => item.grade !== null && allowedGrades.has(item.grade)))
          return grouped.flatMap(group => group.items)
        })()
        record.catalogWindow = { startDate: catalog.startDate, endDate: catalog.endDate }
        record.snapshotId = catalog.snapshotId
        record.totalMatched = ordered.length
        const selected: ScheduledPipelineItem[] = []
        let skipped = 0
        for (const image of ordered) {
          const prior = this.readProcessed(image.key)
          if (!pinnedKeys?.length) {
            if (record.config.dedupePolicy !== 'allow-repeat') {
              const priorState = prior && (prior.completedAt || (record.config.uploadPolicy === 'disabled' && prior.lastPipelineId))
                ? this.deps.domain.repository.manifestState(`scheduled-pipeline:${prior.lastPipelineId}`)?.state
                : undefined
              const priorPipeline = priorState ? pipelineRecordSchema.parse(priorState) : undefined
              const priorItem = priorPipeline?.items.find(item => item.key === image.key)
              if (priorItem && this.itemSatisfiedForSchedule(record.config, priorItem)) {
                skipped++
                continue
              }
            }
            if (selected.length >= record.config.maxImagesPerRun) break
          }
          const grade = image.grade === 'S' ? 'S' as const : 'A' as const
          const reusableStyle = this.activeStyle(prior?.styleId)
          const item = scheduledPipelineItemSchema.parse({
            key: image.key,
            itemId: image.itemId,
            name: image.name,
            grade,
            score: image.score,
            previewPath: `/api/visual-curator/resource?${new URLSearchParams({ serverReferenceKey: image.key })}`,
            stage: 'queued',
            timeline: [{ at: new Date().toISOString(), stage: 'queued', action: 'queued' }],
            ...(reusableStyle ? { styleId: reusableStyle.id } : {}),
            ...(reusableStyle && prior?.modelProfileId ? { modelProfileId: prior.modelProfileId } : {}),
            ...(reusableStyle && prior?.datasetId ? { datasetId: prior.datasetId } : {}),
            uploadStatus: 'not-configured',
          })
          await this.ensureItemStyle(record, item, actor, signal)
          selected.push(item)
        }
        record.skippedExisting = skipped
        record.items = selected
        record.stage = selected.length ? 'processing' : 'completed'
        if (!selected.length) record.status = 'completed'
        await this.save(record)
        if (!selected.length) return
      }

      for (const item of record.items) {
        if (!item.previewPath) {
          item.previewPath = `/api/visual-curator/resource?${new URLSearchParams({ serverReferenceKey: item.key })}`
        }
      }

      // Stage 2..5: Decoupled bounded pools (Analysis under one shared coordinator -> Search -> Direct Crop).
      const pendingItems = record.items.filter(item => item.stage !== 'completed' && item.stage !== 'skipped' && item.stage !== 'failed' && item.stage !== 'awaiting-upload' && item.stage !== 'paused')
      if (pendingItems.length > 0 && !record.snapshotId && pendingItems.some(item => !item.styleId || !item.datasetId)) {
        const freshCatalog = await this.pullCatalog(id, actor, signal)
        signal.throwIfAborted()
        record.snapshotId = freshCatalog.snapshotId
        await this.save(record)
      }
      if (pendingItems.length > 0) {
        const concurrency = Math.max(1, Math.min(pendingItems.length, this.deps.maxConcurrency?.() ?? 1))
        let sharedAnalysisBinding: Json | undefined
        let sharedCoordinatorPromise: Promise<Json | undefined> | undefined
        let coordinatorReleased = false
        let coordinatorReleaseWork: Promise<void> | undefined
        const ensureSharedCoordinator = async (): Promise<Json | undefined> => {
          if (coordinatorReleased || !this.deps.prepareSharedAnalysisCoordinator) return undefined
          if (sharedAnalysisBinding !== undefined) return sharedAnalysisBinding
          if (!sharedCoordinatorPromise) {
            sharedCoordinatorPromise = this.deps.prepareSharedAnalysisCoordinator(record.config.visionModel, record.config.workspaceId, '[分析] S/A 自动分析协作', signal)
              .then(binding => {
                sharedAnalysisBinding = binding
                return binding
              })
              .catch(error => {
                sharedCoordinatorPromise = undefined
                throw error
              })
          }
          return sharedCoordinatorPromise
        }
        const releaseCoordinator = () => {
          if (coordinatorReleased) return
          coordinatorReleased = true
          const pendingPrepare = sharedCoordinatorPromise
          const immediate = sharedAnalysisBinding
          sharedAnalysisBinding = undefined
          if (immediate) {
            coordinatorReleaseWork = this.deps.releaseSharedAnalysisCoordinator?.(immediate, this.deps.signal).catch(() => undefined)
          } else if (pendingPrepare) {
            coordinatorReleaseWork = pendingPrepare.then(
              resolved => resolved ? this.deps.releaseSharedAnalysisCoordinator?.(resolved, this.deps.signal).catch(() => undefined) : undefined,
              () => undefined,
            )
          }
        }

        const analysisQueue = createAsyncQueue<ScheduledPipelineItem>()
        const searchQueue = createAsyncQueue<ScheduledPipelineItem>()
        const cropQueue = createAsyncQueue<{ item: ScheduledPipelineItem; canCrop: boolean }>()
        let remaining = pendingItems.length
        const completeItem = (itemKey?: string) => {
          if (itemKey) {
            const keyId = this.itemKeyId(id, itemKey)
            this.itemControllers.delete(keyId)
            this.liveDownloadProgress.delete(keyId)
          }
          remaining -= 1
          if (remaining === 0) {
            this.activeQueues.delete(id)
            analysisQueue.finish()
            searchQueue.finish()
            cropQueue.finish()
          }
        }
        this.activeQueues.set(id, async enqueueKey => {
          const liveItem = record.items.find(entry => entry.key === enqueueKey)
          if (!liveItem || (liveItem.stage !== 'failed' && liveItem.stage !== 'awaiting-upload' && liveItem.stage !== 'paused')) return false
          const keyId = this.itemKeyId(id, enqueueKey)
          this.pausedItemReasons.delete(keyId)
          if (liveItem.stage === 'paused') {
            liveItem.stage = 'queued'
            delete liveItem.pausedFromStage
            delete liveItem.error
            this.appendTimeline(liveItem, 'queued', 'resumed')
          } else {
            this.resetItemForRetry(record, liveItem)
          }
          remaining += 1
          await this.save(record, { allowResume: true })
          analysisQueue.push(liveItem)
          return true
        })
        for (const item of pendingItems) {
          this.pausedItemReasons.delete(this.itemKeyId(id, item.key))
          analysisQueue.push(item)
        }

        const runAnalysisWorker = async () => {
          for (;;) {
            signal.throwIfAborted()
            const current = this.read(id)
            if (current.stopRequested || current.pauseRequested) return
            const item = await analysisQueue.next(signal)
            if (!item) return
            signal.throwIfAborted()
            const latest = this.read(id)
            if (latest.stopRequested || latest.pauseRequested) return
            if (this.pausedItemReasons.has(this.itemKeyId(id, item.key)) || item.stage === 'paused') { completeItem(item.key); continue }
            const itemSignal = this.itemSignal(id, item.key, signal)
            let itemFailed = false
            let itemPaused = false
            try {
              await this.prepareAndAnalyzeItem(record, item, actor, ensureSharedCoordinator, itemSignal)
            } catch (error) {
              if (signal.aborted) throw error
              if (itemSignal.aborted && this.pausedItemReasons.has(this.itemKeyId(id, item.key))) {
                itemPaused = true
                item.stage = 'paused'
                this.liveDownloadProgress.delete(this.itemKeyId(id, item.key))
                await this.save(record)
              } else {
                itemFailed = true
                item.stage = 'failed'
                item.error = toJson(safeFailure(error))
                this.appendTimeline(item, item.stage, 'failed', safeFailure(error).code)
                await this.save(record)
              }
            }
            if (itemFailed || itemPaused) completeItem(item.key)
            else searchQueue.push(item)
          }
        }

        const runSearchWorker = async () => {
          for (;;) {
            signal.throwIfAborted()
            const current = this.read(id)
            if (current.stopRequested || current.pauseRequested) return
            const item = await searchQueue.next(signal)
            if (!item) return
            signal.throwIfAborted()
            const latest = this.read(id)
            if (latest.stopRequested || latest.pauseRequested) return
            if (this.pausedItemReasons.has(this.itemKeyId(id, item.key)) || item.stage === 'paused') { completeItem(item.key); continue }
            const itemSignal = this.itemSignal(id, item.key, signal)
            let canCrop = false
            let itemFailed = false
            let itemPaused = false
            try {
              canCrop = await this.searchItem(record, item, itemSignal)
            } catch (error) {
              if (signal.aborted) throw error
              if (itemSignal.aborted && this.pausedItemReasons.has(this.itemKeyId(id, item.key))) {
                itemPaused = true
                item.stage = 'paused'
                await this.save(record)
              } else {
                itemFailed = true
                item.stage = 'failed'
                item.error = toJson(safeFailure(error))
                this.appendTimeline(item, 'searching', 'failed', safeFailure(error).code)
                await this.save(record)
              }
            }
            if (itemFailed || itemPaused) completeItem(item.key)
            else cropQueue.push({ item, canCrop })
          }
        }

        const runCropWorker = async () => {
          for (;;) {
            signal.throwIfAborted()
            const current = this.read(id)
            if (current.stopRequested || current.pauseRequested) return
            const entry = await cropQueue.next(signal)
            if (!entry) return
            signal.throwIfAborted()
            const latest = this.read(id)
            if (latest.stopRequested || latest.pauseRequested) return
            if (this.pausedItemReasons.has(this.itemKeyId(id, entry.item.key)) || entry.item.stage === 'paused') { completeItem(entry.item.key); continue }
            const itemSignal = this.itemSignal(id, entry.item.key, signal)
            try {
              await this.cropAndFinalizeItem(record, entry.item, actor, entry.canCrop, itemSignal)
            } catch (error) {
              if (signal.aborted) throw error
              if (itemSignal.aborted && this.pausedItemReasons.has(this.itemKeyId(id, entry.item.key))) {
                entry.item.stage = 'paused'
                await this.save(record)
              } else {
                entry.item.stage = 'failed'
                entry.item.error = toJson(safeFailure(error))
                this.appendTimeline(entry.item, entry.item.stage, 'failed', safeFailure(error).code)
                await this.save(record)
              }
            }
            completeItem(entry.item.key)
          }
        }

        try {
          await Promise.all([
            ...Array.from({ length: concurrency }, () => runAnalysisWorker()),
            ...Array.from({ length: concurrency }, () => runSearchWorker()),
            ...Array.from({ length: concurrency }, () => runCropWorker()),
          ])
        } finally {
          this.activeQueues.delete(id)
          analysisQueue.finish()
          searchQueue.finish()
          cropQueue.finish()
          for (const keyId of [...this.itemControllers.keys()]) {
            if (keyId.startsWith(`${id}:`)) this.itemControllers.delete(keyId)
          }
          for (const keyId of [...this.liveDownloadProgress.keys()]) {
            if (keyId.startsWith(`${id}:`)) this.liveDownloadProgress.delete(keyId)
          }
          await sharedCoordinatorPromise?.catch(() => undefined)
          releaseCoordinator()
          await coordinatorReleaseWork
        }
      }

      const settledState = this.read(id)
      if (settledState.stopRequested || settledState.pauseRequested) return
      const anyFailed = record.items.some(item => item.stage === 'failed')
      const anyPaused = record.items.some(item => item.stage === 'paused')
      record.status = anyFailed ? 'failed' : anyPaused ? 'paused' : record.items.some(item => item.stage === 'awaiting-upload') ? 'awaiting-upload' : 'completed'
      record.stage = record.status
      await this.save(record)
      this.deps.onWorkSettled?.()
    } catch (error) {
      if (this.deps.signal.aborted) return
      const current = this.read(id)
      if (current.stopRequested) {
        current.status = 'stopped'
        current.stage = 'stopped'
        current.pauseRequested = false
      } else if (current.pauseRequested) {
        current.status = 'paused'
        current.stage = 'paused'
        for (const item of current.items) {
          if (['queued', 'importing', 'analyzing', 'searching', 'cropping'].includes(item.stage)) {
            item.pausedFromStage ??= item.stage as NonNullable<ScheduledPipelineItem['pausedFromStage']>
            item.stage = 'paused'
            delete item.downloadProgress
            this.appendTimeline(item, 'paused', 'paused')
          }
        }
      } else {
        current.status = 'failed'
        current.stage = 'failed'
        current.error = toJson(safeFailure(error))
      }
      await this.save(current)
    } finally {
      if (this.liveRecords.get(id) === record) this.liveRecords.delete(id)
    }
  }

  private resolveFreshDataset(styleId: string, actor: DomainActor): { modelProfileId: string; datasetId: string } | undefined {
    return this.deps.domain.repository.readSnapshot(() => {
      const profiles = new ModelProfiles(this.deps.domain)
      const current = profiles.current(styleId, actor)
      if (!current || !profiles.isFresh(current, actor)) return undefined
      const removed = removedDatasetIds(this.deps.domain.repository)
      const directory = readDatasetDirectory(this.deps.domain)
      const artifact = directory.artifacts
        .filter(item => !removed.exports.has(item.id) && (!item.sampleScope || item.sampleScope === 'all') && item.modelProfileId === current.id)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))[0]
      if (!artifact) return undefined
      return { modelProfileId: current.id, datasetId: artifact.id }
    })
  }

  private async refreshSnapshot(record: PipelineRecord, actor: DomainActor, signal: AbortSignal): Promise<string> {
    const existing = this.snapshotRefreshes.get(record.id)
    if (existing) return existing
    const work = (async () => {
      const freshCatalog = await this.deps.serverReferences.list(actor, signal)
      signal.throwIfAborted()
      record.snapshotId = freshCatalog.snapshotId
      await this.save(record)
      return freshCatalog.snapshotId
    })().finally(() => {
      if (this.snapshotRefreshes.get(record.id) === work) this.snapshotRefreshes.delete(record.id)
    })
    this.snapshotRefreshes.set(record.id, work)
    return work
  }

  private async importServerReference(record: PipelineRecord, item: ScheduledPipelineItem, styleRevision: number, actor: DomainActor, signal: AbortSignal) {
    let snapshotId = record.snapshotId ?? await this.refreshSnapshot(record, actor, signal)
    const keyId = this.itemKeyId(record.id, item.key)
    const runImport = (sid: string) => this.deps.serverReferences.import({
      operationId: deterministicUuid(`sa-pipeline-import:${item.styleId}:${item.key}`),
      snapshotId: sid,
      styleId: item.styleId!,
      expectedRevision: styleRevision,
      role: 'positive',
      keys: [item.key as ServerReferenceKey],
    }, actor, signal, progress => {
      this.liveDownloadProgress.set(keyId, {
        phase: progress.phase,
        receivedBytes: progress.receivedBytes,
        ...(progress.totalBytes !== undefined ? { totalBytes: progress.totalBytes } : {}),
      })
    })
    try {
      return await runImport(snapshotId)
    } catch (error) {
      if (signal.aborted) throw error
      if (safeFailure(error).code !== 'reference-unavailable') throw error
      // Snapshot expired (e.g. >30m batch, cache eviction, or Host restart); refresh once and retry.
      snapshotId = await this.refreshSnapshot(record, actor, signal)
      return await runImport(snapshotId)
    } finally {
      this.liveDownloadProgress.delete(keyId)
    }
  }

  private async ensureItemStyle(record: PipelineRecord, item: ScheduledPipelineItem, actor: DomainActor, signal: AbortSignal): Promise<string> {
    if (item.styleId && this.activeStyle(item.styleId)) return item.styleId
    delete item.styleId
    delete item.modelProfileId
    delete item.datasetId
    signal.throwIfAborted()
    const styleName = `[${item.grade}] ${item.name} · ${item.itemId}`.slice(0, 120)
    // createStyle() replays its initial revision-1 snapshot on idempotent hits, so check the live repository record for archival.
    let created = await this.deps.domain.createStyle({ operationId: `sa-pipeline-style:${item.key}`, name: styleName }, actor)
    if (!this.activeStyle(created.id)) {
      created = await this.deps.domain.createStyle({ operationId: `sa-pipeline-style:${item.key}:${record.id}`, name: styleName }, actor)
    }
    if (!this.activeStyle(created.id)) {
      created = await this.deps.domain.createStyle({ operationId: `sa-pipeline-style:${item.key}:${record.id}:${Date.now()}`, name: styleName }, actor)
    }
    item.styleId = created.id
    return created.id
  }

  private async prepareAndAnalyzeItem(
    record: PipelineRecord,
    item: ScheduledPipelineItem,
    actor: DomainActor,
    ensureSharedCoordinator: () => Promise<Json | undefined>,
    signal: AbortSignal,
  ): Promise<void> {
    signal.throwIfAborted()
    // Drop any previously cached style/dataset pointers if the owner archived or removed that collection.
    if (item.styleId && !this.activeStyle(item.styleId)) {
      delete item.styleId
      delete item.modelProfileId
      delete item.datasetId
    }
    const hasLocalReference = item.styleId && item.datasetId
      ? await this.deps.serverReferences.hasAvailableImage(item.key, signal)
      : false
    // 2a & 2b: Create dedicated single-image style and import or restore the S/A reference image whenever missing on disk.
    if (!item.styleId || !item.datasetId || !hasLocalReference) {
      item.stage = 'importing'
      delete item.error
      this.appendTimeline(item, 'importing', 'started')
      await this.save(record)
      signal.throwIfAborted()

      const styleId = await this.ensureItemStyle(record, item, actor, signal)
      await this.save(record)

      const style = this.deps.domain.require('style', styleId)
      signal.throwIfAborted()
      const importReceipt = await this.importServerReference(record, item, style.revision, actor, signal)
      signal.throwIfAborted()
      const first = importReceipt.results[0]
      if (!first || first.status === 'failed') {
        if (first?.failure) throw savedFailureError(first.failure)
        throw new CuratorError('source-protocol-error', 'scheduled-pipeline-import', `Failed to import server reference image ${item.itemId}: ${first?.code ?? 'unknown'}.`)
      }
      await this.saveProcessed({
        version: 1, key: item.key, itemId: item.itemId, grade: item.grade, styleId,
        ...(item.modelProfileId ? { modelProfileId: item.modelProfileId } : {}),
        ...(item.datasetId ? { datasetId: item.datasetId } : {}),
        lastPipelineId: record.id,
      })
    }

    signal.throwIfAborted()
    // 2c: Run visual analysis to generate single-image dataset (reuse if already fresh and not flagged for reanalysis after a zero-match run).
    const priorProcessed = this.readProcessed(item.key)
    const forceReanalysis = priorProcessed?.needsReanalysis === true
    const existingDataset = forceReanalysis ? undefined : this.resolveFreshDataset(item.styleId!, actor)
    if (existingDataset) {
      item.modelProfileId = existingDataset.modelProfileId
      item.datasetId = existingDataset.datasetId
      this.appendTimeline(item, 'analyzing', 'reused-dataset')
      await this.save(record)
    } else {
      item.stage = 'analyzing'
      delete item.downloadProgress
      this.appendTimeline(item, 'analyzing', 'started')
      await this.save(record)
      signal.throwIfAborted()
      const previousAnalysis = item.analysisRunId ? this.deps.domain.repository.get('run', item.analysisRunId) : undefined
      let analysisRunId: string
      if (previousAnalysis && ['paused', 'interrupted'].includes(previousAnalysis.status) && this.deps.resumeAnalysis) {
        await this.deps.resumeAnalysis(previousAnalysis.id, actor, signal)
        analysisRunId = previousAnalysis.id
      } else {
        const style = this.deps.domain.require('style', item.styleId!)
        const analysisEffort = await this.deps.resolveOrchestrationEffort?.(record.config.visionModel, signal)
        signal.throwIfAborted()
        const analysisVisionModel: PipelineVisionModelOverride = {
          provider: record.config.visionModel.provider,
          model: record.config.visionModel.model,
          ...(analysisEffort ? { reasoningEffort: analysisEffort } : {}),
        }
        const analysisOpId = (forceReanalysis
          ? `sa-pipeline-analyze:${item.styleId}:r${style.revision}:${record.id.slice(0, 8)}`
          : `sa-pipeline-analyze:${item.styleId}:r${style.revision}`) + (previousAnalysis && ['failed', 'cancelled'].includes(previousAnalysis.status) ? `:retry:${previousAnalysis.id}` : '')
        const plan = planReferenceAnalysis(this.deps.domain, item.styleId!, actor, this.deps.recipe(analysisOpId, analysisVisionModel))
        const sharedAnalysisBinding = await ensureSharedCoordinator()
        const started = await this.deps.startAnalysis({
          styleId: item.styleId!,
          operationId: analysisOpId,
          workspaceId: record.config.workspaceId,
          planDigest: plan.view.digest,
          visionModel: analysisVisionModel,
          ...(sharedAnalysisBinding !== undefined ? { sharedAnalysisBinding } : {}),
        }, actor, signal)
        analysisRunId = started.runId
        item.analysisRunId = analysisRunId
        await this.save(record)
      }

      const settledAnalysis = await this.waitForRun(analysisRunId, signal)
      if (settledAnalysis.status !== 'completed') {
        const failure = runFailure(settledAnalysis)
        if (failure) throw savedFailureError(failure)
        throw new CuratorError(settledAnalysis.status === 'cancelled' ? 'cancelled' : 'constraint-conflict', 'scheduled-pipeline-analyze', `Single-image analysis ended with status ${settledAnalysis.status}.`)
      }
      const produced = this.resolveFreshDataset(item.styleId!, actor)
      if (!produced) {
        throw new CuratorError('reference-unavailable', 'scheduled-pipeline-analyze', 'Analysis completed without a reusable dataset package.')
      }
      item.modelProfileId = produced.modelProfileId
      item.datasetId = produced.datasetId
      this.appendTimeline(item, 'analyzing', 'completed')
      await this.save(record)
    }
    await this.saveProcessed({
      version: 1, key: item.key, itemId: item.itemId, grade: item.grade, styleId: item.styleId!,
      modelProfileId: item.modelProfileId, datasetId: item.datasetId, lastPipelineId: record.id,
    })
  }

  private async searchItem(record: PipelineRecord, item: ScheduledPipelineItem, signal: AbortSignal): Promise<boolean> {
    signal.throwIfAborted()
    const previous = item.searchSessionId ? this.deps.launches.forSession(item.searchSessionId) : undefined
    const previousRunId = previous?.runIds.at(-1)
    const previousRun = previousRunId ? this.deps.domain.repository.get('run', previousRunId) : undefined
    if (previous && previousRun?.status === 'completed' && previousRun.outcome !== 'partial-failure') {
      item.searchRunId = previousRun.id
      item.qualifiedCount = previous.qualified
      if (record.config.allowPartialDirectCrop ? item.qualifiedCount > 0 : item.qualifiedCount >= record.config.targetCountPerImage) {
        this.appendTimeline(item, 'searching', 'reused-search', `${item.qualifiedCount}/${record.config.targetCountPerImage}`)
        await this.save(record)
        return record.config.directCrop && item.qualifiedCount > 0 && item.searchRunId !== undefined
      }
    }
    // Stage 3: Launch image search against this single-image dataset.
    item.stage = 'searching'
    delete item.downloadProgress
    this.appendTimeline(item, 'searching', 'started')
    await this.save(record)
    signal.throwIfAborted()
    const searchOpId = item.searchLaunchId ?? deterministicUuid(`sa-pipeline-search:${record.id}:${item.key}`)
    // Keep search orchestration lightweight ('low' when supported) while preserving record.config.reasoningEffort exclusively for direct cropping.
    const searchEffort = await this.deps.resolveOrchestrationEffort?.(record.config.conversationModel, signal)
    signal.throwIfAborted()
    const searchConversationModel = {
      provider: record.config.conversationModel.provider,
      model: record.config.conversationModel.model,
      ...(searchEffort ? { reasoningEffort: searchEffort } : {}),
    }
    const resume = previous && (previous.status === 'failed' || previousRun?.status === 'failed'
      || previousRun?.status === 'paused' || previousRun?.status === 'interrupted'
      || previousRun?.outcome === 'partial-failure')
    const launchView = resume ? await this.deps.launches.resume(previous.id) : await this.deps.launches.start({
      operationId: searchOpId,
      workspaceId: record.config.workspaceId,
      modelProfileId: item.modelProfileId!,
      datasetId: item.datasetId!,
      taskBrief: record.config.taskBrief,
      targetCount: record.config.targetCountPerImage,
      output: { kind: 'preview' },
      executionMode: 'agent-batch',
      wallpaper: false,
      directCrop: record.config.directCrop,
      directCropAllowPartial: record.config.allowPartialDirectCrop,
      ...(record.config.imageRoute ? { directCropImageRoute: record.config.imageRoute } : {}),
      ...(record.config.reasoningEffort ? { directCropReasoningEffort: record.config.reasoningEffort } : {}),
      includeNegativeDatasets: false,
      conversationModel: searchConversationModel,
      visionModel: record.config.visionModel,
      automation: {
        scheduleId: record.scheduleId,
        deliveryMessageId: record.deliveryMessageId,
        coordinatorSessionId: record.coordinatorSessionId,
      },
    })
    item.searchLaunchId = launchView.id
    item.searchSessionId = launchView.sessionId
    await this.save(record)
    if (signal.aborted || this.read(record.id).stopRequested) {
      if (this.read(record.id).stopRequested) {
        const currentLaunch = this.deps.launches.list().find(entry => entry.id === launchView.id)
        if (currentLaunch === undefined || currentLaunch.status !== 'stopped') {
          await this.deps.launches.stop(launchView.id, true, false).catch(() => {})
        }
      } else if (this.pausedItemReasons.has(this.itemKeyId(record.id, item.key)) && typeof (this.deps.launches as { pause?: unknown }).pause === 'function') {
        await (this.deps.launches as { pause(id: string): Promise<unknown> }).pause(launchView.id).catch(() => {})
      }
      signal.throwIfAborted()
    }

    const settledSearch = await this.waitForSearchLaunch(launchView.sessionId, signal)
    item.searchRunId = settledSearch.runIds.at(-1)
    item.qualifiedCount = settledSearch.qualified
    await this.save(record)

    const settledSearchRun = item.searchRunId ? this.deps.domain.repository.get('run', item.searchRunId) : undefined
    this.deps.onWorkSettled?.()
    if (settledSearch.status === 'failed' || settledSearch.status === 'stopped' || settledSearchRun?.status === 'failed' || settledSearchRun?.status === 'cancelled') {
      const failure = settledSearchRun ? runFailure(settledSearchRun) : undefined
      if (failure) throw savedFailureError(failure)
      const cancelled = settledSearch.status === 'stopped' || settledSearchRun?.status === 'cancelled'
      throw new CuratorError(cancelled ? 'cancelled' : 'constraint-conflict', 'scheduled-pipeline-search', `Image search ended with status ${settledSearchRun?.status ?? settledSearch.status}.`)
    }

    if (settledSearchRun?.outcome === 'partial-failure' && item.qualifiedCount === 0) throw new MediaError('SOURCE_SEARCH_FAILED', 'scheduled-pipeline-search', false,
      '找图存在技术失败且没有合格图片，当前项未完成。已保存结果保留。', '检查找图任务的失败请求后，手动重试当前图片。')

    this.appendTimeline(item, 'searching', 'completed', `${item.qualifiedCount}/${record.config.targetCountPerImage}`)
    return record.config.directCrop && item.qualifiedCount > 0 && item.searchRunId !== undefined
      && (record.config.allowPartialDirectCrop || item.qualifiedCount >= record.config.targetCountPerImage)
  }

  private async cropAndFinalizeItem(
    record: PipelineRecord,
    item: ScheduledPipelineItem,
    actor: DomainActor,
    canCrop: boolean,
    signal: AbortSignal,
  ): Promise<void> {
    signal.throwIfAborted()
    // Stage 4: Wait for automatic direct-crop handoff when enabled and qualified images exist.
    if (canCrop && item.searchRunId) {
      item.stage = 'cropping'
      this.appendTimeline(item, 'cropping', 'started')
      await this.save(record)
      signal.throwIfAborted()
      const cropRunId = await this.ensureDirectCrop(item.searchRunId, record, actor, signal)
      item.cropRunId = cropRunId
      const liveCrop = this.cropSnapshot(cropRunId)
      item.cropTotalCount = liveCrop.cropTotalCount
      item.cropPassedCount = liveCrop.cropPassedCount
      if (liveCrop.cropSessionId) item.cropSessionId = liveCrop.cropSessionId
      await this.save(record)
      const settledCrop = await this.waitForRun(cropRunId, signal)
      this.deps.onWorkSettled?.()
      const state = wallpaperRunState(this.deps.domain, settledCrop)
      const spec = specOf(settledCrop)
      const progress = wallpaperProgress(state, wallpaperWorkImage(spec.input), settledCrop.status)
      item.cropTotalCount = state.items.length
      item.cropPassedCount = progress.passed ?? 0
      if (spec.fixed.wallpaperBatchAgent) {
        item.cropSessionId = wallpaperBatchAgentBindingSchema.parse(spec.fixed.wallpaperBatchAgent).sessionId
      }
      await this.save(record)
      if (settledCrop.status !== 'completed') {
        const failure = runFailure(settledCrop)
        if (failure) throw savedFailureError(failure)
        throw new CuratorError(settledCrop.status === 'cancelled' ? 'cancelled' : 'constraint-conflict', 'scheduled-pipeline-crop', `Direct crop ended with status ${settledCrop.status}.`)
      }
      if (!this.processingComplete(record.config, item)) {
        if (item.qualifiedCount < record.config.targetCountPerImage && item.cropTotalCount > 0 && item.cropPassedCount === item.cropTotalCount) {
          throw new CuratorError('constraint-conflict', 'scheduled-pipeline-search', `Search qualified ${item.qualifiedCount}/${record.config.targetCountPerImage} (direct crop passed ${item.cropPassedCount}/${item.cropTotalCount}); accepted results are retained.`)
        }
        throw new CuratorError(settledCrop.outcome === 'budget-exhausted' ? 'budget-exhausted' : 'constraint-conflict', 'scheduled-pipeline-crop', `Direct crop passed ${item.cropPassedCount}/${item.cropTotalCount}; unfinished images and accepted results are retained.`)
      }
      this.appendTimeline(item, 'cropping', 'completed', `${item.cropPassedCount}/${item.cropTotalCount}`)
    } else if (record.config.directCrop && !this.processingComplete(record.config, item)) {
      throw new CuratorError('constraint-conflict', 'scheduled-pipeline-search', `Search qualified ${item.qualifiedCount}/${record.config.targetCountPerImage}; accepted results are retained.`)
    }

    if (this.isPartialCompletion(record.config, item)) {
      item.partialSummary = {
        qualifiedCount: item.qualifiedCount,
        targetCount: record.config.targetCountPerImage,
        cropPassedCount: item.cropPassedCount,
        cropTotalCount: item.cropTotalCount,
      }
      delete item.error
    } else {
      delete item.partialSummary
      delete item.error
    }

    signal.throwIfAborted()
    // Stage 5: Upload hook placeholder (disabled until server ingest endpoint is configured).
    if (record.config.uploadPolicy === 'disabled' || !this.deps.uploadCropResult || !item.cropRunId || item.cropPassedCount === 0) {
      item.uploadStatus = 'not-configured'
    } else {
      item.uploadStatus = await this.deps.uploadCropResult({ pipelineId: record.id, item, cropRunId: item.cropRunId }, signal)
    }

    signal.throwIfAborted()
    item.stage = this.itemComplete(record.config, item) ? 'completed' : 'awaiting-upload'
    this.appendTimeline(item, item.stage, item.partialSummary ? 'partial' : 'completed', item.partialSummary ? `${item.partialSummary.cropPassedCount}/${item.partialSummary.cropTotalCount || item.partialSummary.targetCount}` : undefined)
    await this.save(record)
    const yieldedMatches = item.qualifiedCount > 0 && (!canCrop || item.cropRunId !== undefined)
    await this.saveProcessed({
      version: 1, key: item.key, itemId: item.itemId, grade: item.grade, styleId: item.styleId!,
      modelProfileId: item.modelProfileId, datasetId: item.datasetId, lastPipelineId: record.id,
      ...(this.itemComplete(record.config, item) ? { completedAt: new Date().toISOString() } : { needsReanalysis: !yieldedMatches }),
    })
  }

  private async ensureDirectCrop(searchRunId: string, record: PipelineRecord, actor: DomainActor, signal: AbortSignal): Promise<string> {
    const existing = this.deps.domain.repository.readSnapshot(() => {
      let best: { id: string; createdAt: string } | undefined
      for (const id of this.deps.domain.repository.recordIds('run')) {
        const hit = this.deps.domain.repository.project('run', id, run => wallpaperSearchRunId(run) === searchRunId ? { id: run.id, createdAt: run.createdAt } : null)
        if (!hit) continue
        if (!best || hit.createdAt > best.createdAt || hit.createdAt === best.createdAt && hit.id > best.id) best = hit
      }
      return best ? this.deps.domain.require('run', best.id) : undefined
    })
    if (existing) {
      if ((existing.status === 'paused' || existing.status === 'interrupted') && this.deps.resumeDirectCrop) {
        await this.deps.resumeDirectCrop(existing.id, actor, signal)
        return existing.id
      }
      if (!terminalRunStatuses.has(existing.status) || wallpaperRunState(this.deps.domain, existing).items.every(item => item.status === 'passed')) return existing.id
      if (!this.deps.continueCrop) throw new CuratorError('capability-unavailable', 'scheduled-pipeline-crop', 'Saved crop recovery is unavailable.')
      return (await this.deps.continueCrop(existing.id, actor, signal)).runId
    }
    // Match service.ts workflowCompleted() payload fields identically so concurrent admission replays idempotently without inputDigest mismatch.
    const started = await this.deps.directCrop.start({
      operationId: `automatic-direct-crop:${searchRunId}`,
      ...(record.config.imageRoute ? { imageRoute: record.config.imageRoute } : {}),
      name: automaticDirectCropName(this.deps.domain, this.deps.domain.require('run', searchRunId)),
      ...(record.config.reasoningEffort ? { reasoningEffort: record.config.reasoningEffort } : {}),
      source: { kind: 'search', runId: searchRunId },
    }, actor, signal)
    return started.runId
  }

  private async waitForRun(runId: string, signal: AbortSignal) {
    for (;;) {
      signal.throwIfAborted()
      const run = this.deps.domain.require('run', runId)
      if (terminalRunStatuses.has(run.status)) return run
      await sleep(Math.max(100, Math.min(this.deps.pollIntervalMs(), 1000)), signal)
    }
  }

  private async waitForSearchLaunch(sessionId: string, signal: AbortSignal): Promise<SearchLaunchView> {
    for (;;) {
      signal.throwIfAborted()
      const view = this.deps.launches.forSession(sessionId)
      if (!view) throw new CuratorError('reference-unavailable', 'scheduled-pipeline-search', 'The launched search task is unavailable.')
      if (view.status === 'failed' || view.status === 'stopped') return view
      const runId = view.runIds.at(-1)
      if (runId) {
        const run = this.deps.domain.require('run', runId)
        if (terminalRunStatuses.has(run.status)) return view
      }
      await sleep(Math.max(100, Math.min(this.deps.pollIntervalMs(), 1000)), signal)
    }
  }
}
