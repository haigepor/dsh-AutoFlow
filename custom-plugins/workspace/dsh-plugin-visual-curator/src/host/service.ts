import { SearchOriginals } from './search-originals.ts'
import { effectiveReviewReferenceRole, isMatchingRule, referenceFeedbackRole } from '../shared/reference-semantics.ts'
import { runResultFilterSchema } from '../shared/search-feedback.ts'
import { planReferenceAnalysis } from './reference-state.ts'
import { selectAnalysisReferences } from '../shared/reference-state.ts'
import { analysisScopeSchema, datasetScopeSchema } from '../shared/datasets.ts'
import { importTaskReferences, readTaskReferences, referenceTask, validateTaskReferences } from './task-references.ts'
import { taskReferenceReadSchema, taskReferenceImportSchema, type TaskReferenceImport } from '../shared/task-references.ts'
/** Shared business provider for authenticated workbench actions and the Agent tools. */
import type { Context } from '@deepseek-ai/cordis'
import { ReasoningEffortId } from '@deepseek-ai/dsh-llm'
import type { ProfileContext } from '@deepseek-ai/dsh-app-boot'
import type { CredentialProvider } from '@deepseek-ai/dsh-credentials'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import type { JobRegistry } from '@deepseek-ai/dsh-jobs'
import type { DomainFacility } from '@deepseek-ai/dsh-storage-domain'
import type { ConfigEditor } from '@deepseek-ai/dsh-config-editor'
import type { SessionStore } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-session-persistence'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { brandString } from '@deepseek-ai/dsh-brand'
import type {} from '@deepseek-ai/dsh-config-editor'
import type {} from '@deepseek-ai/dsh-app-boot'
import type {} from '@deepseek-ai/dsh-credentials'
import { createHash, randomUUID } from 'node:crypto'
import { addAbortListener } from 'node:events'
import { join, resolve } from 'node:path'
import { z } from 'zod'
import { openCuratorDomain, type CuratorDomain } from '../domain/curator.ts'
import { contentDigest } from '../domain/repository.ts'
import { ModelProfiles, profileSaveSchema } from '../domain/model-profile.ts'
import { styleAnalysisOf } from '../shared/style-analysis.ts'
import { AssetFiles, resolveCrop } from '../media/index.ts'
import { CuratorError } from '../shared/errors.ts'
import { readAnalysisInput } from './analysis-input.ts'
import { readAnalysisDetail } from './analysis-detail.ts'
import { assetSchema, imageVersionSchema, jsonSchema, recipeSchema, draftSchema, feedbackContextSchema, subjectSchema, styleStandardSchema, type DomainActor, type Json, type Rule, type EvaluationRecipe, type CuratorRecord, type ProfileExport, type ExportSnapshot, type StyleStandard, type RunRecord } from '../shared/model.ts'
import { agentOperations, type ClientActionInput } from '../client/contract.ts'
import { wallpaperProtectedBounds } from '../shared/wallpaper-geometry.ts'
import { searchQualityV8Schema } from './search-quality.ts'
import { resolveConfig, resolveCurrentConfig, configRevision, reviewerRevision, searchScreeningPolicySchema, type CuratorConfig } from './config.ts'
import { runAggregateId, RunEngine, executionSchema, dataOf, specOf, toJson, safeFailure, taskTiming, readRunContinuation, type ExecutionSpec, type Worker } from './runtime.ts'
import { ProviderFactory, sourceIdentity } from './providers.ts'
import { GalleryService } from './gallery.ts'
import { GalleryReferenceTasks } from './gallery-tasks.ts'
import { galleryTaskIdSchema } from '../shared/gallery-task.ts'
import { referencedImageStorageFiles } from './image-storage.ts'
import { imageStorageCatalog } from './image-storage-management.ts'
import { imageStorageDeleteSchema, imageStorageFileIdSchema } from '../shared/image-storage.ts'
import { ImageStorageMigration } from './image-storage-migration.ts'
import { galleryMediaUrlSchema } from '../shared/gallery.ts'
import { referencePage } from './reference-pages.ts'
import { GalleryLogins, type GalleryLoginBrowser } from './gallery-login.ts'
import { launchGalleryLogin } from './gallery-login-browser.ts'
import type { UnsplashApi } from '../media/unsplash.ts'
import { decodeUpload, importedRecords } from './imports.ts'
import { listLocalReferences } from './local-references.ts'
import { pickNativeDirectory } from '@deepseek-ai/dsh-host-directory-picker-native'
import { pickNativeDirectories, pickNativeImages, pickNativeReferences } from '@deepseek-ai/dsh-host-directory-picker-native/native-picker'
import { createCropWorker, createCropProcessor } from './crop-workflow.ts'
import { createSearchWorker } from './search-workflow.ts'
import { searchAgentSkillsV4 } from '../shared/search-agent.ts'
import { createDataWorker } from './data-workflows.ts'
import { createAnalysisAgentBatch } from './analysis-agent-batch.ts'
import { analysisAgentSkills } from '../shared/analysis-agent.ts'
import { compileStyleInstructions, executionStandard } from './style-execution.ts'
import { projectSnapshot, projectStyle, projectStyles, projectRun, projectConfiguration, projectAnalysisTasks, projectProfileSelection } from './projection.ts'
import { deleteTaskHistory, hiddenTaskIds } from './task-history.ts'
import { analysisFollowResponse } from './analysis-follow.ts'
import { listVisionModels, requireVisionModel } from './vision-models.ts'
import { compactStyleSummary } from './context-compaction.ts'
import { createDatasetReads, deleteDataset, listDatasets, readDataset } from './datasets.ts'
import { readSearchBatches, deleteSearchBatch } from './search-batches.ts'
import { searchOutputSchema, searchLaunchInputSchema } from '../shared/search-launch.ts'
import { ReferenceOrganization } from './reference-organization.ts'
import { WorkflowHistory } from './workflow-history.ts'
import { SearchLaunches } from './search-launch.ts'
import { normalizeUnsplashQueries } from './search-query-plan.ts'
import { freezeSearchExclusions, searchHistoryCandidates, searchHistoryReviews, searchHistoryRuns } from './search-exclusions.ts'
import { createPreviewReads, remotePreviewLocation } from './preview-cache.ts'
import { createAnalysisTaskReads } from './analysis-task-reads.ts'
import { nativeSearchSessions, type NativeSearchSessions } from './native-search-session.ts'
import { originalSearchResult } from './search-results.ts'
import { ServerQueue } from './server-queue.ts'
import { ServerReferences } from './server-references.ts'
import { ScheduledPipelines, automaticDirectCropName, type PipelineVisionModelOverride } from './scheduled-pipeline.ts'
import { scheduledPipelineLaunchSchema } from '../shared/scheduled-pipeline.ts'
import { DirectCropTasks, isDirectCropRun } from './direct-crop.ts'
import { directCropStartSchema } from '../shared/direct-crop.ts'
import { cropTestBindingSchema } from '../shared/crop-test.ts'
import { CropTests } from './crop-test.ts'
import { createCropTestSessions, type CropTestSessions } from './native-crop-test-session.ts'
import { createWallpaperPreparationSessions, type WallpaperPreparationSessions } from './native-wallpaper-preparation-session.ts'
import { WallpaperPreparations } from './wallpaper-preparation.ts'
import { createWallpaperInspectionSessions, type WallpaperInspectionSessions } from './native-wallpaper-inspection.ts'
import { createNativeWallpaperBatchAgent, wallpaperBatchAgentBindingSchema, type WallpaperBatchAgents } from './native-wallpaper-batch-agent.ts'
import { createSubagentScheduler, type SubagentScheduler } from './subagent-scheduler.ts'
import { wallpaperPreparationBindingSchema } from '../shared/wallpaper-preparation.ts'
import { officialImageProviderId, openOfficialImageProvider } from './official-image-provider.ts'
import { WallpaperWorkflows, isWallpaperRun } from './wallpaper-workflow.ts'
import { WallpaperExperienceStore } from './wallpaper-experience.ts'
import { wallpaperCanCancel, wallpaperPendingDecision, wallpaperWorkImage, wallpaperSettingsSchema, wallpaperStateSchema, wallpaperProgress, wallpaperAttemptReview, wallpaperVerdict } from '../shared/wallpaper.ts'
import { wallpaperSearchRunId, wallpaperBatch, wallpaperAcceptsWork, canReadWallpaperChild, wallpaperCanvasState, wallpaperRunState, wallpaperExpansionPreview, wallpaperExpansionPreviewCount } from './wallpaper-state.ts'
import type {} from '@deepseek-ai/dsh-compaction'

const actionSchema = z.strictObject({ operation: z.string().min(1), args: z.record(z.string(), jsonSchema) })
const startSchema = z.object({ operationId: z.string().min(1), releaseId: z.string().min(1), datasetId: z.string().min(1).optional(), usageRevisionId: z.string().min(1).optional(), output: searchOutputSchema.optional(), taskBrief: z.string().min(1).max(4000), budgets: z.record(z.string(), z.number()).optional(), sourceId: z.string().optional(), imageVersionId: z.string().optional(), imageVersionIds: z.array(z.string()).optional(), queries: z.array(z.string().min(1).max(4096)).optional(), targetCount: z.number().int().positive().optional(), protectedContent: z.array(z.string().min(1)).optional(), rect: z.unknown().optional(), includeInLearning: z.boolean().optional(), allowWarning: z.boolean().optional(), runId: z.string().optional() })
const uploadSchema = z.strictObject({ operationId: z.string().min(1), styleId: z.string().min(1), expectedRevision: z.number().int().positive(), bytesAllowed: z.boolean().default(false), files: z.array(z.strictObject({ name: z.string().min(1).max(1024), mime: z.string(), base64: z.string(), role: z.enum(['positive', 'negative', 'undecided']), intent: z.enum(['overall', 'dimensions']), dimensions: z.array(z.enum(['color', 'lighting', 'texture', 'subject', 'composition', 'density', 'depth'])) })).min(1) })

/** Same-process fixture dependencies never come from Client, tool or configuration JSON. */
export interface CuratorServiceDependencies {
  nativeSessions?: NativeSearchSessions
  inspectionSessions?: WallpaperInspectionSessions
  batchAgents?: WallpaperBatchAgents
  openDomain?: (files: AssetFiles) => Promise<CuratorDomain>
  providers?: Pick<ProviderFactory, 'vision' | 'source' | 'media'> & Partial<Pick<ProviderFactory, 'dispose'>>
  pickLocalPaths?: (kind: 'file' | 'folder' | 'folders' | 'references', title: string, signal: AbortSignal) => Promise<string[] | null>
  galleryApi?: (config: CuratorConfig, accountId?: string, provisionalRef?: string, provisionalCookie?: string) => Promise<UnsplashApi>
  galleryMedia?: import('../media/index.ts').HttpClient
  serverReferenceHttp?: import('../media/index.ts').HttpClient
  launchGalleryLogin?: (config: CuratorConfig, signal: AbortSignal) => Promise<GalleryLoginBrowser>
}
/** Minimal Host capabilities used by this provider; Cordis owns their actual implementations. */
export interface CuratorHost {
  get?: Context['get']
  effect?: Context['effect']
  llm?: import('@deepseek-ai/dsh-llm').LlmRuntime
  attachments?: import('@deepseek-ai/dsh-attachment').AttachmentStore
  fiber?: Pick<Context['fiber'], 'entry'>
  profileContext: Pick<ProfileContext, 'dir'>
  credentials: Pick<CredentialProvider, 'resolve' | 'set'>
  jobs: Pick<JobRegistry, 'start'>
  storageDomain: Pick<DomainFacility, 'open'>
  configEditor: Pick<ConfigEditor, 'entries' | 'edit'>
  sessions: Pick<SessionStore, 'get'>
}

interface ResolvedTask { kind: 'search' | 'crop'; normalized: Record<string, Json>; fixed: Record<string, Json>; config: CuratorConfig }

const sessionReadOperations = new Set(['server-reference-list', 'task-reference-list', 'snapshot', 'style-list', 'style-get', 'run-get', 'conversation-runs', 'analysis-detail', 'analysis-input', 'reference-state', 'references-list', 'datasets-list', 'dataset-get', 'profile-current', 'gallery-reference-tasks', 'search-batches', 'search-launch-list', 'wallpaper-read'])
const storageReadOperations = new Set(['snapshot', 'references-list', 'style-get', 'datasets-list', 'dataset-get', 'search-batches', 'search-batch-detail', 'direct-crop-list',
  'scheduled-pipeline-progress', 'scheduled-search-progress', 'gallery-reference-tasks', 'config-read', 'vision-models', 'search-launch-options', 'wallpaper-options', 'image-storage-read', 'server-queue-read'])

/** One provider owns one profile writer; it never changes the default bundle composition. */
export class CuratorService {
  readonly profileId: string
  private configValue: CuratorConfig
  /** Defaults for new tasks; accepted tasks read detached saved specifications. */
  get config(): CuratorConfig { return this.configValue }
  private domainValue: CuratorDomain | undefined
  private engineValue: RunEngine | undefined
  private organizationValue: ReferenceOrganization | undefined
  private launchesValue: SearchLaunches | undefined
  private workflowHistoryValue: WorkflowHistory | undefined
  private wallpaperValue: WallpaperWorkflows | undefined
  private experienceValue: WallpaperExperienceStore | undefined
  private logins: GalleryLogins | undefined
  private readonly searchOriginals = new Map<string, SearchOriginals>()
  private directCropValue: DirectCropTasks | undefined
  private cropTests: CropTests | undefined
  private cropTestSessions: CropTestSessions | undefined
  private wallpaperPreparationSessions: WallpaperPreparationSessions | undefined
  private wallpaperInspectionSessions: WallpaperInspectionSessions | undefined
  private wallpaperBatchAgents: WallpaperBatchAgents | undefined
  private serverQueueValue: ServerQueue | undefined
  private pipelinesValue: ScheduledPipelines | undefined
  private galleryValue: GalleryService | undefined
  private galleryTasks: GalleryReferenceTasks | undefined
  private readonly files: AssetFiles
  private readonly serverReferences: ServerReferences
  private readonly providers: Pick<ProviderFactory, 'vision' | 'source' | 'media'> & Partial<Pick<ProviderFactory, 'dispose'>>
  private galleryProviders: ProviderFactory | undefined
  private officialImages: Awaited<ReturnType<typeof openOfficialImageProvider>> | undefined
  private officialImageRegistration: (() => void) | undefined
  private stopping = false
  private storageReady: ReturnType<CuratorService['initializeStorage']> | undefined
  private initialization: Promise<void> | undefined
  private disposal: Promise<void> | undefined
  private readonly registrations = new Set<Promise<void>>()
  private readonly recoveryStops = new Set<SessionId>()
  private selectingLocalFiles = false
  private cleaningStorage = false
  private readonly storageMigration: ImageStorageMigration
  private delayedStorageRecovery: (() => Promise<void>) | undefined
  private orphanPruneWork: Promise<void> | undefined
  private orphanPrunePending = false
  private readonly lifetime = new AbortController()
  private readonly subagentScheduler: SubagentScheduler = createSubagentScheduler({
    maxConcurrent: () => this.config.limits.maxGlobalSubagents,
    baseBackoffMs: () => this.config.limits.subagentRateLimitBackoffMs,
    maxBackoffMs: () => this.config.limits.subagentMaxBackoffMs,
  })
  private readonly previewReads = createPreviewReads((location, signal) => this.loadPreview(location, signal), () => this.config.source.unsplash.previewConcurrency)
  private readonly datasetReads = createDatasetReads(() => ({ ttlMs: this.config.limits.datasetCacheTtlMs, maxViews: this.config.limits.datasetCacheMaxViews, maxBytes: this.config.limits.datasetCacheMaxBytes }))
  private readonly profileExportChecksums = new Map<string, string>()
  private readonly analysisTaskReads = createAnalysisTaskReads(() => ({ maxEntries: this.config.limits.analysisTaskCacheMaxEntries, maxBytes: this.config.limits.analysisTaskCacheMaxBytes }))
  private readonly foreground = new Set<Promise<unknown>>()
  private readonly sessionAdmissions = new Map<SessionId, Set<Promise<RunRecord>>>()
  private readonly sessionGrants = new Map<string, { sessionId: string; expiresAt: number }>()
  constructor(private readonly ctx: CuratorHost, input: unknown, private readonly dependencies: CuratorServiceDependencies = {}) {
    this.configValue = resolveCurrentConfig(input)
    this.profileId = createHash('sha256').update(resolve(ctx.profileContext.dir)).digest('hex')
    const l = this.config.limits
    this.files = new AssetFiles(join(ctx.profileContext.dir, 'visual-curator'), { maxFileBytes: l.maxImportBytes, maxPixels: l.maxPixels, maxDimension: l.maxDimension, previewMaxDimension: l.previewMaxDimension, maxStorageBytes: l.maxStorageBytes })
    this.serverReferences = new ServerReferences(() => this.domain, this.files, ctx.credentials, () => this.config, dependencies.serverReferenceHttp, join(ctx.profileContext.dir, 'visual-curator-preview-cache'))
    this.storageMigration = new ImageStorageMigration({ profileId: this.profileId, defaultDirectory: this.files.root, repository: () => this.domain.repository, readUsage: () => this.imageStorageUsage(), files: this.files, jobs: ctx.jobs, signal: this.lifetime.signal, settled: async () => {
      if (!this.stopping && !this.storageMigration.active) { const recovery = this.delayedStorageRecovery; this.delayedStorageRecovery = undefined; if (recovery) await recovery() }
    } })
    this.providers = dependencies.providers ?? new ProviderFactory(ctx.credentials, ctx.llm && ctx.attachments ? { llm: ctx.llm, attachments: ctx.attachments } : undefined)
  }
  /** Acquire persistence and recover accepted tasks once; concurrent callers share initialization.
   * @returns Completion of storage and task recovery; native registrations may still be pending.
   */
  initialize(): Promise<void> {
    if (this.stopping) return Promise.reject(new CuratorError('capability-unavailable', 'initialize', 'The provider is stopping.'))
    this.initialization ??= this.initializeNow()
    return this.initialization
  }
  /** @param work Native registration owned by a profile dependency scope. @returns Disposer removing that scope from operation readiness. */
  registerReadiness(work: Promise<void>): () => void {
    this.registrations.add(work)
    return () => { this.registrations.delete(work) }
  }
  /** Wait for this provider without delaying unrelated Host plugins.
   * @param signal Cancels only this wait; the provider owns recovery.
   * @returns Completion of recovery and registered native capabilities, or their original failure.
   */
  async whenReady(signal: AbortSignal): Promise<void> {
    await this.whenInitialized(signal)
    await this.waitFor(Promise.all([...this.registrations]), signal)
  }
  /** Wait only for storage and recovery so native registrations never await themselves.
   * @param signal Cancels this dependency scope's wait.
   * @returns Completion before post-initialization native registrations run.
   */
  whenInitialized(signal: AbortSignal): Promise<void> {
    if (!this.initialization) throw new CuratorError('capability-unavailable', 'initialize', 'The provider has not started.')
    return this.waitFor(this.initialization, signal)
  }
  private async whenStorageReady(signal: AbortSignal): Promise<void> {
    if (!this.storageReady) throw new CuratorError('capability-unavailable', 'initialize', 'The provider has not started.')
    return this.waitFor(this.storageReady, signal)
  }
  private idlePollIntervalMs(): number {
    return Math.max(this.config.limits.pollIntervalMs, this.config.limits.idlePollIntervalMs ?? Math.max(this.config.limits.pollIntervalMs * 15, 30_000))
  }
  private async waitFor(work: Promise<unknown>, signal: AbortSignal): Promise<void> {
    const lifetime = AbortSignal.any([signal, this.lifetime.signal])
    lifetime.throwIfAborted()
    const cancelled = Promise.withResolvers<never>()
    const listener = addAbortListener(lifetime, () => cancelled.reject(lifetime.reason))
    try { await Promise.race([work, cancelled.promise]); lifetime.throwIfAborted() }
    finally { listener[Symbol.dispose]() }
  }
  private async initializeStorage() {
    if (this.domainValue || this.stopping) throw new CuratorError('capability-unavailable', 'initialize', 'The provider is already initialized or stopping.')
    this.domainValue = this.dependencies.openDomain ? await this.dependencies.openDomain(this.files) : await openCuratorDomain({ profileId: this.profileId, facility: this.ctx.storageDomain, lockPath: join(this.files.root, 'writer.lock'), commitRetry: () => ({ attempts: this.config.limits.storageCommitRetryAttempts ?? this.config.limits.maxRetryAttempts, delayMs: this.config.limits.storageCommitRetryDelayMs ?? this.config.limits.retryDelayMs }), verifyImage: async image => { await this.files.verifyReference(image.blob) } })
    this.lifetime.signal.throwIfAborted()
    await this.domainValue.repository.hydrate(['run'])
    this.lifetime.signal.throwIfAborted()
    const recoveringStorage = await this.storageMigration.initialize()
    this.lifetime.signal.throwIfAborted()
    // An injected in-memory workflow domain has no matching profile storage for image receipts.
    if (!this.dependencies.openDomain && this.ctx.llm && this.ctx.attachments) {
      const official = await openOfficialImageProvider({ storage: this.ctx.storageDomain, domainName: `visual_curator_openai_images_${this.profileId.slice(0, 24)}`, attachments: this.ctx.attachments, credentials: this.ctx.credentials, config: () => this.config, report: () => { /* Durable task errors are exposed through saved receipts. */ } })
      this.officialImages = official
      const register = () => this.ctx.llm!.registerImageProvider('visual-curator-openai', official.provider)
      this.officialImageRegistration = this.ctx.effect ? this.ctx.effect(register, 'Visual Curator official image provider') : register()
    }
    const galleryFactory = new ProviderFactory(this.ctx.credentials)
    this.galleryProviders = galleryFactory
    this.logins = new GalleryLogins(this.config, this.lifetime.signal, signal => (this.dependencies.launchGalleryLogin ?? launchGalleryLogin)(this.config, signal), async (cookie, signal) => {
      const api = await (this.dependencies.galleryApi ?? ((config, accountId, ref, value) => galleryFactory.gallery(config, accountId, ref, value)))(this.config, undefined, 'VISUAL_CURATOR_LOGIN_PENDING', cookie)
      return api.me({ signal, maxBytes: this.config.limits.maxResponseBytes, timeoutMs: this.config.source.unsplash.login.validationTimeoutMs, maxRedirects: this.config.limits.maxRedirects })
    }, (ref, value) => this.ctx.credentials.set(credentialRef(ref), value))
    this.galleryValue = new GalleryService(this.config, this.domainValue, this.files, this.dependencies.galleryApi ?? ((config, accountId, ref, cookie) => galleryFactory.gallery(config, accountId, ref, cookie)), this.dependencies.galleryMedia ?? galleryFactory.unsplashMedia(this.config))
    this.galleryTasks = new GalleryReferenceTasks(this.config, this.domainValue, this.ctx.jobs, (operation, args, actor, signal) => this.galleryValue!.action(operation, args, actor, signal), (args, actor) => this.galleryValue!.referenceProgress(args, actor), async (styleId, actor) => { await this.organizationValue!.request(styleId, actor) }, {
      validate: async (input, actor) => { const readers = await this.taskReferenceReaders(input, actor, AbortSignal.any([this.lifetime.signal, AbortSignal.timeout(this.config.limits.requestTimeoutMs)])); validateTaskReferences(this.domain, actor, input, this.config.limits.maxImportFiles, readers) },
      import: async (input, actor, signal) => importTaskReferences(this.domain, this.files, actor, input, this.config.limits.maxImportFiles, signal, await this.taskReferenceReaders(input, actor, signal)),
    })
    this.engineValue = new RunEngine(this.domainValue.repository, this.ctx.jobs, (run) => {
      if (run.owner.kind !== 'session') return
      const session = this.ctx.sessions.get(brandString<SessionId>(run.owner.sessionId))
      if (!session) throw new CuratorError('owner-denied', 'auxiliary-request-log', 'The owning Session is unavailable; no auxiliary model request can be dispatched.')
      // 完整请求已提交到 run 的持久化日志；Session 通过工具结果中的 runId 关联，独立插件不写实验事件。
    }, this.config.limits, run => this.workflowCompleted(run), async run => {
      this.searchOriginals.delete(run.id)
      if (!this.stopping && isWallpaperRun(run) && specOf(run).fixed.cropTest === undefined) {
        const continuation = this.wallpaperValue?.settled(run, this.lifetime.signal)
        if (!continuation) return
        this.foreground.add(continuation)
        try { await continuation }
        catch (error) { await this.engine.addWarning(run.id, { kind: 'human', id: 'profile-owner', profileId: this.profileId, ...(run.owner.kind === 'session' ? { sessionId: run.owner.sessionId } : {}) }, `Image retry requires attention: ${safeFailure(error).code}.`) }
        finally { this.foreground.delete(continuation) }
        return
      }
      if (this.stopping || specOf(run).kind !== 'analyze') return
      try { await this.organizationValue?.settled(run) }
      catch (error) { await this.engine.addWarning(run.id, { kind: 'human', id: 'profile-owner', profileId: this.profileId, ...(run.owner.kind === 'session' ? { sessionId: run.owner.sessionId } : {}) }, `Automatic organization requires attention: ${safeFailure(error).code}.`) }
    }, run => this.launchesValue?.presentationChanged(run))
    await this.engineValue.recover()
    this.lifetime.signal.throwIfAborted()
    this.experienceValue = new WallpaperExperienceStore({ domain: this.domain, engine: this.engine, config: () => this.config, vision: config => this.providers.vision(config), evaluate: (ctx, sample, content, variant) => this.wallpaperValue!.evaluate(ctx, sample, content, variant) })
    this.cropTests = new CropTests(this.domain, this.files, () => this.cropTestSessions)
    this.wallpaperValue = new WallpaperWorkflows({ domain: this.domain, files: this.files, engine: this.engine, cropTests: this.cropTests, cropTestSessions: () => this.cropTestSessions, inspectionSessions: () => this.dependencies.inspectionSessions ?? this.wallpaperInspectionSessions, batchAgents: () => this.dependencies.batchAgents ?? this.wallpaperBatchAgents, wallpaperPreparations: new WallpaperPreparations(() => this.wallpaperPreparationSessions, () => this.dependencies.batchAgents ?? this.wallpaperBatchAgents), preparationSessions: () => this.wallpaperPreparationSessions, config: () => this.config, vision: config => this.providers.vision(config), source: config => this.providers.source(config), media: config => this.providers.media(config), ...(this.ctx.llm ? { llm: this.ctx.llm } : {}), ...(this.ctx.attachments ? { attachments: this.ctx.attachments } : {}), skill: () => this.experienceValue!.skill() })
    this.launchesValue = new SearchLaunches({ domain: this.domain, files: this.files, engine: this.engine, signal: this.lifetime.signal, datasetReads: this.datasetReads,
      searchWorker: () => this.worker('search'),
      batchReady: () => !!(this.dependencies.batchAgents ?? this.wallpaperBatchAgents),
      native: () => this.dependencies.nativeSessions ?? (this.ctx.get ? nativeSearchSessions({ get: this.ctx.get.bind(this.ctx) }) : undefined),
      freeze: async (input, actor) => {
        if (input.executionMode === 'agent-batch' && !(this.dependencies.batchAgents ?? this.wallpaperBatchAgents)) throw new CuratorError('capability-unavailable', 'search-agent-batch', 'Native batch agents are unavailable in this Host.')
        if (input.visionModel?.reasoningEffort !== undefined && this.ctx.llm) {
          await this.ctx.llm.resolveCallConfig({ provider: input.visionModel.provider, model: input.visionModel.model, reasoningEffort: ReasoningEffortId(input.visionModel.reasoningEffort) }, this.lifetime.signal)
        }
        const visionEffort = input.visionModel?.reasoningEffort ?? (input.visionModel && input.automation && input.executionMode === 'agent-batch'
          ? await this.resolveOrchestrationEffort(input.visionModel, this.lifetime.signal)
          : input.visionModel && input.visionModel.provider === this.config.vision.provider && input.visionModel.model === this.config.vision.model ? this.config.vision.reasoningEffort : undefined)
        const config = input.visionModel ? resolveCurrentConfig({ ...this.config, vision: { ...this.config.vision, backend: 'native', provider: input.visionModel.provider, model: input.visionModel.model, endpoint: '', credentialRef: '', localOrigin: '', vendorVersion: null, reasoningEffort: visionEffort ?? null, useModelDefaults: true, supportsMultipleImages: true, supportsJson: true, supportsStreaming: true } }) : this.config
        const task = await this.resolveTask('search-start', toJson({ operationId: input.operationId, releaseId: input.modelProfileId, ...(input.datasetId ? { datasetId: input.datasetId } : {}), output: input.output, ...(input.output.kind === 'usage' ? { usageRevisionId: input.output.usageRevisionId } : {}), taskBrief: input.taskBrief, targetCount: input.targetCount, sourceId: sourceIdentity(config).providerId }) as Record<string, Json>, actor, true, config)
        const portraitTarget = input.directCrop === true || input.wallpaper === true || (input.output.kind === 'usage' && (() => {
          const usage = this.domain.require('usage', input.output.usageRevisionId)
          return usage.output.targetHeight > usage.output.targetWidth
        })())
        const agentBatch = input.executionMode === 'agent-batch'
        const { limits, source, searchCropReadiness: readiness } = task.config
        const cropReadiness = (input.directCrop === true || input.wallpaper === true) && readiness?.mode === 'prioritize'
          ? { version: 'lockscreen-crop-v2', safeTopRatio: wallpaperProtectedBounds(task.config.wallpaper).top / task.config.wallpaper.height, targetAspectRatio: task.config.wallpaper.width / task.config.wallpaper.height, directBonus: readiness.directBonus } : undefined
        if (agentBatch && limits.searchContactSheetMaxCandidates === 0) throw new CuratorError('invalid-input', 'search-start', 'Style-gate search requires limits.searchContactSheetMaxCandidates to be at least 1.')
        const searchQuality = agentBatch ? searchQualityV8Schema.parse({
          version: 8, contactSheetProtocol: 'style-gate-v2', scopedUnreadableCriteria: true, contactSheetMaxCandidates: limits.searchContactSheetMaxCandidates ?? 20,
          candidateMultiplier: Math.max(limits.searchReviewCandidateMultiplier, 3),
          boundaryScore: limits.searchBoundaryScore, maxBoundaryReviews: Math.max(limits.maxSearchBoundaryReviews, input.targetCount * 2),
          minSimilarity: limits.searchMinSimilarity, minCoreDimensionScore: limits.searchMinCoreDimensionScore,
          preserveReferenceSubject: readiness?.preserveReferenceSubject,
          visualSeedLimit: limits.searchVisualSeedLimit, relatedSeedMinSimilarity: limits.searchRelatedSeedMinSimilarity,
          relatedPerSeedLimit: limits.searchRelatedPerSeedLimit,
          ...(cropReadiness ? { cropReadiness } : {}), ...(portraitTarget ? { rejectInfeasibleCrop: true } : {}),
        }) : undefined
        const searchSourceFilters = source.provider === 'unsplash' && (agentBatch || portraitTarget)
          ? { ...(portraitTarget ? { orientation: 'portrait' as const } : {}), orderBy: agentBatch ? source.unsplash.searchOrderBy : 'editorial' as const }
          : undefined
        const skills = searchAgentSkillsV4.map(({ name, content }) => ({ name, content }))
        return this.spec(task.kind, task.normalized, { ...task.fixed, ...(searchSourceFilters ? { searchSourceFilters: toJson(searchSourceFilters) } : {}), ...(input.directCrop ? { directCropAuto: true, ...(input.directCropAllowPartial ? { directCropAllowPartial: true } : {}), ...(input.directCropReasoningEffort ? { directCropReasoningEffort: input.directCropReasoningEffort } : {}), ...(input.directCropImageRoute ? { directCropImageRoute: toJson(input.directCropImageRoute) } : {}) } : {}), ...(input.wallpaper ? { wallpaperAuto: true, ...(input.wallpaperStopAfter ? { wallpaperStopAfter: input.wallpaperStopAfter } : {}) } : {}), ...(input.executionMode === 'workflow' ? { workflowExecution: true } : {}), ...(searchQuality ? { searchAgentBatch: toJson({ version: 'search-agent-batch-v1', nativeEvidenceFormatRetries: task.config.limits.maxRetryAttempts > 0 ? 2 : 0, skills, digest: contentDigest(skills) }), searchQuality: toJson(searchQuality), searchScreening: task.fixed.searchScreening ?? { version: 1, candidatePoolSize: 50, batchSize: 6, maxScreeningImageEdge: 384 } } : {}) }, task.config)
      } })
    this.workflowHistoryValue = new WorkflowHistory(this.domain, this.engine, this.launchesValue)
    this.directCropValue = new DirectCropTasks({ domain: this.domain, files: this.files, engine: this.engine, wallpaper: this.wallpaperValue!, config: () => this.config, stop: async (run, actor) => { await this.cancelWallpaper(run, actor, current => wallpaperCanvasState(this.domain, current).status === 'paused', true) }, cropTestSessions: () => this.cropTestSessions, preparationSessions: () => this.wallpaperPreparationSessions, batchAgents: () => this.dependencies.batchAgents ?? this.wallpaperBatchAgents, ...(this.ctx.llm && typeof this.ctx.llm.listImageModels === 'function' ? { imageModels: async (provider: string, sourceId: string) => {
      if (sourceId) {
        const source = (await this.ctx.llm!.listImageSources(provider)).find(item => item.id === sourceId)
        if (source?.models) return source.models
      }
      return this.ctx.llm!.listImageModels(provider)
    } } : {}) })
    this.serverQueueValue = new ServerQueue({ domain: this.domain, files: this.files, engine: this.engine, direct: this.directCropValue, config: () => this.config, credentials: this.ctx.credentials, signal: this.lifetime.signal })
    await this.serverQueueValue.initialize()
    const wallpaper = this.wallpaperValue
    this.pipelinesValue = new ScheduledPipelines({
      domain: this.domain,
      engine: this.engine,
      serverReferences: this.serverReferences,
      launches: this.launchesValue!,
      directCrop: this.directCropValue!,
      continueCrop: (runId, actor, signal) => {
        signal.throwIfAborted()
        return wallpaper.continue({ runId, operationId: `scheduled-pipeline-resume:${runId}` }, actor)
      },
      signal: this.lifetime.signal,
      pollIntervalMs: () => this.config.limits.pollIntervalMs,
      idlePollIntervalMs: () => this.idlePollIntervalMs(),
      defaultImageRoute: () => directCropStartSchema.shape.imageRoute.parse({ imageProvider: this.config.wallpaper.imageProvider, imageSourceId: this.config.wallpaper.imageSourceId, imageModel: this.config.wallpaper.imageModel }),
      maxConcurrency: () => this.config.limits.maxConcurrentAnalyses,
      pullRetryPolicy: () => ({ attempts: this.config.limits.maxRetryAttempts, delayMs: this.config.limits.retryDelayMs }),
      resolveOrchestrationEffort: (route, signal) => this.resolveOrchestrationEffort(route, signal),
      recipe: (seed, visionModel) => this.recipe(toJson(seed), this.analysisConfigFor(visionModel)),
      prepareSharedAnalysisCoordinator: async (visionModel, workspaceId, title, signal) => {
        const agents = this.dependencies.batchAgents ?? this.wallpaperBatchAgents
        if (!agents) return undefined
        const analysisConfig = this.analysisConfigFor(visionModel)
        if (analysisConfig.vision.backend === 'compatible' || !analysisConfig.vision.provider) return undefined
        const effort = await this.resolveOrchestrationEffort({ provider: analysisConfig.vision.provider, model: analysisConfig.vision.model }, signal)
        const routedVision = { ...analysisConfig.vision, ...(effort ? { reasoningEffort: effort } : {}) }
        const binding = {
          ...await agents.preflight(routedVision, Math.min(analysisConfig.limits.maxConcurrentRequests, analysisConfig.limits.maxBatchSubagents), signal, undefined, undefined, workspaceId),
          protocol: 'visual-analysis-v1' as const,
          skills: analysisAgentSkills.map(({ name, content }) => ({ name, content })),
        }
        await agents.ensure(binding, title, signal, async () => {}, undefined, { sharedAccounting: true })
        return toJson(binding)
      },
      releaseSharedAnalysisCoordinator: async (binding, signal) => {
        const agents = this.dependencies.batchAgents ?? this.wallpaperBatchAgents
        if (agents) await agents.release(wallpaperBatchAgentBindingSchema.parse(binding), signal, { summarize: false })
      },
      onWorkSettled: () => this.scheduleOrphanPrune(),
      startAnalysis: async ({ visionModel, sharedAnalysisBinding, ...rest }, actor, signal) => {
        this.assertRecoveryAllowed(actor)
        return z.object({ runId: z.string() }).parse(await this.admitAction({ operation: 'reference-analyze', args: { ...rest, ...(visionModel ? { visionModel: toJson(visionModel) } : {}), ...(sharedAnalysisBinding ? { sharedAnalysisBinding } : {}), buildDataset: true, analysisMode: 'pending', analysisScope: 'all' } }, actor, signal))
      },
      stopDirectCrop: async (run, actor) => {
        await this.cancelWallpaper(run, actor, current => wallpaperCanvasState(this.domain, current).status === 'paused', true)
      },
      pauseDirectCrop: async (run, actor) => {
        await this.engine.control(run.id, 'pause', actor, undefined, false)
      },
      resumeDirectCrop: async (runId, actor, signal) => {
        signal.throwIfAborted()
        await this.engine.control(runId, 'resume', actor, this.worker('crop'), false)
      },
      resumeAnalysis: async (runId, actor, signal) => {
        signal.throwIfAborted()
        await this.engine.control(runId, 'resume', actor, this.worker('analyze'), false)
      },
      tokenUsageForSessions: sessionIds => this.subagentScheduler.usageForScopes(sessionIds),
    })
    this.organizationValue = new ReferenceOrganization(this.domain, async intent => {
      this.assertRecoveryAllowed(intent.actor)
      const draft = this.domain.require('draft', intent.draftId)
      if (draft.revision !== intent.revision || this.domain.require('style', intent.styleId).draftId !== intent.draftId) throw new CuratorError('revision-conflict', 'reference-organization', 'The collection changed before automatic analysis; organize its current revision again.')
      const plan = planReferenceAnalysis(this.domain, intent.styleId, intent.actor, this.recipe(undefined))
      return this.admitAction({ operation: 'reference-analyze', args: { styleId: intent.styleId, operationId: `automatic-reference:${intent.styleId}:${intent.draftId}:${intent.revision}`, automaticOrganizationRevision: intent.revision, buildDataset: true, analysisMode: 'pending', analysisScope: 'all', planDigest: plan.view.digest } }, intent.actor, this.lifetime.signal)
    })
    await this.galleryTasks.initialize()
    this.lifetime.signal.throwIfAborted()
    return { recoveringStorage, organization: this.organizationValue, launches: this.launchesValue, serverQueue: this.serverQueueValue, pipelines: this.pipelinesValue }
  }
  private async initializeNow(): Promise<void> {
    const storage = this.initializeStorage()
    this.storageReady = storage
    const { recoveringStorage, organization, launches, serverQueue, pipelines } = await storage
    this.lifetime.signal.throwIfAborted()
    const repository = this.domain.repository
    // 旧的完整分析只补充模型档案，不重放模型请求，也不改写人工规则。
    const latest = repository.readSnapshot(() => {
      const newest = new Map<string, { id: string; createdAt: string; adoptable: boolean }>()
      for (const id of repository.recordIds('run')) {
        const candidate = repository.project('run', id, run => {
          if (run.owner.kind !== 'profile') return undefined
          const analysis = styleAnalysisOf(run)
          if (!analysis) return undefined
          return { styleId: analysis.styleId, createdAt: run.createdAt, adoptable: run.status === 'completed' && run.outcome === 'target-met' }
        })
        if (!candidate) continue
        const previous = newest.get(candidate.styleId)
        if (!previous || candidate.createdAt > previous.createdAt) newest.set(candidate.styleId, { id, createdAt: candidate.createdAt, adoptable: candidate.adoptable })
      }
      return [...newest.values()].filter(candidate => candidate.adoptable).sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id))
    })
    const profiles = new ModelProfiles(this.domain), actor: DomainActor = { kind: 'human', id: 'profile-owner', profileId: this.profileId }
    for (const { id } of latest) {
      this.lifetime.signal.throwIfAborted()
      await profiles.adopt(this.domain.require('run', id), actor)
    }
    await this.stopRecoverySessions()
    const recovery = async () => {
      this.lifetime.signal.throwIfAborted()
      await this.engine.resumeAnalyses(this.worker('analyze'), run => this.sessionAllowsRecovery(run) && (specOf(run).fixed.analysisAgentBatch === undefined || !!(this.dependencies.batchAgents ?? this.wallpaperBatchAgents)))
      this.lifetime.signal.throwIfAborted()
      const interrupted = repository.readSnapshot(() => repository.recordIds('run').flatMap(id => {
        const eligible = repository.project('run', id, run => {
          if (run.status !== 'interrupted' || dataOf(run).autoResume !== true) return false
          const { fixed } = specOf(run), wallpaper = isWallpaperRun(run)
          return fixed.cropTest === undefined && fixed.expansionSession === undefined && fixed.wallpaperPreparation === undefined && fixed.wallpaperBatchAgent === undefined
            && (wallpaper ? wallpaperSettingsSchema.parse(fixed.wallpaper).processing?.sourceInspectionExecution !== 'native-subagents-v1' && wallpaperAcceptsWork(this.domain, run) : fixed.wallpaperLearning === true)
        })
        return eligible ? [this.domain.require('run', id)] : []
      })).sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
      for (const run of interrupted) {
        this.lifetime.signal.throwIfAborted()
        if (!this.sessionAllowsRecovery(run)) continue
        if (!readRunContinuation(run, this.domain.repository).allowed) continue
        await this.engine.control(run.id, 'resume', { kind: 'human', id: 'profile-owner', profileId: this.profileId }, this.worker(specOf(run).kind), false)
      }
      await this.wallpaperValue!.recoverRetries(this.lifetime.signal)
      this.lifetime.signal.throwIfAborted()
      await this.recoverCropTests()
      await this.stopRecoverySessions()
      await organization.recover(this.lifetime.signal)
      await this.stopRecoverySessions()
      launches.recover()
      await serverQueue.recover()
      pipelines.recover()
    }
    if (recoveringStorage) { this.delayedStorageRecovery = recovery; await this.storageMigration.resume() }
    else await recovery()
    this.scheduleOrphanPrune()
  }
  private scheduleOrphanPrune(): void {
    if (this.stopping || this.lifetime.signal.aborted) return
    if (this.orphanPruneWork) {
      this.orphanPrunePending = true
      return
    }
    this.orphanPruneWork = (async () => {
      try {
        do {
          this.orphanPrunePending = false
          await this.domain.repository.pruneOrphanRecords(25, this.lifetime.signal)
        } while (this.orphanPrunePending && !this.stopping && !this.lifetime.signal.aborted)
      } catch (_error) {
        /* Best-effort runtime maintenance; repository manifest remains authoritative across restart or retry. */
      } finally {
        this.orphanPruneWork = undefined
      }
    })()
  }
  private imageStorageIdle(): boolean { return !this.engine.busy && !this.pipelinesValue?.active && !this.launchesValue?.active && !this.galleryTasks!.active && !this.serverQueueValue!.importing && this.foreground.size <= 1 }
  private async imageStorageUsage() {
    const view = await this.files.maintainStorage(referencedImageStorageFiles(this.domain.repository))
    return { ...view, cleanupAllowed: this.imageStorageIdle() && !this.storageMigration.active }
  }
  /** Update task defaults and the media store's live import and total byte limits. Accepted tasks retain their saved specifications.
   * @param input Validated current deployment fields supplied by the owning Cordis reference.
   */
  updateConfiguration(input: unknown): void {
    this.configValue = resolveCurrentConfig(input)
    this.files.limits.maxFileBytes = this.configValue.limits.maxImportBytes
    this.files.limits.maxStorageBytes = this.configValue.limits.maxStorageBytes
  }
  /** @param signal Dependency-scope cancellation, defaulting to the provider lifetime. @returns After accepted native admission is restored. */
  async restoreSearchLaunches(signal: AbortSignal = this.lifetime.signal): Promise<void> { if (!this.stopping) { await this.stopRecoverySessions(); signal.throwIfAborted(); this.launchesValue?.recover() } }
  /** @param ctx Profile scope with native providers. @param signal Dependency-scope cancellation; omission uses the provider lifetime. @returns After native crop recovery is scheduled. */
  async restoreCropTestSessions(ctx: Context, signal: AbortSignal = this.lifetime.signal): Promise<void> {
    if (this.stopping || this.cropTestSessions || !this.cropTests) return
    const crops = this.cropTests
    this.cropTestSessions = await createCropTestSessions(ctx, call => crops.accept(call))
    signal.throwIfAborted()
    this.lifetime.signal.throwIfAborted()
    if (!this.storageMigration.active) await this.recoverCropTests(signal)
  }
  /** @param ctx Profile with native child delegation. @param signal Dependency-scope cancellation; omission uses the provider lifetime. @returns After registration and durable batch recovery. */
  async restoreWallpaperPreparationSessions(ctx: Context, signal: AbortSignal = this.lifetime.signal): Promise<void> {
    if (this.stopping || this.wallpaperPreparationSessions) return
    this.wallpaperPreparationSessions = await createWallpaperPreparationSessions(ctx)
    signal.throwIfAborted()
    this.lifetime.signal.throwIfAborted()
    if (!this.storageMigration.active) await this.recoverCropTests(signal)
  }
  /** @param ctx Profile owning native source-inspection subagents. @param signal Dependency-scope cancellation; omission uses the provider lifetime. @returns After registering the inspection coordinator. */
  async restoreWallpaperInspectionSessions(ctx: Context, signal: AbortSignal = this.lifetime.signal): Promise<void> {
    if (this.stopping || this.wallpaperInspectionSessions) return
    this.wallpaperInspectionSessions = await createWallpaperInspectionSessions(ctx)
    signal.throwIfAborted()
    this.lifetime.signal.throwIfAborted()
    if (!this.storageMigration.active) await this.recoverCropTests(signal)
  }
  /** @param ctx Profile owning batch conversations. @param signal Dependency-scope cancellation; omission uses the provider lifetime. @returns After registering the batch agent and resuming eligible work. */
  async restoreWallpaperBatchAgents(ctx: Context, signal: AbortSignal = this.lifetime.signal): Promise<void> {
    if (this.stopping || this.wallpaperBatchAgents) return
    this.wallpaperBatchAgents = await createNativeWallpaperBatchAgent(ctx, this.subagentScheduler)
    signal.throwIfAborted()
    this.lifetime.signal.throwIfAborted()
    if (!this.storageMigration.active) {
      await this.stopRecoverySessions()
      signal.throwIfAborted()
      await this.engine.resumeAnalyses(this.worker('analyze'), run => !signal.aborted && this.sessionAllowsRecovery(run))
      signal.throwIfAborted()
      await this.organizationValue?.recover(signal)
    }
    this.launchesValue?.recover()
    this.pipelinesValue?.recover()
    if (!this.storageMigration.active) await this.recoverCropTests(signal)
  }
  private async recoverCropTests(signal: AbortSignal = this.lifetime.signal): Promise<void> {
    if (this.stopping) return
    const repository = this.domain.repository
    const ids = repository.readSnapshot(() => repository.recordIds('run').filter(id => repository.project('run', id, run => run.status === 'interrupted')))
    for (const id of ids) {
      signal.throwIfAborted()
      const run = this.domain.require('run', id)
      if (run.status !== 'interrupted' || !this.sessionAllowsRecovery(run) || dataOf(run).autoResume !== true) continue
      const fixed = specOf(run).fixed
      const sourceInspection = isWallpaperRun(run) && wallpaperSettingsSchema.parse(fixed.wallpaper).processing?.sourceInspectionExecution === 'native-subagents-v1'
      const batch = fixed.wallpaperBatchAgent !== undefined
      const nativeReady = batch ? this.wallpaperBatchAgents !== undefined : !sourceInspection || this.wallpaperInspectionSessions !== undefined
      const ready = batch ? nativeReady : nativeReady && (fixed.wallpaperPreparation !== undefined
        ? this.wallpaperPreparationSessions !== undefined
        : fixed.cropTest !== undefined || fixed.expansionSession !== undefined ? this.cropTestSessions !== undefined : sourceInspection)
      if (!ready || !wallpaperAcceptsWork(this.domain, run)) continue
      if (!readRunContinuation(run, this.domain.repository).allowed) continue
      await this.engine.control(run.id, 'resume', { kind: 'human', id: 'profile-owner', profileId: this.profileId }, this.worker('crop'), false)
    }
  }
  private get domain(): CuratorDomain { if (!this.domainValue) throw new CuratorError('capability-unavailable', 'service', 'The provider is unavailable.'); return this.domainValue }
  private get engine(): RunEngine { if (!this.engineValue) throw new CuratorError('capability-unavailable', 'service', 'The task controller is unavailable.'); return this.engineValue }
  private async wallpaperResourceToken(sessionId: string | undefined, signal: AbortSignal): Promise<string | undefined> {
    if (!sessionId) return undefined
    if (!await this.readableSession(sessionId, signal)) throw new CuratorError('owner-denied', 'wallpaper-source', 'The source Session is unavailable.')
    return this.sessionResourceToken(sessionId)
  }
  private sessionResourceToken(sessionId: string): string {
    const now = Date.now()
    for (const [key, grant] of this.sessionGrants) if (grant.expiresAt <= now) this.sessionGrants.delete(key)
    const existing = [...this.sessionGrants].find(([, grant]) => grant.sessionId === sessionId)
    if (existing) return existing[0]
    const token = randomUUID(); this.sessionGrants.set(token, { sessionId, expiresAt: now + this.config.limits.sessionGrantTtlMs }); return token
  }
  private human(actor: DomainActor): void { if (actor.kind !== 'human') throw new CuratorError('owner-denied', 'confirmation', 'This operation requires the authenticated workbench owner.') }
  private async readableSession(sessionId: string, signal: AbortSignal): Promise<boolean> {
    signal.throwIfAborted()
    const id = brandString<SessionId>(sessionId)
    if (this.ctx.sessions.get(id)) return true
    const persistence = this.ctx.get?.('sessionPersistence')
    return persistence ? await persistence.stat(id, { signal }) !== undefined : false
  }
  private async taskReferenceReaders(input: TaskReferenceImport, actor: DomainActor, signal: AbortSignal): Promise<ReadonlyMap<string, DomainActor>> {
    const readers = new Map<string, DomainActor>()
    for (const runId of new Set(input.images.map(image => image.runId))) {
      signal.throwIfAborted()
      const run = referenceTask(this.domain, input.styleId, runId, actor)
      let reader = actor
      if (run.owner.kind === 'session') {
        if (!await this.readableSession(run.owner.sessionId, signal)) throw new CuratorError('owner-denied', 'task-reference', 'The source Session is unavailable.')
        reader = { ...actor, sessionId: run.owner.sessionId }
      }
      this.engine.get(runId, reader); readers.set(runId, reader)
    }
    return readers
  }
  private async scopedHuman(actor: DomainActor, args: Record<string, Json>, signal: AbortSignal, readOnly = false): Promise<DomainActor> {
    if (actor.kind !== 'human') return actor
    if (!args.sessionToken) return { kind: actor.kind, id: actor.id, profileId: actor.profileId }
    const grant = typeof args.sessionToken === 'string' ? this.sessionGrants.get(args.sessionToken) : undefined
    if (!grant || grant.expiresAt <= Date.now()) throw new CuratorError('owner-denied', 'session-channel', 'The Session channel expired or is unavailable. Open it again from the workbench.')
    // 历史图片只核对持久会话是否存在；写入及控制仍需原会话处于运行态。
    if (!this.ctx.sessions.get(brandString<SessionId>(grant.sessionId)) && (!readOnly || !await this.readableSession(grant.sessionId, signal))) throw new CuratorError('owner-denied', 'session-channel', 'Open the owning Session before changing this task.')
    if (grant.expiresAt <= Date.now()) throw new CuratorError('owner-denied', 'session-channel', 'The Session channel expired. Open it again from the workbench.')
    return { ...actor, sessionId: grant.sessionId }
  }
  private worker(kind: ExecutionSpec['kind']): Worker {
    const dependencies = { domain: this.domain, files: this.files, vision: (config: CuratorConfig) => this.providers.vision(config) }
    if (kind === 'crop') { const crop = createCropWorker(dependencies); return ctx => (ctx.spec.input.workflow === 'wallpaper-v1' || ctx.spec.input.workflow === 'wallpaper-direct-v1') ? this.wallpaperValue!.worker()(ctx) : crop(ctx) }
    if (kind === 'search') {
      const crop = createCropProcessor(dependencies)
      return async ctx => {
        const originals = ctx.spec.fixed.directCropAuto === true && ctx.spec.config.source.provider === 'unsplash' ? new SearchOriginals(ctx.runId, sourceIdentity(ctx.spec.config).accountIdentity) : undefined
        const search = createSearchWorker({ ...dependencies, originals, batchAgents: () => this.dependencies.batchAgents ?? this.wallpaperBatchAgents, source: config => this.providers.source(config), media: config => this.providers.media(config), crop: async (ctx, ids) => {
          const { styleStandardSchema, usageSchema } = await import('../shared/model.ts')
          const release = styleStandardSchema.parse(ctx.spec.fixed.release), usage = usageSchema.parse(ctx.spec.fixed.usage)
          for (const id of ids) if (await crop(ctx, id, release, usage) === 'budget-exhausted') throw new CuratorError('budget-exhausted', 'cropping', 'The shared crop budget is exhausted.')
        } })
        try {
          const outcome = await search(ctx)
          await this.launchesValue?.deliver(ctx.runId)
          return outcome
        } finally {
          if (originals && !ctx.signal.aborted) {
            const selected = this.domain.repository.listIn(runAggregateId(this.domain.repository, ctx.runId), 'selection').filter(row => row.runId === ctx.runId && row.qualification === 'auto-qualified')
            if (originals.retainSelected(new Set(selected.map(row => row.imageVersionId)))) this.searchOriginals.set(ctx.runId, originals)
          }
        }
      }
    }
    const data = createDataWorker({ ...dependencies, compactSummary: (input, provider, ctx) => compactStyleSummary({ ...(this.ctx.llm ? { llm: this.ctx.llm } : {}), ...(this.ctx.get?.('compaction') ? { compaction: this.ctx.get('compaction')! } : {}) }, this.domain.repository, provider, input, ctx) })
    const analysis = createAnalysisAgentBatch(() => this.dependencies.batchAgents ?? this.wallpaperBatchAgents, data, styleId => this.domain.repository.get('style', styleId)?.name)
    return ctx => ctx.spec.fixed.wallpaperLearning === true ? this.experienceValue!.worker()(ctx) : ctx.spec.fixed.analysisAgentBatch !== undefined ? analysis(ctx) : data(ctx)
  }

  private async workflowCompleted(run: RunRecord): Promise<void> {
    const originals = this.searchOriginals.get(run.id)
    this.searchOriginals.delete(run.id)
    if (run.status === 'completed' || run.status === 'failed' || run.status === 'cancelled') this.scheduleOrphanPrune()
    if (hiddenTaskIds(this.domain.repository).has(run.id)) return
    const spec = specOf(run)
    if (isDirectCropRun(run) && spec.fixed.cropTest === undefined && spec.fixed.expansionTest !== true && spec.fixed.previewQualityReview !== true) await this.serverQueueValue?.deliver(run)
    const directCropPartialAllowed = spec.fixed.directCropAllowPartial === true
      && ['target-met', 'source-exhausted', 'partial-failure', 'budget-exhausted'].includes(run.outcome ?? '')
      && this.domain.repository.findIn(runAggregateId(this.domain.repository, run.id), 'selection', item => item.runId === run.id && item.qualification === 'auto-qualified') !== undefined
    if (spec.kind === 'search' && spec.fixed.directCropAuto === true && (run.outcome === 'target-met' || directCropPartialAllowed)) {
      if (typeof spec.fixed.searchLaunchId === 'string' && !this.launchesValue?.allowsDownstream(spec.fixed.searchLaunchId)) return
      const reasoningEffort = typeof spec.fixed.directCropReasoningEffort === 'string' && ['low', 'medium', 'high'].includes(spec.fixed.directCropReasoningEffort) ? spec.fixed.directCropReasoningEffort as 'low' | 'medium' | 'high' : undefined
      const imageRoute = directCropStartSchema.shape.imageRoute.parse(spec.fixed.directCropImageRoute)
      const start = async () => { await this.directCropValue!.start({ operationId: `automatic-direct-crop:${run.id}`, name: automaticDirectCropName(this.domain, run), ...(reasoningEffort ? { reasoningEffort } : {}), ...(imageRoute ? { imageRoute } : {}), source: { kind: 'search', runId: run.id } }, { kind: 'human', id: 'profile-owner', profileId: this.profileId }, this.lifetime.signal, originals) }
      if (typeof spec.fixed.searchLaunchId === 'string') await this.launchesValue!.admitDownstream(spec.fixed.searchLaunchId, start)
      else await start()
    } else if (spec.kind === 'search' && spec.fixed.wallpaperAuto === true && ['target-met', 'source-exhausted', 'partial-failure', 'budget-exhausted'].includes(run.outcome ?? '') && this.domain.repository.findIn(runAggregateId(this.domain.repository, run.id), 'selection', item => item.runId === run.id && item.qualification === 'auto-qualified') !== undefined) {
      if (typeof spec.fixed.searchLaunchId === 'string' && !this.launchesValue?.allowsDownstream(spec.fixed.searchLaunchId)) return
      await this.wallpaperValue!.start({ operationId: `automatic-wallpaper:${run.id}`, sourceRunId: run.id, ...(spec.fixed.wallpaperStopAfter === 'expansion-preview' ? { stopAfter: 'expansion-preview' } : {}) }, { kind: 'human', id: 'profile-owner', profileId: this.profileId })
    } else if (isWallpaperRun(run) && !isDirectCropRun(run) && spec.fixed.expansionTest !== true) await this.experienceValue!.record(run, wallpaperStateSchema.parse(dataOf(run).checkpoint.wallpaper))
    else if (spec.fixed.wallpaperLearning === true) await this.experienceValue!.processPending()
  }

  /** @returns The profile-private, evaluated Skill revision for native catalog discovery. */
  wallpaperSkill(): { id: string; content: string } { return this.experienceValue!.skill() }
  /** @param listener Catalog refresh after an active revision changes. @returns Subscription disposer. */
  subscribeWallpaperSkill(listener: () => void): () => void { return this.experienceValue!.subscribe(listener) }
  private spec(kind: ExecutionSpec['kind'], input: Record<string, Json>, fixed: Record<string, Json>, config = this.config): ExecutionSpec {
    return executionSchema.parse({ kind, config, input, fixed, specDigest: contentDigest({ kind, config, input, fixed }) })
  }
  private async launch(kind: ExecutionSpec['kind'], input: Record<string, Json>, fixed: Record<string, Json>, actor: DomainActor, operationId: string, signal: AbortSignal, config = this.config): Promise<Json> {
    signal.throwIfAborted()
    const pending = this.engine.create(this.spec(kind, input, fixed, config), actor, this.worker(kind), operationId)
    const sessionId = actor.sessionId === undefined ? undefined : brandString<SessionId>(actor.sessionId)
    const admissions = sessionId === undefined ? undefined : this.sessionAdmissions.get(sessionId) ?? new Set<Promise<RunRecord>>()
    if (sessionId !== undefined && admissions) { admissions.add(pending); this.sessionAdmissions.set(sessionId, admissions) }
    try {
      const run = await pending
      return toJson({ runId: run.id, ...(dataOf(run).jobId ? { jobId: dataOf(run).jobId } : {}), status: run.status })
    } finally {
      if (sessionId !== undefined && admissions) { admissions.delete(pending); if (!admissions.size) this.sessionAdmissions.delete(sessionId) }
    }
  }
  /** Cancel this Session's admitted visual work and admissions already in progress; later explicit work is independent.
   * @param sessionId Session whose user requested cancellation.
   * @returns After captured jobs settle and its native search launch is stopped; saved results remain available.
   */
  async stopSessionTasks(sessionId: SessionId): Promise<void> {
    this.recoveryStops.add(sessionId)
    if (this.engineValue) await this.stopSessionTasksNow(sessionId)
    await this.whenReady(this.lifetime.signal)
    await this.stopSessionTasksNow(sessionId)
    this.recoveryStops.delete(sessionId)
  }
  private sessionAllowsRecovery(run: RunRecord): boolean { return run.owner.kind !== 'session' || !this.recoveryStops.has(brandString<SessionId>(run.owner.sessionId)) }
  private assertRecoveryAllowed(actor: DomainActor): void {
    if (actor.sessionId && this.recoveryStops.has(brandString<SessionId>(actor.sessionId))) throw new CuratorError('cancelled', 'task-recovery', 'The owning Session stopped automatic recovery.')
  }
  private async stopRecoverySessions(): Promise<void> {
    for (const sessionId of this.recoveryStops) await this.stopSessionTasksNow(sessionId)
  }
  private async stopSessionTasksNow(sessionId: SessionId): Promise<void> {
    const actor: DomainActor = { kind: 'agent', id: sessionId, sessionId, profileId: this.profileId }
    const pending = [...this.sessionAdmissions.get(sessionId) ?? []]
    const ids = new Set(this.domain.repository.filter('run', run => run.owner.kind === 'session' && run.owner.sessionId === sessionId).map(run => run.id))
    const cancel = async (id: string) => {
      const run = this.engine.get(id, actor)
      if (['created', 'running', 'paused', 'pausing', 'interrupted', 'cancelling'].includes(run.status)) await this.engine.control(id, 'cancel', actor)
    }
    const launch = this.launchesValue?.forSession(sessionId)
    const stopping = Promise.allSettled([
      ...[...ids].map(cancel),
      ...(launch ? [this.launchesValue!.stop(launch.id, false).then(() => {})] : []),
      ...(this.pipelinesValue ? [this.pipelinesValue.stopForSession(sessionId)] : []),
      ...(this.organizationValue ? [this.organizationValue.stopForSession(sessionId)] : []),
    ])
    const admitted = await Promise.allSettled(pending)
    const late = await Promise.allSettled(admitted.flatMap(item => item.status === 'fulfilled' && !ids.has(item.value.id) ? [cancel(item.value.id)] : []))
    const failed = [...await stopping, ...late].find((item): item is PromiseRejectedResult => item.status === 'rejected')
    if (failed) throw failed.reason
  }
  private async cancelWallpaper(run: RunRecord, actor: DomainActor, cancelSettled: (current: RunRecord) => boolean, requireStopped: boolean): Promise<RunRecord> {
    const fixed = specOf(run).fixed
    const cropTest = cropTestBindingSchema.optional().parse(fixed.cropTest)
    const expansionSession = cropTestBindingSchema.optional().parse(fixed.expansionSession)
    const preparationSession = wallpaperPreparationBindingSchema.optional().parse(fixed.wallpaperPreparation)
    const controlled = await this.engine.control(run.id, 'cancel', actor, undefined, true, cancelSettled)
    if (cropTest) {
      if (controlled.status === 'cancelled' || requireStopped) await this.cropTestSessions?.cancel(cropTest)
      return controlled
    }
    if (controlled.status === 'cancelled' || requireStopped) {
      if (expansionSession) await this.cropTestSessions?.cancel(expansionSession)
      if (preparationSession) await this.wallpaperPreparationSessions?.cancel(preparationSession)
    }
    if (controlled.status === 'cancelled') await this.wallpaperValue!.settled(controlled, this.lifetime.signal)
    const saved = dataOf(controlled).checkpoint.wallpaper, settings = wallpaperSettingsSchema.parse(specOf(controlled).fixed.wallpaper)
    if (saved) for (const item of wallpaperStateSchema.parse(saved).items) for (const attempt of item.attempts) {
      if (!attempt.generationOperation || attempt.outputId) continue
      try {
        if (!this.ctx.llm || typeof this.ctx.llm.cancelImageGeneration !== 'function' || typeof this.ctx.llm.getImageGeneration !== 'function') throw new Error('Image task cancellation is unavailable.')
        const handle = attempt.generation ?? { id: attempt.generationOperation, provider: settings.imageProvider, model: settings.imageModel }
        await this.ctx.llm.cancelImageGeneration({ provider: handle.provider, model: handle.model, id: brandString<import('@deepseek-ai/dsh-llm').ImageGenerationId>(handle.id), ...(attempt.generation ? { taskId: brandString<import('@deepseek-ai/dsh-llm').ImageGenerationTaskId>(attempt.generation.taskId) } : {}) })
      } catch (error) {
        // Stop downstream work even when the provider cannot confirm cancellation or locate its receipt.
        if (!(error instanceof Error && 'code' in error && error.code === 'IMAGE_GENERATION_NOT_FOUND')) {
          await this.engine.addWarning(run.id, actor, 'image-cancel-unconfirmed')
          if (requireStopped) throw new CuratorError('constraint-conflict', 'direct-crop-delete-stop', 'The image task has not confirmed cancellation. Its batch history remains visible.', { retryable: true, cause: error })
        }
      }
    }
    return controlled
  }
  /** Validate external JSON once, then delegate to the same domain/workflows for both callers.
   * @param input Client or tool JSON envelope. @param actor Identity created by the Host adapter. @param signal Request lifetime; disconnecting does not cancel accepted jobs. Explicit Session cancellation is handled by stopSessionTasks. @returns Safe JSON result or typed rejection.
   */
  action(input: ClientActionInput, actor: DomainActor, signal: AbortSignal): Promise<Json> {
    const lifetime = AbortSignal.any([signal, this.lifetime.signal])
    const ready = storageReadOperations.has(input.operation) ? this.whenStorageReady(lifetime) : this.whenReady(lifetime)
    return ready.then(() => this.admitAction(input, actor, lifetime))
  }
  private admitAction(input: ClientActionInput, actor: DomainActor, signal: AbortSignal): Promise<Json> {
    if (this.cleaningStorage) return Promise.reject(new CuratorError('constraint-conflict', 'image-storage', 'Wait for image storage maintenance to finish.'))
    const migrationRead = sessionReadOperations.has(input.operation) || ['image-storage-read', 'image-storage-files', 'direct-crop-list', 'wallpaper-read', 'wallpaper-options', 'server-queue-read', 'scheduled-pipeline-progress', 'config-read', 'vision-models', 'search-launch-options', 'gallery-reference-tasks'].includes(input.operation)
    if (this.storageMigration.active && !migrationRead && !['image-storage-migrate', 'image-storage-migration-resume'].includes(input.operation)) return Promise.reject(new CuratorError('constraint-conflict', 'storage-migration', 'Wait for image storage migration to finish.'))
    const cleaning = input.operation === 'image-storage-clean' || input.operation === 'image-storage-delete'
    if (cleaning) {
      if (this.foreground.size) return Promise.reject(new CuratorError('constraint-conflict', 'image-storage', 'Wait for current image operations to finish before cleaning.'))
      this.cleaningStorage = true
    }
    const work = this.actionNow(input, actor, AbortSignal.any([signal, this.lifetime.signal]))
    // ConfigEditor may reload this fiber while its own edit is pending; it owns that operation's drain.
    const tracked = input.operation === 'config-save' ? work : this.track(work)
    return cleaning ? tracked.finally(() => { this.cleaningStorage = false }) : tracked
  }
  private track<T>(work: Promise<T>): Promise<T> {
    this.foreground.add(work)
    void work.then(() => this.foreground.delete(work), () => this.foreground.delete(work))
    return work
  }
  private async actionNow(input: ClientActionInput, actor: DomainActor, signal: AbortSignal): Promise<Json> {
    signal.throwIfAborted()
    if (this.stopping) throw new CuratorError('capability-unavailable', 'action', 'The plugin is stopping.')
    this.domain.repository.assertProfile(actor.profileId)
    try {
      const parsed = actionSchema.parse(input), operation = parsed.operation
      const effectiveActor = await this.scopedHuman(actor, parsed.args, signal, sessionReadOperations.has(operation))
      const { sessionToken, ...args } = parsed.args
      if (operation === 'image-storage-directory-pick') {
        this.human(actor)
        const input = z.strictObject({ title: z.string().max(160) }).parse(args)
        const directory = this.dependencies.pickLocalPaths ? (await this.dependencies.pickLocalPaths('folder', input.title, signal))?.[0] : await pickNativeDirectory(signal, {}, input.title)
        return directory ? { directory } : { cancelled: true }
      }
      if (operation === 'image-storage-migrate' || operation === 'image-storage-migration-resume') {
        this.human(actor)
        if (!this.imageStorageIdle()) throw new CuratorError('constraint-conflict', 'storage-migration', 'Finish or stop active image work before moving storage.')
        if (operation === 'image-storage-migrate') await this.storageMigration.start(args)
        else await this.storageMigration.resume(args)
        return toJson({ directory: this.files.root, migration: this.storageMigration.progress() })
      }
      if (operation === 'image-storage-files') {
        this.human(actor)
        const input = z.strictObject({ offset: z.number().int().nonnegative().default(0) }).parse(args)
        return toJson(await imageStorageCatalog(this.domain, this.files, input.offset, this.config.limits.pageSize))
      }
      if (operation === 'image-storage-read' || operation === 'image-storage-clean' || operation === 'image-storage-delete') {
        this.human(actor)
        const input = operation === 'image-storage-delete' ? imageStorageDeleteSchema.parse(args) : operation === 'image-storage-clean' ? z.strictObject({ revision: z.string().min(1), confirm: z.literal(true) }).parse(args) : z.strictObject({}).parse(args)
        const cleanupAllowed = this.imageStorageIdle() && !this.storageMigration.active
        if (operation !== 'image-storage-read' && !cleanupAllowed) throw new CuratorError('constraint-conflict', 'image-storage', 'Finish or stop active image work before cleaning storage.')
        const cached = operation === 'image-storage-read' ? this.storageMigration.cachedUsage() : undefined
        const view = cached ?? await this.files.maintainStorage(referencedImageStorageFiles(this.domain.repository), 'revision' in input ? input.revision : undefined, 'confirmation' in input ? input.all ? 'all' : input.ids : undefined, 'confirmation' in input && input.excludeIds ? new Set(input.excludeIds) : undefined)
        if ('confirmation' in input) await this.serverReferences.invalidateStorage(input)
        return toJson({ ...view, cleanupAllowed, directory: this.files.root, migration: this.storageMigration.progress() })
      }
      if (operation.startsWith('server-queue-')) {
        this.human(actor)
        const server = this.serverQueueValue!
        if (operation === 'server-queue-read') return toJson(server.read(actor))
        if (operation === 'server-queue-configure') return toJson(await server.configure(args, actor))
        if (operation === 'server-queue-pull') return toJson(await server.pull(actor, signal, args))
        if (operation === 'server-queue-start') return toJson(await server.start(args, actor, signal))
        if (operation === 'server-queue-import-delete') return toJson(await server.removeImport(args, actor))
        if (operation === 'server-queue-import-retry') return toJson(await server.retryImport(args, actor, signal))
        if (operation === 'server-queue-retry' || operation === 'server-queue-recheck') return toJson(await server.transmission(args, actor, operation === 'server-queue-retry'))
        throw new CuratorError('invalid-input', 'server-queue', 'Unknown server queue operation.')
      }
      if (operation === 'crop-test-options') {
        z.strictObject({}).parse(args)
        if (!this.cropTestSessions) throw new CuratorError('configuration-required', 'crop-test-options', 'The native vision Session runtime is unavailable.')
        return toJson(await this.cropTestSessions.options(this.config.vision, signal))
      }
      if (operation.startsWith('direct-crop-')) {
        this.human(actor)
        if (operation === 'direct-crop-delete') return toJson(await this.directCropValue!.remove(args, actor))
        if (operation === 'direct-crop-stop-delete') return toJson(await this.directCropValue!.stopAndRemove(args, actor))
        if (operation === 'direct-crop-replace') return toJson(await this.directCropValue!.replace(args, actor, signal))
        if (operation === 'direct-crop-start') return toJson(await this.directCropValue!.start(args, actor, signal))
        if (operation === 'direct-crop-list') { const input = z.strictObject({ offset: z.number().int().nonnegative().default(0), runId: z.string().optional() }).parse(args); return toJson({ ...this.directCropValue!.list(actor, input.offset, input.runId), imports: this.serverQueueValue!.imports(actor) }) }
        if (operation === 'direct-crop-export') {
          const input = z.strictObject({ runId: z.string(), title: z.string().max(160) }).parse(args)
          const fixed = specOf(this.engine.get(input.runId, actor)).fixed
          if (fixed.cropTest !== undefined || fixed.wallpaperPreparation !== undefined || fixed.expansionTest === true || fixed.previewQualityReview === true) throw new CuratorError('constraint-conflict', 'direct-crop-export', 'Preview batches stop before delivery.')
          const directory = this.dependencies.pickLocalPaths ? (await this.dependencies.pickLocalPaths('folder', input.title, signal))?.[0] : await pickNativeDirectory(signal, {}, input.title)
          return directory ? toJson(await this.directCropValue!.export(input.runId, directory, actor, signal)) : { cancelled: true }
        }
        throw new CuratorError('invalid-input', 'direct-crop', 'Unknown direct-crop operation.')
      }
      if (operation.startsWith('wallpaper-')) {
        this.human(actor)
        if (operation === 'wallpaper-preview-review') return toJson(await this.directCropValue!.startPreviewReview(args, actor, signal))
        const workflows = this.wallpaperValue!
        if (operation === 'wallpaper-options') {
          const { provider } = z.object({ provider: z.enum(['autoflow-codex', 'visual-curator-openai']).optional() }).parse(args)
          const providers = await Promise.all([{ id: 'autoflow-codex', name: 'Codex subscription' }, { id: 'visual-curator-openai', name: 'OpenAI API Key' }].map(async entry => {
            if (provider && entry.id !== provider) return { ...entry, models: [], sources: [] }
            const catalog = entry.id === officialImageProviderId ? this.officialImages?.catalog : undefined
            const [models, sources] = await Promise.allSettled([
              catalog ? catalog.listModels(signal) : this.ctx.llm!.listImageModels(entry.id),
              catalog ? catalog.listSources(signal) : this.ctx.llm!.listImageSources(entry.id),
            ])
            signal.throwIfAborted()
            return { ...entry, models: models.status === 'fulfilled' ? models.value : [], sources: sources.status === 'fulfilled' ? sources.value : [] }
          }))
          return toJson({ settings: this.config.wallpaper, models: providers.find(entry => entry.id === (provider ?? this.config.wallpaper.imageProvider))?.models ?? [], providers })
        }
        if (operation === 'wallpaper-experience') return toJson(this.experienceValue!.read())
        if (operation === 'wallpaper-case') {
          const { caseId } = z.strictObject({ caseId: z.string() }).parse(args), sample = this.experienceValue!.read().cases.find(row => row.id === caseId)
          if (!sample) throw new CuratorError('reference-unavailable', 'wallpaper-case', 'This case is unavailable.')
          const run = this.engine.get(sample.runId, actor), spec = specOf(run), item = wallpaperStateSchema.parse(dataOf(run).checkpoint.wallpaper).items.find(row => row.imageVersionId === sample.imageVersionId)
          if (!item?.originalId) throw new CuratorError('reference-unavailable', 'wallpaper-case', 'The verified source is unavailable.')
          const sessionId = typeof spec.fixed.sourceSessionId === 'string' ? spec.fixed.sourceSessionId : undefined, token = await this.wallpaperResourceToken(sessionId, signal), reader = { ...actor, ...(sessionId ? { sessionId } : {}) }
          const path = (id: string) => { this.domain.authorizedImage(id, reader); return `/api/visual-curator/resource?${new URLSearchParams({ imageVersionId: id, ...(token ? { sessionToken: token } : {}) })}` }
          const outputId = item.attempts.at(-1)?.outputId
          return toJson({ caseId, sourcePath: path(item.originalId), ...(outputId ? { outputPath: path(outputId) } : {}) })
        }
        if (operation === 'wallpaper-experience-action') return toJson(await this.experienceValue!.action(args, actor))
        if (operation === 'wallpaper-plan-update') return toJson(await workflows.replan(args, actor))
        if (operation === 'wallpaper-continue') return toJson(await workflows.continue(args, actor))
        if (operation === 'wallpaper-control') {
          const input = z.strictObject({ runId: z.string(), command: z.enum(['pause', 'resume', 'cancel']) }).parse(args)
          const run = this.engine.get(input.runId, actor)
          if (!isWallpaperRun(run)) throw new CuratorError('invalid-input', 'wallpaper-control', 'Choose a wallpaper task.')
          if (input.command === 'resume') {
            const canvas = wallpaperCanvasState(this.domain, run)
            if (canvas.legacy && canvas.status === 'paused') return toJson(await workflows.continue({ runId: run.id, operationId: `resume-wallpaper-intake:${run.id}:${run.revision}` }, actor))
          }
          if (input.command !== 'cancel' && !wallpaperAcceptsWork(this.domain, run)) throw new CuratorError('constraint-conflict', 'wallpaper-control', 'This snapshot was superseded, cancelled or removed. Open the current batch instead.')
          const cancelSettled = (current: RunRecord): boolean => {
            const saved = wallpaperCanvasState(this.domain, current)
            if (!wallpaperCanCancel(saved.status, saved.state.items.length, saved.state.items.filter(item => item.status === 'passed' || item.status === 'crop-ready' || item.status === 'expansion-ready').length)) throw new CuratorError('constraint-conflict', 'wallpaper-control', 'This batch has no unfinished images to cancel. Saved results remain available.')
            const newer = wallpaperBatch(this.domain, current).current.id !== current.id
            if (newer) throw new CuratorError('constraint-conflict', 'wallpaper-control', 'This batch has a newer continuation. Refresh before cancelling processing.')
            return true
          }
          const controlled = input.command === 'cancel'
            ? await this.cancelWallpaper(run, actor, cancelSettled, false)
            : await this.engine.control(run.id, input.command, actor, this.worker('crop'), false)
          return toJson({ runId: controlled.id })
        }
        if (operation === 'wallpaper-start' || operation === 'wallpaper-read') {
          if (operation === 'wallpaper-read' && args.view === 'preparation-chat') {
            const { runId, conversationId } = z.object({ runId: z.string(), conversationId: z.string() }).parse(args)
            return toJson(workflows.readPreparationChat(runId, conversationId, actor))
          }
          const input = z.object({ sourceRunId: z.string(), runId: z.string().optional(), execution: z.boolean().optional(), offset: z.number().int().nonnegative().default(0) }).parse(args), source = this.domain.require('run', input.sourceRunId)
          const limit = operation === 'wallpaper-read' ? z.number().int().min(1).max(this.config.limits.pageSize).default(this.config.limits.pageSize).parse(args.limit) : this.config.limits.pageSize
          let token: string | undefined
          const sourceSessionId = source.owner.kind === 'session' ? source.owner.sessionId : specOf(source).fixed.sourceSessionId
          if (typeof sourceSessionId === 'string') {
            const reader = { ...actor, sessionId: sourceSessionId }; this.engine.get(source.id, reader)
            token = await this.wallpaperResourceToken(sourceSessionId, signal)
          } else this.engine.get(source.id, actor)
          if (operation === 'wallpaper-start') return toJson(await workflows.start(args, actor))
          const view = workflows.read(input.sourceRunId, actor, input.offset, limit, token, input.runId, input.execution)
          if (!view) return null
          const generationReceipts = await workflows.generationReceipts(view.state.items, signal)
          return toJson({ ...view, ...(Object.keys(generationReceipts).length ? { generationReceipts } : {}), ...(token ? { resourceExpiresAt: this.sessionGrants.get(token)!.expiresAt } : {}), ...(isDirectCropRun(source) ? { serverTransfers: this.serverQueueValue?.transfers(view.runId, actor) } : {}) })
        }
        throw new CuratorError('invalid-input', 'wallpaper', 'Unknown wallpaper operation.')
      }
      if (operation === 'scheduled-search-start') {
        const input = searchLaunchInputSchema.parse(args.input)
        if (actor.kind !== 'agent' || input.automation?.coordinatorSessionId !== actor.sessionId) throw new CuratorError('owner-denied', 'scheduled-search', 'Only the receiving Schedule Session can dispatch this delivery.')
        return toJson(await this.launchesValue!.startScheduled(input))
      }
      if (operation === 'scheduled-search-progress') {
        this.human(effectiveActor)
        return toJson({ ...this.launchesValue!.scheduledProgress(z.object({ scheduleId: z.string().min(1).optional() }).parse(args).scheduleId), pollIntervalMs: this.config.limits.pollIntervalMs, idlePollIntervalMs: this.idlePollIntervalMs() })
      }
      if (operation === 'scheduled-pipeline-start') {
        const input = scheduledPipelineLaunchSchema.parse(args.input)
        if (actor.kind !== 'agent' || input.automation.coordinatorSessionId !== actor.sessionId) throw new CuratorError('owner-denied', 'scheduled-pipeline', 'Only the receiving Schedule Session can dispatch this delivery.')
        return toJson(await this.pipelinesValue!.startScheduled(input))
      }
      if (operation === 'scheduled-pipeline-progress') {
        this.human(effectiveActor)
        return toJson(this.pipelinesValue!.progress(z.object({ scheduleId: z.string().min(1).optional() }).parse(args).scheduleId))
      }
      if (operation === 'scheduled-pipeline-stop') {
        this.human(effectiveActor)
        return toJson(await this.pipelinesValue!.stop(z.object({ id: z.string().uuid() }).parse(args).id))
      }
      if (operation === 'scheduled-pipeline-pause') {
        this.human(effectiveActor)
        const input = z.object({ id: z.string().uuid(), itemKey: z.string().min(1).optional() }).parse(args)
        return toJson(await this.pipelinesValue!.pause(input.id, input.itemKey))
      }
      if (operation === 'scheduled-pipeline-resume') {
        this.human(effectiveActor)
        const input = z.object({ id: z.string().uuid(), itemKey: z.string().min(1).optional() }).parse(args)
        return toJson(await this.pipelinesValue!.resume(input.id, input.itemKey))
      }
      if (operation === 'scheduled-pipeline-retry') {
        this.human(effectiveActor)
        const input = z.object({ id: z.string().uuid(), itemKey: z.string().min(1).optional(), failedOnly: z.boolean().default(false) }).parse(args)
        return toJson(await this.pipelinesValue!.retry(input.id, input.itemKey, input.failedOnly))
      }
      if (operation.startsWith('search-launch-')) {
        this.human(effectiveActor)
        const launches = this.launchesValue!
        if (operation === 'search-launch-options') {
          const input = z.object({ usagePageToken: z.string().optional(), executionMode: z.enum(['workflow', 'conversation', 'agent-batch']).optional() }).parse(args), page = this.usagePage(input.usagePageToken ? { pageToken: input.usagePageToken } : {})
          const [vision, conversation] = await Promise.all([
            this.ctx.llm ? listVisionModels(this.ctx.llm, signal) : { models: [] },
            input.executionMode === 'workflow' ? {} : launches.models(),
          ])
          signal.throwIfAborted()
          return toJson({ ...launches.options(), ...conversation, visionModelSelection: true, visionModels: vision.models, workflowExecution: true, agentBatchExecution: true, datasetSelection: 'required', automaticDatasetPreparation: true, negativeReferenceDatasets: true, wallpaperWorkflow: true, wallpaperExpansionPreview: true, previewSearch: this.config.source.provider === 'unsplash', usages: page.items.map(usage => ({ usageRevisionId: usage.id, name: usage.name, targetWidth: usage.output.targetWidth, targetHeight: usage.output.targetHeight })), ...(page.pageToken ? { usagePageToken: page.pageToken } : {}), defaultTargetCount: Math.min(10, this.config.limits.maxCandidates), maxTargetCount: this.config.limits.maxCandidates })
        }
        if (operation === 'search-launch-datasets') return toJson(launches.datasets(args, effectiveActor, this.config.limits.pageSize))
        if (operation === 'search-launch-list') return toJson(launches.list(z.object({ styleId: z.string().optional() }).parse(args).styleId, this.config.limits.pageSize))
        if (operation === 'search-launch-start') return toJson(await launches.start(args))
        if (operation === 'search-launch-resume') { const input = z.object({ id: z.string().uuid(), extendDownloads: z.boolean().default(false) }).parse(args); return toJson(await launches.resume(input.id, input.extendDownloads ? this.config.limits.maxDownloadBytes : undefined)) }
        if (operation === 'search-launch-presentation') return toJson(await launches.retryPresentation(z.object({ id: z.string().uuid() }).parse(args).id))
        if (operation === 'search-launch-stop') return toJson(await launches.stop(z.object({ id: z.string().uuid() }).parse(args).id))
        throw new CuratorError('invalid-input', 'search-launch', 'Unknown search launch operation.')
      }
      if (['style-archive', 'style-rename', 'reference-edit', 'reference-analyze', 'reference-import', 'reference-local-import', 'server-reference-import', 'task-reference-import', 'gallery-import', 'draft-save'].includes(operation) && typeof args.styleId === 'string' && this.galleryTasks?.busy(args.styleId)) throw new CuratorError('constraint-conflict', 'gallery-task', 'Wait for this collection reference task to finish or stop it first.')
      if (actor.kind === 'agent' && !Object.values(agentOperations).includes(operation as (typeof agentOperations)[keyof typeof agentOperations])) throw new CuratorError('owner-denied', 'tool', 'This operation is unavailable to Agent tools.')
      if (['search-start', 'crop-start', 'manual-crop-confirm', 'reference-analyze', 'evaluate-start', 'export-start'].includes(operation) && typeof args.operationId === 'string') {
        const id = contentDigest({ profileId: effectiveActor.profileId, sessionId: effectiveActor.sessionId ?? null, operationId: args.operationId }).slice(10)
        const existing = this.domain.repository.get('run', id)
        if (existing) {
          this.engine.authorize(existing, effectiveActor)
          if (specOf(existing).fixed.invocationDigest !== contentDigest({ operation, args })) throw new CuratorError('operation-conflict', 'run-start', 'The operation ID was used for a different task.')
          return toJson({ runId: id, ...(dataOf(existing).jobId ? { jobId: dataOf(existing).jobId } : {}), status: existing.status })
        }
      }
      switch (operation) {
        case 'reference-state': {
          this.human(actor)
          const { styleId } = z.object({ styleId: z.string() }).parse(args)
          return this.domain.repository.readSnapshot(() => toJson(planReferenceAnalysis(this.domain, styleId, effectiveActor, this.recipe(undefined)).view))
        }
        case 'usage-list': return toJson(this.usagePage(args))
        case 'task-prepare': return await this.prepareTask(args, effectiveActor)
        case 'gallery-reference-start': this.human(effectiveActor); return toJson(await this.galleryTasks!.start(args, effectiveActor))
        case 'task-reference-start': {
          this.human(effectiveActor)
          const { analyzeAfter, ...input } = taskReferenceImportSchema.parse(args)
          return toJson(await this.galleryTasks!.start({ ...input, source: 'completed-search', ...(analyzeAfter === undefined ? {} : { analyzeAfter }) }, effectiveActor))
        }
        case 'gallery-reference-resume': this.human(effectiveActor); return toJson(await this.galleryTasks!.resume(galleryTaskIdSchema.parse(args.taskId), effectiveActor))
        case 'gallery-reference-tasks': {
          this.human(effectiveActor)
          return this.domain.repository.readSnapshot(() => {
            const hidden = hiddenTaskIds(this.domain.repository)
            return toJson({ tasks: this.galleryTasks!.list(effectiveActor), analyses: projectAnalysisTasks(this.domain, this.engine, effectiveActor, this.analysisTaskReads).filter(task => !hidden.has(task.runId)), workspaceRevision: this.workspaceRevision() })
          })
        }
        case 'analysis-input': {
          this.human(effectiveActor)
          const { runId, requestId } = z.object({ runId: z.string(), requestId: z.string() }).parse(args)
          return this.domain.repository.readSnapshot(() => {
            const run = this.engine.get(runId, effectiveActor)
            if (specOf(run).kind !== 'analyze') throw new CuratorError('invalid-input', 'analysis-input', 'Choose an analysis task.')
            return this.withSessionResources(toJson(readAnalysisInput(this.domain, run, requestId, effectiveActor)), effectiveActor, typeof sessionToken === 'string' ? sessionToken : undefined)
          })
        }
        case 'analysis-detail': {
          this.human(effectiveActor)
          return toJson(readAnalysisDetail(this.domain, this.engine, effectiveActor, args))
        }
        case 'analysis-pause': case 'analysis-resume': case 'analysis-stop': {
          this.human(effectiveActor)
          const run = this.engine.get(z.string().parse(args.runId), effectiveActor)
          if (specOf(run).kind !== 'analyze') throw new CuratorError('invalid-input', operation, 'Choose an analysis task.')
          const command = operation === 'analysis-pause' ? 'pause' : operation === 'analysis-resume' ? 'resume' : 'cancel'
          if (command === 'resume') await this.providers.vision(specOf(run).config)
          await this.engine.control(run.id, command, effectiveActor, command === 'resume' ? this.worker('analyze') : undefined, false)
          return command === 'cancel' ? { accepted: true } : toJson(this.analysisTaskReads.get(this.domain, this.engine, effectiveActor, run.id)!)
        }
        case 'gallery-reference-stop': this.human(effectiveActor); return toJson(await this.galleryTasks!.cancel(galleryTaskIdSchema.parse(args.taskId), effectiveActor))
        case 'datasets-list': this.human(effectiveActor); return this.withSessionResources(toJson(listDatasets(this.domain, this.engine, effectiveActor, args, this.config.limits.pageSize, this.datasetReads)), effectiveActor, typeof sessionToken === 'string' ? sessionToken : undefined)
        case 'dataset-get': this.human(effectiveActor); return this.withSessionResources(toJson(readDataset(this.domain, this.engine, effectiveActor, args, this.config.limits, this.datasetReads)), effectiveActor, typeof sessionToken === 'string' ? sessionToken : undefined)
        case 'dataset-delete': this.human(effectiveActor); return toJson(await deleteDataset(this.domain, this.engine, effectiveActor, args))
        case 'references-list': return this.withSessionResources(referencePage(this.domain, args, effectiveActor, this.config.limits.pageSize), effectiveActor, typeof sessionToken === 'string' ? sessionToken : undefined)
        case 'gallery-login-start': case 'gallery-login-status': case 'gallery-login-retry': case 'gallery-login-finish': case 'gallery-login-cancel': {
          this.human(effectiveActor)
          const owner = JSON.stringify([effectiveActor.profileId, effectiveActor.sessionId ?? null, effectiveActor.id])
          if (operation === 'gallery-login-start') {
            const { revision, ...start } = z.object({ revision: z.string(), operationId: z.string().min(1).max(128), accountId: z.string().optional() }).parse(args)
            if (revision !== configRevision(this.config)) throw new CuratorError('revision-conflict', 'gallery-login', 'Configuration changed; refresh before signing in.')
            return toJson(this.logins!.start({ operationId: start.operationId, ...(start.accountId ? { accountId: start.accountId } : {}) }, owner))
          }
          if (operation === 'gallery-login-cancel' && typeof args.operationId === 'string') {
            const { operationId } = z.object({ operationId: z.string().min(1).max(128) }).parse(args)
            await this.logins!.cancelStart(operationId, owner)
            return { cancelled: true }
          }
          const { loginId } = z.object({ loginId: z.string().uuid() }).parse(args)
          if (operation === 'gallery-login-retry') return toJson(this.logins!.retry(loginId, owner))
          if (operation === 'gallery-login-cancel') return toJson(await this.logins!.cancel(loginId, owner))
          if (operation === 'gallery-login-finish') return toJson(await this.logins!.finish(loginId, owner))
          return toJson(this.logins!.status(loginId, owner))
        }
        case 'gallery-validate': case 'gallery-collections': case 'gallery-photos': case 'gallery-import': case 'gallery-import-progress': case 'gallery-import-cancel':
          return await this.galleryValue!.action(operation, args, effectiveActor, signal)
        case 'session-open': {
          this.human(actor)
          const { sessionId } = z.strictObject({ sessionId: z.string().min(1), operationId: z.string().optional() }).parse(args)
          if (!await this.readableSession(sessionId, signal)) throw new CuratorError('owner-denied', 'session-channel', 'The Session is unavailable in this profile.')
          const token = randomUUID()
          const expiresAt = Date.now() + this.config.limits.sessionGrantTtlMs
          this.sessionGrants.set(token, { sessionId, expiresAt })
          return { sessionToken: token, sessionId, expiresAt, pollIntervalMs: this.config.limits.pollIntervalMs,
            idlePollIntervalMs: Math.max(this.config.limits.idlePollIntervalMs ?? 0, this.config.limits.pollIntervalMs * 5) }
        }
        case 'conversation-runs': {
          this.human(actor)
          const { sessionId } = z.object({ sessionId: z.string().min(1) }).parse(args)
          if (effectiveActor.sessionId !== sessionId) throw new CuratorError('owner-denied', 'session-channel', 'Open the task list through its Session channel.')
          const hidden = hiddenTaskIds(this.domain.repository)
          const tasks = this.domain.repository.readSnapshot(() => {
            const matched: { runId: string; createdAt: string }[] = []
            for (const id of this.domain.repository.recordIds('run')) {
              if (hidden.has(id)) continue
              const hit = this.domain.repository.project('run', id, run => {
                if (run.owner.kind !== 'session' || run.owner.sessionId !== sessionId) return null
                const spec = specOf(run)
                return spec.kind === 'search' || spec.kind === 'crop' ? { runId: run.id, createdAt: run.createdAt } : null
              })
              if (hit) matched.push(hit)
            }
            return matched.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.runId.localeCompare(a.runId)).map(({ runId }) => {
              const run = this.domain.require('run', runId)
              this.engine.authorize(run, effectiveActor)
              const spec = specOf(run)
              return { runId: run.id, revision: run.revision, kind: spec.kind as 'search' | 'crop', status: run.status, taskBrief: typeof spec.input.taskBrief === 'string' ? spec.input.taskBrief : '' }
            })
          })
          const launch = this.launchesValue!.forSession(sessionId)
          return toJson({ sessionId, tasks, ...(launch ? { launch } : {}) })
        }
        case 'snapshot': {
          const page = z.object({ pageSize: z.number().int().min(1).max(100).default(this.config.limits.pageSize), pageToken: z.string().optional(), includeStyleSamples: z.boolean().default(true),
            includeImages: z.boolean().default(true), includeRunSummaries: z.boolean().default(true) }).parse(args)
          let ids: string[] = [], offset = 0
          const snapshot = projectSnapshot(this.domain, this.engine, this.config, effectiveActor, await this.credentialStatus(), { includeRunResults: false, includeStyleSamples: page.includeStyleSamples,
            includeImages: page.includeImages, includeRunSummaries: page.includeRunSummaries,
            profileExportChecksum: (digest, files) => {
              const cached = this.profileExportChecksums.get(digest)
              if (cached !== undefined) return cached
              const checksum = contentDigest(files)
              if (this.profileExportChecksums.size >= 500) this.profileExportChecksums.clear()
              this.profileExportChecksums.set(digest, checksum)
              return checksum
            }, ...(page.includeImages ? { imageWindow: (imageIds: string[]) => {
            ids = imageIds; offset = this.pageOffset(page.pageToken, 'images', ids)
            return { offset, size: page.pageSize }
          } } : {}) })
          const hidden = hiddenTaskIds(this.domain.repository)
          snapshot.runs = snapshot.runs.filter(run => !hidden.has(run.runId))
          snapshot.collectionPaging = true
          snapshot.workspaceRevision = this.workspaceRevision()
          snapshot.exports = snapshot.exports.map(exp => ({ ...exp, ...(exp.preview ? { preview: exp.preview.slice(0, this.config.limits.maxExportPreviewChars) } : {}) }))
          snapshot.evaluations = snapshot.evaluations.map(evaluation => ({ ...evaluation, ...(evaluation.items ? { items: evaluation.items.slice(0, page.pageSize) } : {}) }))
          if (page.includeImages && offset + page.pageSize < ids.length) snapshot.nextPageToken = this.pageToken('images', offset + page.pageSize, ids)
          return this.withSessionResources(toJson(snapshot), effectiveActor, typeof sessionToken === 'string' ? sessionToken : undefined)
        }
        case 'search-batch-detail': {
          this.human(actor)
          const { styleId, runId } = z.strictObject({ styleId: z.string(), runId: z.string() }).parse(args)
          const source = this.domain.require('run', runId), spec = specOf(source), standard = z.object({ styleId: z.string() }).safeParse(spec.fixed.release)
          if (source.profileId !== actor.profileId || !['search', 'crop'].includes(spec.kind) || spec.input.workflow === 'wallpaper-v1' || !standard.success || standard.data.styleId !== styleId || hiddenTaskIds(this.domain.repository).has(runId)) throw new CuratorError('owner-denied', 'search-batch-detail', 'This batch is unavailable in the selected collection.')
          if (source.owner.kind === 'session' && !await this.readableSession(source.owner.sessionId, signal)) throw new CuratorError('owner-denied', 'search-batch-detail', 'The source Session is unavailable.')
          const run = this.engine.get(runId, { ...actor, ...(source.owner.kind === 'session' ? { sessionId: source.owner.sessionId } : {}) }), data = dataOf(run)
          const postProcessing = z.object({ code: z.string() }).safeParse(data.checkpoint.postProcessingFailure)
          return toJson({ runId: run.id, kind: spec.kind, status: run.status, stage: run.stage, createdAt: run.createdAt, taskBrief: typeof spec.input.taskBrief === 'string' ? spec.input.taskBrief : '', counts: data.counts, requests: data.requestIds.length, warnings: data.warnings, ...(data.error ? { errorCode: data.error.code } : {}), ...(postProcessing.success ? { postProcessingError: postProcessing.data.code } : {}), ...(run.outcome ? { outcome: run.outcome } : {}) })
        }
        case 'search-batches': {
          this.human(actor)
          const cold = new Set<string>(), readable = new Set<string>()
          const readerFor: Parameters<typeof readSearchBatches>[4] = run => {
            let token: string | undefined
            let reader = actor
            if (run.owner.kind === 'session') {
              const sessionId = run.owner.sessionId
              if (!this.ctx.sessions.get(brandString<SessionId>(sessionId)) && !readable.has(sessionId)) { cold.add(sessionId); return undefined }
              const now = Date.now()
              for (const [key, grant] of this.sessionGrants) if (grant.expiresAt <= now) this.sessionGrants.delete(key)
              token = [...this.sessionGrants].find(([, grant]) => grant.sessionId === sessionId)?.[0]
              if (!token) { token = randomUUID(); this.sessionGrants.set(token, { sessionId, expiresAt: now + this.config.limits.sessionGrantTtlMs }) }
              reader = { ...actor, sessionId }
            }
            // 跨会话只用于已认证所有者的只读批次视图；控制和 Agent 工具仍要求原 Session 授权。
            this.engine.get(run.id, reader)
            return { actor: reader, ...(token ? { sessionToken: token } : {}) }
          }
          const page = readSearchBatches(this.domain, actor, args, this.config.limits.pageSize, readerFor)
          if (!cold.size) return toJson(page)
          const present = await Promise.all([...cold].map(async sessionId => await this.readableSession(sessionId, signal) ? sessionId : undefined))
          for (const sessionId of present) if (sessionId) readable.add(sessionId)
          return toJson(readable.size ? readSearchBatches(this.domain, actor, args, this.config.limits.pageSize, readerFor) : page)
        }
        case 'style-list': {
          const query = z.object({ pageSize: z.number().int().min(1).max(100).default(20), pageToken: z.string().optional() }).parse(args)
          let ids: string[] = [], offset = 0
          const styles = projectStyles(this.domain, effectiveActor, styleIds => { ids = styleIds; offset = this.pageOffset(query.pageToken, 'styles', ids); return { offset, size: query.pageSize } })
          return toJson({ items: styles, ...(offset + query.pageSize < ids.length ? { pageToken: this.pageToken('styles', offset + query.pageSize, ids) } : {}) })
        }
        case 'style-get': {
          const { styleId } = z.object({ styleId: z.string() }).parse(args)
          return this.withSessionResources(toJson(projectStyle(this.domain, styleId, effectiveActor)), effectiveActor, typeof sessionToken === 'string' ? sessionToken : undefined)
        }
        case 'run-get': {
          const { runId: requestedRunId, pageSize, pageToken, resultFilter, followLatestWallpaper } = z.object({ runId: z.string(), pageSize: z.number().int().min(1).max(100).default(20), pageToken: z.string().optional(), resultFilter: runResultFilterSchema.default('all'), followLatestWallpaper: z.boolean().default(false) }).parse(args)
          let runId = requestedRunId
          let requested = this.domain.require('run', runId)
          if (followLatestWallpaper && specOf(requested).kind === 'search') {
            this.engine.get(requested.id, effectiveActor)
            const latest = this.domain.repository.readSnapshot(() => this.domain.repository.filter('run', candidate => isWallpaperRun(candidate) && wallpaperSearchRunId(candidate) === requested.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))[0])
            if (latest) { requested = latest; runId = latest.id }
          }
          const requestedSpec = specOf(requested), wallpaperRequired = isWallpaperRun(requested) || requestedSpec.fixed.wallpaperAuto === true || requestedSpec.fixed.directCropAuto === true
          let reader = effectiveActor
          if (wallpaperRequired && reader.kind === 'human') {
            // A crop conversation can differ from the Session that owns its source images.
            const source = isWallpaperRun(requested) ? this.domain.require('run', wallpaperRunState(this.domain, requested).sourceRunId) : requested
            const sourceSessionId = source.owner.kind === 'session' ? source.owner.sessionId : requestedSpec.fixed.sourceSessionId
            if (typeof sourceSessionId === 'string') { reader = { ...reader, sessionId: sourceSessionId }; this.engine.get(source.id, reader) }
          }
          if (!canReadWallpaperChild(this.domain, requested, reader)) this.engine.get(runId, reader)
          const resourceToken = wallpaperRequired ? await this.wallpaperResourceToken(reader.sessionId, signal) : typeof sessionToken === 'string' ? sessionToken : undefined
          return this.domain.repository.readSnapshot(() => {
            let ids: string[] = [], offset = 0
            const scope = resultFilter === 'all' ? runId : `${runId}:${resultFilter}`
            const current = this.domain.require('run', runId)
            if (!canReadWallpaperChild(this.domain, current, reader)) this.engine.get(runId, reader)
            const currentSpec = specOf(current), timingPolicy = taskTiming(currentSpec)
            const run = projectRun(this.domain, current, reader, undefined, true, { resultFilter, imageWindow: imageIds => {
              ids = imageIds; offset = this.pageOffset(pageToken, scope, ids)
              return { offset, size: pageSize }
            } })
            run.resultFilter = resultFilter
            const child = isWallpaperRun(current) ? current : wallpaperRequired ? this.domain.repository.filter('run', candidate => isWallpaperRun(candidate) && wallpaperSearchRunId(candidate) === current.id)
              .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))[0] : undefined
            const wallpaper = child ? this.wallpaperRunReport(child, reader, pageSize) : null
            const source = isWallpaperRun(current) ? this.domain.require('run', wallpaperRunState(this.domain, current).sourceRunId) : current, target = specOf(source).input.targetCount
            return this.withSessionResources(toJson({ ...run, ...(runId !== requestedRunId ? { resolvedFromRunId: requestedRunId } : {}), timing: { policy: timingPolicy, deadlineEnforced: timingPolicy === 'bounded', configuredDeadlineMs: currentSpec.config.limits.deadlineMs, ...(timingPolicy === 'bounded' ? { deadlineAt: dataOf(current).budget.deadlineAt } : {}) }, ...(wallpaperRequired ? { wallpaperRequired: true, wallpaper, workflowComplete: current.status === 'completed' && source.status === 'completed' && !!wallpaper && wallpaper.complete === true && typeof target === 'number' && Number(wallpaper.stopAfter === 'expansion-preview' ? wallpaper.previewReady : wallpaper.passed) >= target } : {}), ...(offset + pageSize < ids.length ? { pageToken: this.pageToken(scope, offset + pageSize, ids) } : {}), ...(resourceToken ? { resourceExpiresAt: this.sessionGrants.get(resourceToken)!.expiresAt } : {}) }), reader, resourceToken)
          })
        }
        case 'run-delete': {
          this.human(effectiveActor)
          const { runId, operationId, styleId } = z.strictObject({ runId: z.string().min(1), operationId: z.string().min(1), styleId: z.string().min(1).optional() }).parse(args)
          if (styleId) return await deleteSearchBatch(this.domain, effectiveActor, { runId, operationId, styleId })
          return await deleteTaskHistory(this.domain.repository, this.engine.get(runId, effectiveActor), operationId)
        }
        case 'workflow-delete': return toJson(await this.workflowHistoryValue!.remove(args, effectiveActor))
        case 'run-control': {
          this.human(actor)
          const { runId, command, waitForCompletion } = z.object({ runId: z.string(), command: z.enum(['pause', 'resume', 'cancel']), waitForCompletion: z.boolean().default(true) }).parse(args)
          const run = this.engine.get(runId, effectiveActor)
          if (command === 'resume') {
            if (isWallpaperRun(run) && !wallpaperAcceptsWork(this.domain, run)) throw new CuratorError('constraint-conflict', 'run-resume', 'This wallpaper snapshot was superseded, cancelled or removed.')
            const fixed = specOf(run)
            const source = typeof fixed.input.sourceRunId === 'string' ? this.domain.repository.get('run', fixed.input.sourceRunId) : undefined
            const launchId = fixed.fixed.searchLaunchId ?? (source ? specOf(source).fixed.searchLaunchId : undefined)
            if (typeof launchId === 'string' && !this.launchesValue!.allowsDownstream(launchId)) throw new CuratorError('cancelled', 'run-resume', 'This workflow was stopped or removed. Start a new explicit task instead.')
            // 继续任务使用已接受的供应商与模型；当前设置只影响新任务。
            if (fixed.kind !== 'export') await this.providers.vision(fixed.config)
            if (fixed.kind === 'search') await this.providers.source(fixed.config)
            const inputIds = [fixed.input.imageVersionId, ...(Array.isArray(fixed.input.imageVersionIds) ? fixed.input.imageVersionIds : [])]
            const ids = [...new Set(inputIds.filter((id): id is string => typeof id === 'string'))].sort()
            for (const id of ids) {
              if (this.domain.repository.get('imageVersion', id)) await this.files.read(this.domain.authorizedImage(id, effectiveActor).image.blob)
            }
          }
          // 页面先显示已持久化的控制状态；默认调用仍可等待模型清理及终态。
          return toJson(projectRun(this.domain, await this.engine.control(runId, command, effectiveActor, this.worker(specOf(run).kind), waitForCompletion), effectiveActor))
        }
        case 'reference-import': this.human(actor); return await this.importReferences(args, actor, signal)
        case 'server-reference-list': {
          this.human(effectiveActor)
          z.strictObject({}).parse(args)
          const catalog = await this.serverReferences.list(effectiveActor, signal)
          const token = typeof sessionToken === 'string' ? sessionToken : undefined
          return toJson({ ...catalog, items: catalog.items.map(item => ({ ...item, previewPath: this.withSessionResources(item.previewPath, effectiveActor, token) })) })
        }
        case 'server-reference-import': {
          this.human(effectiveActor)
          return toJson(await this.serverReferences.import(args, effectiveActor, signal))
        }
        case 'task-reference-list': {
          this.human(effectiveActor)
          const input = taskReferenceReadSchema.parse(args)
          let reader = effectiveActor, token: string | undefined
          if (input.runId) {
            const run = referenceTask(this.domain, input.styleId, input.runId, effectiveActor)
            if (run.owner.kind === 'session') {
              const sessionId = run.owner.sessionId
              if (!await this.readableSession(sessionId, signal)) throw new CuratorError('owner-denied', operation, 'The source Session is unavailable.')
              reader = { ...effectiveActor, sessionId }
              const now = Date.now()
              token = [...this.sessionGrants].find(([, grant]) => grant.sessionId === sessionId && grant.expiresAt > now)?.[0]
              if (!token) { token = randomUUID(); this.sessionGrants.set(token, { sessionId, expiresAt: now + this.config.limits.sessionGrantTtlMs }) }
            }
            this.engine.get(run.id, reader)
          }
          const page = readTaskReferences(this.domain, reader, input, this.config.limits.pageSize)
          return this.withSessionResources(toJson({ ...page, ...(token ? { resourceExpiresAt: this.sessionGrants.get(token)!.expiresAt } : {}) }), reader, token)
        }
        case 'task-reference-import': {
          this.human(effectiveActor)
          const input = taskReferenceImportSchema.parse(args)
          if (input.images.length > this.config.limits.maxImportFiles) throw new CuratorError('invalid-input', operation, 'Choose a bounded set of task images.')
          const readers = await this.taskReferenceReaders(input, effectiveActor, signal)
          return toJson(await importTaskReferences(this.domain, this.files, effectiveActor, input, this.config.limits.maxImportFiles, signal, readers))
        }
        case 'local-files-list': {
          this.human(actor)
          const input = z.strictObject({ path: z.string().min(1), kind: z.enum(['file', 'folder']) }).parse(args)
          return toJson({ files: await listLocalReferences([input.path], input.kind, this.config.limits.maxLocalReferenceFiles, signal) })
        }
        case 'reference-local-import': this.human(actor); return await this.referenceLocalFiles(args, actor, signal)
        case 'local-reference-pick': this.human(actor); return await this.pickLocalReferences(args, signal)
        case 'profile-save': {
          this.human(actor)
          const input = profileSaveSchema.parse(args), profile = await new ModelProfiles(this.domain).save(input, effectiveActor)
          return toJson({ ...projectProfileSelection(this.domain, profile, effectiveActor), previousProfileId: input.expectedProfileId })
        }
        case 'profile-current': {
          return this.domain.repository.readSnapshot(() => {
            this.human(effectiveActor)
            const { styleId } = z.object({ styleId: z.string().min(1) }).parse(args)
            this.domain.require('style', styleId)
            const profiles = new ModelProfiles(this.domain), profile = profiles.current(styleId, effectiveActor)
            if (profile) profiles.authorize(profile, effectiveActor)
            return toJson({ styleId, profile: profile ? projectProfileSelection(this.domain, profile, effectiveActor) : null })
          })
        }
        case 'draft-save': {
          this.human(actor)
          const style = this.domain.require('style', z.string().parse(args.styleId)), draft = this.domain.require('draft', style.draftId)
          const rules = z.array(z.unknown()).parse(args.rules).map(rule => this.ruleFromView(rule, actor, draft.rules))
          const remaining = z.array(z.string()).parse(args.conflicts)
          if (remaining.some(reason => !draft.conflicts.some(conflict => conflict.reason === reason))) throw new CuratorError('invalid-input', 'draft-save', 'Unknown conflict resolution.')
          const conflicts = draft.conflicts.map(conflict => ({ ...conflict, resolved: !remaining.includes(conflict.reason) }))
          return await this.domain.action(operation, { ...args, rules, conflicts }, actor)
        }
        case 'candidate-create': {
          this.human(actor)
          return await this.domain.action(operation, { ...args, recipe: this.recipe(args.operationId) }, actor)
        }
        case 'feedback-confirm': return await this.confirmFeedback(args, effectiveActor)
        case 'reference-organize': {
          this.human(effectiveActor)
          return await this.organizationValue!.request(z.object({ styleId: z.string().min(1) }).parse(args).styleId, effectiveActor)
        }
        case 'reference-analyze': {
          this.human(actor)
          const { styleId, operationId, analysisMode, analysisScope, planDigest, automaticOrganizationRevision, workspaceId, visionModel, sharedAnalysisBinding } = z.object({
            styleId: z.string(),
            operationId: z.string(),
            workspaceId: z.string().min(1).optional(),
            buildDataset: z.boolean().optional(),
            analysisMode: z.enum(['pending', 'all']).default('pending'),
            analysisScope: analysisScopeSchema.default('all'),
            planDigest: z.string().optional(),
            automaticOrganizationRevision: z.number().int().positive().optional(),
            visionModel: searchLaunchInputSchema.shape.visionModel,
            sharedAnalysisBinding: wallpaperBatchAgentBindingSchema.optional(),
          }).parse(args)
          const analysisConfig = this.analysisConfigFor(visionModel)
          const { style, draft, plan } = this.domain.repository.readSnapshot(() => {
            const style = this.domain.require('style', styleId), draft = this.domain.require('draft', style.draftId)
            for (const id of draft.referenceIds) this.domain.assertLearningFamily(this.domain.authorizedImage(this.domain.require('reference', id).imageVersionId, effectiveActor).asset.familyId)
            const plan = planReferenceAnalysis(this.domain, styleId, effectiveActor, this.recipe(operationId, analysisConfig))
            if (planDigest !== undefined && planDigest !== plan.view.digest) throw new CuratorError('revision-conflict', 'analyze', 'The analysis selection changed; review the current image counts again.')
            const selection = selectAnalysisReferences(plan.view, analysisScope)
            if (selection.total === 0) throw new CuratorError('invalid-input', 'analyze', 'There are no references in the selected analysis scope.')
            if ((analysisMode === 'all' || selection.changed > 0) && !planDigest) throw new CuratorError('constraint-conflict', 'analyze', 'Confirm reanalysis of previously analyzed images before starting.')
            return { style, draft, plan }
          })
          const provider = await this.providers.vision(analysisConfig)
          provider.assertCapabilities(Math.min(draft.referenceIds.length, analysisConfig.limits.maxReferenceImages))
          const native = analysisConfig.vision.backend === 'native' || !!analysisConfig.vision.provider && analysisConfig.vision.backend !== 'compatible'
          if (native && !(this.dependencies.batchAgents ?? this.wallpaperBatchAgents)) throw new CuratorError('capability-unavailable', 'analysis-agents', 'Native batch-agent services are required for reference analysis.')
          const skills = analysisAgentSkills.map(({ name, content }) => ({ name, content }))
          // Provider 准备跨越异步调用，冻结输入前使用新快照复核修订号。
          const fixed = this.domain.repository.readSnapshot(() => {
            if (this.domain.require('style', styleId).revision !== style.revision) throw new CuratorError('revision-conflict', 'analyze', 'The image collection changed while preparing analysis; review the current selection.')
            const current = this.domain.repository.manifest('split-index')?.state
            const splitId = current && typeof current === 'object' && !Array.isArray(current) && typeof current.currentSplitId === 'string' ? current.currentSplitId : undefined
            const references = draft.referenceIds.map(id => this.domain.require('reference', id))
            const referenceThreads = new Set(references.flatMap(reference => reference.feedbackThreadIds))
            const feedback = this.domain.currentFeedback(effectiveActor).filter(item => item.scope === 'style-candidate' && item.context.styleId === style.id && (referenceThreads.has(item.threadId) || draft.feedbackIds.includes(item.id)))
            const selected = new Set(references.filter(ref => analysisScope === 'all' || referenceFeedbackRole(draft.rules, ref, feedback) === analysisScope).map(ref => ref.imageVersionId))
            return { ...(automaticOrganizationRevision === undefined ? {} : { automaticOrganizationRevision }), invocationDigest: contentDigest({ operation, args }), analysisOutput: 'observations-only', referencePrompts: 'role-aware-v1', referenceDetailPrompts: 'subject-context-v3', datasetPrompts: 'evidence-scoped-v2', autoExportDataset: true, reuseObservations: toJson(plan.reused.filter(link => analysisMode === 'pending' || !selected.has(link.imageVersionId))), analysisMode, ...(planDigest ? { planDigest } : {}), draft: toJson(draft), references: toJson(references), feedback: toJson(feedback), recipe: toJson(this.recipe(operationId, analysisConfig)), ...(splitId ? { split: toJson(this.domain.require('split', splitId)) } : {}) }
          })
          return await this.launch('analyze', { styleId, buildDataset: true, analysisScope, ...(workspaceId === undefined ? {} : { workspaceId }) }, { ...fixed, ...(native ? { analysisAgentBatch: toJson({ version: 'analysis-agent-batch-v1', digest: contentDigest(skills), skills, nativeEvidenceFormatRetries: analysisConfig.limits.maxRetryAttempts > 0 ? 2 : 0, ...(sharedAnalysisBinding ? { sharedBinding: sharedAnalysisBinding } : {}) }) } : {}) }, effectiveActor, operationId, signal, analysisConfig)
        }
        case 'search-start': case 'crop-start': case 'manual-crop-confirm': return await this.startTask(operation, args, effectiveActor, signal)
        case 'library-save': this.human(actor); return await this.saveLibrary(args, effectiveActor)
        case 'split-create': return await this.createSplit(args, actor)
        case 'evaluate-start': return await this.startEvaluation(args, effectiveActor, signal)
        case 'export-start': return await this.startExport(args, effectiveActor, signal)
        case 'export-get': {
          const { exportId } = z.object({ exportId: z.string() }).parse(args)
          return this.withSessionResources(this.exportView(exportId, effectiveActor), effectiveActor, typeof sessionToken === 'string' ? sessionToken : undefined)
        }
        case 'vision-models': {
          this.human(actor)
          if (!this.ctx.llm) throw new CuratorError('configuration-required', 'vision-model', 'The project model registry is unavailable.')
          return toJson(await listVisionModels(this.ctx.llm, signal))
        }
        case 'config-read': this.human(actor); return toJson(projectConfiguration(this.config, await this.credentialStatus()))
        case 'config-save': this.human(actor); return await this.saveConfig(args)
        default: return await this.domain.action(operation, args, effectiveActor)
      }
    } catch (error) {
      if (error instanceof z.ZodError) throw new CuratorError('invalid-input', input.operation, 'The operation input is invalid.', { cause: error })
      throw error
    }
  }
  private withSessionResources(value: Json, actor: DomainActor, token: string | undefined): Json {
    if (!actor.sessionId) return value
    const grant = token ? this.sessionGrants.get(token) : undefined
    const resourceToken = grant?.sessionId === actor.sessionId && grant.expiresAt > Date.now() ? token
      : actor.kind === 'human' ? this.sessionResourceToken(actor.sessionId) : undefined
    if (!resourceToken) return value
    if (typeof value === 'string') {
      if (!value.startsWith('/api/visual-curator/resource?')) return value
      const url = new URL(value, 'https://profile.invalid')
      url.searchParams.set('sessionToken', resourceToken)
      return `${url.pathname}${url.search}`
    }
    if (Array.isArray(value)) return value.map(item => this.withSessionResources(item, actor, resourceToken))
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, this.withSessionResources(item, actor, resourceToken)]))
    return value
  }
  private wallpaperRunReport(run: RunRecord, actor: DomainActor, pageSize: number): Record<string, Json> {
    if (!canReadWallpaperChild(this.domain, run, actor)) this.engine.get(run.id, actor)
    const spec = specOf(run), state = wallpaperRunState(this.domain, run), settings = wallpaperSettingsSchema.parse(spec.fixed.wallpaper), data = dataOf(run)
    const previewOnly = spec.fixed.expansionTest === true
    const previewReady = previewOnly ? wallpaperExpansionPreviewCount(this.domain, state) : 0
    const selected = new Map(this.domain.repository.listIn(runAggregateId(this.domain.repository, run.id), 'selection').filter(row => row.runId === run.id && row.qualification === 'auto-qualified').map(row => [row.imageVersionId, row]))
    const attentionItems = run.status === 'cancelled' ? [] : state.items.filter(item => item.status === 'needs-review' || item.status === 'technical-failed' || item.status === 'rejected' || !!wallpaperPendingDecision(item) && (!['created', 'running', 'pausing', 'cancelling'].includes(run.status) || !!wallpaperWorkImage(spec.input) && wallpaperWorkImage(spec.input) !== item.imageVersionId))
    const attention = attentionItems.slice(0, pageSize).map(item => {
      const source = this.domain.authorizedImage(item.imageVersionId, actor).asset, attempt = item.attempts.at(-1)
      return { sourceImageVersionId: item.imageVersionId, sourceName: source.source.description || source.id, status: item.status, ...(item.reason ? { reason: item.reason } : {}), ...(item.errorCode ? { errorCode: item.errorCode } : {}), ...(item.failedStep ? { failedStep: item.failedStep } : {}), ...(attempt ? { revision: attempt.revision, checks: attempt.checks } : {}) }
    })
    const outputs = state.items.flatMap(item => {
      const attempt = item.attempts.at(-1)
      const outputId = previewOnly ? attempt?.expansionPreview?.imageVersionId : attempt?.outputId
      if (!attempt || !outputId || previewOnly && !this.domain.repository.get('imageVersion', outputId)) return []
      const image = this.domain.authorizedImage(outputId, actor).image
      const source = this.domain.authorizedImage(item.imageVersionId, actor).asset
      const latestReview = wallpaperAttemptReview(attempt)
      const review = !previewOnly && latestReview ? wallpaperVerdict(latestReview) : null
      const selection = selected.get(image.id), saved = selection ? this.domain.repository.get('assessment', selection.assessmentId) : undefined
      const assessment = saved?.runId === run.id && saved.imageVersionId === image.id ? saved : undefined
      const inherited = z.object({ reusedQualification: z.object({ runId: z.string(), assessmentId: z.string(), selectionId: z.string() }) }).safeParse(assessment?.data)
      return [{ imageVersionId: image.id, sourceImageVersionId: item.imageVersionId, sourceName: source.source.description || source.id, outputKind: image.versionKind, cumulativeImageEdits: item.edits, ...(assessment ? { assessmentId: assessment.id, inherited: inherited.success ? inherited.data.reusedQualification : null } : {}), status: item.status, width: image.geometry.width, height: image.geometry.height, review, ...(previewOnly ? { previewReady: wallpaperExpansionPreview(this.domain, item) !== undefined } : {}), passed: !previewOnly && item.status === 'passed' && review === 'pass' && selected.has(image.id) && image.geometry.width === settings.width && image.geometry.height === settings.height, previewPath: `/api/visual-curator/resource?${new URLSearchParams({ imageVersionId: image.id })}` }]
    })
    const requestedCount = specOf(this.domain.require('run', state.sourceRunId)).input.targetCount
    const parentRunId = spec.input.continuationOf, kind = spec.input.continuationKind
    const changedImageVersionId = kind === 'rework' ? spec.input.reworkedImageId : kind === 'replan' ? spec.input.replacementImageId : kind === 'recompose' ? spec.input.recomposedImageId : kind === 'review' ? spec.input.reviewedImageId : undefined
    const continuation = typeof parentRunId === 'string' && (kind === 'rework' || kind === 'replan' || kind === 'recompose' || kind === 'continue' || kind === 'review') ? { parentRunId, kind, ...(typeof changedImageVersionId === 'string' ? { changedImageVersionId } : {}) } : undefined
    return { runId: run.id, sourceRunId: wallpaperSearchRunId(run) ?? state.sourceRunId, artifactStorage: 'profile', ...(continuation ? { continuation } : {}), status: run.status, ...(run.stage ? { stage: run.stage } : {}), ...(run.outcome ? { outcome: run.outcome } : {}), ...(data.jobId ? { jobId: data.jobId } : {}), targetWidth: settings.width, targetHeight: settings.height, requestedCount: typeof requestedCount === 'number' ? requestedCount : null, total: state.items.length, passed: outputs.filter(output => output.passed).length, ...(previewOnly ? { stopAfter: 'expansion-preview', previewReady } : {}), complete: run.status === 'completed' && state.items.length > 0 && (previewOnly ? previewReady : outputs.filter(output => output.passed).length) === state.items.length, counts: wallpaperProgress(state, wallpaperWorkImage(spec.input), run.status), budgetStopped: state.budgetStopped, attentionTotal: attentionItems.length, attention, outputs: outputs.slice(0, pageSize), ...(data.error ? { errorCode: data.error.code } : {}) }
  }
  private async credentialStatus(): Promise<{ source: boolean; vision: boolean; imageKeys: Record<string, boolean> }> {
    const { credentialRef } = await import('@deepseek-ai/dsh-credentials')
    const sourceRef = this.config.source.provider === 'unsplash' ? this.config.source.unsplash.accounts.find(item => item.id === this.config.source.unsplash.defaultAccountId)?.credentialRef : this.config.source.credentialRef
    const imageKeys = Object.fromEntries(await Promise.all(this.config.imageSources.apiKeys.map(async item => [item.id, !!await this.ctx.credentials.resolve(credentialRef(item.credentialRef))] as const)))
    return { source: !sourceRef || !!await this.ctx.credentials.resolve(credentialRef(sourceRef)), vision: !this.config.vision.credentialRef || !!await this.ctx.credentials.resolve(credentialRef(this.config.vision.credentialRef)), imageKeys }
  }
  private analysisConfigFor(visionModel?: PipelineVisionModelOverride): CuratorConfig {
    if (!visionModel) return this.config
    const useNative = !!(this.dependencies.batchAgents ?? this.wallpaperBatchAgents) || this.config.vision.backend === 'native'
    return resolveCurrentConfig({
      ...this.config,
      vision: {
        ...this.config.vision,
        backend: useNative ? 'native' : this.config.vision.backend,
        provider: visionModel.provider,
        model: visionModel.model,
        endpoint: useNative ? '' : this.config.vision.endpoint,
        credentialRef: useNative ? '' : this.config.vision.credentialRef,
        localOrigin: useNative ? '' : this.config.vision.localOrigin,
        vendorVersion: null,
        reasoningEffort: visionModel.reasoningEffort ?? null,
        useModelDefaults: useNative ? true : this.config.vision.useModelDefaults,
        supportsMultipleImages: true,
        supportsJson: true,
        supportsStreaming: true,
      },
    })
  }
  private async resolveOrchestrationEffort(route: { provider: string; model: string }, signal: AbortSignal): Promise<'low' | 'medium' | undefined> {
    if (!this.ctx.llm) return undefined
    for (const candidate of ['low', 'medium'] as const) {
      try {
        await this.ctx.llm.resolveCallConfig({ provider: route.provider, model: route.model, reasoningEffort: ReasoningEffortId(candidate) }, signal)
        return candidate
      } catch (_error) {
        // Model does not expose this reasoning effort tier; try the next fallback.
      }
    }
    return undefined
  }
  private recipe(operationId: Json | undefined, config: CuratorConfig = this.config): EvaluationRecipe {
    const id = `recipe-${contentDigest({ config, operationId }).slice(10, 42)}`, existing = this.domain.repository.get('recipe', id)
    return existing ?? recipeSchema.parse({ schemaVersion: 1, profileId: this.profileId, id, createdAt: new Date().toISOString(), kind: 'recipe', visionRevision: reviewerRevision(config), model: config.vision.model || 'unconfigured', vendorVersion: config.vision.vendorVersion, promptVersion: 'visual-curator-v1', outputSchemaVersion: '1', preprocessingVersion: this.files.processorVersion, referenceStrategy: { maxImages: config.limits.maxReferenceImages, maxBytes: config.limits.maxReferenceBytes }, preferenceScale: { min: 0, max: 1, weights: Object.fromEntries(['color', 'lighting', 'texture', 'subject', 'composition', 'density', 'depth'].map(dimension => [dimension, 1 / 7])) }, unknownPolicy: 'needs-review', tieBreak: 'stable-id' })
  }
  private ruleFromView(value: unknown, actor: DomainActor, previous: Rule[]): Rule {
    const input = z.object({ ruleId: z.string(), dimension: z.enum(['color', 'lighting', 'texture', 'subject', 'composition', 'density', 'depth']), statement: z.string().min(1), strength: z.enum(['required', 'preferred', 'reference-only']), stage: z.enum(['source', 'final']), confirmed: z.boolean(), condition: z.string(), exceptions: z.array(z.string()), supportRefs: z.array(z.string()), counterRefs: z.array(z.string()), notApplicableRefs: z.array(z.string()).optional() }).parse(value)
    const old = previous.find(rule => rule.ruleId === input.ruleId)
    const same = old && old.statement === input.statement && old.strength === input.strength && old.stage === input.stage && old.dimension === input.dimension
    return { ruleId: input.ruleId, dimension: input.dimension, statement: input.statement, strength: input.strength, stage: input.stage, condition: { ...(old?.condition.usageRevisionIds ? { usageRevisionIds: old.condition.usageRevisionIds } : {}), ...(input.condition.trim() ? { subjects: input.condition.split(',').map(item => item.trim()).filter(Boolean) } : {}) }, exceptions: old && JSON.stringify(input.exceptions) === JSON.stringify(old.exceptions.map(condition => condition.subjects?.join(', ') ?? condition.usageRevisionIds?.join(', ') ?? '')) ? old.exceptions : input.exceptions.map(exception => ({ subjects: [exception] })), supportRefs: input.supportRefs, counterRefs: input.counterRefs, ...(input.notApplicableRefs ? { notApplicableRefs: input.notApplicableRefs } : {}), check: old?.check.kind === 'measured' ? old.check : { kind: 'visual', criterion: input.statement }, confirmation: input.confirmed ? same && old.confirmation.status === 'confirmed' ? old.confirmation : { status: 'confirmed', actor: { kind: 'authenticated-human', id: actor.id, confirmationMethod: 'client-action', confirmedAt: new Date().toISOString() } } : { status: 'suggested' } }
  }
  private async importReferences(args: Record<string, Json>, actor: DomainActor, signal: AbortSignal): Promise<Json> {
    const input = uploadSchema.parse(args)
    if (input.files.length > this.config.limits.maxImportFiles) throw new CuratorError('invalid-input', 'import', 'The file count exceeds the configured batch limit.')
    const style = this.domain.require('style', input.styleId)
    const aggregateId = `import-batch:${input.operationId}`, prior = this.domain.repository.manifest(aggregateId)
    if (prior) {
      const completed = prior.receipts[input.operationId]
      const prepared = prior.receipts[`${input.operationId}:prepared`]
      if ((completed ?? prepared)?.requestDigest !== contentDigest(input)) throw new CuratorError('operation-conflict', 'import', 'The operation ID was used for a different import.')
      if (completed) return completed.state
      const pending = z.object({ results: z.array(jsonSchema), draftInput: jsonSchema.nullable() }).parse(prior.state)
      if (pending.draftInput) await this.domain.action('draft-save', pending.draftInput, actor)
      const response = { results: pending.results }
      await this.domain.repository.commit({ aggregateId, expectedRevision: prior.revision, operationId: input.operationId, request: input, records: [], state: response })
      return response
    }
    if (style.revision !== input.expectedRevision) throw new CuratorError('revision-conflict', 'import', 'The style changed before this import.')
    const results: Json[] = [], references: string[] = []
    for (const [index, file] of input.files.entries()) {
      signal.throwIfAborted()
      try {
        const fileOp = `${input.operationId}:file:${index}`, imageAggregate = `import:${fileOp}`
        let imageId: string
        const saved = this.domain.repository.manifest(imageAggregate)?.state
        if (saved && typeof saved === 'object' && !Array.isArray(saved) && typeof saved.imageId === 'string') imageId = saved.imageId
        else {
          const media = await this.files.importBytes(decodeUpload(file.base64, this.config.limits.maxImportBytes), file.mime || undefined, signal)
          const created = importedRecords(this.profileId, actor, media, { kind: 'local-import', description: file.name }, input.bytesAllowed ? 'bytes-allowed' : 'references-only')
          imageId = created.image.id
          await this.domain.repository.commit({ aggregateId: imageAggregate, expectedRevision: 0, operationId: fileOp, request: file, records: created.records, state: { imageId } })
        }
        const image = this.domain.authorizedImage(imageId, actor).image
        const reference = await this.domain.action('reference-confirm', { operationId: `${fileOp}:reference`, styleId: style.id, imageVersionId: image.id, role: file.role, intent: file.intent === 'overall' ? { kind: 'overall' } : { kind: 'dimensions', dimensions: file.dimensions }, context: {}, viewEvidence: [{ imageVersionId: image.id, versionKind: image.versionKind }] }, actor)
        const referenceId = z.object({ id: z.string() }).parse(reference).id
        references.push(referenceId); results.push({ name: file.name, ok: true, imageVersionId: imageId, referenceId })
      } catch (error) { signal.throwIfAborted(); results.push({ name: file.name, ok: false, error: toJson(safeFailure(error)) }) }
    }
    const draft = this.domain.require('draft', style.draftId)
    const draftInput = references.length ? toJson({ operationId: `${input.operationId}:draft`, styleId: style.id, expectedRevision: input.expectedRevision, rules: draft.rules, referenceIds: [...new Set([...draft.referenceIds, ...references])], feedbackIds: draft.feedbackIds, conflicts: draft.conflicts }) : null
    await this.domain.repository.commit({ aggregateId, expectedRevision: 0, operationId: `${input.operationId}:prepared`, request: input, records: [], state: { results, draftInput } })
    if (draftInput) await this.domain.action('draft-save', draftInput, actor)
    const response = { results }
    await this.domain.repository.commit({ aggregateId, expectedRevision: 1, operationId: input.operationId, request: input, records: [], state: response })
    return response
  }
  private async pickLocalReferences(args: Record<string, Json>, signal: AbortSignal): Promise<Json> {
    const label = z.string().min(1).max(120).regex(/^[^\r\n\0]+$/)
    const input = z.discriminatedUnion('kind', [z.strictObject({ kind: z.enum(['file', 'folder', 'folders']), title: label }), z.strictObject({ kind: z.literal('references'), title: label, folderLabel: label, imagesLabel: label })]).parse(args)
    if (this.selectingLocalFiles) throw new CuratorError('capability-unavailable', 'local-picker', 'A local selection window is already open.')
    this.selectingLocalFiles = true
    try {
      const selected = this.dependencies.pickLocalPaths ? await this.dependencies.pickLocalPaths(input.kind, input.title, signal)
        : input.kind === 'references' ? await pickNativeReferences(signal, input)
          : input.kind === 'file' ? await pickNativeImages(signal, input.title)
          : input.kind === 'folders' ? await pickNativeDirectories(signal, input.title)
          : await pickNativeDirectory(signal, {}, input.title).then(path => path ? [path] : null)
      signal.throwIfAborted()
      if (selected === null) return { files: [], cancelled: true }
      const maxFiles = input.kind === 'references' || input.kind === 'folder' ? this.config.limits.maxLocalReferenceFiles : undefined
      if (maxFiles !== undefined && selected.length > maxFiles) throw new CuratorError('invalid-input', 'local-picker', 'The selection exceeds the configured local reference count.')
      const files = await listLocalReferences(selected, input.kind, maxFiles, signal)
      return toJson({ files, cancelled: false })
    } finally { this.selectingLocalFiles = false }
  }
  private async referenceLocalFiles(args: Record<string, Json>, actor: DomainActor, signal: AbortSignal): Promise<Json> {
    const input = z.strictObject({ operationId: z.string().min(1), styleId: z.string(), expectedRevision: z.number().int().positive(), role: z.enum(['positive', 'negative', 'undecided']), files: z.array(z.strictObject({ path: z.string().min(1), name: z.string().min(1) })).min(1) }).parse(args)
    if (input.files.length > this.config.limits.maxImportFiles) throw new CuratorError('invalid-input', 'local-reference', 'The reference batch exceeds the configured file count.')
    const style = this.domain.require('style', input.styleId), aggregateId = `local-reference:${input.operationId}`
    const prior = this.domain.repository.manifest(aggregateId)
    if (prior) {
      const completed = prior.receipts[input.operationId], prepared = prior.receipts[`${input.operationId}:prepared`]
      if ((completed ?? prepared)?.requestDigest !== contentDigest(input)) throw new CuratorError('operation-conflict', 'local-reference', 'The operation identity was used for another local reference selection.')
      if (completed) return completed.state
      const pending = z.object({ results: z.array(jsonSchema), draftInput: jsonSchema.nullable() }).parse(prior.state)
      if (pending.draftInput) await this.domain.action('draft-save', pending.draftInput, actor)
      const response = { results: pending.results }
      await this.domain.repository.commit({ aggregateId, expectedRevision: prior.revision, operationId: input.operationId, request: input, records: [], state: response })
      return response
    }
    if (style.revision !== input.expectedRevision) throw new CuratorError('revision-conflict', 'local-reference', 'The collection changed before local reference registration.')
    const results: Json[] = [], references: string[] = []
    let familiesByDigest: Map<string, string> | undefined
    for (const [index, file] of input.files.entries()) {
      signal.throwIfAborted()
      try {
        const fileOp = `${input.operationId}:file:${index}`
        const saved = this.domain.repository.manifest(`local-file:${fileOp}`)?.state
        let imageId: string
        if (saved && typeof saved === 'object' && !Array.isArray(saved) && typeof saved.imageId === 'string') imageId = saved.imageId
        else {
          const media = await this.files.referenceFile(file.path, signal)
          const created = importedRecords(this.profileId, actor, media, { kind: 'local-import', description: file.name })
          familiesByDigest ??= new Map(this.domain.repository.projectAll('asset', asset => asset.originalBlob ? [asset.originalBlob.digest, asset.familyId] as const : undefined).reverse())
          const digest = media.originalBlob.digest
          const asset = assetSchema.parse({ ...created.asset, familyId: familiesByDigest.get(digest) ?? digest })
          const committed = await this.domain.repository.commit({ aggregateId: `local-file:${fileOp}`, expectedRevision: 0, operationId: fileOp, request: file, records: [asset, created.image, created.preview], state: { imageId: created.image.id } })
          familiesByDigest.set(digest, asset.familyId)
          imageId = z.object({ imageId: z.string() }).parse(committed.state).imageId
        }
        const reference = await this.domain.action('reference-confirm', { operationId: `${fileOp}:reference`, styleId: style.id, imageVersionId: imageId, role: input.role, intent: { kind: 'overall' }, context: {}, viewEvidence: [{ imageVersionId: imageId, versionKind: 'normalized' }] }, actor)
        const referenceId = z.object({ id: z.string() }).parse(reference).id
        references.push(referenceId); results.push({ name: file.path, ok: true, imageVersionId: imageId, referenceId })
      } catch (error) { signal.throwIfAborted(); results.push({ name: file.path, ok: false, error: toJson(safeFailure(error)) }) }
    }
    const draft = this.domain.require('draft', style.draftId)
    const draftInput = references.length ? toJson({ operationId: `${input.operationId}:draft`, styleId: style.id, expectedRevision: input.expectedRevision, rules: draft.rules, referenceIds: [...new Set([...draft.referenceIds, ...references])], feedbackIds: draft.feedbackIds, conflicts: draft.conflicts }) : null
    await this.domain.repository.commit({ aggregateId, expectedRevision: 0, operationId: `${input.operationId}:prepared`, request: input, records: [], state: { results, draftInput } })
    if (draftInput) await this.domain.action('draft-save', draftInput, actor)
    const response = { results }
    await this.domain.repository.commit({ aggregateId, expectedRevision: 1, operationId: input.operationId, request: input, records: [], state: response })
    return response
  }
  private async confirmFeedback(args: Record<string, Json>, actor: DomainActor): Promise<Json> {
    this.human(actor)
    const context = feedbackContextSchema.parse(args.context), subject = subjectSchema.parse(args.subject)
    const run = context.runId ? this.engine.get(context.runId, actor) : undefined
    const expectedDigest = contentDigest(run ? specOf(run).input.taskBrief ?? '' : '')
    if (context.taskBriefDigest && context.taskBriefDigest !== expectedDigest) throw new CuratorError('constraint-conflict', 'feedback-confirm', 'The feedback task context is different.')
    const ids = subject.kind === 'pair' ? [subject.leftImageVersionId, subject.rightImageVersionId] : [subject.imageVersionId]
    if (run && ids.some(id => !this.domain.repository.findIn(runAggregateId(this.domain.repository, run.id), 'assessment', a => a.runId === run.id && a.imageVersionId === id))) throw new CuratorError('constraint-conflict', 'feedback-confirm', 'Feedback pixels were not reviewed by this task.')
    return await this.domain.action('feedback-confirm', { ...args, context: { ...context, taskBriefDigest: expectedDigest } }, actor)
  }
  private async startTask(operation: string, args: Record<string, Json>, actor: DomainActor, signal: AbortSignal): Promise<Json> {
    const task = await this.resolveTask(operation, args, actor)
    if (args.preparationDigest !== undefined && args.preparationDigest !== this.taskDigest(task, actor)) throw new CuratorError('revision-conflict', 'task-prepare', 'The checked task changed; prepare it again before starting.')
    const launch = () => this.launch(task.kind, task.normalized, task.fixed, actor, z.string().parse(args.operationId), signal, task.config)
    return typeof task.fixed.searchLaunchId === 'string' ? await this.launchesValue!.admit(task.fixed.searchLaunchId, launch) : await launch()
  }
  private taskDigest(task: ResolvedTask, actor: DomainActor): string {
    const release = z.object({ id: z.string(), styleId: z.string() }).parse(task.fixed.release)
    const usage = task.fixed.usage ? z.object({ presetId: z.string() }).parse(task.fixed.usage) : undefined
    const currentUsage = usage && !task.fixed.searchLaunchId ? this.domain.repository.manifest(`usage:${usage.presetId}`)?.state ?? null : null
    // Search history is sampled at Run admission; new results do not change the checked task or rules.
    return contentDigest({ kind: task.kind, input: task.normalized, currentUsage, release: task.fixed.release, usage: task.fixed.usage ?? null, config: task.config, executionRecipe: task.fixed.executionRecipe ?? null, ...(task.fixed.subjectReviewPolicy ? { subjectReviewPolicy: task.fixed.subjectReviewPolicy } : {}), ...(task.fixed.searchPotentialPolicy ? { searchPotentialPolicy: task.fixed.searchPotentialPolicy } : {}), ...(task.fixed.searchScreening ? { searchScreening: task.fixed.searchScreening } : {}), ...(task.fixed.searchScreeningSchedule === 1 ? { searchScreeningSchedule: 1 } : {}), ...(task.fixed.searchHardScreening === 1 ? { searchHardScreening: 1 } : {}), ...(task.fixed.previewPixelIdentity === 1 ? { previewPixelIdentity: 1 } : {}), currentProfileId: task.fixed.searchLaunchId ? null : new ModelProfiles(this.domain).current(release.styleId, actor)?.id ?? null })
  }
  private usagePage(args: Record<string, Json>): { items: import('../shared/model.ts').UsageRevision[]; pageToken?: string } {
    const input = z.object({ pageSize: z.number().int().min(1).max(100).default(this.config.limits.pageSize), pageToken: z.string().optional() }).parse(args)
    const latest = new Map<string, import('../shared/model.ts').UsageRevision>()
    for (const usage of this.domain.repository.list('usage')) if (!latest.has(usage.presetId) || latest.get(usage.presetId)!.revision < usage.revision) latest.set(usage.presetId, usage)
    const values = [...latest.values()].sort((a, b) => a.id.localeCompare(b.id, 'en')), ids = values.map(item => item.id)
    const offset = this.pageOffset(input.pageToken, 'usages', ids)
    return { items: values.slice(offset, offset + input.pageSize), ...(offset + input.pageSize < ids.length ? { pageToken: this.pageToken('usages', offset + input.pageSize, ids) } : {}) }
  }
  private async prepareTask(args: Record<string, Json>, actor: DomainActor): Promise<Json> {
    const { kind } = z.object({ kind: z.enum(['search', 'crop']) }).parse(args)
    const launchConfig = kind === 'search' ? this.launchesValue?.task(actor)?.config : undefined, config = launchConfig ?? this.config
    const options = { usages: this.usagePage({ ...(args.usagePageToken ? { pageToken: args.usagePageToken } : {}), ...(args.usagePageSize ? { pageSize: args.usagePageSize } : {}) }), sourceId: sourceIdentity(config).providerId, budgets: config.limits }
    const requestedOutput = searchOutputSchema.safeParse(args.output)
    const directOutput = kind === 'search' && requestedOutput.success && requestedOutput.data.kind !== 'usage'
    const fields = ['releaseId', ...(directOutput ? [] : ['usageRevisionId']), 'taskBrief', ...(kind === 'crop' && !Array.isArray(args.imageVersionIds) ? ['imageVersionId'] : [])]
    const missingFields = fields.filter(key => typeof args[key] !== 'string' || !String(args[key]).trim())
    if (missingFields.length) return toJson({ status: 'needs-input', missingFields, options })
    try {
      const sourceId = sourceIdentity(config).providerId
      const task = await this.resolveTask(`${kind}-start`, { ...args, operationId: 'prepare', sourceId: args.sourceId ?? sourceId }, actor)
      const normalizedInput: Record<string, Json> = { ...task.normalized, protectedContent: args.protectedContent ?? [], releaseId: args.releaseId!, ...(args.usageRevisionId ? { usageRevisionId: args.usageRevisionId } : {}), budgets: { targetCount: kind === 'search' ? task.normalized.targetCount ?? 1 : 1, ...Object.fromEntries(['maxVisionCalls', 'maxSearchPages', 'maxCandidates', 'maxDownloadBytes', 'maxCropCandidatesPerImage', 'maxConcurrentRequests', 'maxRetryAttempts', 'deadlineMs'].map(key => [key, Reflect.get(task.config.limits, key)])) }, ...(kind === 'search' ? { sourceId } : {}) }
      if (kind === 'crop' && Array.isArray(normalizedInput.imageVersionIds) && normalizedInput.imageVersionIds.length === 1) { normalizedInput.imageVersionId = normalizedInput.imageVersionIds[0]!; delete normalizedInput.imageVersionIds }
      const timingPolicy = taskTiming(task)
      return toJson({ status: 'ready', options, normalizedInput, timing: { policy: timingPolicy, deadlineEnforced: timingPolicy === 'bounded', configuredDeadlineMs: task.config.limits.deadlineMs }, preparationDigest: this.taskDigest(task, actor), warnings: [], summary: { executionInstructions: task.fixed.executionInstructions ?? null, executionRecipe: task.fixed.executionRecipe ?? null, ...(task.fixed.searchScreening ? { searchScreening: task.fixed.searchScreening } : {}), release: task.fixed.release, usage: task.fixed.usage ?? null, budgets: task.config.limits } })
    } catch (error) {
      // 私有资源错误保留拒绝语义，准备结果不能代替所有者检查。
      if (error instanceof CuratorError && error.code === 'owner-denied') throw error
      return toJson({ status: 'blocked', options, error: safeFailure(error) })
    }
  }
  private async resolveTask(operation: string, args: Record<string, Json>, actor: DomainActor, allowCollectionHistory = false, settings = this.config): Promise<ResolvedTask> {
    if (operation === 'manual-crop-confirm') this.human(actor)
    const input = startSchema.parse(operation === 'manual-crop-confirm' ? { ...args, taskBrief: typeof args.taskBrief === 'string' && args.taskBrief ? args.taskBrief : 'Review this manually selected crop against the frozen style and usage.' } : args)
    const launched = operation === 'search-start' ? this.launchesValue?.task(actor) : undefined
    if (launched) {
      const profile = z.object({ id: z.string() }).parse(launched.fixed.release)
      if (input.releaseId !== profile.id || input.taskBrief !== launched.input.taskBrief || (input.targetCount !== undefined && input.targetCount !== launched.input.targetCount) || (input.output !== undefined && contentDigest(input.output) !== contentDigest(launched.fixed.output))) throw new CuratorError('constraint-conflict', 'search-launch', 'Use this conversation launch’s frozen profile, task, quantity and output.')
      const preview = searchOutputSchema.parse(launched.fixed.output).kind === 'preview'
      const unsplash = launched.config.source.provider === 'unsplash'
      const queries = unsplash && input.queries ? normalizeUnsplashQueries(input.queries) : input.queries
      if (preview && !queries?.length || queries && (queries.length > launched.config.limits.maxSearchPages || unsplash && (!queries.length || queries.includes('')))) throw new CuratorError('invalid-input', 'search-query-plan', 'Use explicit queries within the frozen search-page budget. Include the intended subject and visual style in each query.')
      launched.fixed.searchExclusions = await this.searchHistoryPolicy(executionStandard(styleStandardSchema.parse(launched.fixed.release), launched.fixed.executionRecipe), actor, launched, true)
      launched.fixed.invocationDigest = contentDigest({ operation, args })
      return { kind: 'search', normalized: { ...launched.input, ...(queries ? { queries } : {}) }, fixed: launched.fixed, config: launched.config }
    }
    const release = this.domain.repository.get('modelProfile', input.releaseId) ?? this.domain.require('release', input.releaseId), style = this.domain.require('style', release.styleId)
    if (release.kind === 'modelProfile' && !release.rules.some(isMatchingRule)) throw new CuratorError('constraint-conflict', 'resolve', 'Enable at least one style rule before starting a model-profile task.')
    this.domain.resolveRelease(style.id, release.id)
    await this.domain.verifyRelease(release, actor, input.datasetId ? { datasetId: input.datasetId } : {})
    const output = input.output ?? (input.usageRevisionId ? { kind: 'usage' as const, usageRevisionId: input.usageRevisionId } : undefined)
    if (!output || operation !== 'search-start' && output.kind !== 'usage') throw new CuratorError('invalid-input', 'resolve', 'A fixed usage is required for legacy searches and crops; original output must be explicit.')
    const usage = output.kind === 'usage' ? this.domain.require('usage', output.usageRevisionId) : undefined
    if (output.kind === 'preview' && settings.source.provider !== 'unsplash') throw new CuratorError('capability-unavailable', 'preview-search', 'Preview link search requires the Unsplash source. Choose original output for this source.')
    const limits = { ...settings.limits }
    const hardBudgets = ['maxVisionCalls', 'maxSearchPages', 'maxCandidates', 'maxDownloadBytes', 'maxCropCandidatesPerImage', 'maxConcurrentRequests', 'maxRetryAttempts', 'deadlineMs']
    for (const [key, value] of Object.entries(input.budgets ?? {})) {
      if (key === 'targetCount') continue
      if (!hardBudgets.includes(key)) throw new CuratorError('invalid-input', 'resolve', 'Only the declared hard task budgets may be overridden.')
      const configured = Reflect.get(limits, key)
      if (typeof configured !== 'number' || value > configured) throw new CuratorError('invalid-input', 'resolve', 'A task budget exceeds the deployment limit.')
      Reflect.set(limits, key, value)
    }
    const config = resolveConfig({ ...settings, limits })
    if (release.kind === 'release' && (release.recipe.visionRevision !== reviewerRevision(config) || release.recipe.preprocessingVersion !== this.files.processorVersion)) throw new CuratorError('constraint-conflict', 'resolve', 'The saved review recipe differs from this deployment. Publish a new reviewed version.')
    const vision = await this.providers.vision(config)
    vision.assertCapabilities(Math.min(release.references.length, release.kind === 'modelProfile' ? config.limits.maxReferenceImages : release.recipe.referenceStrategy.maxImages) + (output.kind === 'usage' ? 2 : 1))
    for (const rule of release.rules.filter(rule => rule.strength === 'required' && rule.stage === 'final' && rule.check.kind === 'measured')) {
      if (!usage || rule.check.kind !== 'measured' || rule.check.field === 'byteLength') continue
      const value = rule.check.field === 'width' ? usage.output.targetWidth : rule.check.field === 'height' ? usage.output.targetHeight : usage.output.aspectP / usage.output.aspectQ
      if (rule.check.min !== undefined && value < rule.check.min - rule.check.tolerance || rule.check.max !== undefined && value > rule.check.max + rule.check.tolerance) throw new CuratorError('constraint-conflict', 'resolve', 'The usage output conflicts with a required final rule.')
    }
    const fixed: Record<string, Json> = { invocationDigest: contentDigest({ operation, args }), release: toJson(release), output: toJson(output), ...(usage ? { usage: toJson({ ...usage, protectedContent: [...new Set([...usage.protectedContent, ...(input.protectedContent ?? [])])] }) } : {}) }
    if (release.kind === 'modelProfile') {
      fixed.subjectReviewPolicy = 'dominance-v2'
      if (operation === 'search-start') fixed.searchPotentialPolicy = 'crop-potential-v1'
      const policy = { version: 3 as const, minSatisfiedRatio: config.limits.minStyleMatchRatio }
      const dimensions = new Set(release.rules.filter(rule => rule.check.kind === 'visual' && rule.strength !== 'reference-only').map(rule => rule.dimension))
      const rawWeights = Object.entries(release.recipe.preferenceScale.weights).filter(([dimension]) => dimensions.has(dimension as Rule['dimension']))
      const weightSum = rawWeights.reduce((sum, [, value]) => sum + (value ?? 0), 0)
      const weights = Object.fromEntries(rawWeights.map(([dimension, value]) => [dimension, weightSum > 0 ? (value ?? 0) / weightSum : 0]))
      const promptVersion = 'visual-curator-rules-v3'
      const reviewer = { visionRevision: reviewerRevision(config), model: config.vision.model, vendorVersion: config.vision.vendorVersion, preprocessingVersion: this.files.processorVersion, referenceStrategy: { maxImages: config.limits.maxReferenceImages, maxBytes: config.limits.maxReferenceBytes } }
      fixed.executionRecipe = toJson(recipeSchema.parse({ ...release.recipe, ...reviewer, id: `recipe-${contentDigest({ recipe: release.recipe, reviewer, standardDigest: release.contentDigest, policy, weights, promptVersion }).slice(10, 50)}`, preferenceScale: { ...release.recipe.preferenceScale, weights }, promptVersion, styleMatching: policy }))
      fixed.executionInstructions = compileStyleInstructions(release)
    }
    if (executionStandard(release, fixed.executionRecipe).recipe.promptVersion === 'visual-curator-rules-v3') {
      fixed.cropReviewPolicy = 'candidate-focus-v1'
      fixed.cropModelViews = 'bounded-v1'
    }
    const kind = operation === 'search-start' ? 'search' : 'crop'
    const normalized: Record<string, Json> = { taskBrief: input.taskBrief, ...(input.datasetId ? { datasetId: input.datasetId } : {}), ...(input.output ? { output: toJson(output) } : {}) }
    if (kind === 'search') {
      if (input.sourceId !== sourceIdentity(config).providerId) throw new CuratorError('invalid-input', 'resolve', 'The requested source is not configured.')
      await this.providers.source(config)
      const targetCount = input.budgets?.targetCount ?? input.targetCount ?? 10
      if (!Number.isInteger(targetCount) || targetCount < 1 || targetCount > config.limits.maxCandidates) throw new CuratorError('invalid-input', 'resolve', 'Target count exceeds the candidate budget.')
      const unsplash = config.source.provider === 'unsplash'
      const hints = unsplash && release.kind === 'modelProfile' && !release.options.some(option => option.selectionSource === 'user') ? styleAnalysisOf(this.domain.require('run', release.analysisRunId))?.summary.searchHints : undefined
      const requestedQueries = z.array(z.string().trim().min(1).max(4096)).min(1).parse(input.queries ?? (hints?.length ? hints : [input.taskBrief]))
      const queries = unsplash ? normalizeUnsplashQueries(requestedQueries) : requestedQueries
      if (unsplash && input.queries && queries.length > limits.maxSearchPages) throw new CuratorError('invalid-input', 'search-query-plan', 'Use explicit queries within the frozen search-page budget. Include the intended subject and visual style in each query.')
      Object.assign(normalized, { queries: unsplash && input.queries === undefined ? queries.slice(0, limits.maxSearchPages) : queries, targetCount })
      if (unsplash && output.kind === 'preview') fixed.previewPixelIdentity = 1
      if (config.searchScreening && config.searchScreening.enabled !== false) {
        const { enabled: _enabled, ...screening } = config.searchScreening
        fixed.searchScreening = toJson(searchScreeningPolicySchema.parse({ version: 1, ...screening }))
        if (unsplash) Object.assign(fixed, { searchScreeningSchedule: 1, searchHardScreening: 1 })
      }
      fixed.searchExclusions = await this.searchHistoryPolicy(executionStandard(release, fixed.executionRecipe), actor, { config, input: normalized, fixed }, allowCollectionHistory)
    } else {
      const ids = input.imageVersionIds ?? (input.imageVersionId ? [input.imageVersionId] : [])
      if (!ids.length || ids.length > config.limits.maxCandidates) throw new CuratorError('invalid-input', 'resolve', 'Choose authorized saved image versions.')
      for (const id of ids) await this.files.read(this.domain.authorizedImage(id, actor).image.blob)
      normalized.imageVersionIds = ids
      if (operation === 'manual-crop-confirm') {
        const { normalizedRectSchema } = await import('../shared/model.ts')
        normalized.manualRect = toJson(normalizedRectSchema.parse(input.rect)); normalized.allowWarning = input.allowWarning ?? false; normalized.includeInLearning = input.includeInLearning ?? false
        for (const id of ids) resolveCrop(normalizedRectSchema.parse(input.rect), this.domain.authorizedImage(id, actor).image.geometry, usage!.output)
        fixed.humanConfirmation = { kind: 'authenticated-human', id: actor.id, confirmationMethod: 'client-action', confirmedAt: new Date().toISOString() }
      }
    }
    return { kind, normalized, fixed, config }
  }
  private async searchHistoryPolicy(standard: StyleStandard, actor: DomainActor, task: Pick<ExecutionSpec, 'config' | 'input' | 'fixed'>, allowCollectionHistory: boolean): Promise<Json> {
    const history: { run: import('../shared/model.ts').RunRecord; actor: DomainActor }[] = [], readable = new Map<string, boolean>()
    const signal = AbortSignal.any([this.lifetime.signal, AbortSignal.timeout(task.config.limits.requestTimeoutMs)])
    const repository = this.domain.repository
    for (const run of searchHistoryCandidates(this.domain, standard.styleId)) {
      let reader = actor
      if (run.owner.kind === 'profile') { if (actor.kind !== 'human' && !allowCollectionHistory) continue; reader = { ...actor, kind: 'human' } }
      else if (run.owner.sessionId !== actor.sessionId) {
        if (actor.kind !== 'human' && !allowCollectionHistory) continue
        const sessionId = run.owner.sessionId
        if (!readable.has(sessionId)) readable.set(sessionId, await this.readableSession(sessionId, signal))
        if (!readable.get(sessionId)) continue
        reader = { ...actor, sessionId }
      }
      this.engine.authorize(run, reader)
      history.push({ run, actor: reader })
    }
    const includesReviews = searchHistoryReviews(task)
    const selectionOwners = history.map(({ run }) => runAggregateId(repository, run.id))
    const assessmentOwners = history.filter(({ run }) => includesReviews(run)).map(({ run }) => runAggregateId(repository, run.id))
    const loaded: string[] = []
    try {
      loaded.push(...await repository.hydrateAggregates(selectionOwners, ['selection'], 64, signal))
      loaded.push(...await repository.hydrateAggregates(assessmentOwners, ['assessment'], 32, signal))
      signal.throwIfAborted()
      return repository.readSnapshot(() => {
        const relevant = new Set(searchHistoryRuns(this.domain, standard.styleId, task, history.map(({ run }) => run)).map(run => run.id))
        return toJson(freezeSearchExclusions(this.domain, standard, actor, history.filter(({ run }) => relevant.has(run.id)), task))
      })
    } finally {
      await repository.releaseRecordKeys(loaded)
    }
  }
  private async saveLibrary(args: Record<string, Json>, actor: DomainActor): Promise<Json> {
    const { imageVersionId, operationId } = z.object({ imageVersionId: z.string(), operationId: z.string() }).parse(args)
    const aggregateId = `library:${operationId}`, prior = this.domain.repository.manifest(aggregateId)
    if (prior) {
      if (prior.receipts[operationId]?.requestDigest !== contentDigest({ imageVersionId })) throw new CuratorError('operation-conflict', 'library-save', 'The operation ID was used for different pixels.')
      return prior.state
    }
    const { asset, image } = this.domain.authorizedImage(imageVersionId, actor)
    await this.files.read(image.blob)
    const copy = assetSchema.parse({ ...asset, id: randomUUID(), access: { kind: 'profile-library' }, createdAt: new Date().toISOString() })
    const pixels = imageVersionSchema.parse({ ...image, id: randomUUID(), assetId: copy.id, parentImageVersionId: undefined })
    const state = { assetId: copy.id, imageVersionId: pixels.id }
    await this.domain.repository.commit({ aggregateId, expectedRevision: 0, operationId, request: { imageVersionId }, records: [copy, pixels], state })
    return state
  }
  private async createSplit(args: Record<string, Json>, actor: DomainActor): Promise<Json> {
    this.human(actor)
    const input = z.object({ operationId: z.string(), assignments: z.array(z.object({ familyId: z.string(), split: z.enum(['learning', 'development', 'holdout']), groupingConfirmed: z.literal(true) })), supersedesSplitId: z.string().optional(), revealHoldout: z.boolean().optional() }).parse(args)
    await this.domain.action('family-confirm', { operationId: `${input.operationId}:grouping`, familyIds: input.assignments.map(item => item.familyId) }, actor)
    const old = input.supersedesSplitId ? this.domain.require('split', input.supersedesSplitId) : undefined
    const uses = [...(old?.uses ?? []), ...(input.revealHoldout && old ? old.assignments.filter(item => item.split === 'holdout').map(item => ({ familyId: item.familyId, purpose: 'revealed' as const, at: new Date().toISOString() })) : [])]
    return await this.domain.action('split-create', { operationId: input.operationId, assignments: input.assignments, ...(input.supersedesSplitId ? { supersedesSplitId: input.supersedesSplitId } : {}), uses }, actor)
  }
  private async startEvaluation(args: Record<string, Json>, actor: DomainActor, signal: AbortSignal): Promise<Json> {
    this.human(actor)
    const { operationId, leftId, rightId, splitId, usageRevisionId } = z.object({ operationId: z.string(), leftId: z.string(), rightId: z.string(), splitId: z.string(), usageRevisionId: z.string() }).parse(args)
    const standard = (id: string) => this.domain.repository.get('release', id) ?? this.domain.require('candidate', id)
    const left = standard(leftId), right = standard(rightId), split = this.domain.require('split', splitId), usage = this.domain.require('usage', usageRevisionId)
    this.domain.assertSplitUsable(split)
    if (left.styleId !== right.styleId || left.recipe.visionRevision !== reviewerRevision(this.config) || right.recipe.visionRevision !== reviewerRevision(this.config)) throw new CuratorError('constraint-conflict', 'evaluation', 'Compare versions of one style using the same configured reviewer. Calibrate a candidate with that reviewer first.')
    for (const standardSnapshot of [left, right]) for (const reference of standardSnapshot.references) {
      const image = this.domain.authorizedImage(reference.reference.imageVersionId, actor).image
      if (image.blob.digest !== reference.imageDigest) throw new CuratorError('reference-unavailable', 'evaluation', 'A fixed reference digest is unavailable.')
      await this.files.read(image.blob)
    }
    await this.providers.vision(this.config)
    const selected = this.domain.repository.list('imageVersion').filter(image => image.versionKind === 'normalized' && split.assignments.some(assignment => assignment.split !== 'learning' && this.domain.familyOf(assignment.familyId) === this.domain.familyOf(this.domain.require('asset', image.assetId).familyId))).map(image => this.domain.authorizedImage(image.id, actor).image)
    const images = [...new Map(selected.map(image => [image.blob.digest, image])).values()]
    return await this.launch('evaluate', { leftId, rightId, splitId, usageRevisionId }, { invocationDigest: contentDigest({ operation: 'evaluate-start', args }), left: toJson(left), right: toJson(right), split: toJson(split), usage: toJson(usage), feedback: toJson(this.domain.snapshot(actor).feedback), humanActor: toJson(actor), images: toJson(images) }, actor, operationId, signal)
  }
  private async startExport(args: Record<string, Json>, actor: DomainActor, signal: AbortSignal): Promise<Json> {
    const { kind, operationId, sampleScope, ...rest } = z.object({ kind: z.enum(['style', 'classification', 'preference', 'crop', 'skill']), operationId: z.string(), purpose: z.enum(['training', 'development', 'holdout', 'reference']), releaseId: z.string(), splitId: z.string().optional(), mode: z.enum(['references-only', 'with-bytes']).default('references-only'), usageRevisionId: z.string().optional(), analysisRunId: z.string().optional(), sampleScope: datasetScopeSchema.default('all') }).parse(args)
    const profile = this.domain.repository.get('modelProfile', rest.releaseId)
    if (profile) {
      if (!['style', 'skill'].includes(kind) || rest.purpose !== 'reference' || rest.mode !== 'references-only') throw new CuratorError('constraint-conflict', 'profile-export', 'Model profiles export reference packages only; human supervision and image-byte permissions remain separate.')
      new ModelProfiles(this.domain).assertFresh(profile, actor)
      if (sampleScope === 'all' && !profile.rules.some(isMatchingRule)) throw new CuratorError('constraint-conflict', 'profile-export', 'Enable at least one style rule before exporting.')
      if (!profile.references.some(ref => sampleScope === 'all' || sampleScope === 'observations' || effectiveReviewReferenceRole(profile, ref) === sampleScope)) throw new CuratorError('constraint-conflict', 'profile-export', 'There are no analyzed references in the selected export scope.')
      return await this.launch('export', { operationId: `${operationId}:export`, modelProfileId: profile.id, sampleScope }, { invocationDigest: contentDigest({ operation: 'export-start', args }), actor: toJson(actor) }, actor, operationId, signal)
    }
    if (sampleScope !== 'all') throw new CuratorError('constraint-conflict', 'export', 'Role-filtered observation exports require an analyzed model profile.')
    if (!rest.splitId) throw new CuratorError('invalid-input', 'export', 'A supervised or human-release export requires its saved split.')
    this.domain.require('release', rest.releaseId); this.domain.require('split', rest.splitId)
    const exportInput = z.record(z.string(), jsonSchema).parse(toJson({ operationId: `${operationId}:export`, exportKind: kind, ...rest }))
    return await this.launch('export', exportInput, { invocationDigest: contentDigest({ operation: 'export-start', args }), actor: toJson(actor), feedbackHeads: toJson(this.domain.snapshot(actor).feedback.map(feedback => feedback.id)) }, actor, operationId, signal)
  }
  private authorizedExport(id: string, actor: DomainActor): ProfileExport | ExportSnapshot {
    return this.domain.repository.readSnapshot(() => {
      const profileExport = this.domain.repository.get('profileExport', id)
      if (profileExport) {
        new ModelProfiles(this.domain).authorize(this.domain.require('modelProfile', profileExport.modelProfileId), actor)
        return profileExport
      }
      const snapshot = this.domain.repository.get('export', id)
      if (!snapshot) throw new CuratorError('owner-denied', 'export-read', 'This export is unavailable to the current owner.')
      try { this.domain.authorizeExport(snapshot, actor); for (const resource of snapshot.resources) this.domain.authorizedImage(resource.imageVersionId, actor) }
      catch (error) { if (!(error instanceof CuratorError)) throw error; throw new CuratorError('owner-denied', 'export-read', 'This export is unavailable to the current owner.', { cause: error }) }
      return snapshot
    })
  }
  private exportView(id: string, actor: DomainActor): Json {
    const saved = this.authorizedExport(id, actor)
    if (saved.kind === 'profileExport') {
      const profileExport = saved
      return toJson({ exportId: profileExport.id, kind: 'style', status: 'ready', downloadPath: `/api/visual-curator/resource?exportId=${encodeURIComponent(id)}${actor.sessionId ? `&sessionId=${encodeURIComponent(actor.sessionId)}` : ''}`, checksum: contentDigest(profileExport.files), preview: profileExport.files.map(file => `${file.name}\n${file.content}`).join('\n\n'), exclusions: [] })
    }
    const snapshot = saved
    return toJson({ exportId: snapshot.id, kind: snapshot.exportKind, status: 'ready', downloadPath: `/api/visual-curator/resource?exportId=${encodeURIComponent(id)}${actor.sessionId ? `&sessionId=${encodeURIComponent(actor.sessionId)}` : ''}`, checksum: contentDigest(snapshot.files), preview: snapshot.files.map(file => `${file.name}\n${file.content}`).join('\n\n'), exclusions: Object.entries(snapshot.exclusions).map(([reason, count]) => ({ reason, count })) })
  }
  private async saveConfig(args: Record<string, Json>): Promise<Json> {
    const input = z.object({ revision: z.string(), source: z.record(z.string(), jsonSchema), vision: z.record(z.string(), jsonSchema), limits: z.record(z.string(), jsonSchema), searchScreening: z.record(z.string(), jsonSchema).optional(), imageSources: z.record(z.string(), jsonSchema).optional(), wallpaperImage: z.strictObject({ imageProvider: z.enum(['autoflow-codex', 'visual-curator-openai']), imageSourceId: z.string(), imageModel: z.string() }).optional() }).parse(args)
    if (input.revision !== configRevision(this.config)) throw new CuratorError('revision-conflict', 'configuration', 'Configuration changed; refresh before saving.')
    const next = resolveCurrentConfig({ ...(this.config.serverQueue ? { serverQueue: this.config.serverQueue } : {}), searchCropReadiness: this.config.searchCropReadiness, wallpaper: { ...this.config.wallpaper, ...input.wallpaperImage }, imageSources: { ...this.config.imageSources, ...input.imageSources }, source: { ...this.config.source, ...input.source }, vision: { ...this.config.vision, reasoningEffort: this.config.vision.reasoningEffort ?? null, ...input.vision }, limits: { ...this.config.limits, ...input.limits }, searchScreening: { ...this.config.searchScreening, ...input.searchScreening } })
    if (next.vision.backend === 'native' && (next.vision.backend !== this.config.vision.backend || next.vision.provider !== this.config.vision.provider || next.vision.model !== this.config.vision.model)) {
      await requireVisionModel(this.ctx.llm, next.vision.provider, next.vision.model, this.lifetime.signal)
    }
    if (configRevision(next) === input.revision) return toJson({ saved: true, changed: false, configuration: projectConfiguration(this.config, await this.credentialStatus()) })
    if (next.vision.backend === 'native' || next.vision.provider) await this.providers.vision(next)
    const ownedEntry = this.ctx.fiber?.entry
    const entry = this.ctx.configEditor.entries().find(row => ownedEntry ? row === ownedEntry : row.options.id === 'visual-curator')
    if (!entry) throw new CuratorError('capability-unavailable', 'configuration', 'The profile configuration entry is unavailable.')
    await this.ctx.configEditor.edit(entry, current => {
      const raw = z.record(z.string(), z.unknown()).parse(current)
      const { compaction: _compaction, ...settings } = raw
      const previous = resolveCurrentConfig(settings)
      if (configRevision(previous) !== input.revision) throw new CuratorError('revision-conflict', 'configuration', 'Configuration changed while saving.')
      // 保留未修改字段的原始默认写法，避免补全 limits 默认值触发不必要的整插件重载。
      return { ...raw,
        ...(configRevision(previous.source) !== configRevision(next.source) ? { source: next.source } : {}),
        ...(configRevision(previous.limits) !== configRevision(next.limits) ? { limits: next.limits } : {}),
        ...(configRevision(previous.searchScreening) !== configRevision(next.searchScreening) ? { searchScreening: next.searchScreening } : {}),
        ...(configRevision(previous.vision) !== configRevision(next.vision) ? { vision: { ...next.vision, reasoningEffort: next.vision.reasoningEffort ?? null } } : {}),
        ...(configRevision(previous.imageSources) !== configRevision(next.imageSources) ? { imageSources: next.imageSources } : {}),
        ...(configRevision(previous.wallpaper) !== configRevision(next.wallpaper) ? { wallpaper: { ...z.record(z.string(), z.unknown()).parse(raw.wallpaper ?? {}), ...input.wallpaperImage } } : {}),
      }
    })
    this.updateConfiguration(next)
    return toJson({ saved: true, changed: true, revision: configRevision(next), configuration: projectConfiguration(next, await this.credentialStatus()) })
  }
  private workspaceRevision(): string { return this.domain.repository.revisionDigest() }
  private pageToken(scope: string, offset: number, ids: string[]): string { return Buffer.from(JSON.stringify({ scope, offset, digest: contentDigest(ids) })).toString('base64url') }
  private pageOffset(token: string | undefined, scope: string, ids: string[]): number {
    if (!token) return 0
    const value = z.strictObject({ scope: z.literal(scope), offset: z.number().int().nonnegative(), digest: z.literal(contentDigest(ids)) }).parse(JSON.parse(Buffer.from(token, 'base64url').toString('utf8')))
    if (value.offset > ids.length) throw new CuratorError('invalid-input', 'pagination', 'The saved page is unavailable; restart the listing.')
    return value.offset
  }
  /** Deliver saved images, queued server previews, unsigned gallery previews and exports after profile authentication.
   * @param request Authenticated same-origin request; server previews use the profile queue's image allowlist and gallery URLs use the public Unsplash policy. @returns Bounded raster bytes, or a deployment-selected CDN redirect.
   */
  resource(request: Request): Promise<Response> { return this.track(this.resourceNow(request)) }
  private async resourceNow(request: Request): Promise<Response> {
    try {
      if (this.stopping) throw new CuratorError('capability-unavailable', 'resource', 'The plugin is stopping.')
      const resourceSignal = AbortSignal.any([request.signal, this.lifetime.signal])
      await this.whenReady(resourceSignal)
      const url = new URL(request.url)
      const storageFileId = url.searchParams.get('storageFileId')
      if (storageFileId !== null) {
        // Connection authenticates the profile owner; storage browsing must not inherit a task Session grant.
        if ([...url.searchParams.keys()].some(key => !['storageFileId', 'preview', 'previewRetry'].includes(key))) return new Response(null, { status: 400 })
        const image = await this.files.storageImage(imageStorageFileIdSchema.parse(storageFileId), url.searchParams.get('preview') === 'thumbnail', resourceSignal)
        return new Response(request.method === 'HEAD' ? null : new Uint8Array(image.bytes), { headers: { 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; sandbox", 'content-type': image.mime, 'content-length': String(image.bytes.length) } })
      }
      const actor = await this.scopedHuman({ kind: 'human', id: 'profile-owner', profileId: this.profileId }, { ...(url.searchParams.get('sessionToken') ? { sessionToken: url.searchParams.get('sessionToken')! } : {}) }, resourceSignal, true)
      if (url.searchParams.get('sessionId') && actor.sessionId !== url.searchParams.get('sessionId')) throw new CuratorError('owner-denied', 'resource', 'Open the owning Session channel before requesting this resource.')
      const imageId = url.searchParams.get('imageVersionId'), exportId = url.searchParams.get('exportId'), galleryUrl = url.searchParams.get('galleryUrl'), selectionId = url.searchParams.get('selectionId')
      const headers = { 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; sandbox" }
      const serverImageId = url.searchParams.get('serverImageId'), serverSnapshotId = url.searchParams.get('serverSnapshotId')
      const serverReferenceSnapshot = url.searchParams.get('serverReferenceSnapshot'), serverReferenceKey = url.searchParams.get('serverReferenceKey')
      if (serverReferenceSnapshot || serverReferenceKey) {
        if (!serverReferenceKey || serverImageId || serverSnapshotId || imageId || exportId || galleryUrl || selectionId) return new Response(null, { status: 400 })
        const preview = serverReferenceSnapshot
          ? await this.serverReferences.preview(serverReferenceSnapshot, serverReferenceKey, actor, resourceSignal)
          : await this.serverReferences.previewByKey(serverReferenceKey, actor, resourceSignal)
        const cacheHeaders = serverReferenceSnapshot ? headers : { ...headers, 'cache-control': 'private, max-age=86400, immutable' }
        return new Response(request.method === 'HEAD' ? null : new Uint8Array(preview.bytes), { headers: { ...cacheHeaders, 'content-type': preview.mime, 'content-length': String(preview.bytes.length), 'referrer-policy': 'no-referrer' } })
      }
      if (serverImageId || serverSnapshotId) {
        if (!serverImageId || !serverSnapshotId || imageId || exportId || galleryUrl || selectionId) return new Response(null, { status: 400 })
        const preview = await this.serverQueueValue!.preview(serverImageId, serverSnapshotId, actor, resourceSignal)
        return new Response(request.method === 'HEAD' ? null : new Uint8Array(preview.bytes), { headers: { ...headers, 'content-type': preview.mime, 'content-length': String(preview.bytes.length), 'referrer-policy': 'no-referrer' } })
      }
      if (selectionId) {
        if (imageId || exportId || galleryUrl) return new Response(null, { status: 400 })
        const resource = await originalSearchResult(this.domain, this.files, selectionId, actor)
        return new Response(request.method === 'HEAD' ? null : new Uint8Array(resource.bytes), { headers: { ...headers, 'content-type': resource.mime, 'content-length': String(resource.bytes.length), 'content-disposition': `attachment; filename="visual-curator-${encodeURIComponent(selectionId)}.${resource.mime === 'image/jpeg' ? 'jpg' : resource.mime === 'image/webp' ? 'webp' : 'png'}"` } })
      }
      if (galleryUrl && !imageId && !exportId) return await this.readPreview(galleryMediaUrlSchema.parse(galleryUrl), headers, resourceSignal, request.method === 'HEAD')
      if (imageId && !exportId && !galleryUrl) {
        const { image } = this.domain.authorizedImage(imageId, actor)
        if (image.blob.remoteSource) {
          await this.files.verifyReference(image.blob, resourceSignal)
          const location = remotePreviewLocation(image.blob.remoteSource, url.searchParams.get('preview') === 'thumbnail')
          return await this.readPreview(location, headers, resourceSignal, request.method === 'HEAD')
        }
        const thumbnail = url.searchParams.get('preview') === 'thumbnail'
        const bytes = thumbnail ? await this.files.thumbnail(image.blob, resourceSignal) : await this.files.read(image.blob, resourceSignal)
        return new Response(request.method === 'HEAD' ? null : new Uint8Array(bytes), { headers: { ...headers, 'content-type': thumbnail ? 'image/webp' : image.blob.mime, 'content-length': String(bytes.length) } })
      }
      if (exportId && !imageId && !galleryUrl) {
        const saved = this.authorizedExport(exportId, actor), head = request.method === 'HEAD'
        if (saved.kind === 'profileExport') {
          const body = head ? null : JSON.stringify({ formatVersion: 2, export: saved.id, files: saved.files, resources: [] })
          return new Response(body, { headers: { ...headers, 'content-type': 'application/json; charset=utf-8', 'content-disposition': `attachment; filename="visual-curator-${saved.id}.json"` } })
        }
        const snapshot = saved
        const resources: Json[] = []
        if (snapshot.mode === 'with-bytes') for (const resource of snapshot.resources) {
          const image = this.domain.authorizedImage(resource.imageVersionId, actor).image
          const bytes = await this.files.read(image.blob, resourceSignal)
          if (!head) resources.push({ imageVersionId: image.id, mime: image.blob.mime, digest: image.blob.digest, base64: bytes.toString('base64') })
        }
        const body = head ? null : JSON.stringify({ formatVersion: 1, export: snapshot.id, files: snapshot.files, resources })
        return new Response(body, { headers: { ...headers, 'content-type': 'application/json; charset=utf-8', 'content-disposition': `attachment; filename="visual-curator-${snapshot.id}.json"` } })
      }
      return new Response(null, { status: 400 })
    } catch (error) { return new Response(JSON.stringify(safeFailure(error)), { status: error instanceof CuratorError && error.code === 'owner-denied' ? 403 : 404, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } }) }
  }
  private async readPreview(location: string, headers: Record<string, string>, signal: AbortSignal, head: boolean): Promise<Response> {
    if (this.config.source.unsplash.previewTransport === 'redirect') return new Response(null, { status: 302, headers: { ...headers, location, 'referrer-policy': 'no-referrer' } })
    const response = await this.previewReads.read(location, signal)
    return new Response(head ? null : new Uint8Array(response.bytes), { headers: { ...headers, 'cache-control': `private, max-age=${Math.floor(this.config.source.unsplash.cache.ttlMs / 1000)}`, 'content-type': response.mime, 'content-length': String(response.bytes.length), 'referrer-policy': 'no-referrer' } })
  }
  private async loadPreview(location: string, signal: AbortSignal) {
    const media = this.dependencies.galleryMedia ?? this.providers.media({ ...this.config, source: { ...this.config.source, provider: 'unsplash' } })
    const response = await media.request(location, { signal, method: 'GET', maxBytes: this.config.limits.maxReferenceBytes, timeoutMs: this.config.limits.requestTimeoutMs, maxRedirects: this.config.limits.maxRedirects, headers: { accept: 'image/jpeg,image/png,image/webp' } })
    const mime = response.headers['content-type']?.split(';')[0]?.trim().toLowerCase()
    if (!mime || !['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(mime)) throw new CuratorError('reference-unavailable', 'resource', 'The image source did not return supported raster bytes.')
    return { bytes: response.bytes, mime }
  }
  /** Workspace reads, task controls and configuration saves bypass bounded action-text responses.
   * @param request Authenticated same-origin JSON request. @returns Validated workspace data or a safe command result.
   */
  async data(request: Request): Promise<Response> {
        return await this.workspaceData(request, ['image-storage-files', 'image-storage-delete', 'server-reference-list', 'server-reference-import', 'scheduled-search-progress', 'scheduled-pipeline-progress', 'scheduled-pipeline-stop', 'scheduled-pipeline-pause', 'scheduled-pipeline-resume', 'scheduled-pipeline-retry', 'image-storage-read', 'image-storage-clean', 'image-storage-directory-pick', 'image-storage-migrate', 'image-storage-migration-resume', 'server-queue-read', 'server-queue-configure', 'server-queue-pull', 'server-queue-start', 'server-queue-import-retry', 'server-queue-import-delete', 'server-queue-retry', 'server-queue-recheck', 'crop-test-options', 'direct-crop-start', 'direct-crop-replace', 'direct-crop-list', 'direct-crop-delete', 'direct-crop-stop-delete', 'direct-crop-export', 'wallpaper-read', 'wallpaper-start', 'wallpaper-options', 'wallpaper-control', 'wallpaper-continue', 'wallpaper-preview-review', 'wallpaper-plan-update', 'wallpaper-experience', 'wallpaper-experience-action', 'wallpaper-case', 'task-reference-list', 'task-reference-import', 'task-reference-start', 'search-launch-options', 'search-launch-datasets', 'search-launch-list', 'search-launch-start', 'search-launch-resume', 'search-launch-presentation', 'search-launch-stop', 'task-prepare', 'usage-list', 'snapshot', 'search-batches', 'search-batch-detail', 'conversation-runs', 'run-get', 'run-control', 'run-delete', 'workflow-delete', 'export-get', 'export-start', 'datasets-list', 'dataset-get', 'dataset-delete', 'local-files-list', 'references-list', 'reference-state', 'analysis-detail', 'analysis-input', 'analysis-pause', 'analysis-resume', 'analysis-stop', 'reference-organize', 'reference-analyze', 'vision-models', 'config-read', 'config-save', 'profile-save', 'profile-current', 'style-get'])
  }
  /** @param request Authenticated account check, listing or selected-photo import. @returns Bounded JSON without action-text truncation. */
  async gallery(request: Request): Promise<Response> {
    return this.workspaceData(request, ['gallery-validate', 'gallery-collections', 'gallery-photos', 'gallery-import', 'gallery-import-progress', 'gallery-import-cancel', 'gallery-login-start', 'gallery-login-status', 'gallery-login-retry', 'gallery-login-finish', 'gallery-login-cancel', 'gallery-reference-start', 'gallery-reference-resume', 'gallery-reference-tasks', 'gallery-reference-stop'])
  }
  /** Register only authenticated Client-selected local paths through the bounded JSON route.
   * @param request Local-reference mutation envelope. @returns Per-file registration outcomes without copied bytes.
   */
  async localReferenceData(request: Request): Promise<Response> { return await this.workspaceData(request, ['reference-local-import', 'local-reference-pick']) }
  /** @param request Authenticated, bounded analysis subscription. @returns Native SSE output; closing the response does not stop the task. */
  async followAnalysis(request: Request): Promise<Response> {
    try {
      if (this.stopping) throw new CuratorError('capability-unavailable', 'analysis-follow', 'The plugin is stopping.')
      await this.whenReady(AbortSignal.any([request.signal, this.lifetime.signal]))
      const input = await this.requestInput(request)
      if (input.operation !== 'analysis-follow') throw new CuratorError('owner-denied', 'analysis-follow', 'This route accepts analysis subscriptions only.')
      const args = z.strictObject({ runId: z.string().min(1), sessionToken: z.string().optional() }).parse(input.args)
      const actor = await this.scopedHuman({ kind: 'human', id: 'profile-owner', profileId: this.profileId }, input.args, AbortSignal.any([request.signal, this.lifetime.signal]), true)
      const grant = args.sessionToken ? this.sessionGrants.get(args.sessionToken) : undefined
      const signal = AbortSignal.any([request.signal, this.lifetime.signal, ...(grant ? [AbortSignal.timeout(Math.max(0, grant.expiresAt - Date.now()))] : [])])
      // 订阅注册与首帧准备是同步读取；快照不跨越后续 SSE 观察生命周期。
      return this.domain.repository.readSnapshot(() => analysisFollowResponse(this.engine, this.engine.get(args.runId, actor), actor, signal))
    } catch (error) { return Response.json({ ok: false, error: safeFailure(error) }, { status: 400, headers: { 'cache-control': 'no-store' } }) }
  }
  /** @param request Authenticated, bounded model follow request. @returns SSE for the exact authorized wallpaper image request. */
  async followWallpaperModel(request: Request): Promise<Response> {
    try {
      if (this.stopping) throw new CuratorError('capability-unavailable', 'wallpaper-model-follow', 'The plugin is stopping.')
      await this.whenReady(AbortSignal.any([request.signal, this.lifetime.signal]))
      const input = await this.requestInput(request)
      if (input.operation !== 'wallpaper-model-follow') throw new CuratorError('owner-denied', 'wallpaper-model-follow', 'This route accepts wallpaper model subscriptions only.')
      const id = z.string().min(1).max(256)
      const args = z.strictObject({ runId: id, imageVersionId: id, requestId: id }).parse(input.args)
      const actor = { kind: 'human' as const, id: 'profile-owner', profileId: this.profileId }
      const signal = AbortSignal.any([request.signal, this.lifetime.signal])
      signal.throwIfAborted()
      const run = this.engine.get(args.runId, actor), sourceRunId = specOf(run).input.sourceRunId
      if (!isWallpaperRun(run) || typeof sourceRunId !== 'string') throw new CuratorError('invalid-input', 'wallpaper-model-follow', 'Choose a wallpaper task.')
      const source = this.domain.require('run', sourceRunId)
      if (source.owner.kind === 'session' && !await this.readableSession(source.owner.sessionId, signal)) throw new CuratorError('owner-denied', 'wallpaper-model-follow', 'The source Session is unavailable.')
      return this.domain.repository.readSnapshot(() => this.wallpaperValue!.followModel(sourceRunId, args, actor, signal))
    } catch (error) { return Response.json({ ok: false, error: safeFailure(error) }, { status: 400, headers: { 'cache-control': 'no-store' } }) }
  }
  private async requestInput(request: Request): Promise<z.infer<typeof actionSchema>> {
    const chunks: Uint8Array[] = []; let size = 0
    const reader = request.body?.getReader()
    if (!reader) throw new CuratorError('invalid-input', 'data-read', 'A JSON read request is required.')
    try {
      for (;;) {
        const chunk = await reader.read()
        if (chunk.done) break
        size += chunk.value.byteLength
        if (size > this.config.limits.maxClientRequestBytes) { await reader.cancel(); throw new CuratorError('invalid-input', 'data-read', 'The read request exceeds the configured byte limit.') }
        chunks.push(chunk.value)
      }
    } finally { reader.releaseLock() }
    return actionSchema.parse(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))))
  }
  private async workspaceData(request: Request, operations: readonly string[]): Promise<Response> {
    try {
      const input = await this.requestInput(request)
      if (!operations.includes(input.operation)) throw new CuratorError('owner-denied', 'data-read', 'This route does not accept the requested operation.')
      const value = await this.action(input, { kind: 'human', id: 'profile-owner', profileId: this.profileId }, request.signal)
      return Response.json({ ok: true, value }, { headers: { 'cache-control': 'private, no-store' } })
    } catch (error) { return Response.json({ ok: false, error: safeFailure(error) }, { status: 400, headers: { 'cache-control': 'no-store' } }) }
  }
  /** Stop admitting work, drain jobs, then release the sole profile writer. */
  dispose(): Promise<void> {
    this.disposal ??= this.disposeNow()
    return this.disposal
  }
  private async disposeNow(): Promise<void> {
    this.stopping = true
    this.lifetime.abort()
    await Promise.allSettled([this.initialization, ...this.registrations])
    this.searchOriginals.clear()
    this.subagentScheduler.dispose()
    this.datasetReads.dispose()
    this.analysisTaskReads.dispose()
    const references = this.galleryTasks?.dispose() ?? Promise.resolve()
    const removals = this.workflowHistoryValue?.dispose() ?? Promise.resolve()
    const jobs = removals.then(() => Promise.allSettled([this.storageMigration.dispose(), references, this.previewReads.dispose(), this.engineValue?.dispose(), this.serverQueueValue?.drain(), this.pipelinesValue?.drain(), this.launchesValue?.drain(), this.organizationValue?.drain(), this.logins?.dispose(), this.providers.dispose?.(), this.galleryProviders?.dispose(), references.catch(() => {}).then(() => this.galleryValue?.dispose()), this.orphanPruneWork?.catch(() => {})]))
    try {
      await Promise.allSettled([...this.foreground])
      const settled = await jobs
      const rejected = settled.find((item): item is PromiseRejectedResult => item.status === 'rejected')
      if (rejected) throw rejected.reason
    } finally {
      this.sessionGrants.clear()
      this.registrations.clear()
      this.recoveryStops.clear()
      this.officialImageRegistration?.()
      await this.officialImages?.close()
      await this.domainValue?.close()
    }
  }
}
