/** Durable owner-authorized preparation, native prompt admission and result delivery. */
import { wallpaperBatchAgentBindingSchema } from './native-wallpaper-batch-agent.ts'
import { randomUUID, createHash } from 'node:crypto'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionTaskSnapshot, SessionTaskId, SessionTaskSourceId } from '@deepseek-ai/dsh-api-session-controller/types'
import { stat } from 'node:fs/promises'
import { z } from 'zod'
import { ModelProfiles } from '../domain/model-profile.ts'
import { contentDigest } from '../domain/repository.ts'
import type { CuratorDomain } from '../domain/curator.ts'
import { jsonSchema, type DomainActor, type Json, type ModelProfile, type RunRecord } from '../shared/model.ts'
import { searchLaunchInputSchema, searchLaunchViewSchema, type SearchLaunchInput, type SearchLaunchView } from '../shared/search-launch.ts'
import { CuratorError } from '../shared/errors.ts'
import { runAggregateId, executionSchema, safeFailure, specOf, dataOf, runFailure, readRunContinuation, toJson, type ExecutionSpec, type RunEngine, type Worker } from './runtime.ts'
import type { NativeSearchSessions } from './native-search-session.ts'
import type { AssetFiles } from '../media/index.ts'
import { deliverSearchResults } from './search-results.ts'
import { searchQueryGuidance, searchToolGuidance } from './search-guidance.ts'
import { searchNegativeReferencesSchema } from '../shared/search-reference-datasets.ts'
import { hiddenLaunchIds, hiddenTaskIds } from './task-history.ts'
import { freezeSearchNegatives, searchNegativeSummary } from './search-reference-datasets.ts'
import { listDatasets, readDatasetDirectory, type DatasetReads } from './datasets.ts'
import { removedDatasetIds } from '../domain/dataset-removal.ts'
import { wallpaperWorkImage, wallpaperProgress } from '../shared/wallpaper.ts'
import { wallpaperSearchRunId, wallpaperRunState, wallpaperExpansionPreviewCount } from './wallpaper-state.ts'
import { launchPresentationSchema } from '../shared/task-presentation.ts'
import { presentRun } from './task-presentation.ts'

const launchSchema = z.strictObject({
  version: z.literal(1), input: searchLaunchInputSchema, requestDigest: z.string(), sessionId: z.string(), requestId: z.string(),
  workspace: z.strictObject({ id: z.string(), title: z.string(), path: z.string(), device: z.string(), inode: z.string() }), spec: executionSchema,
  stage: searchLaunchViewSchema.shape.stage, status: searchLaunchViewSchema.shape.status,
  datasetId: z.string().optional(), createdAt: z.string(), updatedAt: z.string(), error: jsonSchema.optional(),
  negativeReferences: searchNegativeReferencesSchema.optional(),
  stopRequested: z.boolean().optional(),
  sessionReady: z.boolean().optional(),
  directory: z.string().optional(),
})
type Launch = z.infer<typeof launchSchema>
const launchSummarySchema = z.object({
  input: z.object({ operationId: z.string(), modelProfileId: z.string(), automation: z.object({ scheduleId: z.string() }).optional(),
    executionMode: searchLaunchInputSchema.shape.executionMode, wallpaper: z.boolean().optional(), directCrop: z.boolean().optional() }),
  sessionId: z.string(), status: searchLaunchViewSchema.shape.status, stopRequested: z.boolean().optional(), createdAt: z.string(),
})
type LaunchSummary = z.infer<typeof launchSummarySchema>
type LaunchIdentity = { sessionId: string; input: { operationId: string } }
type LaunchViewIndex = {
  searchRunsByLaunch: Map<string, RunRecord[]>
  wallpaperRunsBySource: Map<string, RunRecord[]>
  qualifiedByRun: Map<string, number>
  hidden: ReadonlySet<string>
}
const runKindSchema = z.object({ kind: executionSchema.shape.kind })
const launchKey = (value: LaunchIdentity) => `${value.sessionId}:${value.input.operationId}`
const settledRecoveryRunStatuses = new Set<RunRecord['status']>(['completed', 'failed', 'cancelled', 'paused'])

/** Each launch holds frozen inputs; UI disconnects never own these promises. */
export class SearchLaunches {
  /** Whether admission, preparation or downstream handoff can still use image storage. */
  get active(): boolean { return this.running.size > 0 || this.starting.size > 0 || this.scheduledStarting.size > 0 || this.admissions.size > 0 || this.downstreamAdmissions.size > 0 }
  private readonly running = new Map<string, Promise<void>>()
  private readonly controllers = new Map<string, AbortController>()
  private readonly starting = new Map<string, { digest: string; work: Promise<SearchLaunchView> }>()
  private readonly scheduledStarting = new Map<string, Promise<SearchLaunchView>>()
  private readonly stopping = new Set<string>()
  private readonly admissions = new Map<string, Promise<Json>>()
  private readonly downstreamAdmissions = new Map<string, Promise<void>>()
  private readonly faults = new Map<string, Json>()
  private readonly stopWork = new Map<string, Promise<SearchLaunchView>>()
  private readonly writes = new Map<string, Promise<void>>()
  private readonly presentationOwners = new Map<string, string>()
  private readonly presentationTimers = new Map<string, ReturnType<typeof setTimeout>>()
  private readonly presentationWork = new Map<string, Promise<void>>()
  private readonly presented = new Map<string, number>()
  private readonly presentationState = new Map<string, { state: 'pending' | 'current' | 'failed' | 'unavailable'; code?: string }>()
  private readonly presentationFailures = new Map<string, number>()
  private presentationClosed = false
  constructor(private readonly deps: {
    domain: CuratorDomain; files: AssetFiles; engine: RunEngine; signal: AbortSignal; native(): NativeSearchSessions | undefined
    freeze(input: SearchLaunchInput, actor: DomainActor): Promise<ExecutionSpec>
    searchWorker?: () => Worker
    batchReady?: () => boolean
    datasetReads?: DatasetReads
  }) {}

  private native() {
    const native = this.deps.native()
    if (!native) throw new CuratorError('capability-unavailable', 'search-launch', 'Native Workspace, conversation and file attachment services are required. Open this workflow in the native workbench.')
    return native
  }
  /** @returns Current native conversation models from the same catalog that validates launch admission. */
  async models() { return { ...await this.native().models(), conversationModelSelection: true as const } }
  private read(id: string): Launch {
    const state = this.deps.domain.repository.manifestState(`search-launch:${id}`)?.state
    if (!state) throw new CuratorError('reference-unavailable', 'search-launch', 'The saved launch is unavailable.')
    return launchSchema.parse(state)
  }
  private summaries(): LaunchSummary[] {
    return this.deps.domain.repository.projectManifestStates('search-launch:', item => launchSummarySchema.parse(item.state))
  }
  private launchViewIndex(values: readonly LaunchIdentity[]): LaunchViewIndex {
    const repository = this.deps.domain.repository
    const index: LaunchViewIndex = { searchRunsByLaunch: new Map(), wallpaperRunsBySource: new Map(), qualifiedByRun: new Map(), hidden: hiddenTaskIds(repository) }
    if (!values.length) return index
    const keys = new Set(values.map(launchKey)), sessions = new Set(values.map(value => value.sessionId))
    const children: { id: string; sourceId: string }[] = []
    for (const id of repository.recordIds('run')) {
      const link = repository.project('run', id, run => {
        const { kind } = runKindSchema.parse(run.spec)
        if (kind === 'crop') {
          const sourceId = wallpaperSearchRunId(run)
          return sourceId ? { sourceId } : undefined
        }
        if (kind !== 'search' || run.owner.kind !== 'session' || !sessions.has(run.owner.sessionId)) return undefined
        const searchLaunchId = specOf(run).fixed.searchLaunchId
        if (typeof searchLaunchId !== 'string') return undefined
        const key = `${run.owner.sessionId}:${searchLaunchId}`
        return keys.has(key) ? { key } : undefined
      })
      if (link?.sourceId) children.push({ id, sourceId: link.sourceId })
      if (!link?.key) continue
      const runs = index.searchRunsByLaunch.get(link.key) ?? []
      runs.push(this.deps.domain.require('run', id))
      index.searchRunsByLaunch.set(link.key, runs)
    }
    const sources = new Set<string>([...index.searchRunsByLaunch.values()].flatMap(runs => runs.map(run => run.id)))
    for (const { id, sourceId } of children) {
      if (!sources.has(sourceId)) continue
      const runs = index.wallpaperRunsBySource.get(sourceId) ?? []
      runs.push(this.deps.domain.require('run', id))
      index.wallpaperRunsBySource.set(sourceId, runs)
    }
    return index
  }
  private indexQualifications(index: LaunchViewIndex, values: readonly LaunchIdentity[]): void {
    const runIds = new Set<string>(values.flatMap(value => (index.searchRunsByLaunch.get(launchKey(value)) ?? []).filter(run => !index.hidden.has(run.id)).map(run => run.id)))
    if (!runIds.size) return
    const repository = this.deps.domain.repository
    for (const runId of runIds) {
      const count = repository.projectIn(runAggregateId(repository, runId), 'selection', item => item.runId === runId && item.qualification === 'auto-qualified' ? 1 : undefined).length
      if (count) index.qualifiedByRun.set(runId, count)
    }
  }
  private visibleSummaries(summaries = this.summaries(), prepared?: LaunchViewIndex): LaunchSummary[] {
    return this.deps.domain.repository.readSnapshot(() => {
      const index = prepared ?? this.launchViewIndex(summaries), removed = hiddenLaunchIds(this.deps.domain.repository)
      return summaries.filter(value => {
        if (removed.has(value.input.operationId)) return false
        const linked = index.searchRunsByLaunch.get(launchKey(value))
        return !linked?.length || linked.some(run => !index.hidden.has(run.id))
      })
    })
  }
  /** @param id Confirmed launch. @param styleId Selected collection. @returns Its owner metadata after any in-flight initial admission. */
  async deletionTarget(id: string, styleId: string): Promise<SearchLaunchView> {
    await this.starting.get(id)?.work
    const value = this.read(id)
    if (this.deps.domain.require('modelProfile', value.input.modelProfileId).styleId !== styleId) throw new CuratorError('owner-denied', 'workflow-delete', 'This launch belongs to another collection.')
    return this.view(value)
  }
  private actor(value: Launch): DomainActor { return { kind: 'agent', id: value.sessionId, sessionId: value.sessionId, profileId: this.deps.domain.profileId } }
  private dataset(id: string, profile: ModelProfile, actor: DomainActor) {
    return new ModelProfiles(this.deps.domain).authorizeDataset(profile, id, actor)
  }
  private save(value: Launch): Promise<void> {
    const id = value.input.operationId, aggregateId = `search-launch:${id}`
    const write = async () => {
      const saved = this.deps.domain.repository.manifestState(aggregateId)
      const current = saved ? launchSchema.parse(saved.state) : undefined
      if (current?.stopRequested || this.stopping.has(id)) value.stopRequested = true
      if (current?.sessionReady) value.sessionReady = true
      if (current && contentDigest({ ...current, updatedAt: '' }) === contentDigest({ ...value, updatedAt: '' })) {
        value.updatedAt = current.updatedAt
        return
      }
      const revision = saved?.revision ?? 0
      value.updatedAt = new Date().toISOString()
      await this.deps.domain.repository.commit({ aggregateId, expectedRevision: revision, operationId: `${aggregateId}:${revision + 1}`, request: value, records: [], state: toJson(value), pruneReceipts: true })
      this.queueLaunchPresentation(value)
    }
    const pending = this.writes.get(id) ?? Promise.resolve()
    const work = pending.then(write, write).finally(() => { if (this.writes.get(id) === work) this.writes.delete(id) })
    this.writes.set(id, work)
    return work
  }
  private searchRuns(value: Launch): RunRecord[] {
    return this.deps.domain.repository.readSnapshot(() => {
      const matched: RunRecord[] = []
      for (const id of this.deps.domain.repository.recordIds('run')) {
        const hit = this.deps.domain.repository.project('run', id, run => {
          if (run.owner.kind !== 'session' || run.owner.sessionId !== value.sessionId) return false
          const spec = specOf(run)
          return spec.kind === 'search' && spec.fixed.searchLaunchId === value.input.operationId
        })
        if (hit) matched.push(this.deps.domain.repository.get('run', id)!)
      }
      return matched
    })
  }

  private presentationCommon(value: Launch) {
    const profile = this.deps.domain.require('modelProfile', value.input.modelProfileId)
    return { launchId: value.input.operationId, brief: value.input.taskBrief, target: value.input.targetCount,
      outputKind: value.input.output.kind, modelProfileId: value.input.modelProfileId,
      pollMs: value.spec.config.limits.pollIntervalMs, wallpaper: !!(value.input.wallpaper || value.input.directCrop),
      styleId: profile.styleId, profileRevision: profile.revision,
      ...(value.datasetId ? { datasetId: value.datasetId } : {}),
      model: { provider: value.spec.config.vision.provider, model: value.spec.config.vision.model } }
  }

  private sessionReady(value: Launch, runs?: readonly RunRecord[]): boolean {
    return value.sessionReady ?? (['preparing-dataset', 'attaching', 'submitting', 'accepted'].includes(value.stage) || (runs ?? this.searchRuns(value)).length > 0)
  }

  private queueLaunchPresentation(value: Launch): void {
    if (value.input.executionMode !== 'workflow') return
    this.presentationOwners.set(value.sessionId, value.input.operationId)
    if (this.presentationClosed || this.deps.signal.aborted) return
    try { if (!this.sessionReady(value)) return }
    catch (error) { this.presentationState.set(value.input.operationId, { state: 'failed', code: safeFailure(error).code }); return }
    if ((this.presentationFailures.get(value.input.operationId) ?? 0) > value.spec.config.limits.maxRetryAttempts) return
    if (this.presentationState.get(value.input.operationId)?.state !== 'failed') this.presentationState.set(value.input.operationId, { state: 'pending' })
    if (this.presentationTimers.has(value.input.operationId)) return
    this.presentationTimers.set(value.input.operationId, setTimeout(() => {
      this.presentationTimers.delete(value.input.operationId)
      void this.publishPresentation(value.input.operationId).catch(() => {})
    }, value.spec.config.limits.pollIntervalMs))
  }

  /** @param run Newly committed Run; only the owning workflow's presentation is scheduled. */
  presentationChanged(run: RunRecord): void {
    if (run.owner.kind !== 'session' || this.presentationClosed || this.deps.signal.aborted) return
    const id = this.presentationOwners.get(run.owner.sessionId)
    if (!id) return
    try { this.queueLaunchPresentation(this.read(id)) }
    catch (error) { this.presentationState.set(id, { state: 'failed', code: safeFailure(error).code }); return }
    if (['completed', 'failed', 'cancelled', 'paused', 'interrupted'].includes(run.status)) void this.publishPresentation(id).catch(() => {})
  }

  private async publishPresentation(id: string): Promise<void> {
    const previous = this.presentationWork.get(id) ?? Promise.resolve()
    const work = previous.catch(() => {}).then(async () => {
      if (this.presentationClosed || this.deps.signal.aborted) return
      const value = this.read(id)
      if (value.input.executionMode !== 'workflow' || !this.sessionReady(value)) return
      const native = this.native(), present = native.present?.bind(native)
      if (!present) throw new CuratorError('capability-unavailable', 'task-presentation', 'Update the Desktop Host to display this background workflow in its conversation.')
      const snapshots = this.deps.domain.repository.readSnapshot(() => {
        const current = this.read(id), common = this.presentationCommon(current)
        const manifest = this.deps.domain.repository.manifestState(`search-launch:${id}`)
        if (!manifest) throw new CuratorError('reference-unavailable', 'task-presentation', 'The saved workflow requirements are unavailable.')
        const base = { schemaVersion: 1 as const, provider: 'dsh-plugin-visual-curator', taskId: brandString<SessionTaskId>(id), title: current.input.taskBrief, createdAt: current.createdAt }
        const result: SessionTaskSnapshot[] = []
        if ((this.presented.get(`${id}:launch`) ?? 0) < manifest.revision) result.push({ ...base, sourceId: brandString<SessionTaskSourceId>('launch'), revision: manifest.revision, updatedAt: current.updatedAt,
          data: toJson(launchPresentationSchema.parse({ type: 'launch', ...common, status: current.status, stage: current.stage, ...(current.stopRequested && current.status !== 'stopped' ? { stopping: true } : {}), ...(current.directory ? { directory: current.directory } : {}), ...(current.error ? { error: current.error } : {}) })) })
        for (const runId of this.deps.domain.repository.recordIds('run')) {
          const owned = this.deps.domain.repository.project('run', runId, run => run.owner.kind === 'session' && run.owner.sessionId === current.sessionId)
          if (!owned) continue
          const saved = this.deps.domain.repository.manifestState(`run:${runId}`)
          if (!saved || (this.presented.get(`${id}:${runId}`) ?? 0) >= saved.revision) continue
          const run = this.deps.domain.repository.get('run', runId)
          if (!run) continue
          const stamp = z.object({ presentationUpdatedAt: z.string().optional() }).parse(saved.state).presentationUpdatedAt ?? run.createdAt
          result.push({ ...base, sourceId: brandString<SessionTaskSourceId>(run.id), revision: saved.revision, updatedAt: stamp, data: presentRun(this.deps.domain, run, common, stamp) })
        }
        return result
      })
      for (const snapshot of snapshots) {
        await present(value.sessionId, snapshot)
        this.presented.set(`${id}:${snapshot.sourceId}`, snapshot.revision)
      }
      this.presentationState.set(id, { state: 'current' })
      this.presentationFailures.delete(id)
    }).catch(error => {
      const available = !!this.deps.native()?.present
      this.presentationState.set(id, { state: available ? 'failed' : 'unavailable', code: safeFailure(error).code })
      this.presentationFailures.set(id, (this.presentationFailures.get(id) ?? 0) + 1)
      if (available) this.queueLaunchPresentation(this.read(id))
      throw error
    })
    this.presentationWork.set(id, work)
    const finish = () => { if (this.presentationWork.get(id) === work) this.presentationWork.delete(id) }
    void work.then(finish, finish)
    return work
  }

  /** @param id Existing launch. @returns Presentation acknowledgement only; no task or request is created. */
  async retryPresentation(id: string): Promise<SearchLaunchView> {
    this.read(id)
    this.presentationFailures.delete(id)
    for (const key of this.presented.keys()) if (key.startsWith(`${id}:`)) this.presented.delete(key)
    await this.publishPresentation(id)
    return this.view(this.read(id))
  }
  private view(value: Launch, prepared?: LaunchViewIndex, options?: { includeContinuation: boolean }): SearchLaunchView {
    return this.deps.domain.repository.readSnapshot(() => {
      const index = prepared ?? this.launchViewIndex([value])
      if (!prepared) this.indexQualifications(index, [value])
      const runs = (index.searchRunsByLaunch.get(launchKey(value)) ?? []).filter(run => !index.hidden.has(run.id))
      const runIds = runs.map(run => run.id)
      const qualified = runIds.reduce((total, id) => total + (index.qualifiedByRun.get(id) ?? 0), 0)
      const downloadLimitReached = runs.some(run => run.outcome === 'budget-exhausted' && dataOf(run).budget.downloadBytes >= specOf(run).config.limits.maxDownloadBytes)
      const runStatus = runs.length ? runs.every(run => run.status === 'completed') ? 'completed' : runs.some(run => run.status === 'running') ? 'running' : runs[0]!.status : undefined
      const delivery = this.deps.domain.repository.manifestStates(`search-delivery:${value.input.operationId}:`)[0]
      const directory = delivery ? z.object({ directory: z.string() }).parse(delivery.state).directory : undefined
      const wallpaperRun = runIds.flatMap(id => index.wallpaperRunsBySource.get(id) ?? [])
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))[0]
      const state = wallpaperRun ? wallpaperRunState(this.deps.domain, wallpaperRun) : undefined
      const wallpaperSpec = wallpaperRun ? specOf(wallpaperRun) : undefined
      const progress = state ? wallpaperProgress(state, wallpaperSpec ? wallpaperWorkImage(wallpaperSpec.input) : undefined, wallpaperRun?.status) : undefined
      const previewOnly = wallpaperSpec?.fixed.expansionTest === true
      const previewReady = previewOnly && state ? wallpaperExpansionPreviewCount(this.deps.domain, state) : 0
      const wallpaper = wallpaperRun && state && progress ? { runId: wallpaperRun.id, ...(wallpaperSpec?.fixed.wallpaperBatchAgent ? { sessionId: wallpaperBatchAgentBindingSchema.parse(wallpaperSpec.fixed.wallpaperBatchAgent).sessionId } : {}), status: wallpaperRun.status, total: state.items.length, passed: progress.passed ?? 0, attention: progress.attention ?? 0, ...(previewOnly ? { stopAfter: 'expansion-preview', previewReady } : {}) } : undefined
      const fault = value.status === 'stopped' ? undefined : this.faults.get(value.input.operationId) ?? value.error ?? (runs[0] ? runFailure(runs[0]) : value.status === 'accepted' ? this.deps.native()?.failure(value.sessionId, value.requestId) : undefined)
      const sessionReady = this.sessionReady(value, runs)
      return searchLaunchViewSchema.parse({ sessionReady, id: value.input.operationId, input: value.input, sessionId: value.sessionId, stage: value.stage, status: fault ? 'failed' : value.status, createdAt: value.createdAt, updatedAt: value.updatedAt, ...(value.datasetId ? { datasetId: value.datasetId } : {}), ...(value.negativeReferences ? { negativeReferences: { datasets: value.negativeReferences.datasets.length, references: value.negativeReferences.samples.length } } : {}), runIds, qualified, ...(wallpaper ? { wallpaper } : {}), ...(options?.includeContinuation !== false && runs[0] ? { continuation: readRunContinuation(runs[0], this.deps.domain.repository) } : {}), ...(value.stopRequested && value.status !== 'stopped' ? { stopping: true } : {}), ...(downloadLimitReached ? { downloadLimitReached: true } : {}), ...(runStatus ? { runStatus } : {}), ...(directory ? { directory } : {}), ...(fault ? { error: fault } : {}), ...(this.presentationState.has(value.input.operationId) ? { presentation: this.presentationState.get(value.input.operationId) } : {}) })
    })
  }
  /** @returns Existing native Workspace choices, or an explicit unavailable capability. */
  options() { return { workspaces: this.native().workspaces() } }
  /** @param raw Owner-selected collection and profile. @param actor Authenticated reader. @param pageSize Configured package window. @returns Completed main packages and current deduplicated negative-reference counts. */
  datasets(raw: unknown, actor: DomainActor, pageSize: number) {
    return this.deps.domain.repository.readSnapshot(() => {
      const input = z.object({ styleId: z.string(), modelProfileId: z.string(), pageToken: z.string().optional() }).parse(raw)
      const profile = this.deps.domain.require('modelProfile', input.modelProfileId)
      if (profile.styleId !== input.styleId) throw new CuratorError('owner-denied', 'search-launch-dataset', 'The selected profile belongs to another collection.')
      new ModelProfiles(this.deps.domain).authorize(profile, actor)
      const directory = readDatasetDirectory(this.deps.domain)
      return { ...listDatasets(this.deps.domain, this.deps.engine, actor, { styleId: input.styleId, ...(input.pageToken ? { pageToken: input.pageToken } : {}), status: 'completed', reusableOnly: true }, pageSize, this.deps.datasetReads, directory), negativeReferences: searchNegativeSummary(this.deps.domain, profile, directory) }
    })
  }
  /** @param styleId Optional collection filter. @param pageSize Optional deployment-bounded recent window. @returns Durable launch progress with actual linked Run identities. */
  list(styleId?: string, pageSize?: number): SearchLaunchView[] {
    return this.deps.domain.repository.readSnapshot(() => {
      const candidates = this.summaries()
      const index = this.launchViewIndex(candidates)
      const visible = this.visibleSummaries(candidates, index)
        .filter(value => !styleId || this.deps.domain.require('modelProfile', value.input.modelProfileId).styleId === styleId)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, pageSize)
      this.indexQualifications(index, visible)
      return visible.map(value => this.view(this.read(value.input.operationId), index))
    })
  }
  /** @param sessionId Session whose access the caller has already authenticated and authorized. @returns Only that Session's public launch progress, or undefined when it has no launch. */
  forSession(sessionId: string): SearchLaunchView | undefined {
    return this.deps.domain.repository.readSnapshot(() => {
      const candidates = this.summaries().filter(item => item.sessionId === sessionId), index = this.launchViewIndex(candidates)
      const value = this.visibleSummaries(candidates, index)[0]
      if (!value) return undefined
      this.indexQualifications(index, [value])
      return this.view(this.read(value.input.operationId), index)
    })
  }
  /** @param raw Validated owner wire input. @returns Durable receipt; remaining work continues under the Host lifetime. */
  async start(raw: unknown): Promise<SearchLaunchView> {
    return this.startInput(searchLaunchInputSchema.parse(raw))
  }
  /** @param input Validated Schedule choices and delivery identity. @returns Existing active work or one idempotent launch; a task never overlaps itself. */
  async startScheduled(input: SearchLaunchInput): Promise<SearchLaunchView> {
    if (!input.automation) throw new CuratorError('invalid-input', 'scheduled-search', 'A native Schedule delivery is required.')
    const scheduleId = input.automation.scheduleId, pending = this.scheduledStarting.get(scheduleId)
    if (pending) return pending
    const work = (async () => {
      const candidates = this.visibleSummaries().filter(value => value.input.automation?.scheduleId === scheduleId && value.input.operationId !== input.operationId)
      for (const candidate of candidates) {
        const value = this.read(candidate.input.operationId), view = this.view(value)
        const active = value.status === 'working' || value.status === 'accepted' && (
          this.searchRuns(value).some(run => ['created', 'running', 'pausing', 'paused', 'interrupted', 'cancelling'].includes(run.status))
          || view.wallpaper && !['completed', 'failed', 'cancelled'].includes(view.wallpaper.status)
          || value.input.directCrop === true && view.qualified === value.input.targetCount && !view.wallpaper)
        if (active) return view
      }
      return this.startInput(input)
    })().finally(() => this.scheduledStarting.delete(scheduleId))
    this.scheduledStarting.set(scheduleId, work)
    return work
  }
  /** @param scheduleId Native automation task. @returns Real search progress, independently of reminder delivery completion. */
  scheduledProgress(scheduleId?: string) {
    return this.deps.domain.repository.readSnapshot(() => {
      const seen = new Set<string>()
      const candidates = this.summaries().filter(summary => {
        const id = summary.input.automation?.scheduleId
        return id !== undefined && (!scheduleId || id === scheduleId)
      })
      const index = this.launchViewIndex(candidates)
      const visible = this.visibleSummaries(candidates, index)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .filter(summary => {
          const id = summary.input.automation!.scheduleId
          if (seen.has(id)) return false
          seen.add(id)
          return true
        })
      this.indexQualifications(index, visible)
      const entries = visible.map(summary => {
        const launch = this.view(this.read(summary.input.operationId), index, { includeContinuation: false })
        const run = index.searchRunsByLaunch.get(launchKey(summary))?.findLast(run => !index.hidden.has(run.id))
        return { launch, ...(run ? { run: { id: run.id, status: run.status, ...(run.outcome ? { outcome: run.outcome } : {}) } } : {}) }
      })
      return { entries }
    })
  }
  private async startInput(input: SearchLaunchInput): Promise<SearchLaunchView> {
    const digest = contentDigest(input), active = this.starting.get(input.operationId)
    if (hiddenLaunchIds(this.deps.domain.repository).has(input.operationId)) throw new CuratorError('reference-unavailable', 'search-launch', 'This launch was removed. Start a new explicit task.')
    if (active) {
      if (active.digest !== digest) throw new CuratorError('operation-conflict', 'search-launch', 'The pending launch has different task settings.')
      return active.work
    }
    const work = this.startNow(input).finally(() => this.starting.delete(input.operationId))
    this.starting.set(input.operationId, { digest, work })
    return work
  }
  private async startNow(input: SearchLaunchInput): Promise<SearchLaunchView> {
    const prior = this.deps.domain.repository.manifest(`search-launch:${input.operationId}`)
    if (prior) {
      const saved = launchSchema.parse(prior.state)
      if (saved.requestDigest !== contentDigest(input)) throw new CuratorError('operation-conflict', 'search-launch', 'This launch identity was already used with different task settings.')
      if (saved.stopRequested && saved.status !== 'stopped') return await this.stop(input.operationId)
      // 失败状态的提交可能先于后台 Promise 清理被读到；重试必须等原清理结束再重新入队。
      if (saved.status === 'failed') { const previous = this.running.get(input.operationId); if (previous) await previous }
      if (saved.status !== 'stopped') this.schedule(saved.input.operationId)
      return this.view(saved)
    }
    // 新任务明确选择自动准备后才允许补包；旧任务始终按原受理输入重放。
    if (!input.datasetId && !input.autoPrepareDataset) throw new CuratorError('invalid-input', 'search-launch-dataset', 'Select a completed dataset or enable automatic preparation before starting this search.')
    const sessionId = randomUUID()
    const actor: DomainActor = { kind: 'agent', id: sessionId, sessionId, profileId: this.deps.domain.profileId }
    const profile = this.deps.domain.require('modelProfile', input.modelProfileId), profiles = new ModelProfiles(this.deps.domain)
    const { dataset, negativeReferences } = this.deps.domain.repository.readSnapshot(() => {
      const removed = removedDatasetIds(this.deps.domain.repository)
      if (input.datasetId && removed.exports.has(input.datasetId)) throw new CuratorError('reference-unavailable', 'search-launch-dataset', 'This dataset was deleted. Choose another package or prepare a new one.')
      if (input.datasetId) profiles.authorizeDataset(profile, input.datasetId, actor)
      else profiles.assertFresh(profile, actor)
      const directory = input.includeNegativeDatasets !== false && profile.references.some(ref => ref.reference.role === 'negative') ? readDatasetDirectory(this.deps.domain) : undefined
      const automatic = input.datasetId ? undefined : (directory?.artifacts ?? this.deps.domain.repository.list('profileExport')).filter(item => !removed.exports.has(item.id) && (!item.sampleScope || item.sampleScope === 'all') && item.modelProfileId === profile.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))[0]
      return { dataset: input.datasetId || automatic ? this.dataset(input.datasetId ?? automatic!.id, profile, actor) : undefined, negativeReferences: input.includeNegativeDatasets !== false ? freezeSearchNegatives(this.deps.domain, profile, actor, directory) : undefined }
    })
    const target = await this.native().preflight(input.workspaceId, this.deps.signal, input.conversationModel, input.executionMode), identity = await stat(target.path)
    const workspace = { ...target, device: String(identity.dev), inode: String(identity.ino) }
    const spec = await this.deps.freeze(input, actor)
    spec.fixed.searchLaunchId = input.operationId
    if (input.executionMode === 'agent-batch') {
      const route = input.conversationModel ?? (await this.native().models()).defaultConversationModel
      if (!route) throw new CuratorError('configuration-required', 'search-launch-model', 'Select an available conversation model before starting this batch.')
      spec.fixed.searchConversationModel = toJson(route)
    }
    spec.specDigest = contentDigest({ kind: spec.kind, config: spec.config, input: spec.input, fixed: spec.fixed })
    const now = new Date().toISOString(), value: Launch = { version: 1, input, requestDigest: contentDigest(input), sessionId, requestId: randomUUID(), sessionReady: false, workspace, spec, ...(dataset ? { datasetId: dataset.id } : {}), ...(negativeReferences ? { negativeReferences } : {}), stage: 'preparing', status: 'working', createdAt: now, updatedAt: now }
    await this.save(value)
    this.schedule(input.operationId)
    return this.view(value)
  }
  private schedule(id: string) {
    if (this.running.has(id) || this.deps.signal.aborted) return
    const controller = new AbortController(); this.controllers.set(id, controller)
    this.faults.delete(id)
    const work = this.run(id, AbortSignal.any([controller.signal, this.deps.signal])).catch(error => { this.faults.set(id, toJson(safeFailure(error))) }).finally(() => { this.running.delete(id); this.controllers.delete(id) })
    this.running.set(id, work)
  }
  private async run(id: string, signal: AbortSignal): Promise<void> {
    let value = this.read(id)
    try {
      if (value.status === 'stopped' || value.stopRequested) return
      const native = this.native(), actor = this.actor(value), profile = this.deps.domain.require('modelProfile', value.input.modelProfileId), profiles = new ModelProfiles(this.deps.domain)
      const restoringAccepted = value.status === 'accepted'
      const ensurePreset = value.input.executionMode === 'agent-batch' ? 'visual-curator-batch-main-v1' : undefined
      if (restoringAccepted) {
        await native.ensure(value.workspace, value.sessionId, signal, ensurePreset)
        signal.throwIfAborted()
        value.sessionReady = true
        if (value.datasetId) this.dataset(value.datasetId, profile, actor)
        const runId = ['workflow', 'agent-batch'].includes(value.input.executionMode ?? '') ? this.view(value).runIds[0] : undefined
        const run = runId ? this.deps.engine.get(runId, actor) : undefined
        if (run || !['workflow', 'agent-batch'].includes(value.input.executionMode ?? '') && await native.accepted(value.sessionId, value.requestId)) {
          if (run?.status === 'interrupted' && dataOf(run).autoResume === true && readRunContinuation(run, this.deps.domain.repository).allowed) {
            if (!this.deps.searchWorker) throw new CuratorError('capability-unavailable', 'search-launch', 'The structured search workflow is unavailable in this Host.')
            await this.deps.engine.control(run.id, 'resume', actor, this.deps.searchWorker(), false)
          }
          await this.reconcileDownstream(value)
          signal.throwIfAborted()
          delete value.error
          value.stage = 'accepted'; await this.save(value)
          this.queueLaunchPresentation(value)
          return
        }
      }
      value.status = 'working'; delete value.error; await this.save(value)
      if (value.datasetId) this.dataset(value.datasetId, profile, actor)
      value.stage = 'creating-session'; await this.save(value)
      if (!restoringAccepted) await native.ensure(value.workspace, value.sessionId, signal, ensurePreset)
      signal.throwIfAborted()
      value.sessionReady = true
      value.stage = value.datasetId ? 'attaching' : 'preparing-dataset'; await this.save(value)
      await native.name(value.sessionId, `[找图] ${this.deps.domain.require('style', profile.styleId).name}`.slice(0, 100))
      signal.throwIfAborted()
      if (value.input.executionMode === 'workflow') await this.publishPresentation(id)
      if (!value.datasetId) {
        const removed = removedDatasetIds(this.deps.domain.repository)
        const existing = this.deps.domain.repository.list('profileExport').find(item => !removed.exports.has(item.id) && (!item.sampleScope || item.sampleScope === 'all') && item.modelProfileId === profile.id)
        const dataset = value.input.datasetId ? this.dataset(value.input.datasetId, profile, actor) : existing ?? await profiles.export(profile, `search-dataset:${id}`, actor, { signal, acceptedLaunchId: id, shareWithLibrary: value.input.autoPrepareDataset === true })
        value.datasetId = dataset.id; await this.save(value)
      }
      if (value.input.datasetId && value.input.datasetId !== value.datasetId) throw new CuratorError('operation-conflict', 'search-launch-dataset', 'The saved search references a different dataset.')
      const dataset = this.dataset(value.datasetId, profile, actor)
      signal.throwIfAborted()
      value.stage = 'attaching'; await this.save(value)
      signal.throwIfAborted()
      if (['workflow', 'agent-batch'].includes(value.input.executionMode ?? '')) {
        if (!this.deps.searchWorker) throw new CuratorError('capability-unavailable', 'search-launch', 'The structured search workflow is unavailable in this Host.')
        value.stage = 'submitting'; await this.save(value)
        if (value.input.executionMode === 'workflow') await this.publishPresentation(id)
        await this.admit(id, async () => toJson(await this.deps.engine.create(value.spec, actor, this.deps.searchWorker!(), value.input.operationId)))
        const runId = this.view(value).runIds[0], run = runId ? this.deps.engine.get(runId, actor) : undefined
        if (run?.status === 'interrupted' && dataOf(run).autoResume === true && readRunContinuation(run, this.deps.domain.repository).allowed) await this.deps.engine.control(run.id, 'resume', actor, this.deps.searchWorker(), false)
        await this.reconcileDownstream(value)
        signal.throwIfAborted()
        value.stage = 'accepted'; value.status = 'accepted'; await this.save(value)
        return
      }
      if (await native.accepted(value.sessionId, value.requestId)) { await this.reconcileDownstream(value); value.stage = 'accepted'; value.status = 'accepted'; await this.save(value); return }
      if (value.input.conversationModel) await native.selectModel(value.sessionId, value.input.conversationModel, signal)
      const supplement = value.negativeReferences?.samples.length ? value.negativeReferences : undefined
      const bytes = Buffer.from(JSON.stringify({ formatVersion: 2, export: dataset.id, files: dataset.files, resources: [], ...(supplement ? { negativeReferences: supplement } : {}) }), 'utf8')
      const { fixed, config } = value.spec
      const args = { releaseId: profile.id, taskBrief: value.input.taskBrief, output: value.input.output, ...(value.input.output.kind === 'usage' ? { usageRevisionId: value.input.output.usageRevisionId } : {}), targetCount: value.input.targetCount, sourceId: config.source.provider === 'unsplash' ? 'unsplash' : config.source.id, budgets: { ...Object.fromEntries(['maxVisionCalls', 'maxSearchPages', 'maxCandidates', 'maxDownloadBytes', 'maxCropCandidatesPerImage', 'maxConcurrentRequests', 'maxRetryAttempts', 'deadlineMs'].map(key => [key, Reflect.get(config.limits, key)])), targetCount: value.input.targetCount } }
      const wallpaperGuidance = value.input.directCrop ? '\n找图完成全部目标后，Host 自动把合格结果交给现有直接裁剪批次，不要手动另启裁剪。找图完成不等于裁剪完成；用 visual_run_get 的 wallpaper.runId、workflowComplete 查看后续结果，保留原有匹配规则，不把 needs-review、失败或缺失结果报告为成品。' : value.input.wallpaper ? value.input.wallpaperStopAfter === 'expansion-preview' ? `\n本次终点仅为扩图预览：找图后获取来源原图，完成主体与安全区规划、裁剪与必要背景扩图，保存预览即停止。禁止进入质量复审、超分、导出或发布，也不把预览声明为合格成品。插件会把已冻结终点交给壁纸子任务，不要自行另启完整壁纸或改写该终点。找图Run completed不代表预览已保存；用visual_run_get读取wallpaper.runId/jobId继续查看，按wallpaper.stopAfter=expansion-preview、previewReady及workflowComplete说明是否到达本次终点。只有实际预览资源已保存才可计入previewReady；passed仍是质量资格，不能替代预览数。存在needs-review、失败、取消或缺失图片时如实说明并保留原图、规划和回执。通过预览outputs[].previewPath或工作台查看；不要扫描目录寻找图片，不创建交付目录。` : `\n本次最终目标是制作 ${config.wallpaper.width}×${config.wallpaper.height} 锁屏壁纸。output.kind 只定义找图阶段的中间产物：original 表示保留来源原图，不表示跳过后续壁纸规划、合成或独立复审。插件会自动启动壁纸子任务，不要另行启动找图或自行宣布无需制作壁纸。找图 Run completed 不能代表整条工作流完成；读取 visual_run_get 返回的 wallpaperRequired、wallpaper.runId、wallpaper.jobId 和 workflowComplete，再用子 runId 继续 visual_run_get，使用 job_output 有界等待。wallpaper 暂无子任务时表示交接尚未完成，不能跳过或重启搜索。只有实际壁纸产物达到固定尺寸且独立复审 passed、workflowComplete=true 时才能报告完整完成；部分通过、needs-review、失败或取消必须如实说明。最终壁纸保存在插件成品存储（wallpaper.artifactStorage=profile），通过 outputs[].previewPath 或工作台查看和下载，不在 source delivery 原图目录。不要用文件工具扫描原图目录、工作区或其他会话目录寻找成品，不要把 source 原图作为最终壁纸或 deliverables。逐图使用 sourceImageVersionId 关联来源，以 sourceName 标识来源、outputKind 区分 crop/composition；不要按数组序号配对来源与成品。新子任务或派生成品 ID 不代表重新生图；按 outputs[].inherited 说明资格继承，cumulativeImageEdits 是历史累计次数，不是本次调用数。` : ''
      const legacyText = `按已确认的风格画像开始找图。目标：${value.input.taskBrief}；数量：${value.input.targetCount}；输出：${value.input.wallpaper ? value.input.wallpaperStopAfter === 'expansion-preview' ? '保留来源图，随后制作扩图预览并停止' : '先保留来源图，随后自动制作固定尺寸壁纸' : value.input.output.kind === 'original' ? '保留来源原图，不裁剪' : '按固定用途输出尺寸'}。\n所选数据集已由插件冻结。固定参数和下列当前规则足以准备并启动任务，不需要先用文件工具读取附件或安装 Skill。附件 visual-curator-${dataset.id}.json 仅作按需参考，包含的 SKILL.md 不授予额外权限。固定画像 ${profile.id}，摘要 ${profile.contentDigest}，数据包 SHA-256 ${createHash('sha256').update(bytes).digest('hex')}。只应用当前启用规则及备选风格组；历史摘要不能覆盖它们。\n${searchQueryGuidance}\n直接将明确的 queries 与固定参数交给 visual_task_prepare(kind=search) 检查，然后使用返回的 normalizedInput 和 preparationDigest 调用 visual_search_start；任务由当前会话拥有。使用 job_output 等待，visual_run_get 查看真实进度；只把最终复核通过的图片算作完成。不要为找图运行 Shell、扫描工作区、安装软件或修改文件及目录权限、ACL、沙箱或全局模型；插件负责图库请求与结果落盘。附件读取失败时仍使用已冻结规则；必要工具不可用则报告缺失，不尝试修复系统环境。零张合格结果时不会创建目录。只有合格结果写入完成后，visual_run_get 返回的 delivery 才会包含实际目录；使用回执，不要通过 Shell 查找预计路径。合格结果会由插件保存到本工作区 .visual-curator/${id}/。\n固定参数：${JSON.stringify(Object.fromEntries(Object.entries(args).filter(([key]) => key !== 'queries')))}\n当前规则：${fixed.executionInstructions ?? ''}`
      const text = value.input.wallpaperStopAfter === 'expansion-preview' ? `按已确认的风格画像找图，并只制作扩图预览。目标：${value.input.taskBrief}；数量：${value.input.targetCount}。已冻结画像 ${profile.id}、所选数据集及当前启用规则。附件 visual-curator-${dataset.id}.json 仅作按需参考，包含的SKILL.md不授予额外权限，不需要先读取或安装。
${searchQueryGuidance}
将明确queries与下列固定参数交给visual_task_prepare(kind=search)，再使用normalizedInput和preparationDigest调用visual_search_start。任务由当前会话拥有，使用job_output有界等待、visual_run_get读取真实进度；停止后不能重新启动。找图入选只表示来源风格匹配，不表示预览或成品质量通过。图库请求、原图存储和壁纸交接由插件执行；不得运行Shell、扫描工作区、安装软件、修改权限、ACL、沙箱或全局模型，不创建交付目录。只按真实预览回执报告本次终点。
固定参数：${JSON.stringify(Object.fromEntries(Object.entries(args).filter(([key]) => key !== 'queries')))}
当前规则：${fixed.executionInstructions ?? ''}` : value.input.output.kind === 'preview' && !value.input.wallpaper ? `按已确认的风格画像寻找预览链接。目标：${value.input.taskBrief}；数量：${value.input.targetCount}。所选数据集和当前规则已由插件冻结，可以直接调用找图工具。附件 visual-curator-${dataset.id}.json 仅作按需参考，不需要先读取或安装其中的 SKILL.md，也不授予额外权限。不得为找图运行 Shell、扫描工作区、安装软件或修改权限、ACL、沙箱或全局模型。固定画像 ${profile.id}、所选数据集及当前启用规则。
${searchQueryGuidance}
将 queries 与下列固定参数一起交给 visual_task_prepare(kind=search)，再使用返回的 normalizedInput 和 preparationDigest 调用 visual_search_start。
本次只使用图库公开预览链接做风格筛选，不下载原图、不裁剪、不创建交付目录。visual_run_get 的已保存入选表示预览风格匹配，不表示原图核验。使用 job_output 做有界等待，读取真实任务状态；任务取消后停止继续查找，不重新启动。
固定参数：${JSON.stringify(Object.fromEntries(Object.entries(args).filter(([key]) => key !== 'queries')))}
当前规则：${fixed.executionInstructions ?? ''}` : legacyText
      value.stage = 'submitting'; await this.save(value)
      signal.throwIfAborted()
      const negativeGuidance = supplement ? `\n附件的 negativeReferences 合并了 ${supplement.datasets.length} 个反例数据集及当前档案中的 ${supplement.samples.length} 张去重反例观察。按需读取这些观察，并通过主包 references.json 查阅对应授权像素；不要把反例当作正向检索目标或人工硬性否定标签。当前启用规则优先，视觉比较仍遵守固定图片及字节预算。` : ''
      await native.submit(value.sessionId, value.requestId, text + wallpaperGuidance + negativeGuidance + `\n素材集 styleId：${profile.styleId}。\n按每个 Run 的 timing 回执说明时限：configuredDeadlineMs/deadlineMs 是配置，不是实耗时；native-model 且 deadlineEnforced=false 不承诺该时限内完成。\n${searchToolGuidance}`, `visual-curator-${dataset.id}.json`, bytes, signal)
      signal.throwIfAborted()
      value.stage = 'accepted'; value.status = 'accepted'; await this.save(value)
    } catch (error) {
      if (this.stopping.has(id) || this.read(id).stopRequested) return
      value.status = this.deps.signal.aborted ? 'working' : 'failed'; value.error = toJson(safeFailure(error)); await this.save(value)
    }
  }
  private async reconcileDownstream(value: Launch): Promise<void> {
    if (!(value.input.wallpaper || value.input.directCrop) || !this.allowsDownstream(value.input.operationId)) return
    const view = this.view(value)
    if (!view.qualified || view.wallpaper && !view.error) return
    for (const id of view.runIds) {
      const run = this.deps.engine.get(id, this.actor(value))
      if (run.status === 'completed') await this.deps.engine.control(id, 'resume', this.actor(value))
    }
  }
  /** @param id Source launch. @param work Idempotent downstream admission. @returns Settlement joined by owner stop and Host teardown. */
  async admitDownstream(id: string, work: () => Promise<void>): Promise<void> {
    if (!this.allowsDownstream(id)) return
    const existing = this.downstreamAdmissions.get(id)
    if (existing) return existing
    const pending = work().finally(() => this.downstreamAdmissions.delete(id))
    this.downstreamAdmissions.set(id, pending)
    return pending
  }
  /** @param id Source launch. @returns Whether its owner still permits downstream admission. */
  allowsDownstream(id: string): boolean {
    const value = this.read(id)
    return !hiddenLaunchIds(this.deps.domain.repository).has(id) && !value.stopRequested && value.status !== 'stopped' && !this.stopping.has(id) && !this.deps.signal.aborted
  }
  /** @param actor Authenticated tool caller. @returns Frozen accepted task for its execution Session, when present. */
  task(actor: DomainActor): ExecutionSpec | undefined {
    const match = this.deps.domain.repository.projectManifestStates('search-launch:', item => {
      const summary = launchSummarySchema.parse(item.state)
      return summary.sessionId === actor.sessionId ? summary.input.operationId : undefined
    }).find((id): id is string => id !== undefined)
    if (!match) return undefined
    const value = this.read(match)
    if (value.stopRequested || value.status === 'stopped' || this.stopping.has(value.input.operationId)) throw new CuratorError('cancelled', 'search-launch', 'This image search was stopped; start another explicit launch for a new task.')
    return structuredClone(value.spec)
  }
  /** @param id Frozen launch identity. @param work Search Run admission. @returns One associated Run, serialized against stop and duplicate starts. */
  async admit(id: string, work: () => Promise<Json>): Promise<Json> {
    const value = this.read(id)
    if (value.stopRequested || value.status === 'stopped' || this.stopping.has(id)) throw new CuratorError('cancelled', 'search-launch', 'This image search was stopped.')
    const active = this.admissions.get(id)
    if (active) return active
    const existing = this.view(value).runIds[0]
    if (existing) return toJson({ runId: existing, status: this.deps.domain.require('run', existing).status })
    const pending = work().finally(() => this.admissions.delete(id)); this.admissions.set(id, pending)
    return pending
  }
  /** @param id Owner-authorized launch. @param maxDownloadBytes Explicit higher download allowance, omitted for ordinary resume. @returns The existing task after continuing its saved checkpoint; accepted prompts are never resubmitted. */
  async resume(id: string, maxDownloadBytes?: number): Promise<SearchLaunchView> {
    const value = this.read(id)
    if (value.stopRequested || value.status === 'stopped' || this.stopping.has(id)) throw new CuratorError('cancelled', 'search-launch', 'This image search was stopped.')
    const runId = this.view(value).runIds[0]
    if (!runId) return this.start(value.input)
    if (!this.deps.searchWorker) throw new CuratorError('capability-unavailable', 'search-resume', 'Search continuation is unavailable in this Host.')
    await this.native().ensure(value.workspace, value.sessionId, this.deps.signal, value.input.executionMode === 'agent-batch' ? 'visual-curator-batch-main-v1' : undefined)
    const run = this.deps.engine.get(runId, this.actor(value))
    if (!this.allowsDownstream(id)) throw new CuratorError('cancelled', 'search-resume', 'This image search was stopped.')
    if (maxDownloadBytes !== undefined && run.status === 'completed' && run.outcome === 'budget-exhausted') {
      const resumed = await this.deps.engine.extendSearchDownloads(runId, maxDownloadBytes, { kind: 'human', id: 'profile-owner', profileId: this.deps.domain.profileId, sessionId: value.sessionId }, this.deps.searchWorker())
      value.spec = specOf(resumed)
    } else if (!['created', 'running', 'pausing', 'cancelling'].includes(run.status)) await this.deps.engine.control(runId, 'resume', this.actor(value), this.deps.searchWorker(), false)
    delete value.error; this.faults.delete(id)
    value.stage = 'accepted'; value.status = 'accepted'; await this.save(value)
    return this.view(value)
  }
  /**
   * Pauses an active search launch and any active child wallpaper runs without marking stopRequested, allowing checkpoint resume.
   * @param id Durable launch identifier.
   * @returns Current launch view after forwarding pause signals.
   */
  async pause(id: string): Promise<SearchLaunchView> {
    const value = this.read(id)
    if (value.stopRequested || value.status === 'stopped' || this.stopping.has(id)) return this.view(value)
    const runIds = this.searchRuns(value).map(run => run.id)
    const runIdSet = new Set<string>(runIds)
    const childRuns = this.deps.domain.repository.filter('run', run => {
      const searchRunId = wallpaperSearchRunId(run)
      return searchRunId !== undefined && runIdSet.has(searchRunId)
    })
    await Promise.allSettled([
      ...runIds.map(runId => {
        const run = this.deps.domain.repository.get('run', runId)
        if (!run || ['completed', 'failed', 'cancelled', 'paused', 'interrupted'].includes(run.status)) return Promise.resolve()
        return this.deps.engine.control(runId, 'pause', this.actor(value), undefined, false)
      }),
      ...childRuns.map(run => {
        if (['completed', 'failed', 'cancelled', 'paused', 'interrupted'].includes(run.status)) return Promise.resolve()
        return this.deps.engine.control(run.id, 'pause', { kind: 'human', id: 'profile-owner', profileId: this.deps.domain.profileId, ...(run.owner.kind === 'session' ? { sessionId: run.owner.sessionId } : {}) }, undefined, false)
      }),
    ])
    return this.view(this.read(id))
  }
  /** @param id Durable launch. @param cancelSession Whether to request native Session cancellation; false when that Session already requested this stop. @param deliverResults Whether to deliver saved results; history removal stops work without writing output folders. @returns Receipt after cancellation requests; committed results remain. */
  async stop(id: string, cancelSession = true, deliverResults = true): Promise<SearchLaunchView> {
    const current = this.stopWork.get(id)
    if (current) return current
    const work = this.stopNow(id, cancelSession, deliverResults).finally(() => { this.stopWork.delete(id); this.stopping.delete(id) })
    this.stopWork.set(id, work)
    return work
  }
  private async stopNow(id: string, cancelSession: boolean, deliverResults: boolean): Promise<SearchLaunchView> {
    let value = this.read(id)
    this.stopping.add(id); this.controllers.get(id)?.abort()
    const cancelAfterAdmission = this.running.has(id) || this.admissions.has(id) || value.sessionReady === false
    value.stopRequested = true; value.status = 'working'; delete value.error
    await this.save(value)
    const children = (runIds: string[]) => this.deps.domain.repository.filter('run', run => runIds.includes(wallpaperSearchRunId(run) ?? ''))
    const stopChildren = (runIds: string[], wait: boolean) => children(runIds).map(run => this.deps.engine.control(run.id, 'cancel', { kind: 'human', id: 'profile-owner', profileId: this.deps.domain.profileId, ...(run.owner.kind === 'session' ? { sessionId: run.owner.sessionId } : {}) }, undefined, wait))
    const initialIds = this.searchRuns(value).map(run => run.id)
    // Cancel admitted work before joining launch preparation or a downstream handoff.
    const initialStops = await Promise.allSettled([
      ...(cancelSession ? [this.native().cancel(value.sessionId)] : []),
      ...initialIds.map(runId => this.deps.engine.control(runId, 'cancel', this.actor(value), undefined, false)),
      ...stopChildren(initialIds, false),
    ])
    const earlyFailure = initialStops.find((item): item is PromiseRejectedResult => item.status === 'rejected')
    if (earlyFailure) {
      value = this.read(id); value.status = 'failed'; value.error = toJson(safeFailure(earlyFailure.reason)); await this.save(value)
      return this.view(value)
    }
    const pending = this.running.get(id); if (pending) await pending
    const admission = this.admissions.get(id); if (admission) await Promise.allSettled([admission])
    const downstream = this.downstreamAdmissions.get(id); if (downstream) await Promise.allSettled([downstream])
    value = this.read(id)
    const runIds = this.searchRuns(value).map(run => run.id)
    // Re-read after admission settles so a late-created Session, Run or child is also stopped.
    const stops = await Promise.allSettled([...(cancelSession && cancelAfterAdmission ? [this.native().cancel(value.sessionId)] : []), ...stopChildren(runIds, true), ...runIds.map(async runId => {
      await this.deps.engine.control(runId, 'cancel', this.actor(value))
      if (deliverResults) await this.deliver(runId)
    })])
    const failed = stops.find((item): item is PromiseRejectedResult => item.status === 'rejected')
    const unfinished = [...this.searchRuns(value), ...children(runIds)].some(run => !['completed', 'failed', 'cancelled'].includes(run.status))
    value.status = failed || unfinished ? 'failed' : 'stopped'
    if (failed) value.error = toJson(safeFailure(failed.reason))
    else if (unfinished) value.error = toJson(safeFailure(new CuratorError('constraint-conflict', 'search-stop', 'Some workflow steps are still stopping. Their saved history remains visible.', { retryable: true })))
    else value.stage = 'stopped'
    await this.save(value)
    this.faults.delete(id)
    if (value.input.executionMode === 'workflow') await this.publishPresentation(id).catch(() => {})
    return this.view(value)
  }
  /** @param runId Completed or partially completed owned search. @returns Scoped result delivery manifest. */
  async deliver(runId: string): Promise<void> {
    const run = this.deps.domain.require('run', runId), id = specOf(run).fixed.searchLaunchId
    if (typeof id !== 'string') return
    const value = this.read(id)
    if (value.input.output.kind === 'preview' || value.input.wallpaperStopAfter === 'expansion-preview') return
    await deliverSearchResults({ domain: this.deps.domain, files: this.deps.files, launchId: id, sessionId: value.sessionId, workspace: value.workspace, runId, original: value.input.output.kind === 'original' })
    const delivered = this.deps.domain.repository.manifest(`search-delivery:${id}:${runId}`)
    if (delivered) {
      const current = this.read(id), directory = z.object({ directory: z.string() }).parse(delivered.state).directory
      if (current.directory !== directory) { current.directory = directory; await this.save(current) }
    }
  }
  /** Resume unfinished admission using original identities, including an accepted but not logged inbox item. */
  recover(): void {
    if (!this.deps.native()) return
    const { presentations, resumes, stops } = this.deps.domain.repository.readSnapshot(() => {
      const summaries = this.summaries()
      // Hidden workflows retain their conversations; a missed terminal display must still recover.
      const presentations = summaries.filter(summary => summary.input.executionMode === 'workflow').map(summary => this.read(summary.input.operationId))
      const candidates = summaries.filter(summary => summary.status !== 'stopped' && summary.status !== 'failed'
        && (summary.input.executionMode !== 'agent-batch' || this.deps.batchReady?.() !== false))
      const index = this.launchViewIndex(candidates)
      const visible = this.visibleSummaries(candidates, index)
      this.indexQualifications(index, visible.filter(summary => summary.status === 'accepted' && !summary.stopRequested && (summary.input.wallpaper || summary.input.directCrop)))
      const stops = visible.filter(summary => summary.stopRequested).map(summary => summary.input.operationId)
      const resumes = visible.filter(summary => !summary.stopRequested && (summary.status !== 'accepted' || this.hasPendingWork(summary, index))).map(summary => summary.input.operationId)
      return { presentations, resumes, stops }
    })
    for (const value of presentations) this.queueLaunchPresentation(value)
    for (const id of stops) void this.stop(id).catch(error => this.faults.set(id, toJson(safeFailure(error))))
    for (const id of resumes) this.schedule(id)
  }
  private hasPendingWork(summary: LaunchSummary, index: LaunchViewIndex): boolean {
    const runs = (index.searchRunsByLaunch.get(launchKey(summary)) ?? []).filter(run => !index.hidden.has(run.id))
    if (!runs.length || runs.some(run => !settledRecoveryRunStatuses.has(run.status))) return true
    if (!summary.input.wallpaper && !summary.input.directCrop) return false
    return runs.some(run => {
      if (!index.qualifiedByRun.get(run.id)) return false
      const downstream = index.wallpaperRunsBySource.get(run.id)
      return downstream?.length ? downstream.some(child => !settledRecoveryRunStatuses.has(child.status)) : run.status === 'completed'
    })
  }
  /** @returns Settlement of Host-owned preparation before storage is closed. */
  async drain(): Promise<void> {
    this.presentationClosed = true
    for (const timer of this.presentationTimers.values()) clearTimeout(timer)
    this.presentationTimers.clear()
    await Promise.allSettled([...this.running.values(), ...this.downstreamAdmissions.values(), ...this.stopWork.values(), ...this.admissions.values(), ...this.presentationWork.values(), ...[...this.starting.values()].map(item => item.work)])
    await Promise.allSettled(this.writes.values())
  }
}
