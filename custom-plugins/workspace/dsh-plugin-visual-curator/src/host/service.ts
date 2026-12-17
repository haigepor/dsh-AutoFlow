/** Profile-owned direct crop workbench and media service. */
import type { Context } from '@deepseek-ai/cordis'
import type { ToolRunContext } from '@deepseek-ai/dsh-tools'
import type { ApprovalService } from '@deepseek-ai/dsh-user-approval'
import { CuratorAgentOperations, type AgentMode, type AgentOperationKind, type AgentOperationPlan, type HumanApprovalReceipt } from './agent-operations.ts'
import { contentDigest } from '../domain/repository.ts'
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
import { BuiltinSourcingSampleStore, builtinSourcingSample } from './builtin-sourcing-skills.ts'
import { createHash, randomUUID } from 'node:crypto'
import { addAbortListener } from 'node:events'
import { join, resolve } from 'node:path'
import * as z from 'zod'
import { openCuratorDomain, type CuratorDomain } from '../domain/curator.ts'
import { AssetFiles, MediaError } from '../media/index.ts'
import { CuratorApprovalError, CuratorError } from '../shared/errors.ts'
import { jsonSchema, type DomainActor, type Json, type RunRecord } from '../shared/model.ts'
import type { ClientActionInput } from '../client/contract.ts'
import { resolveCurrentConfig, configRevision, type CuratorConfig } from './config.ts'
import { RunEngine, dataOf, specOf, toJson, safeFailure, readRunContinuation } from './runtime.ts'
import { ProviderFactory } from './providers.ts'
import { SourcingTasks } from './sourcing.ts'
import { isSourcingOperation, sourcingOperations } from '../shared/sourcing.ts'
import { GalleryService } from './gallery.ts'
import { referencedImageStorageFiles } from './image-storage.ts'
import { imageStorageCatalog } from './image-storage-management.ts'
import { imageStorageDeleteSchema, imageStorageFileIdSchema } from '../shared/image-storage.ts'
import { ImageStorageMigration } from './image-storage-migration.ts'
import { galleryMediaUrlSchema } from '../shared/gallery.ts'
import { GalleryLogins, type GalleryLoginBrowser } from './gallery-login.ts'
import { launchGalleryLogin } from './gallery-login-browser.ts'
import type { UnsplashApi } from '../media/unsplash.ts'
import { listLocalReferences } from './local-references.ts'
import { pickNativeDirectory } from '@deepseek-ai/dsh-host-directory-picker-native'
import { pickNativeDirectories, pickNativeImages, pickNativeReferences } from '@deepseek-ai/dsh-host-directory-picker-native/native-picker'
import { projectConfiguration } from './projection.ts'
import { hiddenTaskIds } from './task-history.ts'
import { listVisionModels, requireVisionModel } from './vision-models.ts'
import { createPreviewReads, remotePreviewLocation } from './preview-cache.ts'
import { ServerQueue } from './server-queue.ts'
import { DirectCropTasks, isDirectCropRun } from './direct-crop.ts'
import { cropTestBindingSchema } from '../shared/crop-test.ts'
import { CropTests } from './crop-test.ts'
import { createCropTestSessions, type CropTestSessions } from './native-crop-test-session.ts'
import { createWallpaperPreparationSessions, type WallpaperPreparationSessions } from './native-wallpaper-preparation-session.ts'
import { WallpaperPreparations } from './wallpaper-preparation.ts'
import { createWallpaperInspectionSessions, type WallpaperInspectionSessions } from './native-wallpaper-inspection.ts'
import { createNativeWallpaperBatchAgent, type WallpaperBatchAgents } from './native-wallpaper-batch-agent.ts'
import { createSubagentScheduler, type SubagentScheduler } from './subagent-scheduler.ts'
import { wallpaperPreparationBindingSchema } from '../shared/wallpaper-preparation.ts'
import { officialImageProviderId, openOfficialImageProvider } from './official-image-provider.ts'
import { WallpaperWorkflows, isWallpaperRun } from './wallpaper-workflow.ts'
import { WallpaperExperienceStore } from './wallpaper-experience.ts'
import { wallpaperCanCancel, wallpaperSettingsSchema, wallpaperStateSchema } from '../shared/wallpaper.ts'
import { wallpaperBatch, wallpaperAcceptsWork, wallpaperCanvasState, wallpaperRunState } from './wallpaper-state.ts'

const actionSchema = z.strictObject({ operation: z.string().min(1), args: z.record(z.string(), jsonSchema) })

/** Same-process fixture dependencies never come from Client, tool or configuration JSON. */
export interface CuratorServiceDependencies {
  builtinSamples?: BuiltinSourcingSampleStore
  inspectionSessions?: WallpaperInspectionSessions
  batchAgents?: WallpaperBatchAgents
  openDomain?: (files: AssetFiles) => Promise<CuratorDomain>
  providers?: Pick<ProviderFactory, 'vision' | 'source' | 'media'> & Partial<Pick<ProviderFactory, 'dispose'>>
  pickLocalPaths?: (kind: 'file' | 'folder' | 'folders' | 'references', title: string, signal: AbortSignal) => Promise<string[] | null>
  galleryApi?: (config: CuratorConfig, accountId?: string, provisionalRef?: string, provisionalCookie?: string) => Promise<UnsplashApi>
  galleryMedia?: import('../media/index.ts').HttpClient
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


const sessionReadOperations = new Set(['wallpaper-read'])
const storageReadOperations = new Set(['snapshot', 'direct-crop-list', 'config-read', 'vision-models', 'wallpaper-options', 'image-storage-read', 'server-queue-read'])

/** One provider owns one profile writer. */
export class CuratorService {
  readonly profileId: string
  private configValue: CuratorConfig
  /** Defaults for new tasks; accepted tasks read detached saved specifications. */
  get config(): CuratorConfig { return this.configValue }
  private domainValue: CuratorDomain | undefined
  private engineValue: RunEngine | undefined
  private wallpaperValue: WallpaperWorkflows | undefined
  private experienceValue: WallpaperExperienceStore | undefined
  private logins: GalleryLogins | undefined
  private sourcingValue: SourcingTasks | undefined
  private directCropValue: DirectCropTasks | undefined
  private cropTests: CropTests | undefined
  private cropTestSessions: CropTestSessions | undefined
  private wallpaperPreparationSessions: WallpaperPreparationSessions | undefined
  private wallpaperInspectionSessions: WallpaperInspectionSessions | undefined
  private wallpaperBatchAgents: WallpaperBatchAgents | undefined
  private serverQueueValue: ServerQueue | undefined
  private galleryValue: GalleryService | undefined
  private readonly files: AssetFiles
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
  private readonly builtinSamples: BuiltinSourcingSampleStore
  private readonly lifetime = new AbortController()
  private readonly agentOperations: CuratorAgentOperations
  private readonly subagentScheduler: SubagentScheduler = createSubagentScheduler({
    maxConcurrent: () => this.config.limits.maxGlobalSubagents,
    baseBackoffMs: () => this.config.limits.subagentRateLimitBackoffMs,
    maxBackoffMs: () => this.config.limits.subagentMaxBackoffMs,
  })
  private readonly previewReads = createPreviewReads((location, signal) => this.loadPreview(location, signal), () => this.config.source.unsplash.previewConcurrency)
  private readonly foreground = new Set<Promise<unknown>>()
  private readonly resourceReads = new Set<Promise<unknown>>()
  private readonly sessionGrants = new Map<string, { sessionId: string; expiresAt: number }>()
  constructor(private readonly ctx: CuratorHost, input: unknown, private readonly dependencies: CuratorServiceDependencies = {}) {
    this.builtinSamples = dependencies.builtinSamples ?? new BuiltinSourcingSampleStore()
    this.configValue = resolveCurrentConfig(input)
    this.profileId = createHash('sha256').update(resolve(ctx.profileContext.dir)).digest('hex')
    this.agentOperations = new CuratorAgentOperations({ profileId: this.profileId, planTtlMs: () => this.config.limits.agentPlanTtlMs, signal: this.lifetime.signal })
    const l = this.config.limits
    this.files = new AssetFiles(join(ctx.profileContext.dir, 'visual-curator'), { maxFileBytes: l.maxImportBytes, maxPixels: l.maxPixels, maxDimension: l.maxDimension, previewMaxDimension: l.previewMaxDimension, maxStorageBytes: l.maxStorageBytes })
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
    this.domainValue = this.dependencies.openDomain ? await this.dependencies.openDomain(this.files) : await openCuratorDomain({ profileId: this.profileId, facility: this.ctx.storageDomain, lockPath: join(this.files.root, 'writer.lock'), commitRetry: () => ({ attempts: this.config.limits.storageCommitRetryAttempts ?? this.config.limits.maxRetryAttempts, delayMs: this.config.limits.storageCommitRetryDelayMs ?? this.config.limits.retryDelayMs }) })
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
    const galleryApi: NonNullable<CuratorServiceDependencies['galleryApi']> = this.dependencies.galleryApi ?? ((config, accountId, ref, cookie) => galleryFactory.gallery(config, accountId, ref, cookie))
    this.logins = new GalleryLogins(this.config, this.lifetime.signal, signal => (this.dependencies.launchGalleryLogin ?? launchGalleryLogin)(this.config, signal), async (cookie, signal) => {
      const api = await galleryApi(this.config, undefined, 'VISUAL_CURATOR_LOGIN_PENDING', cookie)
      return api.me({ signal, maxBytes: this.config.limits.maxResponseBytes, timeoutMs: this.config.source.unsplash.login.validationTimeoutMs, maxRedirects: this.config.limits.maxRedirects })
    }, (ref, value) => this.ctx.credentials.set(credentialRef(ref), value))
    this.galleryValue = new GalleryService(this.config, galleryApi)
    this.engineValue = new RunEngine(this.domainValue.repository, this.ctx.jobs, (run) => {
      if (run.owner.kind !== 'session') return
      const session = this.ctx.sessions.get(brandString<SessionId>(run.owner.sessionId))
      if (!session) throw new CuratorError('owner-denied', 'auxiliary-request-log', 'The owning Session is unavailable; no auxiliary model request can be dispatched.')
      // 完整请求已提交到 run 的持久化日志；Session 通过工具结果中的 runId 关联，独立插件不写实验事件。
    }, this.config.limits, run => this.workflowCompleted(run), async run => {
      if (!this.stopping && isDirectCropRun(run) && specOf(run).fixed.cropTest === undefined) {
        const continuation = this.wallpaperValue?.settled(run, this.lifetime.signal)
        if (continuation) {
          this.foreground.add(continuation)
          try { await continuation }
          catch (error) { await this.engine.addWarning(run.id, { kind: 'human', id: 'profile-owner', profileId: this.profileId, ...(run.owner.kind === 'session' ? { sessionId: run.owner.sessionId } : {}) }, `Image retry requires attention: ${safeFailure(error).code}.`) }
          finally { this.foreground.delete(continuation) }
        }
      }
      this.notifyRun(run)
    })
    await this.engineValue.recover()
    this.lifetime.signal.throwIfAborted()
    this.experienceValue = new WallpaperExperienceStore(this.domain)
    this.cropTests = new CropTests(this.domain, this.files, () => this.cropTestSessions)
    this.wallpaperValue = new WallpaperWorkflows({ domain: this.domain, files: this.files, engine: this.engine, cropTests: this.cropTests, cropTestSessions: () => this.cropTestSessions, inspectionSessions: () => this.dependencies.inspectionSessions ?? this.wallpaperInspectionSessions, batchAgents: () => this.dependencies.batchAgents ?? this.wallpaperBatchAgents, wallpaperPreparations: new WallpaperPreparations(() => this.wallpaperPreparationSessions, () => this.dependencies.batchAgents ?? this.wallpaperBatchAgents), preparationSessions: () => this.wallpaperPreparationSessions, config: () => this.config, vision: config => this.providers.vision(config), source: config => this.providers.source(config), media: config => this.providers.media(config), ...(this.ctx.llm ? { llm: this.ctx.llm } : {}), ...(this.ctx.attachments ? { attachments: this.ctx.attachments } : {}), skill: () => this.experienceValue!.skill() })
    this.sourcingValue = new SourcingTasks({
      settled: (target, outcome, completed, failed) => this.notify({ operation: 'search', target, outcome, completed, failed }),
      builtinSamples: this.builtinSamples, domain: this.domain, files: this.files, config: () => this.config, scheduler: this.subagentScheduler, vision: config => this.providers.vision(config), unsplash: async config => {
      const accountId = config.source.unsplash.defaultAccountId ?? undefined
      const api = await galleryApi(config, accountId)
      const media = this.dependencies.galleryMedia ?? galleryFactory.unsplashMedia(config)
      return { api, media, accountIdentity: accountId ?? 'public', hasAccount: !!accountId }
    }, crop: (input, actor, signal) => this.directCropValue!.startSourcing(input, actor, signal), cropApproved: (input, actor, receipt, signal) => this.directCropValue!.startSourcingApproved(input, actor, receipt, signal),
      cropStreamingStart: (input, actor, signal, receipt) => receipt ? this.directCropValue!.startSourcingApproved(input, actor, receipt, signal) : this.directCropValue!.startSourcing(input, actor, signal),
      cropStreamingAppend: (input, actor, signal) => this.directCropValue!.appendSourcingItem(input, actor, signal),
      cropStreamingReopen: runId => this.directCropValue!.reopenSourcingIntake(runId),
      cropStreamingClose: runId => this.directCropValue!.closeSourcingIntake(runId) })
    this.directCropValue = new DirectCropTasks({ reviewSourcing: (stage, image, actor, signal) => this.sourcingValue!.enforce(stage, image, actor, signal), domain: this.domain, files: this.files, engine: this.engine, wallpaper: this.wallpaperValue!, config: () => this.config, stop: async (run, actor) => { await this.cancelWallpaper(run, actor, current => wallpaperCanvasState(this.domain, current).status === 'paused', true) }, cropTestSessions: () => this.cropTestSessions, preparationSessions: () => this.wallpaperPreparationSessions, batchAgents: () => this.dependencies.batchAgents ?? this.wallpaperBatchAgents, ...(this.ctx.llm && typeof this.ctx.llm.listImageModels === 'function' ? { imageModels: async (provider: string, sourceId: string) => {
      if (sourceId) {
        const source = (await this.ctx.llm!.listImageSources(provider)).find(item => item.id === sourceId)
        if (source?.models) return source.models
      }
      return this.ctx.llm!.listImageModels(provider)
    } } : {}) })
    // Recovery closes any streaming intake left open by an interrupted sourcing run, so it needs both task services.
    await this.sourcingValue.reconcile()
    this.serverQueueValue = new ServerQueue({
      importFailed: target => this.notify({ target, operation: 'import', outcome: 'error' }),
      transferUpdated: run => this.notifyRun(run),
      domain: this.domain, files: this.files, engine: this.engine, direct: this.directCropValue, config: () => this.config, credentials: this.ctx.credentials, signal: this.lifetime.signal })
    await this.serverQueueValue.initialize()
    this.lifetime.signal.throwIfAborted()
    return { recoveringStorage, serverQueue: this.serverQueueValue }
  }
  private async initializeNow(): Promise<void> {
    const storage = this.initializeStorage()
    this.storageReady = storage
    const { recoveringStorage, serverQueue } = await storage
    this.lifetime.signal.throwIfAborted()
    const repository = this.domain.repository
    await this.stopRecoverySessions()
    const recovery = async () => {
      this.lifetime.signal.throwIfAborted()
      const interrupted = repository.readSnapshot(() => repository.recordIds('run').flatMap(id => {
        const eligible = repository.project('run', id, run => {
          if (!isDirectCropRun(run) || run.status !== 'interrupted' || dataOf(run).autoResume !== true) return false
          const { fixed } = specOf(run)
          return fixed.cropTest === undefined && fixed.expansionSession === undefined && fixed.wallpaperPreparation === undefined && fixed.wallpaperBatchAgent === undefined
            && wallpaperSettingsSchema.parse(fixed.wallpaper).processing?.sourceInspectionExecution !== 'native-subagents-v1' && wallpaperAcceptsWork(this.domain, run)
        })
        return eligible ? [this.domain.require('run', id)] : []
      })).sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
      for (const run of interrupted) {
        this.lifetime.signal.throwIfAborted()
        if (!this.sessionAllowsRecovery(run)) continue
        if (!readRunContinuation(run, this.domain.repository).allowed) continue
        await this.engine.control(run.id, 'resume', { kind: 'human', id: 'profile-owner', profileId: this.profileId }, this.wallpaperValue!.worker(), false)
      }
      await this.wallpaperValue!.recoverRetries(this.lifetime.signal)
      this.lifetime.signal.throwIfAborted()
      await this.recoverCropTests()
      await this.stopRecoverySessions()
      await serverQueue.recover()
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
  private imageStorageIdle(): boolean { return !this.engine.busy && !this.sourcingValue?.busy && !this.serverQueueValue!.importing && this.foreground.size <= 1 }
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
    this.wallpaperBatchAgents = await createNativeWallpaperBatchAgent(ctx, this.subagentScheduler, () => this.config.limits)
    signal.throwIfAborted()
    this.lifetime.signal.throwIfAborted()
    await this.stopRecoverySessions()
    signal.throwIfAborted()


    if (!this.storageMigration.active) await this.recoverCropTests(signal)
  }
  private async recoverCropTests(signal: AbortSignal = this.lifetime.signal): Promise<void> {
    if (this.stopping) return
    const repository = this.domain.repository
    const ids = repository.readSnapshot(() => repository.recordIds('run').filter(id => repository.project('run', id, run => run.status === 'interrupted')))
    for (const id of ids) {
      signal.throwIfAborted()
      const run = this.domain.require('run', id)
      if (!isDirectCropRun(run) || run.status !== 'interrupted' || !this.sessionAllowsRecovery(run) || dataOf(run).autoResume !== true) continue
      const fixed = specOf(run).fixed
      const sourceInspection = wallpaperSettingsSchema.parse(fixed.wallpaper).processing?.sourceInspectionExecution === 'native-subagents-v1'
      const batch = fixed.wallpaperBatchAgent !== undefined
      const nativeReady = batch ? this.wallpaperBatchAgents !== undefined : !sourceInspection || this.wallpaperInspectionSessions !== undefined
      const ready = batch ? nativeReady : nativeReady && (fixed.wallpaperPreparation !== undefined
        ? this.wallpaperPreparationSessions !== undefined
        : fixed.cropTest !== undefined || fixed.expansionSession !== undefined ? this.cropTestSessions !== undefined : sourceInspection)
      if (!ready || !wallpaperAcceptsWork(this.domain, run)) continue
      if (!readRunContinuation(run, this.domain.repository).allowed) continue
      await this.engine.control(run.id, 'resume', { kind: 'human', id: 'profile-owner', profileId: this.profileId }, this.wallpaperValue!.worker(), false)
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
  private notify(result: { operation: string; target: string; outcome: string; completed?: number; failed?: number; pending?: number; sessionId?: string }): void {
    if (this.stopping) return
    try {
      this.ctx.get?.('sessionStatus')?.recordTask?.({ ...result, source: 'curator' })
    } catch (error) { console.warn('Image task notification unavailable', error) }
  }

  private notifyRun(run: RunRecord): void {
    if (this.stopping || !['completed', 'failed'].includes(run.status)) return
    try {
      const { kind, fixed, input } = specOf(run)
      if (fixed.cropTest !== undefined || fixed.expansionTest === true || fixed.previewQualityReview === true) return
      let outcome: string = run.outcome ?? 'completed'
      if (outcome === 'target-met') outcome = 'completed'
      if (outcome === 'partial-failure') outcome = 'partial'
      if (run.status === 'failed') outcome = 'error'
      const owner = run.owner.kind === 'session' ? { sessionId: run.owner.sessionId } : {}
      if (!isDirectCropRun(run)) {
        this.notify({ ...owner, operation: kind, target: run.id, outcome })
        return
      }
      if (!wallpaperAcceptsWork(this.domain, run)) return
      const target = String(input.sourceRunId)
      const transfers = this.serverQueueValue?.transfers(run.id, { kind: 'human', id: 'profile-owner', profileId: this.profileId })
      if (transfers && run.status === 'completed') {
        const rows = Object.values(transfers)
        const completed = rows.filter(row => row.status === 'uploaded' && row.current).length
        const failed = rows.filter(row => row.status === 'failed').length
        const pending = rows.filter(row => row.status === 'unknown' || row.status === 'uploading').length
        if (pending) outcome = 'pending'
        else if (failed && !completed) outcome = 'error'
        else if (completed < rows.length && outcome === 'completed') outcome = 'partial'
        this.notify({ ...owner, target, operation: 'upload', outcome, completed, failed, pending })
        return
      }
      const items = wallpaperRunState(this.domain, run).items
      const completed = items.filter(item => item.status === 'passed').length
      if (outcome === 'completed' && completed < items.length) outcome = 'partial'
      this.notify({ ...owner, target, operation: 'crop', outcome, completed })
    } catch (error) { console.warn('Image task summary unavailable', error) }
  }

  private async workflowCompleted(run: RunRecord): Promise<void> {
    if (run.status === 'completed' || run.status === 'failed' || run.status === 'cancelled') this.scheduleOrphanPrune()
    if (!isDirectCropRun(run) || hiddenTaskIds(this.domain.repository).has(run.id)) return
    const { fixed } = specOf(run)
    if (fixed.cropTest === undefined && fixed.expansionTest !== true && fixed.previewQualityReview !== true) await this.serverQueueValue?.deliver(run)
  }

  /** @returns The profile-private Skill revision for native catalog discovery. */
  wallpaperSkill(): { id: string; content: string } { return this.experienceValue!.skill() }
  /** @param listener Catalog refresh after an active revision changes. @returns Subscription disposer. */
  subscribeWallpaperSkill(listener: () => void): () => void { return this.experienceValue!.subscribe(listener) }
  /** Cancel this Session's admitted direct crop work.
   * @param sessionId Session whose user requested cancellation.
   * @returns After captured jobs settle. Saved results remain available.
   */
  async stopSessionTasks(sessionId: SessionId): Promise<void> {
    this.recoveryStops.add(sessionId)
    if (this.engineValue) await this.stopSessionTasksNow(sessionId)
    await this.whenReady(this.lifetime.signal)
    await this.stopSessionTasksNow(sessionId)
    this.recoveryStops.delete(sessionId)
  }
  private sessionAllowsRecovery(run: RunRecord): boolean { return run.owner.kind !== 'session' || !this.recoveryStops.has(brandString<SessionId>(run.owner.sessionId)) }
  private async stopRecoverySessions(): Promise<void> {
    for (const sessionId of this.recoveryStops) await this.stopSessionTasksNow(sessionId)
  }
  private async stopSessionTasksNow(sessionId: SessionId): Promise<void> {
    const actor: DomainActor = { kind: 'agent', id: sessionId, sessionId, profileId: this.profileId }
    const ids = new Set(this.domain.repository.filter('run', run => run.owner.kind === 'session' && run.owner.sessionId === sessionId && isDirectCropRun(run)).map(run => run.id))
    const cancel = async (id: string) => {
      const run = this.engine.get(id, actor)
      if (['created', 'running', 'paused', 'pausing', 'interrupted', 'cancelling'].includes(run.status)) await this.engine.control(id, 'cancel', actor)
    }
    const settled = await Promise.allSettled([...ids].map(cancel))
    const failed = settled.find((item): item is PromiseRejectedResult => item.status === 'rejected')
    if (failed) throw failed.reason
  }
  private async cancelWallpaper(run: RunRecord, actor: DomainActor, cancelSettled: (current: RunRecord) => boolean, requireStopped: boolean, approval?: HumanApprovalReceipt): Promise<RunRecord> {
    const fixed = specOf(run).fixed
    const cropTest = cropTestBindingSchema.optional().parse(fixed.cropTest)
    const expansionSession = cropTestBindingSchema.optional().parse(fixed.expansionSession)
    const preparationSession = wallpaperPreparationBindingSchema.optional().parse(fixed.wallpaperPreparation)
    const controlled = approval
      ? await this.engine.controlApproved(run.id, 'cancel', actor, approval, undefined, true, cancelSettled)
      : await this.engine.control(run.id, 'cancel', actor, undefined, true, cancelSettled)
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
          if (approval) await this.engine.addWarningApproved(run.id, actor, approval, 'image-cancel-unconfirmed')
          else await this.engine.addWarning(run.id, actor, 'image-cancel-unconfirmed')
          if (requireStopped) throw new CuratorError('constraint-conflict', 'direct-crop-delete-stop', 'The image task has not confirmed cancellation. Its batch history remains visible.', { retryable: true, cause: error })
        }
      }
    }
    return controlled
  }
  private async agentRequest<T>(actor: DomainActor, signal: AbortSignal, mutation: boolean, operation: (signal: AbortSignal) => Promise<T> | T): Promise<T> {
    const lifetime = AbortSignal.any([signal, this.lifetime.signal])
    await this.whenReady(lifetime)
    lifetime.throwIfAborted()
    this.domain.repository.assertProfile(actor.profileId)
    if (actor.kind !== 'agent' || !actor.sessionId || actor.id !== actor.sessionId || !this.ctx.sessions.get(brandString<SessionId>(actor.sessionId))) throw new CuratorError('owner-denied', 'agent-context', 'A live calling Session is required.')
    if (this.cleaningStorage) throw new CuratorError('constraint-conflict', 'image-storage', 'Wait for image storage maintenance to finish.')
    if (mutation && this.storageMigration.active) throw new CuratorError('constraint-conflict', 'storage-migration', 'Wait for image storage migration to finish.')
    return await this.track(Promise.resolve().then(() => operation(lifetime)))
  }

  /** Read readiness and configured model names without returning credentials or endpoints.
   * @param actor Calling Agent Session. @param signal Request lifetime. @returns Safe setup and task limits.
   */
  getAgentStatus(actor: DomainActor, signal: AbortSignal): Promise<Json> {
    return this.agentRequest(actor, signal, false, async () => {
      const configuration = await this.configuration()
      return toJson({ sourceConfigured: configuration.sourceConfigured, visionConfigured: configuration.visionConfigured,
        sourcingAuthorized: this.config.sourcing.unsplashAuthorized,
        vision: { backend: this.config.vision.backend, provider: this.config.vision.provider, model: this.config.vision.model },
        wallpaper: { width: this.config.wallpaper.width, height: this.config.wallpaper.height, imageProvider: this.config.wallpaper.imageProvider, imageModel: this.config.wallpaper.imageModel, maxEditsPerImage: this.config.wallpaper.maxEditsPerImage },
        limits: { maxConcurrentSourcingRuns: this.config.limits.sourcingMaxConcurrentRuns, maxImportFiles: this.config.limits.maxImportFiles, pageSize: this.config.limits.pageSize, resultMaxBytes: this.config.limits.agentResultMaxBytes },
        storageMigrationActive: this.storageMigration.active, setupLocation: 'Visual Curator workbench settings', nativeExportLocation: 'Visual Curator workbench' })
    })
  }

  /** Enumerate image metadata at an explicitly supplied local path; no image bytes are imported.
   * @param raw Path, file/folder kind and page offset. @param actor Calling Session. @param signal Read lifetime. @returns A bounded image file page.
   */
  listAgentLocalFiles(raw: unknown, actor: DomainActor, signal: AbortSignal): Promise<Json> {
    return this.agentRequest(actor, signal, false, async lifetime => {
      const parsed = z.strictObject({ path: z.string().min(1), kind: z.enum(['file', 'folder']), offset: z.number().int().nonnegative().default(0), limit: z.number().int().min(1).max(this.config.limits.pageSize).default(this.config.limits.pageSize) }).safeParse(raw)
      if (!parsed.success) throw new CuratorError('invalid-input', 'agent-read', 'Supply a local path and a page limit within the configured page size.')
      const input = parsed.data
      const files = await listLocalReferences([input.path], input.kind, this.config.limits.maxLocalReferenceFiles, lifetime)
      const page = files.slice(input.offset, input.offset + input.limit)
      return toJson({ files: page, total: files.length, nextOffset: input.offset + page.length < files.length ? input.offset + page.length : null })
    })
  }

  /** Read bounded sourcing catalogs, task pages or history.
   * @param operation Selected read. @param args Validated query. @param actor Calling Session. @param signal Read lifetime. @returns Safe sourcing page.
   */
  readAgentSourcing(operation: 'skills' | 'runs' | 'history', args: Record<string, Json>, actor: DomainActor, signal: AbortSignal): Promise<Json> {
    return this.agentRequest(actor, signal, false, () => {
      switch (operation) {
        case 'skills': return this.sourcingValue!.listSkillsForAgent(args, actor)
        case 'runs': return this.sourcingValue!.listRunsForAgent(args, actor)
        case 'history': return this.sourcingValue!.listHistoryForAgent(args, actor)
      }
    })
  }

  /** Start or continue online sourcing, or stop one saved task.
   * @param operation Online operation. @param args Explicit task fields. @param actor Calling Session. @param signal Admission lifetime. @returns Saved task identity or status.
   */
  runAgentSourcing(operation: 'start' | 'more' | 'stop', args: Record<string, Json>, actor: DomainActor, signal: AbortSignal): Promise<Json> {
    return this.agentRequest(actor, signal, true, lifetime => {
      switch (operation) {
        case 'start': return this.sourcingValue!.startOnlineForAgent(args, actor, lifetime)
        case 'more': return this.sourcingValue!.moreForAgent(args, actor, lifetime)
        case 'stop': return this.sourcingValue!.stopForAgent(args, actor, lifetime)
      }
    })
  }

  /** Read wallpaper batches, saved composition results or experience cases without changing them.
   * @param operation Selected view. @param raw Page query. @param actor Calling Session. @param signal Read lifetime. @returns Authorized wallpaper data.
   */
  readAgentWallpaper(operation: 'batches' | 'read' | 'experience', raw: unknown, actor: DomainActor, signal: AbortSignal): Promise<Json> {
    return this.agentRequest(actor, signal, false, () => {
      if (operation === 'batches') {
        const parsed = z.strictObject({ offset: z.number().int().nonnegative().default(0), runId: z.string().optional() }).safeParse(raw)
        if (!parsed.success) throw new CuratorError('invalid-input', 'agent-read', 'Supply a nonnegative page offset and an optional batch ID.')
        const input = parsed.data
        return toJson(this.directCropValue!.listForAgent(actor, input.offset, input.runId))
      }
      if (operation === 'read') {
        const parsed = z.strictObject({ sourceRunId: z.string().min(1), runId: z.string().optional(), offset: z.number().int().nonnegative().default(0), limit: z.number().int().min(1).max(this.config.limits.pageSize).default(this.config.limits.pageSize) }).safeParse(raw)
        if (!parsed.success) throw new CuratorError('invalid-input', 'agent-read', 'Supply a source batch ID and a page limit within the configured page size.')
        const input = parsed.data
        return toJson(this.wallpaperValue!.readForAgent(input.sourceRunId, actor, input.offset, input.limit, undefined, input.runId))
      }
      const parsed = z.strictObject({ offset: z.number().int().nonnegative().default(0), limit: z.number().int().min(1).max(this.config.limits.pageSize).default(this.config.limits.pageSize) }).safeParse(raw)
      if (!parsed.success) throw new CuratorError('invalid-input', 'agent-read', 'Supply a nonnegative offset and a page limit within the configured page size.')
      const input = parsed.data
      const experience = this.experienceValue!.read()
      const cases = experience.cases.filter(row => {
        const run = this.domain.repository.get('run', row.runId)
        return run && run.profileId === actor.profileId && (run.owner.kind === 'profile' || run.owner.sessionId === actor.sessionId)
      })
      const page = cases.slice(input.offset, input.offset + input.limit)
      return toJson({ active: experience.active, autoPromote: experience.autoPromote, cases: page, total: cases.length, nextOffset: input.offset + page.length < cases.length ? input.offset + page.length : null })
    })
  }

  /** Freeze one explicit operation for normal DSH approval; planning performs no import or batch mutation.
   * @param mode Calling preset mode. @param kind Permitted operation. @param raw Proposed fields. @param actor Calling Session. @param signal Preflight lifetime. @returns Approval plan with a stable operation ID.
   */
  planAgentOperation(mode: AgentMode, kind: AgentOperationKind, raw: Record<string, Json>, actor: DomainActor, signal: AbortSignal): Promise<Json> {
    return this.agentRequest(actor, signal, true, async lifetime => {
      const curator = kind.startsWith('sourcing-')
      if (mode === 'curator' && !curator) throw new CuratorError('owner-denied', 'agent-plan', 'This operation belongs to another preset mode.')
      if (mode === 'wallpaper' && !kind.startsWith('wallpaper-')) throw new CuratorError('owner-denied', 'agent-plan', 'This operation belongs to another preset mode.')
      const planId = randomUUID()
      const args = { ...raw, ...(['sourcing-local-start', 'sourcing-auto-start', 'sourcing-handoff-crop', 'wallpaper-start', 'wallpaper-preview-review'].includes(kind) ? { operationId: planId } : {}) }
      const inspection = await this.inspectAgentPlan(kind, args, actor, lifetime)
      const plan = this.agentOperations.createPlan({ planId, actor, mode, kind, args, snapshotDigest: inspection.snapshotDigest, summary: inspection.summary,
        approvalReason: `Visual Curator ${kind}: ${JSON.stringify(inspection.summary)}. Operation ${planId}.`,
        displayReason: { en: `Confirm Visual Curator operation: ${JSON.stringify(inspection.summary)}`, zh: `确认视觉策展操作：${JSON.stringify(inspection.summary)}` } })
      return toJson({ planId: plan.planId, kind: plan.kind, mode: plan.mode, summary: plan.summary, expiresAt: new Date(plan.expiresAt).toISOString(), requiresApproval: true })
    })
  }

  private async inspectAgentPlan(kind: AgentOperationKind, args: Record<string, Json>, actor: DomainActor, signal: AbortSignal): Promise<{ summary: Json; snapshotDigest: string }> {
    switch (kind) {
      case 'sourcing-local-start': return await this.sourcingValue!.inspectLocalStartPlan(args, actor)
      case 'sourcing-auto-start': return await this.sourcingValue!.inspectAutoStartPlan(args, actor)
      case 'sourcing-accept-unclear': return this.sourcingValue!.inspectAcceptUnclearPlan(args, actor)
      case 'sourcing-handoff-crop': return this.sourcingValue!.inspectHandoffPlan(args, actor)
      case 'wallpaper-start': return await this.directCropValue!.inspectLocalStartPlan(args, actor, signal)
      case 'wallpaper-preview-review': return await this.directCropValue!.inspectPreviewReviewPlan(args, actor, signal)
      case 'wallpaper-control': {
        const input = z.strictObject({ runId: z.string().min(1), command: z.enum(['pause', 'resume', 'cancel']) }).parse(args)
        const run = this.engine.getProfileRead(input.runId, actor)
        if (!isDirectCropRun(run)) throw new CuratorError('invalid-input', 'wallpaper-control', 'Choose a direct crop task.')
        return { summary: toJson({ runId: run.id, command: input.command, revision: run.revision, status: run.status }), snapshotDigest: contentDigest({ run, config: configRevision(this.config) }) }
      }
    }
  }

  /** Ask the sanctioned approval service and apply the frozen operation once after approval and revision checks.
   * @param mode Calling preset mode. @param planId Host-issued plan. @param exec Genuine tool execution context. @param approval Composed approval service, absent when no channel exists. @returns Saved operation result.
   */
  applyAgentPlan(mode: AgentMode, planId: string, exec: ToolRunContext, approval: Pick<ApprovalService, 'request'> | undefined): Promise<Json> {
    if (!exec.agent) return Promise.reject(new CuratorApprovalError('APPROVAL_UNAVAILABLE', 'Approval requires a calling Agent Session.'))
    const actor: DomainActor = { kind: 'agent', id: exec.agent.id, sessionId: exec.agent.id, profileId: this.profileId }
    return this.agentRequest(actor, exec.signal, true, lifetime => this.agentOperations.applyPlan<Record<string, Json>, Json>({ actor, mode, planId,
      agent: exec.agent!, callId: exec.callId, toolName: exec.name, signal: lifetime, approval,
      verifySnapshot: async (plan, signal) => (await this.inspectAgentPlan(plan.kind, plan.frozenArgs, actor, signal)).snapshotDigest,
      execute: async ({ plan, receipt, signal }) => await this.executeAgentPlan(plan, actor, receipt, signal) }))
  }

  private async executeAgentPlan(plan: AgentOperationPlan<Record<string, Json>>, actor: DomainActor, receipt: HumanApprovalReceipt, signal: AbortSignal): Promise<Json> {
    const args = plan.frozenArgs
    switch (plan.kind) {
      case 'sourcing-local-start': return await this.sourcingValue!.startLocalApproved(args, actor, receipt, signal)
      case 'sourcing-auto-start': return await this.sourcingValue!.startAutoApproved(args, actor, receipt, signal)
      case 'sourcing-accept-unclear': return await this.sourcingValue!.acceptUnclearApproved(args, actor, receipt, signal)
      case 'sourcing-handoff-crop': return await this.sourcingValue!.handoffCropApproved(args, actor, receipt, signal)
      case 'wallpaper-start': return toJson(await this.directCropValue!.startLocalApproved(args, actor, receipt, signal))
      case 'wallpaper-preview-review': return toJson(await this.directCropValue!.startPreviewReviewApproved(args, actor, receipt, signal))
      case 'wallpaper-control': {
        const input = z.strictObject({ runId: z.string().min(1), command: z.enum(['pause', 'resume', 'cancel']) }).parse(args)
        const run = this.engine.getApproved(input.runId, actor, receipt)
        const workflows = this.wallpaperValue!
        if (input.command === 'resume') {
          const canvas = wallpaperCanvasState(this.domain, run)
          if (canvas.legacy && canvas.status === 'paused') return toJson(await workflows.continueApproved({ runId: run.id, operationId: plan.planId }, actor, receipt))
        }
        if (input.command !== 'cancel' && !wallpaperAcceptsWork(this.domain, run)) throw new CuratorError('constraint-conflict', 'wallpaper-control', 'Open the current batch before changing processing.')
        const cancelSettled = (current: RunRecord) => {
          const canvas = wallpaperCanvasState(this.domain, current)
          if (!wallpaperCanCancel(canvas.status, canvas.state.items.length, canvas.state.items.filter(item => ['passed', 'crop-ready', 'expansion-ready'].includes(item.status)).length) || wallpaperBatch(this.domain, current).current.id !== current.id) throw new CuratorError('constraint-conflict', 'wallpaper-control', 'Refresh the current batch before cancelling unfinished images.')
          return true
        }
        const controlled = input.command === 'cancel' ? await this.cancelWallpaper(run, actor, cancelSettled, false, receipt)
          : await this.engine.controlApproved(run.id, input.command, actor, receipt, workflows.worker(), false)
        return toJson({ runId: controlled.id })
      }
    }
  }

  /** Validate external JSON and dispatch authenticated workbench actions.
   * @param input Client JSON envelope. @param actor Identity created by the Host adapter. @param signal Request lifetime; disconnecting does not cancel accepted jobs. Explicit Session cancellation is handled by stopSessionTasks. @returns Safe JSON result or typed rejection.
   */
  action(input: ClientActionInput, actor: DomainActor, signal: AbortSignal): Promise<Json> {
    const lifetime = AbortSignal.any([signal, this.lifetime.signal])
    const ready = storageReadOperations.has(input.operation) ? this.whenStorageReady(lifetime) : this.whenReady(lifetime)
    return ready.then(() => this.admitAction(input, actor, lifetime))
  }
  private admitAction(input: ClientActionInput, actor: DomainActor, signal: AbortSignal): Promise<Json> {
    if (this.cleaningStorage) return Promise.reject(new CuratorError('constraint-conflict', 'image-storage', 'Wait for image storage maintenance to finish.'))
    const migrationRead = sessionReadOperations.has(input.operation) || storageReadOperations.has(input.operation) || input.operation === 'image-storage-files'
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
  private trackResource<T>(work: Promise<T>): Promise<T> {
    this.resourceReads.add(work)
    void work.then(() => this.resourceReads.delete(work), () => this.resourceReads.delete(work))
    return work
  }
  private async actionNow(input: ClientActionInput, actor: DomainActor, signal: AbortSignal): Promise<Json> {
    signal.throwIfAborted()
    if (this.stopping) throw new CuratorError('capability-unavailable', 'action', 'The plugin is stopping.')
    this.domain.repository.assertProfile(actor.profileId)
    this.human(actor)
    try {
      const parsed = actionSchema.parse(input), operation = parsed.operation
      const effectiveActor = await this.scopedHuman(actor, parsed.args, signal, sessionReadOperations.has(operation))
      const { sessionToken, ...args } = parsed.args
      if (isSourcingOperation(operation)) return await this.sourcingValue!.dispatch(operation, args, effectiveActor, signal)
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
        const input = z.strictObject({ offset: z.number().int().nonnegative().default(0), refresh: z.boolean().optional() }).parse(args)
        return toJson(await imageStorageCatalog(this.domain, this.files, input.offset, this.config.limits.pageSize, { fresh: input.refresh === true }))
      }
      if (operation === 'image-storage-read' || operation === 'image-storage-clean' || operation === 'image-storage-delete') {
        this.human(actor)
        const cleanupAllowed = this.imageStorageIdle() && !this.storageMigration.active
        if (operation !== 'image-storage-read' && !cleanupAllowed) throw new CuratorError('constraint-conflict', 'image-storage', 'Finish or stop active image work before cleaning storage.')
        let view
        if (operation === 'image-storage-read') {
          const readInput = z.strictObject({ refresh: z.boolean().optional() }).parse(args)
          const cached = this.storageMigration.cachedUsage()
          view = cached ?? await this.files.maintainStorage(referencedImageStorageFiles(this.domain.repository), undefined, undefined, undefined, { fresh: readInput.refresh === true })
        } else if (operation === 'image-storage-clean') {
          const cleanInput = z.strictObject({ revision: z.string().min(1), confirm: z.literal(true) }).parse(args)
          view = await this.files.maintainStorage(referencedImageStorageFiles(this.domain.repository), cleanInput.revision)
        } else {
          const deleteInput = imageStorageDeleteSchema.parse(args)
          view = await this.files.maintainStorage(
            referencedImageStorageFiles(this.domain.repository),
            deleteInput.revision,
            deleteInput.all ? 'all' : deleteInput.ids,
            deleteInput.excludeIds ? new Set(deleteInput.excludeIds) : undefined,
          )
        }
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
           if (!isDirectCropRun(run)) throw new CuratorError('invalid-input', 'wallpaper-control', 'Choose a direct crop task.')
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
            : await this.engine.control(run.id, input.command, actor, workflows.worker(), false)
          return toJson({ runId: controlled.id })
        }
         if (operation === 'wallpaper-read') {
          if (args.view === 'preparation-chat') {
            const { runId, conversationId } = z.object({ runId: z.string(), conversationId: z.string() }).parse(args)
            return toJson(workflows.readPreparationChat(runId, conversationId, actor))
          }
          const input = z.object({ sourceRunId: z.string(), runId: z.string().optional(), execution: z.boolean().optional(), offset: z.number().int().nonnegative().default(0) }).parse(args), source = this.domain.require('run', input.sourceRunId)
          const limit = z.number().int().min(1).max(this.config.limits.pageSize).default(this.config.limits.pageSize).parse(args.limit)
          let token: string | undefined
          const sourceSessionId = source.owner.kind === 'session' ? source.owner.sessionId : specOf(source).fixed.sourceSessionId
          if (typeof sourceSessionId === 'string') {
            const reader = { ...actor, sessionId: sourceSessionId }; this.engine.get(source.id, reader)
            token = await this.wallpaperResourceToken(sourceSessionId, signal)
          } else this.engine.get(source.id, actor)

          const view = workflows.read(input.sourceRunId, actor, input.offset, limit, token, input.runId, input.execution)
          if (!view) return null
          const generationReceipts = await workflows.generationReceipts(view.state.items, signal)
          return toJson({ ...view, ...(Object.keys(generationReceipts).length ? { generationReceipts } : {}), ...(token ? { resourceExpiresAt: this.sessionGrants.get(token)!.expiresAt } : {}), ...(isDirectCropRun(source) ? { serverTransfers: this.serverQueueValue?.transfers(view.runId, actor) } : {}) })
        }
        throw new CuratorError('invalid-input', 'wallpaper', 'Unknown wallpaper operation.')
      }
      switch (operation) {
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
         case 'gallery-validate': case 'gallery-collections': case 'gallery-photos':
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
         case 'snapshot': {
           const configuration = await this.configuration()
           return toJson({ ownerScopeId: this.domain.profileId, configuration, workspaceRevision: this.domain.repository.revisionDigest() })
         }
        case 'local-files-list': {
          this.human(actor)
          const input = z.strictObject({ path: z.string().min(1), kind: z.enum(['file', 'folder']) }).parse(args)
          return toJson({ files: await listLocalReferences([input.path], input.kind, this.config.limits.maxLocalReferenceFiles, signal) })
        }
        case 'local-reference-pick': this.human(actor); return await this.pickLocalReferences(args, signal)
        case 'vision-models': {
          this.human(actor)
          if (!this.ctx.llm) throw new CuratorError('configuration-required', 'vision-model', 'The project model registry is unavailable.')
          return toJson(await listVisionModels(this.ctx.llm, signal))
        }
         case 'config-read': return toJson(await this.configuration())
        case 'config-save': this.human(actor); return await this.saveConfig(args)
         default: throw new CuratorError('invalid-input', 'action', 'Unknown Visual Curator operation.')
      }
    } catch (error) {
      if (error instanceof z.ZodError) throw new CuratorError('invalid-input', input.operation, 'The operation input is invalid.', { cause: error })
      throw error
    }
  }
  private async configuration(config = this.config) {
    return projectConfiguration(config, this.domain.profileId, await this.credentialStatus())
  }
  private async credentialStatus(): Promise<{ source: boolean; vision: boolean; imageKeys: Record<string, boolean> }> {
    const { credentialRef } = await import('@deepseek-ai/dsh-credentials')
    const sourceRef = this.config.source.provider === 'unsplash' ? this.config.source.unsplash.accounts.find(item => item.id === this.config.source.unsplash.defaultAccountId)?.credentialRef : this.config.source.credentialRef
    const imageKeys = Object.fromEntries(await Promise.all(this.config.imageSources.apiKeys.map(async item => [item.id, !!await this.ctx.credentials.resolve(credentialRef(item.credentialRef))] as const)))
    return { source: !sourceRef || !!await this.ctx.credentials.resolve(credentialRef(sourceRef)), vision: !this.config.vision.credentialRef || !!await this.ctx.credentials.resolve(credentialRef(this.config.vision.credentialRef)), imageKeys }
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
  private async saveConfig(args: Record<string, Json>): Promise<Json> {
    const input = z.object({ revision: z.string(), source: z.record(z.string(), jsonSchema), vision: z.record(z.string(), jsonSchema), limits: z.record(z.string(), jsonSchema), imageSources: z.record(z.string(), jsonSchema).optional(), wallpaperImage: z.strictObject({ imageProvider: z.enum(['autoflow-codex', 'visual-curator-openai']), imageSourceId: z.string(), imageModel: z.string() }).optional() }).parse(args)
    if (input.revision !== configRevision(this.config)) throw new CuratorError('revision-conflict', 'configuration', 'Configuration changed; refresh before saving.')
    const next = resolveCurrentConfig({ sourcing: this.config.sourcing, ...(this.config.serverQueue ? { serverQueue: this.config.serverQueue } : {}), wallpaper: { ...this.config.wallpaper, ...input.wallpaperImage }, imageSources: { ...this.config.imageSources, ...input.imageSources }, source: { ...this.config.source, ...input.source }, vision: { ...this.config.vision, reasoningEffort: this.config.vision.reasoningEffort ?? null, ...input.vision }, limits: { ...this.config.limits, ...input.limits } })
    if (next.vision.backend === 'native' && (next.vision.backend !== this.config.vision.backend || next.vision.provider !== this.config.vision.provider || next.vision.model !== this.config.vision.model)) {
      await requireVisionModel(this.ctx.llm, next.vision.provider, next.vision.model, this.lifetime.signal)
    }
    if (configRevision(next) === input.revision) return toJson({ saved: true, changed: false, configuration: await this.configuration() })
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
        ...(configRevision(previous.vision) !== configRevision(next.vision) ? { vision: { ...next.vision, reasoningEffort: next.vision.reasoningEffort ?? null } } : {}),
        ...(configRevision(previous.imageSources) !== configRevision(next.imageSources) ? { imageSources: next.imageSources } : {}),
        ...(configRevision(previous.wallpaper) !== configRevision(next.wallpaper) ? { wallpaper: { ...z.record(z.string(), z.unknown()).parse(raw.wallpaper ?? {}), ...input.wallpaperImage } } : {}),
      }
    })
    this.updateConfiguration(next)
    return toJson({ saved: true, changed: true, revision: configRevision(next), configuration: await this.configuration(next) })
  }
  /** Deliver saved images, queued server previews, unsigned gallery previews after profile authentication.
   * @param request Authenticated same-origin request; server previews use the profile queue's image allowlist and gallery URLs use the public Unsplash policy. @returns Bounded raster bytes, or a deployment-selected CDN redirect.
   */
  resource(request: Request): Promise<Response> { return this.trackResource(this.resourceNow(request)) }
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
      const imageId = url.searchParams.get('imageVersionId'), galleryUrl = url.searchParams.get('galleryUrl')
      const headers = { 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; sandbox" }
      const serverImageId = url.searchParams.get('serverImageId'), serverSnapshotId = url.searchParams.get('serverSnapshotId')
      if (serverImageId || serverSnapshotId) {
        if (!serverImageId || !serverSnapshotId || imageId || galleryUrl) return new Response(null, { status: 400 })
        const preview = await this.serverQueueValue!.preview(serverImageId, serverSnapshotId, actor, resourceSignal)
        return new Response(request.method === 'HEAD' ? null : new Uint8Array(preview.bytes), { headers: { ...headers, 'content-type': preview.mime, 'content-length': String(preview.bytes.length), 'referrer-policy': 'no-referrer' } })
      }
      if (galleryUrl && !imageId) return await this.readPreview(galleryMediaUrlSchema.parse(galleryUrl), headers, resourceSignal, request.method === 'HEAD')
      if (imageId && !galleryUrl) {
        const builtin = builtinSourcingSample(imageId)
        if (builtin) {
          if (actor.kind !== 'human' || actor.sessionId) throw new CuratorError('owner-denied', 'resource', 'Sourcing requires the profile owner.')
          const thumbnail = url.searchParams.get('preview') === 'thumbnail'
          return new Response(null, { status: 302, headers: { ...headers, location: thumbnail ? builtin.thumbnailUrl : builtin.previewUrl, 'referrer-policy': 'no-referrer' } })
        }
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
      return new Response(null, { status: 400 })
    } catch (error) {
      const status = error instanceof CuratorError ? error.code === 'owner-denied' ? 403 : 404
        : error instanceof MediaError || error instanceof z.ZodError || error instanceof Error && 'code' in error && error.code === 'ENOENT' ? 404 : 500
      return new Response(JSON.stringify(safeFailure(error)), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } })
    }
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
    return this.workspaceData(request, [
      'image-storage-files', 'image-storage-delete', 'image-storage-read', 'image-storage-clean', 'image-storage-directory-pick', 'image-storage-migrate', 'image-storage-migration-resume',
      'server-queue-read', 'server-queue-configure', 'server-queue-pull', 'server-queue-start', 'server-queue-import-retry', 'server-queue-import-delete', 'server-queue-retry', 'server-queue-recheck',
      'crop-test-options', 'direct-crop-start', 'direct-crop-replace', 'direct-crop-list', 'direct-crop-delete', 'direct-crop-stop-delete', 'direct-crop-export',
      'wallpaper-read', 'wallpaper-options', 'wallpaper-control', 'wallpaper-continue', 'wallpaper-preview-review', 'wallpaper-plan-update', 'wallpaper-experience', 'wallpaper-experience-action', 'wallpaper-case',
      'snapshot', 'session-open', 'local-files-list', 'vision-models', 'config-read', 'config-save', ...sourcingOperations,
    ])
  }
  /** @param request Authenticated account check or listing. @returns Bounded JSON without action-text truncation. */
  async gallery(request: Request): Promise<Response> {
    return this.workspaceData(request, ['gallery-validate', 'gallery-collections', 'gallery-photos', 'gallery-login-start', 'gallery-login-status', 'gallery-login-retry', 'gallery-login-finish', 'gallery-login-cancel'])
  }
  /** Open the native picker for authenticated Client-selected local paths.
   * @param request Local picker envelope. @returns Selected paths and media metadata.
   */
  async localReferenceData(request: Request): Promise<Response> { return await this.workspaceData(request, ['local-reference-pick']) }
  /** @param request Authenticated action envelope selecting one sourcing task and request. @returns Coalesced SSE containing actual captured output through settlement. */
  async followSourcingExecution(request: Request): Promise<Response> {
    try {
      if (this.stopping) throw new CuratorError('capability-unavailable', 'sourcing-execution', 'The plugin is stopping.')
      const signal = AbortSignal.any([request.signal, this.lifetime.signal])
      await this.whenReady(signal)
      const input = await this.requestInput(request)
      if (input.operation !== 'sourcing-execution-follow') throw new CuratorError('owner-denied', 'sourcing-execution', 'This route accepts sourcing execution subscriptions only.')
      signal.throwIfAborted()
      const actor = { kind: 'human' as const, id: 'profile-owner', profileId: this.profileId }
      return this.domain.repository.readSnapshot(() => this.sourcingValue!.followExecution(input.args, actor, signal))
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
    this.agentOperations.dispose()
    await Promise.allSettled([this.initialization, ...this.registrations])
    this.subagentScheduler.dispose()
    const jobs = Promise.allSettled([this.storageMigration.dispose(), this.previewReads.dispose(), this.sourcingValue?.dispose(), this.engineValue?.dispose(), this.serverQueueValue?.drain(), this.logins?.dispose(), this.providers.dispose?.(), this.galleryProviders?.dispose(), this.galleryValue?.dispose(), this.orphanPruneWork])
    try {
      await Promise.allSettled([...this.foreground, ...this.resourceReads])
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
