// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { contextMenuHook, responsiveHooks, themeHooks } from '@deepseek-ai/dsh-client-test-runtime'
import type { GlobalStandardProps } from '@deepseek-ai/dsh-client-ui-slots/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { allowAllAccess, bindSnapshotSelector, RemoteError } from '@deepseek-ai/dsh-client-test-runtime'
import type { GeneralSectionComponentProps } from '../src/client/GeneralSection.tsx'
import { GeneralSection } from '../src/client/GeneralSection.tsx'
import {
  GeneralGroup, DisplayGroup, InteractionGroup, NotificationsGroup, DataGroup, UpdatesGroup,
} from '../src/client/GeneralGroup.tsx'
import { CloseLabel, HeaderContent, TriggerContent } from '../src/client/chrome.tsx'
import type { TriggerContentProps } from '../src/client/chrome.tsx'
import { SettingsDocumentAction } from '../src/client/SettingsDocumentAction.tsx'
import { DesktopChannelRow, DesktopChannelToast } from '../src/client/DesktopChannelRow.tsx'
import { DesktopChannelSource } from '../src/client/desktop-channel-source.ts'
import type { DesktopChannelChangeResult, DesktopChannelState } from '../src/types.ts'
import { DeveloperToolsRow } from '../src/client/DeveloperToolsRow.tsx'
import { CommentaryRow } from '../src/client/CommentaryRow.tsx'
import { CommentaryDetailRow, TitleLanguageRow } from '../src/client/CommentaryDetailRow.tsx'
import { TaskPreferences } from '../src/client/TaskNotifications.tsx'
import { restore as restoreTaskInbox } from '../src/client/task-inbox.ts'
import { zh as taskZh } from '../src/client/task-copy.ts'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { SettingsDescribeMirror } from '@deepseek-ai/dsh-client-ui-settings/src/client/settings-mirror.ts'
import { SettingsDocumentStore } from '../src/client/settings-document-store.ts'

// Every fixture carries the resource hook the resources plugin merges into GlobalStandardProps.
const useResource = (() => ({ status: 'none' as const, value: undefined, failure: undefined, reload: () => {} })) as GlobalStandardProps['useResource']
const usePanelInfo: GlobalStandardProps['usePanelInfo'] = selector => selector({ activePanelId: null })

/** Store over a real mirror derived from the same scripted context. */
function derivedDocumentStore(remote: object) {
  const ctx = { remote } as never
  return new SettingsDocumentStore(ctx, new SettingsDescribeMirror(ctx))
}
import { en, zh } from '../src/client/locales.ts'
import { CurrentVersionRow } from '../src/client/CurrentVersionRow.tsx'
import { DesktopUpdateBadge } from '../src/client/DesktopUpdateIndicator.tsx'
import { HostReleasePrompt, type HostReleasePromptProps } from '../src/client/HostReleasePrompt.tsx'
import type { DesktopUpdateView } from '../src/types.ts'

afterEach(() => { cleanup(); vi.unstubAllEnvs() })

// The seat's key domain is settings ∪ common; the stub answers from the
// package dictionary and falls back to the key like the real chain.
const t: TriggerContentProps['t'] = key => (en as Record<string, string>)[key] ?? key

// Global standard kit stubs: none of these components consume the hooks.
const unusedHook = (() => { throw new Error('unused by settings-general components') }) as never
type AttentionSnapshot = Parameters<Parameters<TriggerContentProps['useSessionStatus']>[0]>[0]
const noAttention: AttentionSnapshot = new Map()
const useSessionStatus: TriggerContentProps['useSessionStatus'] = selector => selector(noAttention)
const kit = {
  useSessions: unusedHook, useSessionStatus,
  usePanelInfo, useSessionRetainInfo: () => undefined, useResource, useWorkspaces: unusedHook,
  ...allowAllAccess,
  useContextMenu: contextMenuHook(),
  ...responsiveHooks(), ...themeHooks(),
}

describe('Desktop collapsed update badge', () => {
  it('shows update and retry status and yields to connection feedback', () => {
    let state: DesktopUpdateView = { failed: false, opening: false }
    let connection: 'connected' | 'connecting' | 'disconnected' = 'connected'
    const props = { ...kit, t,
      useDesktopUpdate: (select => select(state)) as Parameters<typeof DesktopUpdateBadge>[0]['useDesktopUpdate'],
      useConnectionState: (select => select(connection)) as Parameters<typeof DesktopUpdateBadge>[0]['useConnectionState'],
    }
    const view = render(<DesktopUpdateBadge {...props} />)
    expect(screen.queryByRole('img')).toBeNull()
    state = { ...state, presentation: { phase: 'available', version: '1.0.1' } }
    view.rerender(<DesktopUpdateBadge {...props} />)
    expect(screen.getByRole('img', { name: 'Update' })).toBeTruthy()
    expect(screen.queryByRole('button')).toBeNull()
    state = { ...state, failed: true }
    view.rerender(<DesktopUpdateBadge {...props} />)
    expect(screen.getByRole('img', { name: en['desktop.update.retry'] })).toBeTruthy()
    state = { failed: true, opening: false }
    view.rerender(<DesktopUpdateBadge {...props} />)
    expect(screen.getByRole('img', { name: en['desktop.update.retry'] })).toBeTruthy()
    state = { failed: false, opening: false, presentation: { phase: 'error', failure: 'install' } }
    view.rerender(<DesktopUpdateBadge {...props} />)
    expect(screen.getByRole('img', { name: en['desktop.update.retry'] })).toBeTruthy()
    state = { failed: false, opening: false, presentation: { phase: 'idle', configurationError: 'format' } }
    view.rerender(<DesktopUpdateBadge {...props} />)
    expect(screen.getByRole('img', { name: en['desktop.channel.unavailable'] })).toBeTruthy()
    state = { ...state, presentation: { phase: 'idle' } }
    view.rerender(<DesktopUpdateBadge {...props} />)
    expect(screen.queryByRole('img')).toBeNull()
    for (const value of ['connecting', 'disconnected'] as const) {
      connection = value
      view.rerender(<DesktopUpdateBadge {...props} />)
      expect(screen.queryByRole('img')).toBeNull()
    }
  })
})

it('toggles developer tools using the accepted setting and disables duplicate writes', async () => {
  const state = createSnapshotStore(false)
  let finish!: () => void
  const setEnabled = vi.fn((enabled: boolean) => new Promise<void>((resolve) => {
    finish = () => { state.set(enabled); resolve() }
  }))
  render(<DeveloperToolsRow {...kit} t={t} useDeveloperTools={bindSnapshotSelector(state)} setEnabled={setEnabled} />)
  const toggle = screen.getByRole('switch', { name: 'Show coding view' })
  expect(toggle.getAttribute('aria-checked')).toBe('false')
  fireEvent.click(toggle)
  expect(setEnabled).toHaveBeenCalledWith(true)
  expect(toggle.hasAttribute('disabled')).toBe(true)
  finish()
  await waitFor(() => { expect(toggle.getAttribute('aria-checked')).toBe('true') })
  expect(toggle.hasAttribute('disabled')).toBe(false)
})

describe('commentary guidance switch', () => {
  it('persists the switch and reports a refused write', async () => {
    const state = createSnapshotStore(true)
    let reject!: () => void
    const setEnabled = vi.fn(() => new Promise<void>((_resolve, fail) => {
      reject = () => { fail(new Error('refused')) }
    }))
    render(<CommentaryRow {...kit} t={t} useCommentary={bindSnapshotSelector(state)} setEnabled={setEnabled} />)
    const toggle = screen.getByRole('switch', { name: 'Say what comes next' })
    expect(toggle.getAttribute('aria-checked')).toBe('true')
    fireEvent.click(toggle)
    expect(setEnabled).toHaveBeenCalledWith(false)
    expect(toggle.hasAttribute('disabled')).toBe(true)
    await act(async () => { reject() })
    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toBe('Could not save. Please try again.')
    })
    expect(toggle.hasAttribute('disabled')).toBe(false)
  })
})

it('selects a step title language independently of the UI locale', async () => {
  const language = createSnapshotStore('en')
  const locales = [{ id: 'zh', label: '中文' }, { id: 'en', label: 'English' }, { id: 'custom', label: 'Custom' }]
  const setTitleLanguage = vi.fn(async (value: string) => { language.set(value) })
  render(<TitleLanguageRow {...kit} t={t} useTitleLanguage={bindSnapshotSelector(language)}
    useTitleLocales={selector => selector({ active: 'zh', revision: 1, locales })} setTitleLanguage={setTitleLanguage} />)
  const button = screen.getByRole('button', { name: 'Step title language' })
  expect(button.textContent).toContain('English')
  fireEvent.click(button)
  expect(screen.queryByText('Custom')).toBeNull()
  fireEvent.click(screen.getByText('中文'))
  await waitFor(() => { expect(button.textContent).toContain('中文') })
  expect(setTitleLanguage).toHaveBeenCalledWith('zh')
})

describe('commentary detail selector', () => {
  it('offers the three tiers and persists the chosen one', async () => {
    const state = createSnapshotStore<'concise' | 'standard' | 'detailed'>('standard')
    const setDetail = vi.fn((detail: 'concise' | 'standard' | 'detailed') => {
      state.set(detail)
      return Promise.resolve()
    })
    render(<CommentaryDetailRow {...kit} t={t} useCommentaryDetail={bindSnapshotSelector(state)} setDetail={setDetail} />)
    const trigger = screen.getByRole('button', { name: 'Opening note detail' })
    expect(trigger.textContent).toContain('Standard')

    fireEvent.click(trigger)
    fireEvent.click(screen.getByText('Detailed'))

    await waitFor(() => { expect(setDetail).toHaveBeenCalledWith('detailed') })
    await waitFor(() => { expect(trigger.textContent).toContain('Detailed') })
  })

  it('reports a refused write', async () => {
    const state = createSnapshotStore<'concise' | 'standard' | 'detailed'>('standard')
    const setDetail = vi.fn(() => Promise.reject(new Error('refused')))
    render(<CommentaryDetailRow {...kit} t={t} useCommentaryDetail={bindSnapshotSelector(state)} setDetail={setDetail} />)
    fireEvent.click(screen.getByRole('button', { name: 'Opening note detail' }))
    fireEvent.click(screen.getByText('Concise'))

    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toBe('Could not save. Please try again.')
    })
  })
})

describe('chrome content', () => {
  it('TriggerContent renders the icon with the label in the wide column', () => {
    const { container } = render(<TriggerContent {...kit} wide t={t} />)
    expect(container.querySelector('svg')).toBeTruthy()
    expect(screen.getByText('Settings')).toBeTruthy()
  })

  it('TriggerContent drops the label in the rail state', () => {
    const { container } = render(<TriggerContent {...kit} wide={false} t={t} />)
    expect(container.querySelector('svg')).toBeTruthy()
    expect(screen.queryByText('Settings')).toBeNull()
  })

  it('HeaderContent and CloseLabel render their translated text', () => {
    render(<HeaderContent {...kit} t={t} />)
    render(<CloseLabel {...kit} t={t} />)
    expect(screen.getByText('Settings')).toBeTruthy()
    expect(screen.getByText('Back')).toBeTruthy()
  })
})

describe('General group bodies', () => {
  it.each([
    [GeneralGroup, 'settings.general.item'],
    [DisplayGroup, 'settings.general.group.display.item'],
    [InteractionGroup, 'settings.general.group.interaction.item'],
    [NotificationsGroup, 'settings.general.group.notifications.item'],
    [DataGroup, 'settings.general.group.data.item'],
    [UpdatesGroup, 'settings.general.group.updates.item'],
  ] as const)('renders the declared child slot for %s', (Group, slotName) => {
    const renderSlot = vi.fn(() => 'Preference content')
    const view = render(<Group {...kit} renderSlot={renderSlot} />)
    expect(view.container.textContent).toBe('Preference content')
    expect(renderSlot).toHaveBeenCalledExactlyOnceWith(slotName, {})
  })
})

describe('GeneralSection', () => {
  function mount(groups: readonly { id: string; label: string }[]) {
    const source = createSnapshotStore(groups)
    const renderSlot = vi.fn(
      ((key: string, _owner: object, options?: { only?: string }) => <div data-testid={`slot-${key}-${options?.only}`} />) as GeneralSectionComponentProps['renderSlot'],
    )
    const props: GeneralSectionComponentProps = {
      ...kit, t, renderSlot, close: vi.fn(), useGroups: bindSnapshotSelector(source),
    }
    const view = render(<GeneralSection {...props} />)
    return { view, renderSlot, source }
  }

  it('renders supplied group labels and each group slot in ledger order', () => {
    const { renderSlot } = mount([
      { id: 'custom', label: 'Custom preferences' },
      { id: 'display', label: 'Chat experience' },
    ])
    expect(screen.getAllByRole('heading', { level: 2 }).map(heading => heading.textContent))
      .toEqual(['Custom preferences', 'Chat experience'])
    expect(renderSlot).toHaveBeenNthCalledWith(1, 'settings.general.group', {}, { only: 'custom' })
    expect(renderSlot).toHaveBeenNthCalledWith(2, 'settings.general.group', {}, { only: 'display' })
    expect(screen.getByTestId('slot-settings.general.group-custom')).toBeTruthy()
  })

  it('follows group additions, localized labels, and removal through its injected source', () => {
    const { source } = mount([{ id: 'custom', label: 'Custom preferences' }])
    act(() => {
      source.set([
        { id: 'display', label: '会话偏好' },
        { id: 'custom', label: '扩展偏好' },
      ])
    })
    expect(screen.getAllByRole('heading', { level: 2 }).map(heading => heading.textContent))
      .toEqual(['会话偏好', '扩展偏好'])
    act(() => { source.set([{ id: 'display', label: '会话偏好' }]) })
    expect(screen.queryByText('扩展偏好')).toBeNull()
    expect(screen.getByTestId('slot-settings.general.group-display')).toBeTruthy()
  })

  it('keeps a group accessible when its registered id contains whitespace', () => {
    const { renderSlot } = mount([{ id: 'plugin preferences', label: 'Plugin preferences' }])
    expect(screen.getByRole('region', { name: 'Plugin preferences' })).toBeTruthy()
    expect(renderSlot).toHaveBeenCalledWith('settings.general.group', {}, { only: 'plugin preferences' })
  })

  it('renders the page title without group headings when the ledger is empty', () => {
    const { renderSlot } = mount([])
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('General')
    expect(screen.queryByRole('heading', { level: 2 })).toBeNull()
    expect(renderSlot).not.toHaveBeenCalled()
  })

  it('declares registration dividers without styling internal roots', () => {
    const css = readFileSync(
      resolve(import.meta.dirname, '../src/client/GeneralSection.module.css'), 'utf8',
    )
    expect(css).toContain('~ [data-slot-item]:not(:empty)::before,')
    expect(css).toContain('~ [data-slot-error]::before')
    expect(css).toContain('border-top: 0.5px solid var(--dsh-settings-hairline, var(--dsw-alias-border-l2))')
    expect(css).not.toContain(':has(~')
    expect(css).not.toContain(".section > [data-slot='settings.general.item']")
    expect(css).not.toContain(':global(')
  })
})

describe('SettingsDocumentAction', () => {
  it('appears only for a file-backed provider and requests its Host-owned document', async () => {
    const openDocument = vi.fn(() => Promise.resolve({
      ok: true as const, value: { opened: true as const },
    }))
    const controller = derivedDocumentStore({
      settings: {
        describe: vi.fn(() => Promise.resolve({
          ok: true as const,
          value: { writable: true, hasDocument: true, namespaces: [] },
        })),
        openSettingsDocument: openDocument,
      },
    })
    render(<SettingsDocumentAction
      {...kit}
      t={t}
      controller={controller}
      useSnapshot={bindSnapshotSelector(controller.store)}
    />)
    const action = await screen.findByRole('button', { name: 'Open configuration file' })
    fireEvent.click(action)
    await waitFor(() => { expect(openDocument).toHaveBeenCalledWith() })
  })

  it('stays absent without a document and follows a mirror refresh to available', async () => {
    const describe = vi.fn()
      .mockResolvedValueOnce({ ok: true as const, value: { writable: true, hasDocument: false, namespaces: [] } })
      .mockResolvedValueOnce({ ok: true as const, value: { writable: true, hasDocument: true, namespaces: [] } })
    const ctx = { remote: { settings: { describe, openSettingsDocument: vi.fn() } } } as never
    const mirror = new SettingsDescribeMirror(ctx)
    const controller = new SettingsDocumentStore(ctx, mirror)
    const first = render(<SettingsDocumentAction
      {...kit}
      t={t}
      controller={controller}
      useSnapshot={bindSnapshotSelector(controller.store)}
    />)
    await waitFor(() => { expect(controller.store.getSnapshot().status).toBe('unavailable') })
    expect(screen.queryByRole('button', { name: 'Open configuration file' })).toBeNull()
    first.unmount()
    render(<SettingsDocumentAction
      {...kit}
      t={t}
      controller={controller}
      useSnapshot={bindSnapshotSelector(controller.store)}
    />)
    // A remount alone re-reads nothing; availability moves with the mirror's
    // own refresh (a document commit or reconnect in production).
    await waitFor(() => { expect(controller.store.getSnapshot().status).toBe('unavailable') })
    expect(describe).toHaveBeenCalledTimes(1)
    await mirror.load()
    expect(await screen.findByRole('button', { name: 'Open configuration file' })).toBeTruthy()
    expect(describe).toHaveBeenCalledTimes(2)
  })

  it('keeps the action available and reports a native-open failure', async () => {
    const controller = derivedDocumentStore({
      settings: {
        describe: vi.fn(() => Promise.resolve({
          ok: true as const,
          value: { writable: true, hasDocument: true, namespaces: [] },
        })),
        openSettingsDocument: vi.fn(() => Promise.resolve({
          ok: false as const,
          error: new RemoteError('gateway/internal', 'xdg-open missing', {}),
        })),
      },
    })
    render(<SettingsDocumentAction
      {...kit}
      t={t}
      controller={controller}
      useSnapshot={bindSnapshotSelector(controller.store)}
    />)
    fireEvent.click(await screen.findByRole('button', { name: 'Open configuration file' }))
    expect((await screen.findByRole('alert')).textContent).toBe('Could not open configuration file')
    expect(screen.getByRole('button', { name: 'Open configuration file' })).toBeTruthy()
  })
})

it('reports a failed developer-tool write and allows retry', async () => {
  const state = createSnapshotStore(false)
  const setEnabled = vi.fn().mockRejectedValueOnce(new Error('offline')).mockImplementation(async (enabled: boolean) => { state.set(enabled) })
  render(<DeveloperToolsRow {...kit} t={t} useDeveloperTools={bindSnapshotSelector(state)} setEnabled={setEnabled} />)
  const toggle = screen.getByRole('switch', { name: 'Show coding view' })
  fireEvent.click(toggle)
  expect((await screen.findByRole('alert')).textContent).toBe('Could not save. Please try again.')
  expect(toggle.hasAttribute('disabled')).toBe(false)
  expect(toggle.getAttribute('aria-checked')).toBe('false')
  fireEvent.click(toggle)
  await waitFor(() => { expect(toggle.getAttribute('aria-checked')).toBe('true') })
  expect(screen.queryByRole('alert')).toBeNull()
})

describe('current version', () => {
  const inactiveUseChannel = bindSnapshotSelector(
    createSnapshotStore<import('../src/client/desktop-channel-source.ts').DesktopChannelSnapshot>({ failed: false }),
  )

  it.each([
    ['Current version: 1.2.3-rc.4', en],
    ['当前版本：1.2.3-rc.4', zh],
  ])('renders the localized release label %s', (expected, dictionary) => {
    vi.stubEnv('DSH_CLIENT_VERSION', '1.2.3-rc.4')
    const translate: TriggerContentProps['t'] = (key, params) => {
      let text = (dictionary as Record<string, string>)[key] ?? key
      for (const [name, value] of Object.entries(params ?? {})) text = text.replace(`{${name}}`, String(value))
      return text
    }
    render(<CurrentVersionRow {...kit} t={translate} useChannel={inactiveUseChannel} />)
    expect(screen.getByText(expected)).toBeTruthy()
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('omits the row when a partial build has no version metadata', () => {
    vi.stubEnv('DSH_CLIENT_VERSION', undefined)
    const view = render(<CurrentVersionRow {...kit} t={t} useChannel={inactiveUseChannel} />)
    expect(view.container.textContent).toBe('')
  })

  it('unlocks the nightly channel after 5 clicks and confirmation while keeping Cancel focused first', async () => {
    vi.stubEnv('DSH_CLIENT_VERSION', '1.2.3-rc.4')
    const store = createSnapshotStore<import('../src/client/desktop-channel-source.ts').DesktopChannelSnapshot>({
      failed: false,
      state: { channel: 'stable', unlocked: false, changing: false },
    })
    const unlock = vi.fn(async () => {
      store.set({
        failed: false,
        state: { channel: 'nightly', unlocked: true, changing: false },
      })
    })
    const useChannel = bindSnapshotSelector(store)
    render(
      <>
        <DesktopChannelRow {...kit} t={t} useChannel={useChannel} select={vi.fn(async () => {})} />
        <CurrentVersionRow {...kit} t={t} useChannel={useChannel} unlock={unlock} />
      </>,
    )
    expect(screen.getByRole('group', { name: 'Update channel' })).toBeDefined()
    const versionRow = screen.getByText(en['general.currentVersion'])
    for (let i = 0; i < 4; i++) fireEvent.click(versionRow)
    expect(screen.queryByRole('dialog', { name: en['desktop.channel.unlock.title'] })).toBeNull()

    fireEvent.click(versionRow)
    const modal = screen.getByRole('dialog', { name: en['desktop.channel.unlock.title'] })
    expect(modal.textContent).toContain(en['desktop.channel.unlock.description'])
    expect(document.activeElement?.textContent).toBe('Cancel')
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog', { name: en['desktop.channel.unlock.title'] })).toBeNull()
    expect(unlock).not.toHaveBeenCalled()

    for (let i = 0; i < 5; i++) fireEvent.click(versionRow)
    expect(screen.getByRole('dialog', { name: en['desktop.channel.unlock.title'] })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Switch to nightly' }))
    await waitFor(() => { expect(unlock).toHaveBeenCalledOnce() })
    expect(screen.queryByRole('dialog', { name: en['desktop.channel.unlock.title'] })).toBeNull()
    expect(screen.getByRole('button', { name: 'Update channel' }).textContent).toBe('Nightly')

    for (let i = 0; i < 5; i++) fireEvent.click(versionRow)
    expect(screen.queryByRole('dialog', { name: en['desktop.channel.unlock.title'] })).toBeNull()
  })
})

describe('Host release change confirmation', () => {
  type Release = { version: string; commit?: string }
  type Change = { page: Release | undefined; previous: Release | undefined; host: Release | undefined } | undefined
  function prompt(change: Change, dictionary: Record<string, string> = en) {
    const dismissRelease = vi.fn()
    const reloadPage = vi.fn()
    const props: HostReleasePromptProps = {
      ...kit,
      t: key => dictionary[key] ?? key,
      useReleaseChange: select => select(change),
      dismissRelease,
      reloadPage,
    }
    return { dismissRelease, reloadPage, view: render(<HostReleasePrompt {...props} />) }
  }

  it('stays hidden while no release change is announced', () => {
    prompt(undefined)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('shows the service and page transitions and either reloads or keeps the page', () => {
    const { dismissRelease, reloadPage } = prompt({
      page: { version: '0.2.1' }, previous: { version: '0.2.2' }, host: { version: '0.2.3', commit: 'abc1234' },
    })
    const dialog = screen.getByRole('dialog', { name: 'Service version changed' })
    // Changed versions show only the versions.
    expect(dialog.textContent).toContain('Service0.2.20.2.3Page0.2.10.2.3')
    expect(dialog.textContent).toContain(en['hostRelease.description'])
    // The dialog opens without a user gesture; initial focus keeps the page.
    expect(document.activeElement?.textContent).toBe('Not now')
    fireEvent.click(screen.getByRole('button', { name: 'Reload to load the new version' }))
    expect(reloadPage).toHaveBeenCalledOnce()
    expect(dismissRelease).not.toHaveBeenCalled()
    const keep = screen.getAllByRole('button', { name: 'Not now' })
    // The footer action and the dialog's close control both keep the page.
    expect(keep).toHaveLength(2)
    for (const button of keep) fireEvent.click(button)
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(dismissRelease).toHaveBeenCalledTimes(3)
  })

  it('shows commits for a transition within one version and labels what the Host did not publish', () => {
    prompt({
      page: { version: '0.2.0' },
      previous: { version: '0.2.1', commit: 'aaaaaaa' },
      host: { version: '0.2.1', commit: 'bbbbbbb' },
    })
    expect(screen.getByRole('dialog').textContent).toContain('Serviceaaaaaaabbbbbbb' + 'Page0.2.00.2.1')
    cleanup()
    prompt({ page: { version: '0.2.1' }, previous: { version: '0.2.1' }, host: { version: '0.2.1', commit: 'bbbbbbb' } }, zh)
    expect(screen.getByRole('dialog', { name: '服务版本变化' }).textContent)
      .toContain('服务未解析bbbbbbb页面未解析bbbbbbb')
    cleanup()
    prompt({ page: undefined, previous: undefined, host: { version: '0.2.1' } })
    expect(screen.getByRole('dialog').textContent).toContain('ServiceUnknown0.2.1PageUnknown0.2.1')
    cleanup()
    prompt({ page: { version: '0.2.1' }, previous: { version: '0.2.1' }, host: undefined })
    expect(screen.getByRole('dialog').textContent).toContain('Service0.2.1UnknownPage0.2.1Unknown')
  })
})


it('shows the channel row while locked, shows load errors, and waits for an explicit selection to settle', async () => {
  let state: { state?: DesktopChannelState; failed: boolean; pending?: 'stable' } = { failed: false }
  const pending = Promise.withResolvers<undefined>()
  const select = vi.fn(() => pending.promise)
  const props = { ...kit, t, select, useChannel: bindSnapshotSelector(createSnapshotStore(state)) }
  const view = render(<DesktopChannelRow {...props} />)
  expect(screen.getByRole('button', { name: 'Update channel' })).toBeDefined()
  state = { failed: false, state: { channel: 'stable', unlocked: false, changing: false } }
  view.rerender(<DesktopChannelRow {...props} useChannel={bindSnapshotSelector(createSnapshotStore(state))} />)
  expect(screen.getByRole('button', { name: 'Update channel' })).toBeDefined()
  state = { failed: true }
  view.rerender(<DesktopChannelRow {...props} useChannel={bindSnapshotSelector(createSnapshotStore(state))} />)
  expect(screen.getByRole('alert').textContent).toBe(en['desktop.channel.readError'])
  expect(screen.getByRole('button', { name: 'Update channel' }).hasAttribute('disabled')).toBe(true)
  state = { failed: false, state: { channel: null, unlocked: false, changing: false, error: 'format' } }
  view.rerender(<DesktopChannelRow {...props} useChannel={bindSnapshotSelector(createSnapshotStore(state))} />)
  const control = screen.getByRole('button', { name: 'Update channel' })
  expect(control.textContent).toContain('Configuration unavailable')
  fireEvent.click(control)
  fireEvent.click(screen.getByRole('menuitem', { name: 'Stable' }))
  expect(select).toHaveBeenCalledWith('stable')
  state = { ...state, pending: 'stable' }
  view.rerender(<DesktopChannelRow {...props} useChannel={bindSnapshotSelector(createSnapshotStore(state))} />)
  expect(control.textContent).toBe('Stable')
  expect(control.getAttribute('aria-busy')).toBe('true')
  pending.resolve(undefined)
  state = { failed: false, state: { channel: 'stable', unlocked: true, changing: false } }
  view.rerender(<DesktopChannelRow {...props} useChannel={bindSnapshotSelector(createSnapshotStore(state))} />)
  expect(control.textContent).toBe('Stable')
  fireEvent.click(control)
  fireEvent.keyDown(document, { key: 'Escape' })
  await waitFor(() => { expect(screen.queryByRole('menu')).toBeNull() })
  fireEvent.click(control)
  fireEvent.click(screen.getByRole('menuitem', { name: 'Nightly' }))
  await waitFor(() => { expect(select).toHaveBeenLastCalledWith('nightly') })
  state = { failed: false, state: { channel: 'nightly', unlocked: true, changing: true } }
  view.rerender(<DesktopChannelRow {...props} useChannel={bindSnapshotSelector(createSnapshotStore(state))} />)
  expect(control.hasAttribute('disabled')).toBe(true)
  state = { ...state, state: { ...state.state!, changing: false } }
  view.rerender(<DesktopChannelRow {...props} useChannel={bindSnapshotSelector(createSnapshotStore(state))} />)
  await waitFor(() => { expect(control.textContent).toBe('Nightly') })
})

it('keeps the failure toast after Settings unmounts and rolls back the remounted selector', async () => {
  const state: DesktopChannelState = { channel: 'nightly', unlocked: true, changing: false }
  const reply = Promise.withResolvers<DesktopChannelChangeResult>()
  const source = new DesktopChannelSource({
    get: async () => state, set: () => reply.promise, unlockNightly: () => reply.promise, subscribe: () => () => {},
  })
  const useChannel = bindSnapshotSelector(source.store)
  const select = (channel: 'nightly' | 'stable' | 'develop') => source.select(channel)
  const row = render(<DesktopChannelRow {...kit} t={t} useChannel={useChannel} select={select} />)
  const toast = render(<DesktopChannelToast openConfiguration={() => {}} {...kit} t={t} useChannel={useChannel}
    dismiss={(sequence) => { source.dismissNotice(sequence) }} />)
  try {
    await waitFor(() => { expect(screen.getByRole('button', { name: 'Update channel' }).textContent).toBe('Nightly') })
    fireEvent.click(screen.getByRole('button', { name: 'Update channel' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Stable' }))
    expect(screen.getByRole('button', { name: 'Update channel' }).textContent).toBe('Stable')
    expect(screen.getByRole('button', { name: 'Update channel' }).getAttribute('aria-busy')).toBe('true')
    row.unmount()
    reply.resolve({ kind: 'failed', state, reason: 'permission' })
    await waitFor(() => { expect(screen.getByRole('alert').textContent).toBe('Could not save: permission denied') })
    render(<DesktopChannelRow {...kit} t={t} useChannel={useChannel} select={select} />)
    expect(screen.getByRole('button', { name: 'Update channel' }).textContent).toBe('Nightly')
  } finally { source.dispose(); toast.unmount() }
})

it('dismisses a successful channel toast after its display lifetime', async () => {
  vi.useFakeTimers()
  const dismiss = vi.fn()
  const store = createSnapshotStore<import('../src/client/desktop-channel-source.ts').DesktopChannelSnapshot>({
    failed: false, notice: { sequence: 7, outcome: 'applied' },
  })
  const view = render(<DesktopChannelToast openConfiguration={() => {}} {...kit} t={t}
    useChannel={bindSnapshotSelector(store)} dismiss={dismiss} />)
  try {
    expect(screen.getByRole('alert').textContent).toBe('Update channel changed')
    await act(async () => { await vi.advanceTimersByTimeAsync(4000) })
    expect(dismiss).toHaveBeenCalledWith(7)
  } finally { view.unmount(); vi.useRealTimers() }
})


it('keeps the settings-file notification for ten seconds with a details action', async () => {
  vi.useFakeTimers()
  const dismiss = vi.fn()
  const openConfiguration = vi.fn()
  const store = createSnapshotStore<import('../src/client/desktop-channel-source.ts').DesktopChannelSnapshot>({
    failed: false, notice: { sequence: 8, outcome: 'configuration' },
  })
  const view = render(<DesktopChannelToast {...kit} t={t} useChannel={bindSnapshotSelector(store)}
    dismiss={dismiss} openConfiguration={openConfiguration} />)
  try {
    expect(screen.getByRole('alert').querySelector('svg')).not.toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'View details' }))
    expect(openConfiguration).toHaveBeenCalledOnce()
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000) })
    expect(dismiss).not.toHaveBeenCalled()
    await act(async () => { await vi.advanceTimersByTimeAsync(1000) })
    expect(dismiss).toHaveBeenCalledWith(8)
  } finally { view.unmount(); vi.useRealTimers() }
})

it('uses the concise Chinese configuration error for the settings notification', () => {
  expect(zh['desktop.channel.result.configuration']).toBe('配置文件异常，更新已暂停')
})

it('labels uncertain settings saves without claiming they were not written', () => {
  expect(zh['desktop.channel.result.uncertain']).toBe('设置保存异常')
})

it('does not describe a saved selection that failed to apply as unsaved', () => {
  expect(zh['desktop.channel.result.apply']).toBe('设置保存异常')
  expect(en['desktop.channel.result.apply']).toBe('Settings save error')
})


it('offers only stable and develop before nightly is unlocked', () => {
  const state = createSnapshotStore({ failed: false, state: { channel: 'stable' as const, unlocked: false, changing: false } })
  const select = vi.fn(async () => {})
  render(<DesktopChannelRow {...kit} t={t} useChannel={bindSnapshotSelector(state)} select={select} />)
  fireEvent.click(screen.getByRole('button', { name: 'Update channel' }))
  expect(screen.getByRole('menuitem', { name: 'Stable' })).toBeDefined()
  expect(screen.queryByRole('menuitem', { name: 'Nightly' })).toBeNull()
  fireEvent.click(screen.getByRole('menuitem', { name: 'Development' }))
  expect(select).toHaveBeenCalledExactlyOnceWith('develop')
})

it('switches task badges with tabs and previews the sound selected for a scenario', () => {
  const initial = restoreTaskInbox(null)
  const store = createSnapshotStore<{
    open: boolean
    native: boolean
    entries: typeof initial.entries
    prefs: typeof initial.prefs
    error?: undefined
    feedback?: undefined
  }>({
    open: false,
    native: true,
    entries: [],
    prefs: initial.prefs,
  })
  const preferences = vi.fn()
  const previewSound = vi.fn()
  const testAction = vi.fn()
  const taskT: Parameters<typeof TaskPreferences>[0]['t'] = key => (taskZh as Record<string, string>)[key] ?? key
  const view = render(
    <TaskPreferences
      {...kit}
      t={taskT}
      useInbox={bindSnapshotSelector(store)}
      show={vi.fn()}
      close={vi.fn()}
      select={vi.fn()}
      mark={vi.fn()}
      dismiss={vi.fn()}
      preferences={preferences}
      previewSound={previewSound}
      test={testAction}
    />,
  )
  expect(view.container.querySelector('select')).toBeNull()
  expect(screen.getByText(taskZh.types).closest('details')?.querySelectorAll('[role="switch"]')).toHaveLength(6)
  const send = screen.getByRole('button', { name: taskZh.test })
  expect(send.closest('details')).toBeNull()
  fireEvent.click(send)
  expect(testAction).toHaveBeenCalledOnce()
  expect(screen.getByRole('tablist', { name: taskZh.badge }).querySelectorAll('[role="tab"]')).toHaveLength(3)
  expect(screen.getByRole('tabpanel').textContent).toBe(taskZh.badge_number)
  fireEvent.click(screen.getByRole('tab', { name: taskZh.dot }))
  expect(preferences).toHaveBeenCalledWith(expect.objectContaining({ badge: 'dot' }))
  fireEvent.click(screen.getByRole('button', { name: taskZh.soundTiming }))
  fireEvent.click(screen.getByRole('menuitem', { name: taskZh.soundAlways }))
  expect(preferences).toHaveBeenCalledWith(expect.objectContaining({ soundTiming: 'always' }))
  preferences.mockClear()
  fireEvent.click(screen.getByRole('button', { name: taskZh.scenarioAttention }))
  expect(screen.getByRole('menuitem', { name: taskZh.presetChime })).toBeDefined()
  fireEvent.click(screen.getByRole('menuitem', { name: taskZh.presetChime }))
  expect(preferences).toHaveBeenCalledOnce()
  expect(preferences.mock.calls[0]?.[0]).toMatchObject({
    sounds: { attention: 'chime' },
  })
  expect(previewSound).toHaveBeenCalledExactlyOnceWith('chime')
})
