import { resolvePreviewConcurrency, sharedPreviewLoader } from './preview-loader.ts'
import { createNativeExecution } from './native-execution.tsx'
/** Optional native page entries; the plugin detail itself stays entirely owned by Plugin Manager. */
import type { ComponentType } from 'react'
import type { ISessions } from '@deepseek-ai/dsh-api-session-controller/client'
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-ui-agent-preset/client'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type { ISidebarRight, SidebarRightTabDefinition } from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type { ConversationNodeDefinition, UiConversation, WorkspaceSelectedHandler } from '@deepseek-ai/dsh-client-ui-conversation/client'
import * as React from 'react'
import * as ui from '@deepseek-ai/dsh-client-ui-primitives/client'
import css from './entry.css'
import wallpaperConversationCss from './wallpaper-conversation.css'
import { createCuratorTransport } from './transport.ts'
import { createGalleryCache } from './gallery-cache.ts'
import { resolveGalleryCachePolicy, resolvePreviewCachePolicy } from '../shared/gallery-cache.ts'
import type { WorkbenchProps } from './workbench.tsx'
import { WorkbenchEntry } from './workbench-entry.tsx'
import { en, zh } from './workbench-locale.ts'
import { createVisionModelDirectory } from './vision-models.ts'
import { createWallpaperConversationRows, selectOwnedWallpaperChatRequest, selectWallpaperBatchStartup, wallpaperReceiptDefinition, wallpaperRequestDefinition } from './wallpaper-conversation.tsx'
import { wallpaperDispatchTool, wallpaperEvidenceTool } from '../shared/wallpaper-preparation-session.ts'
import { createWallpaperChatProgress } from './wallpaper-chat-progress.ts'
import { createWallpaperLiveConversation } from './wallpaper-live-conversation.ts'
import { createWallpaperBatchSidebar, wallpaperBatchSidebarKind, type WallpaperBatchSidebar } from './wallpaper-batch-sidebar.tsx'

import { createConfigurationStore } from './store.ts'

type Page = 'settings' | 'panel' | 'conversation'
type Result<T> = { ok: true; value: T } | { ok: false; error: object }
interface Bundle {
  name: string
  enabled: boolean
  rows: { rowId: string; entryId?: string }[]
  features?: { id: string; rowId: string; enabled: boolean }[]
}
interface Row { entryId: string; enabled: boolean; fiberPhase?: string }
interface SlotOptions { name: string; id?: string; key?: string; order?: number; label?: () => string; locale: string; inject?: ((sessionId: string) => object) | (() => object); select?: typeof selectOwnedWallpaperChatRequest | typeof selectWallpaperBatchStartup }
interface EntryContext {
  get?(name: 'sidebarRight'): ISidebarRight | undefined
  get?(name: 'sidebarRightTabs'): { register(definition: SidebarRightTabDefinition): () => void } | undefined
  effect(callback: () => (() => void), label: string): void
  on(event: 'connection/reset', callback: () => void): () => void
  on(event: 'plugin/reference-picked' | 'plugin/reference-prepare', callback: (selection: { sessionId: SessionId; name: string; signal?: AbortSignal }) => void | Promise<void>): () => void
  inject(dependencies: ['uiAgentPresets'], callback: (scope: EntryContext & Pick<ClientContext, 'uiAgentPresets'>) => void): void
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
    pluginManager: { listBundles(options: { names: string[] }): Promise<Result<Bundle[]>>; listPlugins(): Promise<Result<Row[]>> }
    credentials: { set(ref: string, value: string): Promise<Result<object>> }
  }
  layout: {
    panelInfo: { getSnapshot(): { activePanelId: string | null } }
    selectPanel(id: string | null, options?: { fullWindow?: boolean }): void
    registerSidebarCollapse?(id: string): () => void
  }
  sessions: Pick<ISessions, 'retain' | 'list'>
  uiWorkspace: { openWorkspace: WorkspaceSelectedHandler }
  uiConversation: Pick<UiConversation, 'binding'> & {
    views: { register(view: { target: string; create(): { empty: null; replace(): null; apply(): null } }): () => void }
    events: { register<State>(definition: ConversationNodeDefinition<State>): () => void }
  }
}
function createEntry() {
    const PageEntry = WorkbenchEntry
    const { RequestNode, ReceiptCard, ProcessStatus } = createWallpaperConversationRows(React, ui)
    const BatchConversation = createWallpaperBatchSidebar(React)
    const NativeExecution = createNativeExecution(React)
    return {
      inject: ['slots', 'locale', 'remote', 'remote.pluginManager', 'remote.credentials', 'layout', 'uiConversation', 'sessions', 'uiWorkspace'],
      apply(ctx: EntryContext) {
        const namespace = 'visualCuratorEntry', panel = 'visual-curator-page'
        ctx.effect(() => ctx.locale.register(namespace, { en, zh }), 'Visual Curator entry locale')
        const t = ctx.locale.bind(namespace)
        ctx.inject(['uiAgentPresets'], scope => {
          const choose = async ({ sessionId, name, signal }: { sessionId: SessionId; name: string; signal?: AbortSignal }) => {
            if (name !== 'dsh-plugin-visual-curator') return
            signal?.throwIfAborted()
            const preset = scope.sessions.list.getSnapshot().byId[sessionId]?.projectionValues?.agentPreset
            if (preset === 'vc-curator') return
            await scope.uiAgentPresets.select(sessionId, 'vc-curator')
            signal?.throwIfAborted()
          }
          scope.on('plugin/reference-picked', value => { void choose(value).catch(_error => {
            // Preset selection reports refusals; preparation blocks submission until it succeeds.
          }) })
          scope.on('plugin/reference-prepare', choose)
        })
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
          ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({ name: 'sidebar.right.pane.tab', key: wallpaperBatchSidebarKind, locale: namespace, inject: () => ({ openWorkspace: ctx.uiWorkspace.openWorkspace }) }, BatchConversation))
        }
        const readLifetime = new AbortController()
        const transport = createCuratorTransport({ baseUrl: document.baseURI, signal: readLifetime.signal, fetch: (input, init) => fetch(input, init) })
        const store = createConfigurationStore(transport)
        const liveConversation = createWallpaperLiveConversation(ctx.sessions, ctx.uiConversation, transport.followWallpaperModel)
        const readPreparation = createWallpaperChatProgress(transport, () => store.getSnapshot().configuration?.limits.pollIntervalMs ?? 2000)
        ctx.effect(() => () => readPreparation.clear(), 'Visual Curator wallpaper conversation progress')
        const wallpaperConversation = () => ({
          t, readPreparation,
        })
        ctx.effect(() => ctx.uiConversation.events.register(wallpaperRequestDefinition), 'Visual Curator wallpaper process requests')
        ctx.effect(() => ctx.uiConversation.events.register(wallpaperReceiptDefinition), 'Visual Curator wallpaper conversation receipts')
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
        ctx.effect(() => {
          const configure = () => {
            const configuration = store.getSnapshot().configuration
            if (!configuration) return
            const options = configuration.source.unsplash
            sharedPreviewLoader.configure(resolvePreviewConcurrency(options.previewConcurrency), resolvePreviewCachePolicy(options.previewCache), configuration.ownerScopeId)
          }
          const unsubscribe = store.subscribe(configure)
          return () => { unsubscribe(); void sharedPreviewLoader.dispose() }
        }, 'Visual Curator bounded preview loading')
        const modelDirectory = createVisionModelDirectory(() => transport.invoke('vision-models', {}))
        ctx.effect(() => {
          const events = ['llm/adapters-updated', 'settings/document-updated', 'credentials/record-updated', 'credentials/reference-updated'] as const
          const disposers = events.map(event => ctx.remote.$on(event, () => {
            modelDirectory.invalidate()
            void store.refreshIfObserved()
          }))
          return () => { for (const dispose of disposers) dispose(); modelDirectory.dispose() }
        }, 'Visual Curator project model catalog')
        let sessionCache: Storage | undefined
        try { sessionCache = window.sessionStorage } catch (error) { /* Cache metadata in memory when browser storage is disabled. */ }
        const gallery = createGalleryCache({ ...(sessionCache ? { storage: sessionCache } : {}), context: () => {
          const configuration = store.getSnapshot().configuration
          if (!configuration) throw new Error('gallery-configuration-unavailable')
          const { accounts, cache } = configuration.source.unsplash
          return { namespace: `${new URL(document.baseURI).origin}:${configuration.ownerScopeId}`, revision: configuration.revision, accounts: accounts.map(({ id, userId, credentialRef }) => ({ id, userId, credentialRef })), policy: resolveGalleryCachePolicy(cache) }
        }, read: transport.invoke })
        ctx.effect(() => () => gallery.dispose(), 'Visual Curator gallery cache')
        const actions: WorkbenchProps['actions'] = {
          directCrop: transport.invoke, followSourcingExecution: transport.followSourcingExecution, liveConversation, batchSidebar,
          reload: store.reload, saveConfiguration: store.save, getConfiguration: () => store.getSnapshot().configuration,
          pickLocalReferences: (kind, signal, title) => transport.invoke('local-reference-pick', { kind, title }, signal),
          galleryRead: gallery.read,
          imageOptions: () => transport.invoke('wallpaper-options', {}),
          loadVisionModels: modelDirectory.load,
          reloadVisionModels: modelDirectory.invalidate,
          openModelSettings: () => ctx.layout.selectPanel('settings', { fullWindow: true }),
          async saveCredential(ref, value) { const response = await ctx.remote.credentials.set(ref, value); if (!response.ok) throw response.error },
        }
        let focus: { operation: string; target: string } | undefined
        const listeners = new Set<() => void>()
        const taskTarget = {
          getSnapshot: () => focus,
          subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener) } },
        }
        ctx.effect(() => {
          const open = (event: Event) => {
            if (!(event instanceof CustomEvent) || event.detail?.source !== 'curator' || !registrations.has('panel')) return
            event.preventDefault()
            focus = { operation: event.detail.operation, target: event.detail.target }
            ctx.layout.selectPanel(panel)
            for (const listener of listeners) listener()
          }
          window.addEventListener('dsh:open-task-result', open)
          return () => window.removeEventListener('dsh:open-task-result', open)
        }, 'Visual curator: open notification result')
        const face = () => ({ t, actions, hooks: { taskTarget, configuration: { getSnapshot: store.getSnapshot, subscribe: store.observe }, visionModels: { getSnapshot: modelDirectory.getSnapshot, subscribe: modelDirectory.subscribe } } })
        function EntryIcon({ size = 18 }: { size?: number }) { return React.createElement(ui.IconLayersOutlineMedium, { size }) }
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
              const collapse = ctx.layout.registerSidebarCollapse?.bind(ctx.layout)
              if (collapse) scope.effect(() => collapse(panel), 'Visual Curator main panel sidebar')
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
            const [bundles, plugins] = await Promise.all([ctx.remote.pluginManager.listBundles({ names: ['dsh-plugin-visual-curator'] }), ctx.remote.pluginManager.listPlugins()])
            if (stopped || current !== sequence) return
            if (!bundles.ok || !plugins.ok) { for (const page of [...registrations.keys()]) remove(page); return }
            const bundle = bundles.value.find(item => item.name === 'dsh-plugin-visual-curator')
            for (const page of ['settings', 'panel', 'conversation'] as const) {
              const feature = bundle?.features?.find(item => item.id === `ui-${page}`)
              const entryId = bundle?.rows.find(row => row.rowId === feature?.rowId)?.entryId
              const active = bundle?.enabled && feature?.enabled && plugins.value.some(row => row.entryId === entryId && row.enabled && row.fiberPhase === 'active')
              if (active && !registrations.has(page)) mount(page)
              else if (!active) remove(page)
            }
           } catch (error) {
            if (!stopped && current === sequence) for (const page of [...registrations.keys()]) remove(page)
          }
        }
        ctx.effect(() => {
          const style = document.createElement('style')
          style.textContent = css + '\n' + wallpaperConversationCss
          document.head.append(style)
          return () => style.remove()
        }, 'Visual Curator entry styles')
        ctx.effect(() => {
          const changed = ctx.remote.$on('plugin-manager/changed', () => { void sync() })
          const reset = ctx.on('connection/reset', () => {
            ++sequence
            for (const page of [...registrations.keys()]) remove(page)
            store.reset()
            readPreparation.clear()
            modelDirectory.reset()
            void sharedPreviewLoader.dispose()
            void sync()
          })
          void sync()
          return () => {
            stopped = true
            ++sequence
            for (const page of [...registrations.keys()]) remove(page)
            changed(); reset(); readLifetime.abort(); store.dispose()
          }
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
