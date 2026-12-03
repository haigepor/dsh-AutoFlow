/** Web subagent catalog, navigation, and addressed-session composer owner. */
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type { SubagentAddress } from '@deepseek-ai/dsh-subagent/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ComposerChainProps } from '@deepseek-ai/dsh-client-ui-conversation/client'
import {
  SubagentCatalogAction, SubagentCatalogControl, SubagentCatalogFooter, SubagentCatalogSidebar, SubagentCatalogTitle, SubagentHeaderLineage,
  type SubagentCatalogInjected, type SubagentCatalogActionInjected,
} from './SubagentHeaderLineage.tsx'
import { SubagentsProgress, SubagentsRunningIndicator, SubagentsSection } from './SubagentsSection.tsx'
import { createSubagentsSectionStore } from './subagents-store.ts'
import {
  SubagentReadOnlyComposer, type SubagentReadOnlyMatch,
} from './SubagentReadOnlyComposer.tsx'
import { registerSidebarChat, subagentChatAddress } from './sidebar-chat/index.tsx'
import { SUBAGENT_CATALOG_KIND } from './slots.ts'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {} from '@deepseek-ai/dsh-client-ui-session-panel/client'
import type {} from '@deepseek-ai/dsh-client-ui-session-status/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import { en, ja, es, fr, de, ru, pt, NS, zh, type SubagentKey } from './locales.ts'
export type * from './slots.ts'
export type { SubagentChatResource } from './sidebar-chat/index.tsx'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    /** Subagent catalog and read-only composer copy. */
    'subagent': SubagentKey
  }
}

export type { SubagentCatalogInjected } from './SubagentHeaderLineage.tsx'
export type { SubagentHeaderLineageProps } from './SubagentHeaderLineage.tsx'
export type { SubagentsProgressProps, SubagentsRunningIndicatorProps, SubagentsSectionProps } from './SubagentsSection.tsx'
export type {
  SubagentReadOnlyComposerProps, SubagentReadOnlyMatch,
} from './SubagentReadOnlyComposer.tsx'

/**
 * Required services for subagent presentation and navigation. `uiSession.sessionStatus` provides the
 * `useSessionStatus` hook the lineage header and the Session panel entries render with, so the plugin unloads and
 * reloads with it.
 */
export const inject = ['sessions', 'uiWorkspace', 'slots', 'locale', 'sidebarRight', 'uiSession.sessionStatus']

/** Claim the composer when the child mode does not allow follow-ups. */
function selectReadOnlySubagent(owner: ComposerChainProps): SubagentReadOnlyMatch | null {
  const subagent = owner.session?.subagent
  if (subagent === undefined || subagent === null) return null
  if (subagent.address.mode === 'unknown') return { reason: 'unknown' }
  if (subagent.address.mode === 'one-shot') return { reason: 'one-shot' }
  return null
}

/**
 * Client plugin body: register the breadcrumb switcher, the Session panel
 * subagents section, and the read-only composer.
 * @param ctx - client root context.
 */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en, ja, es, fr, de, ru, pt }), 'ui-subagent: dictionaries')
  const t = ctx.locale.bind(NS)
  const catalogActions = (_parentSessionId: SessionId): SubagentCatalogInjected => ({
    openChild(address: SubagentAddress) {
      ctx.uiWorkspace.openSession(address)
    },
    openChildAside(address: SubagentAddress) {
      ctx.sidebarRight.openResource(subagentChatAddress(address), {
        kind: 'subagentchat',
        preferNewPane: true,
      })
    },
    openCatalogSidebar() {
      ctx.sidebarRight.openTab(SUBAGENT_CATALOG_KIND)
    },
    async prepareCatalog(parentSessionId: SessionId) {
      await ctx.sessions.refreshProjections(parentSessionId)
      const parent = ctx.sessions.list.getSnapshot().projectionsBySession[parentSessionId]
      if (parent?.state !== 'ready') return
      for (const entry of parent.values.subagentCatalog ?? []) {
        if (entry.mode === 'external') continue
        const state = ctx.sessions.list.getSnapshot()
        if (state.byId[entry.id]?.formatStatus === 'migration-required'
          || state.projectionsBySession[entry.id]?.state === 'migration-required'
          || state.projectionsBySession[entry.id]?.state === 'error') continue
        await ctx.sessions.refreshProjections(entry.id)
      }
    },
    refreshProjection(parentSessionId: SessionId) {
      void ctx.sessions.refreshProjections(parentSessionId)
    },
  })
  const footerAvailable = {
    getSnapshot: () => ctx.slots.entries('conversation.session.header.actions.subagent.footer').length > 0,
    subscribe: (listener: () => void) => ctx.slots.subscribe('conversation.session.header.actions.subagent.footer', listener),
  }
  ctx.effect(() => ctx.slots.registerFactory({
    name: 'subagent.catalog.control',
    scope: 'session',
    locale: NS,
    inject: sessionId => ({
      ...catalogActions(sessionId), hooks: { footerAvailable },
      openSidebarChild(address: SubagentAddress, readOnly: boolean) {
        ctx.sidebarRight.openResource(subagentChatAddress(address), { kind: 'subagentchat', params: { readOnly } })
      },
      openSidebarCatalog(readOnly: boolean) {
        ctx.sidebarRight.openTab(SUBAGENT_CATALOG_KIND, { params: { childReadOnly: readOnly } })
      },
    }),
  }, SubagentCatalogControl), 'ui-subagent: hosted catalog control')
  ctx.effect(() => ctx.slots.registerFactory({
    name: 'subagent.catalog.footer',
    scope: 'session',
    children: { 'conversation.session.header.actions.subagent.footer': { kind: 'list', scope: 'session' } },
  }, SubagentCatalogFooter), 'ui-subagent: shared catalog footer')
  ctx.inject(['resources', 'sidebarRightTabs'], (scope) => {
    const t = ctx.locale.bind(NS)
    const id = `${SUBAGENT_CATALOG_KIND}/builtin`
    registerSidebarChat(scope, t)
    scope.effect(() => scope.sidebarRightTabs.register({
      id,
      kind: SUBAGENT_CATALOG_KIND,
      priority: 'builtin',
      title: () => t('section.title'),
      keepMounted: true,
    }), 'ui-subagent: sidebar catalog type')
    scope.effect(() => scope.slots.inject('sidebar.right.pane.tab', () => scope.slots.register({
      name: 'sidebar.right.pane.tab',
      key: id,
      locale: NS,
      inject: sessionId => ({ prepareCatalog: catalogActions(sessionId).prepareCatalog }),
    }, SubagentCatalogSidebar)), 'ui-subagent: sidebar catalog body')
    scope.effect(() => scope.slots.inject('sidebar.right.pane.tab.title', () => scope.slots.register({
      name: 'sidebar.right.pane.tab.title',
      key: id,
      locale: NS,
    }, SubagentCatalogTitle)), 'ui-subagent: sidebar catalog title')
  })
  ctx.slots.inject(
    'conversation.session.header.lineage',
    () => ctx.slots.register({
      name: 'conversation.session.header.lineage',
      locale: NS,
      inject: catalogActions,
    }, SubagentHeaderLineage),
  )
  ctx.slots.inject(
    'conversation.session.header.actions',
    () => ctx.slots.register({
      name: 'conversation.session.header.actions',
      id: 'subagent-catalog',
      // Between the preset label (-10) and background tasks (20).
      order: 10,
      locale: NS,
      inject: (sessionId): SubagentCatalogActionInjected => ({
        ...catalogActions(sessionId), hooks: { footerAvailable },
      }),
    }, SubagentCatalogAction),
  )
  ctx.slots.inject('conversation.session.panel.section', function* () {
    yield ctx.slots.register({
      name: 'conversation.session.panel.section',
      id: 'subagents',
      // After change requests (100), before shared tasks (250).
      order: 200,
      label: () => t('section.title'),
      locale: NS,
      store: createSubagentsSectionStore(),
      inject: catalogActions,
    }, SubagentsSection)
    yield ctx.slots.register({
      name: 'conversation.session.panel.section.actions',
      key: 'subagents',
      locale: NS,
    }, SubagentsProgress)
  })
  ctx.slots.inject('conversation.session.panel.indicator', () => ctx.slots.register({
    name: 'conversation.session.panel.indicator',
    id: 'subagents.running',
    // Below an attention mark, which paints above running dots.
    order: 10,
    locale: NS,
  }, SubagentsRunningIndicator))
  ctx.slots.inject(
    'conversation.composer',
    () => ctx.slots.register({
      name: 'conversation.composer',
      priority: -10,
      locale: NS,
      select: selectReadOnlySubagent,
    }, SubagentReadOnlyComposer),
  )
}
