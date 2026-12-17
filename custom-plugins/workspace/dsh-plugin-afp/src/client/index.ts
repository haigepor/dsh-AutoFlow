/** Lightweight AFP client entry; loads the full workbench chunk on demand via WorkbenchEntry. */
import * as React from 'react'
import * as ui from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ComponentType } from 'react'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { createAfpToolRow, registerAfpProgress } from './afp-conversation-progress.js'
import { createAfpClientStore } from './afp-client-store.js'
import { createConfigurationForm } from './afp-configuration-form.js'
import { createAfpDownloadOverlay } from './afp-download-overlay.js'
import {
  createAfpConversationPhotos,
  registerAfpConversationPhotos,
  createAfpConversationSummary,
  registerAfpConversationSummary,
} from './afp-conversation-photos.js'
import { WorkbenchEntry } from './workbench-entry.tsx'
import type { AfpLocaleService, AfpStore } from './contract.ts'
import type { ConfigurationFormComponent } from './account-page.tsx'
import zh from './locales/zh.json'
import en from './locales/en.json'
import entryCss from './entry.css'

interface SlotOptions {
  name: string
  id?: string
  key?: string
  order?: number
  label?: () => string
  locale: string
  inject?: () => object
}

interface EntryContext {
  effect(callback: () => (() => void), label: string): void
  on(event: 'connection/reset', callback: () => void): () => void
  on(event: 'plugin/reference-picked' | 'plugin/reference-prepare', callback: (selection: { sessionId: SessionId; name: string; signal?: AbortSignal }) => void | Promise<void>): () => void
  inject(dependencies: ['uiAgentPresets'], callback: (scope: EntryContext & { uiAgentPresets: { select(sessionId: SessionId, preset: string): Promise<void> } }) => void): void
  plugin(plugin: { name: string; apply(ctx: EntryContext): void }): { dispose(): Promise<void> }
  slots: {
    inject(name: string, register: () => (() => void)): void
    register<P extends object>(options: SlotOptions, component: ComponentType<P>): () => void
  }
  locale: AfpLocaleService
  remote: {
    $on(event: 'plugin-manager/changed' | 'credentials/reference-updated' | 'llm/adapters-updated', callback: (payload?: unknown) => void): () => void
    pluginManager: {
      invokeAction(name: string, action: string, args: Record<string, unknown>): Promise<unknown>
      listBundles(): Promise<unknown>
      listPlugins(): Promise<unknown>
    }
    credentials: { set(ref: string, value: string): Promise<unknown> }
  }
  layout: {
    panelInfo: { getSnapshot(): { activePanelId: string | null } }
    selectPanel(id: string | null, options?: { fullWindow?: boolean }): void
    registerSidebarCollapse?(id: string): () => void
  }
  uiConversation: {
    views: { register(view: { target: string; create(): { empty: null; replace(): null; apply(): null } }): () => void }
  }
}

/** Client services required by the AFP client plugin. */
export const inject = ['slots', 'locale', 'remote', 'remote.pluginManager', 'remote.credentials', 'layout', 'uiConversation'] as const

/** Register AFP conversation views, shell overlay, plugin config editor and lazy workbench entries.
 * @param ctx Native DSH client context.
 * @returns Completion after registering AFP client effects.
 */
export function apply(ctx: EntryContext): void {
  const namespace = 'afpWorkbench'
  const panel = 'afp-workbench'
  ctx.effect(() => ctx.locale.register(namespace, { en, zh }), 'AFP locale')
  const t = ctx.locale.bind(namespace)
  const store = createAfpClientStore(ctx)

  ctx.inject(['uiAgentPresets'], scope => {
    const choose = async ({ sessionId, name, signal }: { sessionId: SessionId; name: string; signal?: AbortSignal }) => {
      if (name !== 'dsh-plugin-afp') return
      signal?.throwIfAborted()
      await scope.uiAgentPresets.select(sessionId, 'afp-curator')
      signal?.throwIfAborted()
    }
    scope.on('plugin/reference-picked', value => {
      void choose(value).catch(_error => {
        // The preset picker reports refusals; submission preparation checks again before sending.
      })
    })
    scope.on('plugin/reference-prepare', choose)
  })

  const ConfigurationForm = createConfigurationForm(React, {
    Input: ui.Input,
    Button: ui.Button,
    Menu: ui.Menu,
    Switch: ui.Switch,
    StateDot: ui.StateDot,
    Tag: ui.Tag,
    Toast: ui.Toast,
    Tooltip: ui.Tooltip,
    Chevron: ui.IconChevronDownOutlineRegular,
    RefreshIcon: ui.IconRefreshOutlineRegular,
  }, ctx, t) as ConfigurationFormComponent

  const ConversationPhotos = createAfpConversationPhotos(React, {
    Button: ui.Button,
    Tag: ui.Tag,
    Modal: ui.Modal,
    Tooltip: ui.Tooltip,
    DisclosureRow: ui.DisclosureRow,
    AnimatedCollapse: ui.AnimatedCollapse,
  }, ui, t, store)

  registerAfpProgress(ctx, createAfpToolRow(React, {
    DisclosureRow: ui.DisclosureRow,
    TextShimmer: ui.TextShimmer,
    Button: ui.Button,
    Tag: ui.Tag,
    Modal: ui.Modal,
    ToolIcon: ui.IconCodeOutlineRegular,
    ChevronIcon: ui.IconChevronDownOutlineRegular,
  }, t, store), namespace)

  registerAfpConversationPhotos(ctx, ConversationPhotos, namespace)
  registerAfpConversationSummary(ctx, createAfpConversationSummary(React, ConversationPhotos, store, t), namespace)

  const DownloadOverlay = createAfpDownloadOverlay(React, {
    Button: ui.Button,
    Tag: ui.Tag,
    Toast: ui.Toast,
    StateDot: ui.StateDot,
    Tooltip: ui.Tooltip,
    Menu: ui.Menu,
    useDismissOnOutsidePointer: ui.useDismissOnOutsidePointer,
  }, ui, t, store, () => {
    store.selectTab('tasks')
    ctx.layout.selectPanel(panel)
  }) as ComponentType<object>

  ctx.slots.inject('shell.overlay', () => ctx.slots.register({ name: 'shell.overlay', id: 'afp.download-overlay', locale: namespace }, DownloadOverlay))
  for (const row of ['afp-read', 'afp-refresh', 'afp-write']) {
    ctx.slots.inject('plugins.row.config', () => ctx.slots.register({
      name: 'plugins.row.config',
      key: `dsh-plugin-afp#${row}`,
      locale: namespace,
    }, ConfigurationForm))
  }

  ctx.effect(() => {
    const style = document.createElement('style')
    style.setAttribute('data-afp-entry-css', '')
    style.textContent = entryCss
    document.head.append(style)
    return () => style.remove()
  }, 'AFP entry styles')

  ctx.effect(() => () => store.dispose(), 'AFP store')

  const face = () => ({ ctx, t, store, ConfigurationForm })
  const registrations = new Map<string, () => void>()

  ctx.effect(() => {
    const open = (event: Event) => {
      if (!(event instanceof CustomEvent) || event.detail?.source !== 'afp' || !registrations.has('ui-panel')) return
      const { operation, target } = event.detail
      event.preventDefault()
      ctx.layout.selectPanel(panel)
      if (operation === 'download') {
        store.set({ downloadDockOpen: true, downloadDockHidden: false, focusedDownload: target })
        void store.reload()
      } else if (operation === 'refresh') {
        store.selectTab('tasks')
        void store.openRun(target)
      } else store.selectTab(operation === 'write' ? 'changes' : 'collections')
    }
    window.addEventListener('dsh:open-task-result', open)
    return () => window.removeEventListener('dsh:open-task-result', open)
  }, 'AFP: open notification result')

  function EntryIcon({ size = 18 }: { size?: number }) {
    return React.createElement(ui.IconScreenshotOutlineMedium, { size })
  }

  function sync() {
    const status = store.getSnapshot().status
    if (!status) return
    const flags = status.features ?? []
    for (const feature of ['ui-settings', 'ui-panel', 'ui-conversation']) {
      if (flags.includes(feature) === registrations.has(feature)) continue
      if (!flags.includes(feature)) {
        registrations.get(feature)?.()
        registrations.delete(feature)
        continue
      }
      const options = { id: panel, order: 45, label: () => t('title'), locale: namespace, inject: face }
      const child = ctx.plugin({
        name: `afp-${feature}`,
        apply(scope) {
          if (feature === 'ui-settings') scope.slots.inject('settings.section', () => scope.slots.register({ ...options, name: 'settings.section' }, WorkbenchEntry))
          if (feature === 'ui-panel') {
            const collapse = ctx.layout.registerSidebarCollapse?.bind(ctx.layout)
            if (collapse) scope.effect(() => collapse(panel), 'AFP main panel sidebar')
            scope.slots.inject('main', () => scope.slots.register({ ...options, name: 'main', key: panel }, WorkbenchEntry))
            scope.slots.inject('sidebar.panellist', () => scope.slots.register({ id: panel, order: 45, label: () => t('title'), locale: namespace, name: 'sidebar.panellist' }, EntryIcon))
          }
          if (feature === 'ui-conversation') {
            scope.effect(() => scope.uiConversation.views.register({ target: panel, create: () => ({ empty: null, replace: () => null, apply: () => null }) }), 'AFP view definition')
            scope.slots.inject('conversation.view', () => scope.slots.register({ ...options, name: 'conversation.view' }, WorkbenchEntry))
          }
        },
      })
      registrations.set(feature, () => {
        if (feature === 'ui-panel' && ctx.layout.panelInfo.getSnapshot().activePanelId === panel) ctx.layout.selectPanel(null)
        void child.dispose()
      })
    }
  }

  ctx.effect(() => {
    const unsubscribe = store.subscribe(sync)
    const changed = ctx.remote.$on('plugin-manager/changed', () => { void store.reload() })
    const credentialChanges = ctx.remote.$on('credentials/reference-updated', ref => {
      const target = typeof ref === 'string' ? ref : (ref as { ref?: string } | null)?.ref
      void store.credentialReferenceUpdated(target)
    })
    const modelChanges = ctx.remote.$on('llm/adapters-updated', () => { void store.loadAccount() })
    const reset = ctx.on('connection/reset', () => { void store.resetAndReload() })
    let timer: ReturnType<typeof setTimeout> | undefined
    let stopped = false
    const poll = async () => {
      const priorTasks = new Set((store.getSnapshot().status?.tasks ?? []).map(task => task.taskId))
      await store.reload()
      const currentTasks = store.getSnapshot().status?.tasks ?? []
      if ([...priorTasks].some(id => !currentTasks.some(task => task.taskId === id))) store.refreshCompletedTaskData()
      if (!stopped) timer = setTimeout(() => { void poll() }, store.getSnapshot().status?.pollIntervalMs ?? 2000)
    }
    void store.loadAccount()
    void poll()
    return () => {
      stopped = true
      if (timer !== undefined) clearTimeout(timer)
      unsubscribe()
      changed()
      credentialChanges()
      modelChanges()
      reset()
      for (const remove of registrations.values()) remove()
      registrations.clear()
    }
  }, 'AFP entry lifecycle')
}
