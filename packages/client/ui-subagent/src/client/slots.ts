/** Catalog navigation and the shared footer contribution. */

/** Right-sidebar page kind scoped to the parent Session. */
export const SUBAGENT_CATALOG_KIND = 'subagentcatalog'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface SlotMap {
    /** Content below the root Session's subagent tree. */
    'conversation.session.header.actions.subagent.footer': {
      kind: 'list'
      scope: 'session'
    }
  }

  interface SlotFactoryMap {
    /** Native subagent count and navigation for a Session hosted in the official right Sidebar. */
    'subagent.catalog.control': {
      scope: 'session'
      locale: 'subagent'
      props: { childReadOnly?: boolean }
      inject: import('./SubagentHeaderLineage.tsx').SubagentCatalogControlInjected
    }
    /** Renders the same footer contributions in the preview and sidebar list. */
    'subagent.catalog.footer': {
      scope: 'session'
      children: {
        'conversation.session.header.actions.subagent.footer': { kind: 'list'; scope: 'session' }
      }
    }
  }
}

declare module '@deepseek-ai/dsh-client-ui-sidebar-right/client' {
  interface SidebarRightTabParamsMap {
    /** Presentation passed from a hosted catalog to its child Conversations. */
    subagentcatalog: { childReadOnly?: boolean }
  }
}
