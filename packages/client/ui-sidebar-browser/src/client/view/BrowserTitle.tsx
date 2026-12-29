/** Live Browser tab title showing an Agent cursor arrow icon while the tab is driven by the Agent. */
import type { ReactNode } from 'react'
import { IconGlobeOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale, PropsRuntime, PropsStore } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { BrowserTitleInjected } from '../browser/BrowserController.ts'
import { currentBrowserTarget } from '../browser/BrowserPersistence.ts'
import type { BrowserStore } from '../browser/store.ts'
import css from './Browser.module.css'

/** Browser title props assembled by the Sidebar title seat. */
export type BrowserTitleProps = PropsRuntime<'sidebar.right.pane.tab.title'>
  & PropsStore<BrowserStore>
  & PropsLocale<'sidebarBrowser'>
  & Partial<InjectFace<BrowserTitleInjected>>

function AgentTabCursorIcon({ paused, label }: { readonly paused: boolean; readonly label: string }): ReactNode {
  return (
    <span
      className={[css.titleAgentCursor, paused ? css.titleAgentCursorPaused : ''].join(' ')}
      title={label}
      aria-label={label}
      role="img"
    >
      <svg className={css.titleAgentCursorGlyph} viewBox="0 0 18 18" aria-hidden="true">
        <path
          fill="currentColor"
          stroke="rgba(12, 16, 24, 0.72)"
          strokeWidth="1.25"
          paintOrder="stroke"
          d="M2.6 2.2Q1.7 1.3 3.9 2.1L14.5 6.3Q16.6 7.1 14.5 8.1L11.2 9.5Q9.8 10.1 9.2 11.5L7.8 14.8Q6.8 16.9 6.0 14.8Z"
        />
      </svg>
    </span>
  )
}

/** Browser icon (swapped to a live Agent cursor arrow while operating) and current page title. */
export function BrowserTitle({ useTabInfo, useStore, useAgentActivity, t }: BrowserTitleProps): ReactNode {
  const { tab } = useTabInfo()
  const entry = useStore(state => currentBrowserTarget(state.byTab[tab.id]))
  const agentKind = useAgentActivity?.(tab.id)
  const active = agentKind !== undefined && agentKind !== 'idle'
  const paused = agentKind === 'paused' || agentKind === 'takeover'
  return (
    <>
      {active ? (
        <span data-agent-tab-active={agentKind} className={css.titleAgentBadge}>
          <AgentTabCursorIcon paused={paused} label={t('agent.runningBadge')} />
        </span>
      ) : (
        <IconGlobeOutlineRegular className={css.titleIcon} />
      )}
      {entry?.title ?? tab.title}
    </>
  )
}
