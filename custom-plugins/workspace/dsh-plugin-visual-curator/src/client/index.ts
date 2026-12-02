import { activeScheduledTaskIds } from './scheduled-activity.ts'
import { createScheduledRatings } from './scheduled-ratings.tsx'
import { createConversationFeedback } from './conversation-feedback.ts'
import { resolvePreviewConcurrency, sharedPreviewLoader } from './preview-loader.ts'
import { createSearchBatchesStore } from './search-batches-store.ts'
import { createNativeExecution } from './native-execution.tsx'
/** Optional native page entries; the plugin detail itself stays entirely owned by Plugin Manager. */
import type { ComponentType } from 'react'
import type { ISessions } from '@deepseek-ai/dsh-api-session-controller/client'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type { ISidebarRight, SidebarRightTabDefinition } from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type { ConversationNodeDefinition, UiConversation } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { z } from 'zod'
import * as React from 'react'
import * as ui from '@deepseek-ai/dsh-client-ui-primitives'
import css from './entry.css'
import wallpaperConversationCss from './wallpaper-conversation.css'
import { curatorArtworkUrl } from './artwork.ts'
import { createTaskToolView } from './task-tool-view.tsx'
import { createConversationTaskDock } from './conversation-task-dock.tsx'
import { createCuratorStore } from './store.ts'
import { createCuratorTransport } from './transport.ts'
import { createGalleryCache } from './gallery-cache.ts'
import { resolveGalleryCachePolicy, resolvePreviewCachePolicy } from '../shared/gallery-cache.ts'
import { directCropVisible } from './workspace-mode.ts'
import type { WorkbenchProps } from './workbench.tsx'
import { WorkbenchEntry } from './workbench-entry.tsx'
import { publishStyle } from './workbench-actions.ts'
import { en, zh } from './workbench-locale.ts'
import { analysisActive } from '../shared/analysis-process.ts'
import { galleryTaskActive } from '../shared/gallery-task.ts'
import { createVisionModelDirectory } from './vision-models.ts'
import { createDatasetStore } from './dataset-store.ts'
import { createSearchLaunchStore } from './search-launch-store.ts'
import { searchBatchDetailSchema } from '../shared/search-batches.ts'
import { createWallpaperConversationRows, selectOwnedWallpaperChatRequest, selectWallpaperBatchStartup, wallpaperReceiptDefinition, wallpaperRequestDefinition } from './wallpaper-conversation.tsx'
import { createTaskConversation, taskConversationDefinition } from './task-presentation.tsx'
import { wallpaperDispatchTool, wallpaperEvidenceTool } from '../shared/wallpaper-preparation-session.ts'
import { createWallpaperChatProgress } from './wallpaper-chat-progress.ts'
import { createWallpaperLiveConversation } from './wallpaper-live-conversation.ts'
import { createWallpaperBatchSidebar, wallpaperBatchSidebarKind, type WallpaperBatchSidebar } from './wallpaper-batch-sidebar.tsx'
import { createScheduledSearchUi, selectScheduledSearch, selectScheduledSearchSummary } from './scheduled-search.tsx'
import { createScheduledSearchProgress } from './scheduled-search-progress.ts'
import { createScheduledPipelineUi, selectScheduledPipeline, selectScheduledPipelineSummary } from './scheduled-pipeline.tsx'
import { createScheduledPipelineProgress } from './scheduled-pipeline-progress.ts'
import { createScheduledPipelineOptionsCache } from './scheduled-pipeline-cache.ts'

const taskMetricArtwork = curatorArtworkUrl('task-metric-plates-v2.webp')
const searchLaunchArtwork = curatorArtworkUrl('search-launch-whale-maid-v1.webp')

type Page = 'settings' | 'panel' | 'conversation'
type Result<T> = { ok: true; value: T } | { ok: false; error: object }
interface Bundle {
  name: string
  enabled: boolean
  rows: { rowId: string; entryId?: string }[]
  features?: { id: string; rowId: string; enabled: boolean }[]
}
interface Row { entryId: string; enabled: boolean; fiberPhase?: string }
interface SlotOptions { name: string; id?: string; key?: string; order?: number; label?: () => string; locale: string; inject?: ((sessionId: string) => object) | (() => object); select?: typeof selectOwnedWallpaperChatRequest | typeof selectWallpaperBatchStartup | typeof selectScheduledSearch | typeof selectScheduledSearchSummary }
interface EntryContext {
  get?(name: 'uiWorkspace'): { openSession(sessionId: string): void } | undefined
  get?(name: 'sidebarRight'): ISidebarRight | undefined
  get?(name: 'sidebarRightTabs'): { register(definition: SidebarRightTabDefinition): () => void } | undefined
  get?(name: 'scheduleActivity'): { register(source: { getSnapshot(): ReadonlySet<string>; subscribe(listener: () => void): () => void }): () => void } | undefined
  inject?(deps: readonly string[], callback: (ctx: EntryContext) => void): unknown
  effect(callback: () => (() => void), label: string): void
  on(event: 'connection/reset', callback: () => void): () => void
  plugin(plugin: { name: string; apply(ctx: EntryContext): void }): { dispose(): Promise<void> }
  slots: {
    inject(name: string, register: () => (() => void)): void
    register<P extends object>(options: SlotOptions, component: ComponentType<P>): () => void
  }
  locale: {
    register(namespace: string, locales: { en: typeof en; zh: typeof en }): () => void
    bind(namespace: string): (key: keyof typeof en) => string
  }
  remote: {
    $on(event: 'plugin-manager/changed' | 'llm/adapters-updated' | 'settings/document-updated' | 'credentials/record-updated' | 'credentials/reference-updated', callback: () => void): () => void
    pluginManager: { listBundles(): Promise<Result<Bundle[]>>; listPlugins(): Promise<Result<Row[]>>; invokeAction(name: string, action: string, input: Record<string, string>): Promise<Result<{ output: string }>> }
    credentials: { set(ref: string, value: string): Promise<Result<object>> }
  }
  layout: { panelInfo: { getSnapshot(): { activePanelId: string | null } }; selectPanel(id: string | null, options?: { fullWindow?: boolean }): void }
  sessions: Pick<ISessions, 'retain' | 'list'>
  uiConversation: Pick<UiConversation, 'binding'> & {
    views: { register(view: { target: string; create(): { empty: null; replace(): null; apply(): null } }): () => void }
    events: { register<State>(definition: ConversationNodeDefinition<State>): () => void }
  }
}
function createEntry() {
    const PageEntry = WorkbenchEntry
    const TaskToolView = createTaskToolView(React, ui)
    const ConversationTaskDock = createConversationTaskDock(React, ui)
    const { RequestNode, ReceiptCard, ProcessStatus } = createWallpaperConversationRows(React, ui)
    const TaskConversation = createTaskConversation(React, ui)
    const BatchConversation = createWallpaperBatchSidebar(React)
    const NativeExecution = createNativeExecution(React)
    const scheduledSearch = createScheduledSearchUi(React, ui)
    const scheduledPipeline = createScheduledPipelineUi(React, ui, createScheduledRatings(React, ui))
    return {
      inject: ['slots', 'locale', 'remote', 'remote.pluginManager', 'remote.credentials', 'layout', 'uiConversation', 'sessions'],
      apply(ctx: EntryContext) {
        const namespace = 'visualCuratorEntry', panel = 'visual-curator-page'
        ctx.effect(() => ctx.locale.register(namespace, { en, zh }), 'Visual Curator entry locale')
        const t = ctx.locale.bind(namespace)
        ctx.slots.inject('conversation.view.frame', () => ctx.slots.register({ name: 'conversation.view.frame', id: 'visual-curator-native-execution', locale: namespace }, NativeExecution))
        const sidebar = ctx.get?.('sidebarRight'), sidebarTypes = ctx.get?.('sidebarRightTabs')
        const batchSidebar: WallpaperBatchSidebar | undefined = sidebar && sidebarTypes ? {
          bind(sessionId) {
            const panelId = ctx.layout.panelInfo.getSnapshot().activePanelId
            return sidebar.bindPanelSession({ panelId: panelId === null ? null : brandString<MainPanelId>(panelId), sessionId: brandString<SessionId>(sessionId) })
          },
          withReadySession(sessionId, signal, open) { return sidebar.withReadySession(brandString<SessionId>(sessionId), signal, open) },
          open() { sidebar.openTab(wallpaperBatchSidebarKind) },
          openCatalog() { sidebar.openTab('subagentcatalog', { params: { childReadOnly: true } }) },
          openWorker(worker) {
            if (!worker.parentSessionId) throw new Error('native-child-parent-required')
            const query = new URLSearchParams({ parent: worker.parentSessionId, mode: 'unknown' })
            sidebar.openResource(`dsh-resource://subagentchat/session/${encodeURIComponent(worker.sessionId)}?${query}`, { kind: 'subagentchat', params: { readOnly: true } })
          },
        } : undefined
        if (batchSidebar && sidebarTypes) {
          ctx.effect(() => sidebarTypes.register({ id: wallpaperBatchSidebarKind, kind: wallpaperBatchSidebarKind, title: () => t('preparationPreviewRoot'), keepMounted: true }), 'Visual Curator native batch conversation type')
          ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({ name: 'sidebar.right.pane.tab', key: wallpaperBatchSidebarKind, locale: namespace }, BatchConversation))
        }
        const readLifetime = new AbortController()
        const transport = createCuratorTransport({ baseUrl: document.baseURI, signal: readLifetime.signal, fetch: (input, init) => fetch(input, init),
          async action(operation, args) {
            const response = await ctx.remote.pluginManager.invokeAction('dsh-plugin-visual-curator', 'workbench', { operation, args: JSON.stringify(args) })
            if (!response.ok) throw response.error
            return JSON.parse(response.value.output)
          },
        })
        const store = createCuratorStore(transport)
        const idlePollIntervalMs = () => store.getSnapshot().snapshot?.configuration.limits.idlePollIntervalMs
        const scheduledProgress = createScheduledSearchProgress(transport.invoke, idlePollIntervalMs)
        ctx.effect(() => () => scheduledProgress.dispose(), 'Visual Curator scheduled search progress')
        const scheduledSearchInjection = () => ({ hooks: { scheduledSearchProgress: scheduledProgress }, invoke: transport.invoke, refreshScheduledSearch() { void scheduledProgress.refresh() }, openSession(id: string) {
          const workspace = ctx.get?.('uiWorkspace')
          if (!workspace) throw new Error('The native Workspace session entry is unavailable.')
          workspace.openSession(id)
        } })
        ctx.slots.inject('schedule.task.templates.actions', () => ctx.slots.register({ name: 'schedule.task.templates.actions', id: 'visual-curator-search', locale: namespace, inject: scheduledSearchInjection }, scheduledSearch.Action))
        ctx.slots.inject('schedule.task.instructions.editor', () => ctx.slots.register({ name: 'schedule.task.instructions.editor', id: 'visual-curator-search', locale: namespace, select: selectScheduledSearch, inject: scheduledSearchInjection }, scheduledSearch.Editor))
        ctx.slots.inject('schedule.task.summary.content', () => ctx.slots.register({ name: 'schedule.task.summary.content', id: 'visual-curator-search', locale: namespace, select: selectScheduledSearchSummary, inject: scheduledSearchInjection }, scheduledSearch.Summary))
        const scheduledPipelineProgress = createScheduledPipelineProgress(transport.invoke, idlePollIntervalMs)
        const pipelineOptionsCache = createScheduledPipelineOptionsCache()
        ctx.effect(() => {
          let scope = store.getScopeId()
          const unsubscribe = store.subscribe(() => {
            const next = store.getScopeId()
            if (next === scope) return
            scope = next
            pipelineOptionsCache.clear()
          })
          return () => { unsubscribe(); scheduledPipelineProgress.dispose(); pipelineOptionsCache.clear() }
        }, 'Visual Curator scheduled pipeline state')
        const scheduledPipelineInjection = () => ({ hooks: { scheduledPipelineProgress }, invoke: transport.invoke, pipelineOptionsCache, refreshScheduledPipeline() { void scheduledPipelineProgress.refresh() }, openSession(id: string) {
          const workspace = ctx.get?.('uiWorkspace')
          if (!workspace) throw new Error('The native Workspace session entry is unavailable.')
          workspace.openSession(id)
        } })
        ctx.slots.inject('schedule.task.templates.actions', () => ctx.slots.register({ name: 'schedule.task.templates.actions', id: 'visual-curator-sa-pipeline', locale: namespace, inject: scheduledPipelineInjection }, scheduledPipeline.Action))
        ctx.slots.inject('schedule.task.instructions.editor', () => ctx.slots.register({ name: 'schedule.task.instructions.editor', id: 'visual-curator-sa-pipeline', locale: namespace, select: selectScheduledPipeline, inject: scheduledPipelineInjection }, scheduledPipeline.Editor))
        ctx.slots.inject('schedule.task.summary.content', () => ctx.slots.register({ name: 'schedule.task.summary.content', id: 'visual-curator-sa-pipeline', locale: namespace, select: selectScheduledPipelineSummary, inject: scheduledPipelineInjection }, scheduledPipeline.Summary))
        ctx.slots.inject('schedule.task.context-actions.content', () => ctx.slots.register({ name: 'schedule.task.context-actions.content', id: 'visual-curator-sa-pipeline', locale: namespace, select: selectScheduledPipelineSummary, inject: scheduledPipelineInjection }, scheduledPipeline.ContextActions))
        let activeSet: ReadonlySet<string> = new Set()
        const computeActive = (): ReadonlySet<string> => {
          const next = activeScheduledTaskIds(scheduledPipelineProgress.getSnapshot().value, scheduledProgress.getSnapshot().value)
          if (next.size === activeSet.size && [...next].every(id => activeSet.has(id))) return activeSet
          activeSet = next
          return activeSet
        }
        const registerScheduleActivity = (target: EntryContext) => {
          const registry = target.get?.('scheduleActivity')
          if (!registry) return () => {}
          return registry.register({
            getSnapshot: computeActive,
            subscribe(listener) {
              const notify = () => { computeActive(); listener() }
              const unsubPipeline = scheduledPipelineProgress.subscribe(notify)
              const unsubSearch = scheduledProgress.subscribe(notify)
              return () => { unsubPipeline(); unsubSearch() }
            },
          })
        }
        if (ctx.inject) ctx.inject(['scheduleActivity'], scope => { scope.effect(() => registerScheduleActivity(scope), 'Visual Curator scheduled task activity registration') })
        else ctx.effect(() => registerScheduleActivity(ctx), 'Visual Curator scheduled task activity')
        const liveConversation = createWallpaperLiveConversation(ctx.sessions, ctx.uiConversation, transport.followWallpaperModel)
        const readPreparation = createWallpaperChatProgress(transport, () => store.getSnapshot().snapshot?.configuration.limits.pollIntervalMs ?? 2000)
        ctx.effect(() => () => readPreparation.clear(), 'Visual Curator wallpaper conversation progress')
        const wallpaperConversation = () => ({
          t, readPreparation,
        })
        ctx.effect(() => ctx.uiConversation.events.register(wallpaperRequestDefinition), 'Visual Curator wallpaper process requests')
        ctx.effect(() => ctx.uiConversation.events.register(wallpaperReceiptDefinition), 'Visual Curator wallpaper conversation receipts')
        ctx.effect(() => ctx.uiConversation.events.register(taskConversationDefinition()), 'Visual Curator search task conversation cards')
        ctx.slots.inject('conversation.chat.input.presentation', () => ctx.slots.register({
          name: 'conversation.chat.input.presentation', id: 'visual-curator-batch-startup', locale: namespace,
          select: selectWallpaperBatchStartup,
        }, () => null))
        ctx.slots.inject('conversation.chat.input.presentation', () => ctx.slots.register({
          name: 'conversation.chat.input.presentation', id: 'visual-curator-wallpaper-request', locale: namespace,
          select: selectOwnedWallpaperChatRequest,
        }, () => null))
        ctx.slots.inject('conversation.chat.node', () => ctx.slots.register({
          name: 'conversation.chat.node', key: 'visual-curator-wallpaper-request', locale: namespace, inject: wallpaperConversation,
        }, RequestNode))
        ctx.slots.inject('conversation.chat.node', () => ctx.slots.register({
          name: 'conversation.chat.node', key: 'visual-curator-wallpaper-receipt', locale: namespace, inject: wallpaperConversation,
        }, ReceiptCard))
        for (const key of [wallpaperDispatchTool, wallpaperEvidenceTool]) {
          ctx.slots.inject('conversation.chat.process.status', () => ctx.slots.register({
            name: 'conversation.chat.process.status', key, locale: namespace, inject: () => ({ t }),
          }, ProcessStatus))
        }
        const directActive = () => { const scope = store.getSnapshot().snapshot?.ownerScopeId; return !!scope && directCropVisible(scope) }
        ctx.effect(() => {
          const configure = () => { const options = store.getSnapshot().snapshot?.configuration.source.unsplash; sharedPreviewLoader.configure(resolvePreviewConcurrency(options?.previewConcurrency), resolvePreviewCachePolicy(options?.previewCache), store.getOwnerScopeId()) }
          const follow = store.subscribe(configure); configure()
          return () => { follow(); void sharedPreviewLoader.dispose() }
        }, 'Visual Curator bounded preview loading')
        const batches = createSearchBatchesStore({ ...transport, scope: store.getOwnerScopeId, pollMs: () => store.getSnapshot().snapshot?.configuration.limits.pollIntervalMs ?? 2000, cachePolicy() {
          const limits = store.getSnapshot().snapshot?.configuration.limits
          return { ttlMs: limits?.batchCacheTtlMs ?? 0, maxViews: limits?.batchCacheMaxViews ?? 0, resourceTtlMs: limits?.sessionGrantTtlMs ?? 0 }
        } })
        ctx.effect(() => () => batches.dispose(), 'Visual Curator collection search batches')
        const feedback = createConversationFeedback(transport)
        ctx.effect(() => () => feedback.dispose(), 'Visual Curator conversation feedback')
        const datasets = createDatasetStore({ invoke: (operation, args, signal) => operation === 'dataset-delete' ? store.execute(operation, args) : store.invoke(operation, args, signal), context: () => ({ scope: store.getScopeId(), styleId: !directActive() && store.getSnapshot().snapshot ? store.getSnapshot().styleId : '', workspaceRevision: store.getSnapshot().snapshot?.workspaceRevision }), cachePolicy() {
          const limits = store.getSnapshot().snapshot?.configuration.limits
          return { ttlMs: limits?.datasetCacheTtlMs ?? 0, maxViews: limits?.datasetCacheMaxViews ?? 0, maxBytes: limits?.datasetCacheMaxBytes ?? 0, resourceTtlMs: limits?.sessionGrantTtlMs ?? 0 }
        } })
        const launches = createSearchLaunchStore({ invoke: store.invoke, context: () => ({ scope: store.getScopeId(), styleId: !directActive() && store.getSnapshot().snapshot ? store.getSnapshot().styleId : '', workspaceRevision: store.getSnapshot().snapshot?.workspaceRevision, pollMs: store.getSnapshot().snapshot?.configuration.limits.pollIntervalMs ?? 2000 }), openSession(id) {
          const navigation = ctx.get?.('uiWorkspace')
          if (!navigation) throw new Error('native-navigation-unavailable')
          navigation.openSession(id)
        } })
        ctx.effect(() => {
          const follow = store.subscribe(() => launches.sync()); launches.sync()
          return () => { follow(); launches.dispose() }
        }, 'Visual Curator native search launches')
        ctx.effect(() => {
          const follow = store.subscribe(() => datasets.sync())
          datasets.sync()
          return () => { follow(); datasets.dispose() }
        }, 'Visual Curator dataset observation')
        const modelDirectory = createVisionModelDirectory(() => transport.invoke('vision-models', {}))
        ctx.effect(() => {
          const events = ['llm/adapters-updated', 'settings/document-updated', 'credentials/record-updated', 'credentials/reference-updated'] as const
          const disposers = events.map(event => ctx.remote.$on(event, () => { modelDirectory.invalidate(); pipelineOptionsCache.invalidate() }))
          return () => { for (const dispose of disposers) dispose(); modelDirectory.dispose() }
        }, 'Visual Curator project model catalog')
        for (const toolName of ['visual_search_start', 'visual_crop_start', 'visual_run_get']) ctx.slots.inject('tool.call.toolview', () => ctx.slots.register({ name: 'tool.call.toolview', key: toolName, locale: namespace, inject: () => ({ t }) }, TaskToolView))
        const syncTaskStores = () => {
          batches.refresh()
          void launches.refresh()
          void scheduledPipelineProgress.refresh()
          void scheduledProgress.refresh()
          void store.reload(false, true)
        }
        const taskDockFace = (sessionId: string) => ({ t, hooks: { feedback: feedback.sessionSource(sessionId), scheduledPipeline: { getSnapshot: scheduledPipelineProgress.getSnapshot, subscribe: scheduledPipelineProgress.subscribe } }, selectTask: (runId: string) => feedback.select(sessionId, runId), refreshTask: (runId?: string) => feedback.refresh(sessionId, runId), stopTask: (runId: string) => feedback.stop(sessionId, runId).finally(syncTaskStores), stopLaunch: (launchId: string) => feedback.stopLaunch(sessionId, launchId).finally(syncTaskStores), retryPresentation: (launchId: string) => taskPresentationFace(sessionId).operate('sync', launchId), stopPipeline: (id: string) => transport.invoke('scheduled-pipeline-stop', { id }).finally(syncTaskStores), pausePipeline: (id: string, itemKey?: string) => transport.invoke('scheduled-pipeline-pause', { id, ...(itemKey ? { itemKey } : {}) }).finally(syncTaskStores), resumePipeline: (id: string, itemKey?: string) => transport.invoke('scheduled-pipeline-resume', { id, ...(itemKey ? { itemKey } : {}) }).finally(syncTaskStores), retryPipeline: (id: string, itemKey?: string) => transport.invoke('scheduled-pipeline-retry', { id, ...(itemKey ? { itemKey } : {}) }).finally(syncTaskStores), refreshPipeline: () => { void scheduledPipelineProgress.refresh() }, openSession: (id: string) => { ctx.get?.('uiWorkspace')?.openSession(id) }, filterTask: (runId: string, filter: import('../shared/search-feedback.ts').RunResultFilter) => feedback.filterResults(sessionId, runId, filter), loadMoreTask: (runId: string) => feedback.loadMore(sessionId, runId), async openTask(runId: string) { if (!registrations.has('panel')) throw new Error('panel-disabled'); const opening = store.openTask(runId, sessionId, true); ctx.layout.selectPanel(panel); await opening } })
        ctx.slots.inject('conversation.body.overlay', () => ctx.slots.register({ name: 'conversation.body.overlay', id: 'visual-curator-task', order: 30, locale: namespace, inject: taskDockFace }, ConversationTaskDock))
        const taskPresentationFace = (sessionId: string) => ({ t,
          async operate(operation: 'stop' | 'resume' | 'sync', launchId: string, runId?: string) {
            const grant = z.object({ sessionToken: z.string() }).parse(await transport.invoke('session-open', { sessionId }))
            const args = { sessionId, sessionToken: grant.sessionToken }
            if (operation === 'resume' && runId) await transport.invoke('run-control', { ...args, runId, command: 'resume', waitForCompletion: false })
            else await transport.invoke(operation === 'stop' ? 'search-launch-stop' : operation === 'resume' ? 'search-launch-resume' : 'search-launch-presentation', { ...args, id: launchId })
            feedback.refresh(sessionId)
            if (operation === 'stop' || operation === 'resume') syncTaskStores()
          },
          async readTask(styleId: string, runId: string, signal: AbortSignal) {
            return searchBatchDetailSchema.parse(await transport.invoke('search-batch-detail', { styleId, runId }, signal))
          },
        })
        ctx.slots.inject('conversation.chat.node', () => ctx.slots.register({
          name: 'conversation.chat.node', key: 'visual-curator-task', locale: namespace, inject: taskPresentationFace,
        }, TaskConversation))
        let sessionCache: Storage | undefined
        try { sessionCache = window.sessionStorage } catch (error) { /* 浏览器禁用本地存储时，仅使用内存缓存。 */ }
        const gallery = createGalleryCache({ ...(sessionCache ? { storage: sessionCache } : {}), context: () => {
          const configuration = store.getSnapshot().snapshot?.configuration
          if (!configuration) throw new Error('gallery-configuration-unavailable')
          return { namespace: `${new URL(document.baseURI).origin}:${store.getSnapshot().scopeSessionId}`, revision: configuration.revision, accounts: configuration.source.unsplash.accounts.map(({ id, userId, credentialRef }) => ({ id, userId, credentialRef })), policy: resolveGalleryCachePolicy(configuration.source.unsplash.cache) }
        }, read: (operation, args, signal) => transport.invoke(operation, { ...args, ...(store.getSnapshot().sessionToken ? { sessionToken: store.getSnapshot().sessionToken } : {}) }, signal) })
        ctx.effect(() => () => gallery.dispose(), 'Visual Curator gallery cache')
        const actions: WorkbenchProps['actions'] = { directCrop: (operation, args, signal) => transport.invoke(operation, args, signal), directScope: () => store.getSnapshot().snapshot?.ownerScopeId ?? 'uninitialized', directView: () => { datasets.sync(); launches.sync(); observationChanged() }, wallpaper: (operation, args, signal) => store.invoke(operation, args, signal), selectWorkspace: store.selectWorkspace, openSession: store.openSession, closeSession: store.closeSession, openTask: store.openTask, prepareTask: store.prepareTask, startAnalysis: store.startAnalysis, referenceState: store.referenceState, stopAnalysis: store.stopAnalysis, pauseAnalysis: store.pauseAnalysis, resumeAnalysis: store.resumeAnalysis, openAnalysis: store.openAnalysis, closeAnalysis: store.closeAnalysis, refreshAnalysisDetail: store.refreshAnalysisDetail, loadAnalysisInput: store.loadAnalysisInput, saveConfiguration: store.saveConfiguration, execute: store.execute, reload: store.reload, getSnapshot: store.getSnapshot, reconcileProfile: store.reconcileProfile,
          selectStyle: store.selectStyle, selectRun: store.selectRun, loadMoreImages: store.loadMoreImages, loadRun: store.loadRun, loadReferences: store.loadReferences, startGalleryReferences: store.startGalleryReferences, resumeGalleryReferences: store.resumeGalleryReferences, stopGalleryReferences: store.stopGalleryReferences,
          datasets, launches, batches,
          liveConversation, batchSidebar,
          publish: style => publishStyle(store, style),
          pickLocalReferences: (kind, signal, title) => transport.invoke('local-reference-pick', { kind, title: title ?? t(kind === 'file' ? 'upload' : kind === 'folder' ? 'uploadFolder' : kind === 'folders' ? 'directCropChooseLocalFolders' : 'referenceLocal'), ...(kind === 'references' ? { folderLabel: t('referenceCurrentFolder'), imagesLabel: t('upload') } : {}) }, signal),
          listLocalReferences: (path, kind, signal) => transport.invoke('local-files-list', { path, kind }, signal),
          galleryRead: gallery.read,
          readTaskReferences: (args, signal) => transport.invoke('task-reference-list', args, signal),
          serverReference: store.invoke,
          imageOptions: () => store.invoke('wallpaper-options', {}),
          loadVisionModels: modelDirectory.load,
          reloadVisionModels: () => modelDirectory.invalidate(),
          openModelSettings: () => ctx.layout.selectPanel('settings', { fullWindow: true }),
          async saveCredential(ref, value) { const response = await ctx.remote.credentials.set(ref, value); if (!response.ok) throw response.error },
        }
        let workbenchObservers = 0, observationChanged = () => {}
        const observeWorkbench = (listener: () => void) => {
          const unsubscribe = store.subscribe(listener), first = workbenchObservers++ === 0
          if (first) observationChanged()
          let closed = false
          return () => { if (closed) return; closed = true; unsubscribe(); if (--workbenchObservers === 0) observationChanged() }
        }
        const face = () => ({ t, actions, hooks: { workbench: { getSnapshot: store.getSnapshot, subscribe: observeWorkbench }, visionModels: { getSnapshot: modelDirectory.getSnapshot, subscribe: modelDirectory.subscribe }, datasets: { getSnapshot: datasets.getSnapshot, subscribe: datasets.subscribe }, launches: { getSnapshot: launches.getSnapshot, subscribe: launches.subscribe }, searchBatches: { getSnapshot: batches.getSnapshot, subscribe: batches.subscribe }, scheduledPipeline: { getSnapshot: scheduledPipelineProgress.getSnapshot, subscribe: scheduledPipelineProgress.subscribe } } })
        function EntryIcon({ size = 18 }: { size?: number }) { return React.createElement(ui.IconInspectOutlineRegular, { size }) }
        const registrations = new Map<Page, () => void>()
        let stopped = false, sequence = 0
        function remove(page: Page) {
          registrations.get(page)?.()
          registrations.delete(page)
        }
        function mount(page: Page) {
          const child = ctx.plugin({ name: `visual-curator-ui-${page}`, apply(scope) {
            const options = { id: panel, order: 46, label: () => t('title'), locale: namespace, inject: face }
            if (page === 'settings') scope.slots.inject('settings.section', () => scope.slots.register({ ...options, name: 'settings.section' }, PageEntry))
            if (page === 'panel') {
              scope.slots.inject('main', () => scope.slots.register({ ...options, name: 'main', key: panel }, PageEntry))
              scope.slots.inject('sidebar.panellist', () => scope.slots.register({ id: panel, order: 46, label: () => t('title'), locale: namespace, name: 'sidebar.panellist' }, EntryIcon))
            }
            if (page === 'conversation') {
              scope.effect(() => scope.uiConversation.views.register({ target: panel, create: () => ({ empty: null, replace: () => null, apply: () => null }) }), 'Visual Curator conversation entry')
              scope.slots.inject('conversation.view', () => scope.slots.register({ ...options, name: 'conversation.view' }, PageEntry))
            }
          } })
          registrations.set(page, () => {
            if (page === 'panel' && ctx.layout.panelInfo.getSnapshot().activePanelId === panel) ctx.layout.selectPanel(null)
            void child.dispose()
          })
        }
        async function sync() {
          const current = ++sequence
          try {
            const [bundles, plugins] = await Promise.all([ctx.remote.pluginManager.listBundles(), ctx.remote.pluginManager.listPlugins()])
            if (stopped || current !== sequence) return
            // 连接或清单读取失败时撤下入口，避免把未确认的 Host 状态显示为可用。
            if (!bundles.ok || !plugins.ok) { for (const page of [...registrations.keys()]) remove(page); return }
            const bundle = bundles.value.find(item => item.name === 'dsh-plugin-visual-curator')
            for (const page of ['settings', 'panel', 'conversation'] as const) {
              const feature = bundle?.features?.find(item => item.id === `ui-${page}`)
              const entryId = bundle?.rows.find(row => row.rowId === feature?.rowId)?.entryId
              const active = bundle?.enabled && feature?.enabled && plugins.value.some(row => row.entryId === entryId && row.enabled && row.fiberPhase === 'active')
              if (active && !registrations.has(page)) mount(page)
              else if (!active) remove(page)
            }
            observationChanged()
          } catch (error) {
            // 重连与停用会拒绝在途 Remote；旧入口不得继续保留。
            if (!stopped && current === sequence) for (const page of [...registrations.keys()]) remove(page)
          }
        }
        ctx.effect(() => {
          const executionEmptyImage = curatorArtworkUrl('execution-empty-v1.webp')
          const style = document.createElement('style'); style.textContent = css.replace('__VC_EXECUTION_EMPTY_ART__', executionEmptyImage).replace('__VC_TASK_METRIC_ART__', taskMetricArtwork).replace('__VC_SEARCH_LAUNCH_ART__', searchLaunchArtwork) + '\n' + wallpaperConversationCss; document.head.append(style)
          return () => style.remove()
        }, 'Visual Curator entry styles')
        ctx.effect(() => {
          let timer: ReturnType<typeof setTimeout> | undefined, detailTimer: ReturnType<typeof setTimeout> | undefined, datasetTimer: ReturnType<typeof setTimeout> | undefined, polling = false, opening: Promise<void> | undefined
          const changed = ctx.remote.$on('plugin-manager/changed', () => { void sync() })
          const reset = ctx.on('connection/reset', () => {
            ++sequence; opening = undefined; feedback.reset(); batches.reset(); store.reset(false); modelDirectory.reset()
            for (const page of [...registrations.keys()]) remove(page)
            clearPolling()
            void sync()
          })
          void sync()
          let referencing = store.getSnapshot().galleryTasks.some(task => galleryTaskActive(task.status))
          const hasWork = () => {
            const state = store.getSnapshot()
            return state.pending.length > 0
              || state.analysisTasks.some(task => analysisActive(task.status))
              || state.snapshot?.styles.some(style => style.analysis && analysisActive(style.analysis.status)) === true
              || state.snapshot?.runs.some(run => ['created', 'running', 'pausing', 'cancelling'].includes(run.status)) === true
          }
          let working = hasWork()
          const observed = () => !stopped && !directActive() && workbenchObservers > 0 && registrations.size > 0 && document.hidden !== true
          const pollDetail = () => {
            if (!observed() || detailTimer) return
            detailTimer = setTimeout(async () => {
              detailTimer = undefined
              const state = store.getSnapshot()
              if (observed() && state.analysisRunId && !state.analysisStreaming && (!state.analysisDetail || analysisActive(state.analysisDetail.task.status))) await store.refreshAnalysisDetail()
              pollDetail()
            }, store.getSnapshot().snapshot?.configuration.limits.processPollIntervalMs ?? 500)
          }
          const pollDatasets = () => {
            if (!observed() || datasetTimer) return
            datasetTimer = setTimeout(async () => {
              datasetTimer = undefined
              try { if (observed() && datasets.needsPoll()) await datasets.poll() }
              finally { pollDatasets() }
            }, store.getSnapshot().snapshot?.configuration.limits.processPollIntervalMs ?? 500)
          }
          const poll = () => {
            if (!observed() || timer || polling) return
            timer = setTimeout(async () => {
              timer = undefined; polling = true
              try {
                if (observed()) {
                  if (store.getSnapshot().snapshot?.collectionPaging) await store.refreshGalleryTasks()
                  else await store.reload()
                }
              } finally { polling = false; poll() }
            }, referencing ? store.getSnapshot().snapshot?.configuration.limits.processPollIntervalMs ?? 500 : working ? store.getSnapshot().snapshot?.configuration.limits.pollIntervalMs ?? 2000 : Math.max(store.getSnapshot().snapshot?.configuration.limits.pollIntervalMs ?? 2000, store.getSnapshot().snapshot?.configuration.limits.idlePollIntervalMs ?? 2000))
          }
          const clearPolling = () => { clearTimeout(timer); clearTimeout(detailTimer); clearTimeout(datasetTimer); timer = detailTimer = datasetTimer = undefined }
          observationChanged = () => {
            if (!observed()) { clearPolling(); return }
            if (!opening) {
              const read = store.reload(false, true).finally(() => { if (opening === read) { opening = undefined; poll() } })
              opening = read
            }
            pollDetail(); pollDatasets()
          }
          const followReferences = store.subscribe(() => {
            const active = store.getSnapshot().galleryTasks.some(task => galleryTaskActive(task.status))
            const nextWorking = hasWork()
            if (active === referencing && nextWorking === working) return
            referencing = active; working = nextWorking
            if (!polling) { clearTimeout(timer); timer = undefined; poll() }
          })
          const visibilityChanged = () => observationChanged()
          document.addEventListener('visibilitychange', visibilityChanged)
          observationChanged()
          return () => { stopped = true; ++sequence; clearPolling(); document.removeEventListener('visibilitychange', visibilityChanged); followReferences(); changed(); reset(); readLifetime.abort(); store.dispose(); for (const page of [...registrations.keys()]) remove(page) }
        }, 'Visual Curator optional entry lifecycle')
      },
    }
}

const entry = createEntry()
/** Client services required by the existing native page registrations. */
export const inject = entry.inject
/** Register the existing workbench with the application React runtime.
 * @param ctx Native client services. @returns Completion after lifecycle registrations.
 */
export const apply = entry.apply
