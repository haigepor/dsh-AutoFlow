// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { render } from '@testing-library/react'
import type { PaneId, TabId } from '@deepseek-ai/dsh-client-ui-dockkit/client'
import { BrowserNavigation } from '../src/client/browser/BrowserNavigation.ts'
import type { BrowserTitleProps } from '../src/client/view/BrowserTitle.tsx'
import { BrowserTitle } from '../src/client/view/BrowserTitle.tsx'
import { zh } from '../src/client/locales.ts'

const TAB = 'tab' as TabId
const messages: Readonly<Record<string, string>> = zh

function props(entry = false, agentKind?: 'thinking' | 'takeover'): BrowserTitleProps {
  const state = entry
    ? {
      ...BrowserNavigation.empty(),
      entries: [{ kind: 'https' as const, url: 'https://example.test/', title: 'Loaded page' }],
      index: 0,
    }
    : BrowserNavigation.empty()
  const value: Pick<BrowserTitleProps, 'useTabInfo' | 'useStore' | 't' | 'useAgentActivity'> = {
    useTabInfo: () => ({
      sidebar: { expanded: true, fullscreen: false },
      panel: { id: 'pane' as PaneId, isFloating: false },
      tab: { id: TAB, title: 'Browser' } as ReturnType<BrowserTitleProps['useTabInfo']>['tab'],
    }),
    useStore: selector => selector({ byTab: { [TAB]: state } }),
    t: key => messages[key] ?? key,
    ...agentKind === undefined ? {} : {
      useAgentActivity: () => agentKind,
    },
  }
  return value as BrowserTitleProps
}

describe('BrowserTitle', () => {
  it('uses the current page title, falls back to the tab title, and swaps the icon to an Agent cursor arrow when active', () => {
    const view = render(<BrowserTitle {...props(true)} />)
    expect(view.getByText('Loaded page')).toBeDefined()
    expect(view.container.querySelector('[data-agent-tab-active]')).toBeNull()
    view.rerender(<BrowserTitle {...props(true, 'thinking')} />)
    const activeBadge = view.container.querySelector('[data-agent-tab-active="thinking"]')
    expect(activeBadge).not.toBeNull()
    expect(activeBadge?.querySelector('svg')).not.toBeNull()
    view.rerender(<BrowserTitle {...props(true, 'takeover')} />)
    expect(view.container.querySelector('[data-agent-tab-active="takeover"]')).not.toBeNull()
    view.rerender(<BrowserTitle {...props()} />)
    expect(view.getByText('Browser')).toBeDefined()
  })
})
