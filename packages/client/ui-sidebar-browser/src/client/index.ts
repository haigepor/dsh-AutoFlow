/** Register the HTTP(S) Browser tab type in the right Sidebar. */
import { createSnapshotStore, type SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { ShortcutCommandId } from '@deepseek-ai/dsh-client-shortcuts/client'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type {} from '@deepseek-ai/dsh-api-workspace-controller/client'
import { BrowserBody, type BrowserBodyProps } from './view/BrowserBody.tsx'
import { BrowserTitle } from './view/BrowserTitle.tsx'
import type { TabId } from '@deepseek-ai/dsh-client-ui-dockkit/client'
import type { QuoteSummary } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { createBrowserControllers } from './browser/BrowserController.ts'
import type { BrowserAnnotationInserter, BrowserInjected, BrowserTitleInjected } from './browser/BrowserController.ts'
import { createIframePage } from './pages.ts'
import { createElectronPage } from './electron/pages.ts'
import type { DesktopBrowserAgentActionKind, DesktopBrowserBridge, DesktopBrowserLeaseId } from '../types.ts'
import { browserWorkspace } from './electron/workspace.ts'
import type { BrowserPageFactory } from './browser/BrowserPage.ts'
import { BROWSER_ID, browserDefinition } from './definition.tsx'
import { en, ja, es, fr, de, ru, pt, zh } from './locales.ts'
import { createBrowserStore } from './browser/store.ts'

export type { BrowserBodyProps } from './view/BrowserBody.tsx'
export type {
  BrowserAnnotateHandlers,
  BrowserAnnotationAttributes,
  BrowserAnnotationRect,
  BrowserAnnotationUnavailableReason,
  BrowserAnnotator,
  BrowserElementAnnotation,
  FormattedElementAnnotation,
} from './browser/annotate.ts'
export type { BrowserAnnotationInserter, BrowserControllerState, BrowserInjected, BrowserMountRequest, BrowserTitleInjected } from './browser/BrowserController.ts'
export type { BrowserFrame, BrowserFrameState, BrowserLoadError, BrowserSandboxControl } from './browser/BrowserFrame.ts'
export type { BrowserPage, BrowserPageFactory, BrowserPageOptions } from './browser/BrowserPage.ts'
export type { BrowserPresentation } from './view/BrowserPresentation.ts'
export type { BrowserFailure, BrowserHistoryEntry, BrowserNavigationStatus, BrowserTabState } from './browser/BrowserPersistence.ts'
export type { SidebarBrowserKey } from './locales.ts'
export type { BrowserState } from './browser/store.ts'
export type { BrowserAddressFailure, BrowserAddressResult, BrowserTarget } from './browser/url.ts'

declare module '@deepseek-ai/dsh-client-ui-sidebar-right/client' {
  interface SidebarRightTabParamsMap {
    /** Optional initial Browser URL. */
    browser: { readonly url?: string }
  }
}

/** Required Browser services. */
export const inject = ['slots', 'locale', 'sidebarRight', 'sidebarRightTabs']

/** Register the Browser type, localized guide entry, body, and title. */
export function apply(ctx: Context): void {
  const namespace = 'sidebarBrowser'
  const t = ctx.locale.bind(namespace)
  ctx.inject(['shortcuts'], (ctx) => {
    ctx.effect(() => ctx.shortcuts.register({
      id: 'browser.new' as ShortcutCommandId, label: () => t('guide.title'), aliases: ['browser', 'new browser tab'],
      defaults: {
        'desktop:macos': { code: 'KeyT', modifiers: ['primary'] },
        'desktop:windows': { code: 'KeyT', modifiers: ['primary'] },
        'desktop:linux': { code: 'KeyT', modifiers: ['primary'] },
        'web:macos': { code: 'KeyT', modifiers: ['primary', 'alt'] },
        'web:windows': { code: 'KeyT', modifiers: ['primary', 'alt'] },
      },
      // Each tab plugin owns its command's availability, localized refusal, and tab kind.
      /* jscpd:ignore-start */
      regions: ['page', 'editable', 'terminal'], modals: [],
      resolve: ({ target: element }) => {
        const target = ctx.sidebarRight.commandTarget(element)
        if (target === undefined) return { status: 'blocked', reason: t('shortcut.noSession') }
        return { status: 'handled', run: () => { ctx.sidebarRight.openTabFromTarget('browser', target) } }
      },
      /* jscpd:ignore-end */
    }), 'ui-sidebar-browser: shortcut')
  })
  const store = createBrowserStore()
  const openTabs = ctx.sidebarRight.openTabs
  const carrier = (globalThis as typeof globalThis & {
    dshDesktop?: { readonly protocolVersion: number; readonly browser?: DesktopBrowserBridge }
  }).dshDesktop
  const desktop = carrier?.protocolVersion === 1 ? carrier.browser : undefined
  ctx.effect(() => ctx.locale.register(namespace, { zh, en, ja, es, fr, de, ru, pt }), 'ui-sidebar-browser.copy')
  ctx.effect(() => ctx.sidebarRightTabs.register({ ...browserDefinition(t), keepMounted: desktop !== undefined }), 'ui-sidebar-browser.type')
  const insertAnnotationFor = (sessionId: BrowserBodyProps['sessionId']): BrowserAnnotationInserter =>
    (text: string, summary: QuoteSummary): boolean => {
      const sessions = ctx.get('sessions') as { scope?(id: string): Context | undefined } | undefined
      const conversation = ctx.get('conversation') as {
        readonly input?: { for?(actx: Context): { insertQuote?(quote: string, meta?: QuoteSummary): boolean; focus?(): void } }
      } | undefined
      const actx = sessions?.scope?.(sessionId)
      if (actx === undefined || conversation?.input?.for === undefined) return false
      const input = conversation.input.for(actx)
      const inserted = input.insertQuote?.(text, summary) ?? false
      if (inserted) input.focus?.()
      return inserted
    }
  const stopAgentFor = (sessionId: BrowserBodyProps['sessionId']): (() => void) => () => {
    const sessions = ctx.get('sessions') as {
      binding?(id: string): { readonly session?: { cancel?(): Promise<unknown> } } | undefined
    } | undefined
    void sessions?.binding?.(sessionId)?.session?.cancel?.()?.catch((_error: unknown) => {
      // Cancellation rejection is surfaced by the session controller.
    })
  }
  const controllers = new Map<BrowserBodyProps['sessionId'], BrowserInjected>()
  const activityByTab = new Map<TabId, SnapshotStore<DesktopBrowserAgentActionKind | undefined>>()
  const activityStoreFor = (tabId: TabId): SnapshotStore<DesktopBrowserAgentActionKind | undefined> => {
    let entry = activityByTab.get(tabId)
    if (entry === undefined) {
      entry = createSnapshotStore<DesktopBrowserAgentActionKind | undefined>(undefined)
      activityByTab.set(tabId, entry)
    }
    return entry
  }
  const setTabActivity = (tabId: TabId, kind: DesktopBrowserAgentActionKind | undefined): void => {
    const entry = activityStoreFor(tabId)
    if (entry.getSnapshot() !== kind) entry.set(kind)
  }
  const leaseToTab = new Map<DesktopBrowserLeaseId, TabId>()
  const tabToLease = new Map<TabId, DesktopBrowserLeaseId>()
  const bindLease = (tabId: TabId | undefined, lease: DesktopBrowserLeaseId | undefined): void => {
    if (tabId === undefined) return
    const previous = tabToLease.get(tabId)
    if (previous !== undefined && previous !== lease && leaseToTab.get(previous) === tabId) {
      leaseToTab.delete(previous)
    }
    if (lease === undefined) {
      tabToLease.delete(tabId)
    } else {
      tabToLease.set(tabId, lease)
      leaseToTab.set(lease, tabId)
    }
  }
  const installFrames = (scope: Context, factory: (sessionId: BrowserBodyProps['sessionId']) => BrowserPageFactory): void => {
    scope.effect(() => async () => {
      const pending = [...controllers.values()].map(controller => controller.dispose())
      controllers.clear()
      activityByTab.clear()
      leaseToTab.clear()
      tabToLease.clear()
      await Promise.all(pending)
    }, 'ui-sidebar-browser.frames')
    scope.effect(() => scope.slots.inject('sidebar.right.pane.tab', () => scope.slots.register({
      name: 'sidebar.right.pane.tab', key: BROWSER_ID, locale: namespace, store,
      inject: (sessionId, actions) => {
        const existing = controllers.get(sessionId)
        if (existing !== undefined) {
          existing.rebind(actions)
          return existing
        }
        const controller = createBrowserControllers(actions, factory(sessionId), tabId =>
          openTabs.getSnapshot().some(tab => tab.sessionId === sessionId && tab.tabId === tabId),
        insertAnnotationFor(sessionId), stopAgentFor(sessionId), setTabActivity)
        controllers.set(sessionId, controller)
        return controller
      },
    }, BrowserBody)), 'ui-sidebar-browser.body')
  }
  if (desktop === undefined) installFrames(ctx, () => createIframePage)
  else ctx.inject(['workspaces'], (scope) => {
    installFrames(scope, sessionId => options => createElectronPage(options, desktop,
      signal => browserWorkspace(scope.workspaces.list, sessionId, signal), sessionId,
      (lease) => { bindLease(options.tabId, lease) }))
    const onAgentOpen = desktop.onAgentOpen?.bind(desktop)
    if (onAgentOpen !== undefined) {
      scope.effect(() => onAgentOpen((request) => {
        const mounted = scope.sidebarRight.mounted.getSnapshot()
        const targetSession = (request.sessionId as BrowserBodyProps['sessionId'] | undefined) ?? mounted
        if (targetSession === undefined) return
        const hasBrowserFor = (id: BrowserBodyProps['sessionId']): boolean =>
          scope.sidebarRight.openTabs.getSnapshot().some(tab => tab.sessionId === id && tab.kind === BROWSER_ID)
        scope.sidebarRight.openTabIn(targetSession, 'browser', { params: { url: request.url } })
        if (!hasBrowserFor(targetSession) && mounted !== undefined && mounted !== targetSession) {
          scope.sidebarRight.openTabIn(mounted, 'browser', { params: { url: request.url } })
        }
      }), 'ui-sidebar-browser.agent-open')
    }
    const onAgentFocus = desktop.onAgentFocus?.bind(desktop)
    if (onAgentFocus !== undefined) {
      scope.effect(() => onAgentFocus((request) => {
        const tabId = leaseToTab.get(request.lease)
        if (tabId !== undefined) {
          scope.sidebarRight.focus(tabId, { reveal: true })
        }
      }), 'ui-sidebar-browser.agent-focus')
    }
  })
  ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab.title', () => ctx.slots.register({
    name: 'sidebar.right.pane.tab.title', key: BROWSER_ID, locale: namespace, store,
    inject: (): BrowserTitleInjected => ({
      keyedHooks: {
        agentActivity: key => activityStoreFor(key as TabId),
      },
    }),
  }, BrowserTitle)), 'ui-sidebar-browser.title')
}
