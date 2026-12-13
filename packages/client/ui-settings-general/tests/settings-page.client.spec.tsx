// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { bindSnapshotSelector, makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { createSettingsShellStore } from '../src/client/shell-store.ts'
import { SettingsPage } from '../src/client/SettingsPage.tsx'
import type { SettingsPageComponentProps, SettingsSectionRow, SettingsSearchRow } from '../src/client/shell-contract.ts'
import { en } from '../src/client/locales.ts'

let scrollIntoView: PropertyDescriptor | undefined
beforeEach(() => {
  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: false })))
  vi.stubGlobal('requestIdleCallback', undefined)
  vi.stubGlobal('cancelIdleCallback', undefined)
  scrollIntoView = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView')
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  if (scrollIntoView === undefined) Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView')
  else Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', scrollIntoView)
})

function mount(rows: readonly SettingsSectionRow[] = [
  { id: 'general', order: 0, label: 'General' },
  { id: 'models', order: 10, label: 'Models' },
  { id: 'plugins', order: 20, label: 'Plugins' },
  { id: 'plugin-manager', order: 25, label: 'Plugin manager' },
], initiallyOpen = true) {
  const shell = createSettingsShellStore().create()
  if (initiallyOpen) shell.actions.open()
  const closeSettings = vi.fn(() => { shell.actions.close() })
  const openDocument = vi.fn()
  const preloadSection = vi.fn<SettingsPageComponentProps['preloadSection']>()
  const renderSlot = vi.fn(((name: string) => {
    if (name === 'settings.close') return 'Back'
    if (name === 'settings.header') return 'Settings'
    if (name === 'settings.action') return <button onClick={openDocument}>Open configuration file</button>
    return null
  }) as SettingsPageComponentProps['renderSlot'])
  const renderFactorySlot = vi.fn(((name: string, props: { id: string }) => name === 'settings.section.view' ? <div data-testid={`section-${props.id}`}><h2 id={`font-heading-${props.id}`}>Font</h2></div> : null) as SettingsPageComponentProps['renderFactorySlot'])
  const props = {
    useStore: bindSnapshotSelector(shell), actions: shell.actions,
    useSections: (select: (value: readonly SettingsSectionRow[]) => readonly SettingsSectionRow[]) => select(rows),
    useSearchEntries: (select: (value: readonly SettingsSearchRow[]) => readonly SettingsSearchRow[]) => select([
      { id: 'font', sectionId: 'models', label: 'Font', target: '#font-heading-models' },
      { id: 'language', sectionId: 'general', label: 'Language' },
      { id: 'mcp.servers', sectionId: 'mcp', label: 'MCP servers', target: '#font-heading-mcp' },
    ]),
    closeSettings, renderSlot, renderFactorySlot, preloadSection, t: makeTranslate(en),
  } as SettingsPageComponentProps
  const view = render(<SettingsPage {...props} />)
  return { shell, closeSettings, openDocument, preloadSection, renderSlot, renderFactorySlot, view }
}

describe('SettingsPage', () => {
  it('prepares registered pages at idle without mounting them and prioritizes navigation intent', () => {
    const idle = vi.fn<Window['requestIdleCallback']>(() => 1)
    vi.stubGlobal('requestIdleCallback', idle)
    vi.stubGlobal('cancelIdleCallback', vi.fn())
    const { preloadSection } = mount()
    preloadSection.mockClear()
    fireEvent.pointerEnter(screen.getByRole('button', { name: 'Models' }))
    expect(preloadSection).toHaveBeenCalledExactlyOnceWith('models')
    preloadSection.mockClear()
    act(() => { idle.mock.calls[0]![0]({ didTimeout: false, timeRemaining: () => 20 }) })
    expect(preloadSection.mock.calls.map(([id]) => id)).toEqual(['general', 'models', 'plugins'])
    expect(screen.queryByTestId('section-models')).toBeNull()
  })

  it('cancels pending idle preparation when the dialog closes', () => {
    vi.stubGlobal('requestIdleCallback', vi.fn(() => 17))
    const cancel = vi.fn()
    vi.stubGlobal('cancelIdleCallback', cancel)
    const { shell, preloadSection } = mount()
    preloadSection.mockClear()
    act(() => { shell.actions.close() })
    expect(cancel).toHaveBeenCalledExactlyOnceWith(17)
    expect(preloadSection).not.toHaveBeenCalled()
  })

  it('prepares pages after yielding when idle callbacks are unavailable', () => {
    vi.useFakeTimers()
    vi.stubGlobal('requestIdleCallback', undefined)
    const { preloadSection } = mount()
    preloadSection.mockClear()
    act(() => { vi.runOnlyPendingTimers() })
    expect(preloadSection.mock.calls.map(([id]) => id)).toEqual(['general', 'models', 'plugins'])
  })

  it('renders nothing while closed', () => {
    mount(undefined, false)
    expect(document.querySelector('[data-settings-page]')).toBeNull()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('renders inside a modal dialog with grouped navigation and pinned nav-footer actions', () => {
    const { renderSlot, renderFactorySlot, openDocument } = mount()
    expect(document.querySelector('[data-settings-page]')).toBeTruthy()
    expect(screen.getByRole('dialog', { name: 'Settings' })).toBeTruthy()
    expect(screen.getByRole('navigation', { name: 'Settings' })).toBeTruthy()
    expect(screen.getByRole('region', { name: 'General' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Preferences' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Models and agents' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Plugins and apps' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Open configuration file' }))
    expect(openDocument).toHaveBeenCalledOnce()
    expect(document.querySelector('[data-settings-page] nav footer')).toBeTruthy()
    expect(renderSlot).toHaveBeenCalledWith('settings.action', {})
    expect(screen.getByTestId('section-general')).toBeTruthy()
    const sectionCall = vi.mocked(renderFactorySlot).mock.calls.find(call => call[0] === 'settings.section.view')
    expect(sectionCall?.[1]).toMatchObject({ id: 'general' })
    const owner = sectionCall?.[1]
    expect(owner !== undefined && 'close' in owner && typeof owner.close === 'function').toBe(true)
  })

  it('switches sections immediately, focuses the selection, and closes with Escape', () => {
    const { closeSettings } = mount()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'General' }))
    fireEvent.click(screen.getByRole('button', { name: 'Models' }))
    expect(screen.getByRole('button', { name: 'Models' }).getAttribute('aria-current')).toBe('page')
    expect(screen.getByTestId('section-models')).toBeTruthy()
    expect(screen.getByTestId('section-general').closest('[data-settings-section]')?.getAttribute('style')).toContain('display: none')
    fireEvent.click(screen.getByRole('button', { name: 'Plugins' }))
    expect(screen.getByTestId('section-plugins')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Models' }))
    expect(screen.getByTestId('section-models')).toBeTruthy()
    expect(screen.getByTestId('section-plugins').closest('[data-settings-section]')?.getAttribute('style')).toContain('display: none')
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(closeSettings).toHaveBeenCalledWith(true)
  })

  it('falls back to a remaining section when the selected one unloads', () => {
    const { shell, view } = mount()
    act(() => { shell.actions.select('models') })
    const onlyGeneral = [{ id: 'general', order: 0, label: 'General' }]
    const props = {
      useStore: bindSnapshotSelector(shell), actions: shell.actions,
      useSections: (select: (value: readonly SettingsSectionRow[]) => readonly SettingsSectionRow[]) => select(onlyGeneral),
      useSearchEntries: (select: (value: readonly object[]) => readonly object[]) => select([]),
      closeSettings: vi.fn(), preloadSection: vi.fn(),
      renderSlot: () => null,
      renderFactorySlot: ((name: string, props: { id: string }) => name === 'settings.section.view' ? <div data-testid={`section-${props.id}`} /> : null) as SettingsPageComponentProps['renderFactorySlot'],
      t: makeTranslate(en),
    } as SettingsPageComponentProps
    view.rerender(<SettingsPage {...props} />)
    expect(screen.getByTestId('section-general')).toBeTruthy()
  })

  it('searches settings on another page without mounting it, then focuses the selected setting', async () => {
    mount()
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search settings' }), { target: { value: '  FONT  ' } })
    expect(screen.getByRole('button', { name: 'Font Models' })).toBeTruthy()
    expect(screen.queryByTestId('section-models')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Font Models' }))
    expect(await screen.findByTestId('section-models')).toBeTruthy()
    await vi.waitFor(() => { expect(document.activeElement?.id).toBe('font-heading-models') })
    expect(screen.getByRole('searchbox').getAttribute('value')).toBe('')
  })

  it.each(['click', 'Enter'])('focuses a single targeted page result via %s', async (action) => {
    mount([{ id: 'general', order: 0, label: 'General' }, { id: 'mcp', order: 1, label: 'MCP servers' }])
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'MCP' } })
    const results = screen.getAllByRole('button', { name: /MCP servers/ })
    expect(results).toHaveLength(1)
    if (action === 'Enter') fireEvent.keyDown(screen.getByRole('searchbox'), { key: 'Enter' })
    else fireEvent.click(screen.getByRole('button', { name: 'MCP servers' }))
    await vi.waitFor(() => { expect(document.activeElement?.id).toBe('font-heading-mcp') })
  })

  it('shows an empty result and clears search with Escape without closing the modal', () => {
    const { closeSettings } = mount()
    const search = screen.getByRole('searchbox')
    fireEvent.change(search, { target: { value: 'no-such-setting' } })
    expect(screen.getByText('No matching settings')).toBeTruthy()
    fireEvent.keyDown(search, { key: 'Escape' })
    expect(screen.queryByText('No matching settings')).toBeNull()
    expect(closeSettings).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'General' })).toBeTruthy()
  })
})
