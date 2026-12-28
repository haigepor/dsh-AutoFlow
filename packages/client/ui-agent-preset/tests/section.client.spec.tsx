// @vitest-environment jsdom
import { Activity } from 'react'
import { contextMenuHook, responsiveHooks, themeHooks } from '@deepseek-ai/dsh-client-test-runtime'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { allowAllAccess, bindSnapshotSelector } from '@deepseek-ai/dsh-client-test-runtime'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { Modal } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { AgentPresetSection, type AgentPresetSectionProps } from '../src/client/AgentPresetSection.tsx'
import type { AgentPresetSectionState } from '../src/client/section-store.ts'
import { en } from '../src/client/locales.ts'

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers() })

const translations: ReadonlyMap<string, string> = new Map(Object.entries(en))

function unusedHook(): never {
  throw new Error('This section does not read global slot sources')
}

function view(
  partial: Partial<AgentPresetSectionState> = {},
  startCreatorDraft?: () => void,
  outerClose?: () => void,
  enabled = true,
) {
  const inHeader = createSnapshotStore(false)
  const developerTools = createSnapshotStore(enabled)
  const store = createSnapshotStore<AgentPresetSectionState>({
    status: 'ready',
    error: null,
    saving: false,
    pendingId: null,
    rows: [{ id: 'standard', isDefault: true }, { id: 'mine', name: 'Mine', isDefault: false }],
    view: null,
    ...partial,
  })
  const actions = {
    load: vi.fn(async () => {}),
    view: vi.fn(async (id: string) => {
      store.set({ ...store.getSnapshot(), view: { id, title: id, content: `- id: ${id}\n` } })
    }),
    closeView: vi.fn(() => {
      store.set({ ...store.getSnapshot(), view: null })
    }),
    makeDefault: vi.fn(async () => {}),
    close: vi.fn(),
  }
  const props: AgentPresetSectionProps = {
    ...actions,
    ...(startCreatorDraft === undefined ? {} : { startCreatorDraft }),
    usePanelInfo: unusedHook,
    useSessions: unusedHook,
    useSessionStatus: unusedHook,
    useSessionRetainInfo: unusedHook,
    useWorkspaces: unusedHook,
    useResource: unusedHook,
    ...allowAllAccess,
    useContextMenu: contextMenuHook(),
    ...responsiveHooks(), ...themeHooks(),
    usePresetInHeader: bindSnapshotSelector(inHeader),
    setPresetInHeader: (value) => { inHeader.set(value) },
    useAgentPresetSection: bindSnapshotSelector(store),
    useDeveloperTools: bindSnapshotSelector(developerTools),
    t: key => translations.get(key) ?? key,
  }
  const content = outerClose === undefined
    ? <AgentPresetSection {...props} />
    : <Modal open onClose={outerClose} title="Settings" closeLabel="Close"><AgentPresetSection {...props} /></Modal>
  const rendered = render(<Activity mode="visible">{content}</Activity>)
  return { ...actions, store, developerTools,
    setVisible: (visible: boolean) => { rendered.rerender(<Activity mode={visible ? 'visible' : 'hidden'}>{content}</Activity>) },
  }
}

function rowFor(id: string): HTMLElement {
  const row = document.querySelector<HTMLElement>(`[data-agent-preset-id="${id}"]`)
  if (row === null) throw new Error(`no item for ${id}`)
  return row
}

function openDetail(id: string): void {
  fireEvent.click(within(rowFor(id)).getByRole('button'))
}

it('moves the switcher independently of the new task default', () => {
  const { makeDefault } = view()
  const header = screen.getByRole('radio', { name: 'Header' })
  const composer = screen.getByRole('radio', { name: 'Composer' })
  expect(composer.matches(':checked')).toBe(true)
  fireEvent.click(header)
  expect(header.matches(':checked')).toBe(true)
  fireEvent.click(composer)
  expect(composer.matches(':checked')).toBe(true)
  expect(makeDefault).not.toHaveBeenCalled()
})

it('keeps the heading and four skeleton items until the initial roster arrives', () => {
  const { store } = view({ status: 'idle', rows: [] })
  expect(screen.getByRole('heading', { name: en.nav }).closest('section')?.getAttribute('aria-busy')).toBe('true')
  expect(screen.getByRole('status').textContent).toBe(en.loading)
  expect(document.querySelectorAll('[data-preset-skeleton-card]')).toHaveLength(4)
  act(() => { store.set({ ...store.getSnapshot(), status: 'ready', rows: [{ id: 'standard', isDefault: true }] }) })
  expect(document.querySelector('[data-agent-presets-skeleton]')).toBeNull()
  expect(screen.queryByRole('status')).toBeNull()
  expect(screen.getByRole('heading', { name: en.nav }).closest('section')?.getAttribute('aria-busy')).toBe('false')
  expect(rowFor('standard')).toBeTruthy()
})

it('retains the selected detail tab without reloading the roster when settings navigation hides and restores it', () => {
  const actions = view()
  expect(actions.load).toHaveBeenCalledOnce()
  openDetail('standard')
  fireEvent.click(screen.getByRole('tab', { name: en.howToUse }))
  actions.setVisible(false)
  expect(screen.queryByRole('tab', { name: en.howToUse })).toBeNull()
  actions.setVisible(true)
  expect(screen.getByRole('tab', { name: en.howToUse }).getAttribute('aria-selected')).toBe('true')
  expect(actions.load).toHaveBeenCalledOnce()
})

it('shows Red team mode in the built-in group with Coding Tools off and opens its configuration', async () => {
  const actions = view({ rows: [
    { id: 'standard', isDefault: true },
    { id: 'redteam', isDefault: false },
  ] }, undefined, undefined, false)
  const item = rowFor('redteam')
  expect(item.textContent).toContain(en.presetRedteamName)
  expect(item.textContent).toContain(en.presetRedteamDescription)
  expect(item.closest('section')?.querySelector('h3')?.textContent).toBe(en.builtInGroup)
  expect(item.querySelector('[data-preset-art]')?.getAttribute('data-preset-art')).toBe('custom')
  expect(item.querySelector('[data-agent-avatar]')).toBeTruthy()
  openDetail('redteam')
  expect(screen.getByRole('heading', { name: en.presetRedteamName })).toBeTruthy()
  expect(screen.queryByRole('tab', { name: en.modeExplanation })).toBeNull()
  expect(screen.queryByRole('tab', { name: en.howToUse })).toBeNull()
  await waitFor(() => { expect(actions.view).toHaveBeenCalledWith('redteam') })
  expect(document.querySelector('pre')?.textContent).toBe('- id: redteam')
  fireEvent.click(screen.getByRole('button', { name: en.setDefault }))
  expect(actions.makeDefault).toHaveBeenCalledWith('redteam')
})

it('keeps a named redteam override in the custom group with its authored copy', () => {
  view({ rows: [{ id: 'redteam', name: 'Team assessment', description: 'Team workflow', isDefault: false }] }, undefined, undefined, false)
  const item = rowFor('redteam')
  expect(item.textContent).toContain('Team assessment')
  expect(item.textContent).toContain('Team workflow')
  expect(item.closest('section')?.querySelector('h3')?.textContent).toBe(en.customGroup)
  expect(screen.queryByText(en.presetRedteamName)).toBeNull()
})

it('shows AFP in the built-in group with its fixed camera avatar and detail tabs', () => {
  view({ rows: [{ id: 'standard', isDefault: true }, { id: 'afp-curator', isDefault: false }] })
  const item = rowFor('afp-curator')
  expect(item.closest('section')?.querySelector('h3')?.textContent).toBe(en.builtInGroup)
  expect(item.querySelector('[data-preset-art]')?.getAttribute('data-preset-art')).toBe('afp-curator')
  openDetail('afp-curator')
  expect(screen.getByText(en.guideAfpIntro)).toBeTruthy()
  fireEvent.click(screen.getByRole('tab', { name: en.howToUse }))
  expect(screen.getByText(/Add only my selected photos/)).toBeTruthy()
})

it('shows both public visual presets in the built-in group while hiding legacy and specialist entries', () => {
  view({ rows: [
    { id: 'standard', isDefault: true },
    { id: 'vc-curator', isDefault: false },
    { id: 'vc-wallpaper', isDefault: false },
    { id: 'visual-curator-batch-main-v1', name: 'Visual Curator batch', inCatalog: false, isDefault: false },
    { id: 'visual-curator-wallpaper-preparation', name: 'Visual Curator', inCatalog: false, isDefault: false },
    { id: 'specialist', name: 'Specialist', inCatalog: false, isDefault: false },
  ] })
  for (const [id, name] of [['vc-curator', en.presetVcCuratorName], ['vc-wallpaper', en.presetVcWallpaperName]] as const) {
    const item = rowFor(id)
    expect(item.textContent).toContain(name)
    expect(item.closest('section')?.querySelector('h3')?.textContent).toBe(en.builtInGroup)
    expect(item.querySelector('[data-preset-art]')?.getAttribute('data-preset-art')).toBe(id)
  }
  for (const id of ['visual-curator-batch-main-v1', 'visual-curator-wallpaper-preparation', 'specialist']) {
    expect(document.querySelector(`[data-agent-preset-id="${id}"]`)).toBeNull()
  }
})

it('retains existing items during refresh and offers retry after a roster failure', () => {
  const { store, load } = view()
  const item = rowFor('standard')
  act(() => { store.set({ ...store.getSnapshot(), status: 'loading' }) })
  expect(rowFor('standard')).toBe(item)
  expect(document.querySelector('[data-agent-presets-skeleton]')).toBeNull()
  act(() => { store.set({ ...store.getSnapshot(), status: 'error', error: 'Disconnected' }) })
  expect(screen.getByRole('alert').textContent).toBe('Disconnected')
  fireEvent.click(screen.getByRole('button', { name: en.retryLoad }))
  expect(load).toHaveBeenCalledTimes(2)
  expect(rowFor('standard')).toBe(item)
})

it('clears the failed initial load while retrying and leaves a ready empty roster empty', () => {
  const { store, load } = view({ status: 'error', error: 'Disconnected', rows: [] })
  expect(document.querySelector('[data-agent-presets-skeleton]')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: en.retryLoad }))
  expect(load).toHaveBeenCalledTimes(2)
  act(() => { store.set({ ...store.getSnapshot(), status: 'loading', error: null }) })
  expect(screen.queryByRole('alert')).toBeNull()
  expect(document.querySelectorAll('[data-preset-skeleton-card]')).toHaveLength(4)
  act(() => { store.set({ ...store.getSnapshot(), status: 'ready' }) })
  expect(document.querySelector('[data-agent-presets-skeleton]')).toBeNull()
  expect(screen.queryByRole('list')).toBeNull()
})

it('renders distinct fixed Humation avatars for shipped presets and shared custom artwork', () => {
  view({ rows: ['standard', 'ptc', 'minimal', 'cordis', 'chat', 'mine'].map(id => ({ id, isDefault: id === 'standard' })) })
  for (const id of ['standard', 'ptc', 'minimal', 'cordis', 'chat', 'mine']) {
    const art = rowFor(id).querySelector('[data-preset-art]')!
    expect(art.getAttribute('data-preset-art')).toBe(id === 'mine' ? 'custom' : id)
    expect(art.getAttribute('aria-hidden')).toBe('true')
    expect(art.querySelector('[data-agent-avatar]')).toBeTruthy()
  }
  expect(screen.queryByRole('img')).toBeNull()
  expect(document.querySelector('[data-agent-preset-id] input[type="radio"], [data-agent-preset-id] [role="radio"]')).toBeNull()
  expect(within(rowFor('standard')).getByText(en.defaultBadge)).toBeTruthy()
})

it('shows pending status in both the list and detail view without claiming saved default', () => {
  view({ saving: true, pendingId: 'mine' })
  expect(within(rowFor('mine')).getByRole('status').textContent).toBe(en.switching)
  expect(within(rowFor('standard')).getByText(en.defaultBadge)).toBeTruthy()
  openDetail('mine')
  const action = screen.getByRole<HTMLButtonElement>('button', { name: en.switching })
  expect(action.disabled).toBe(true)
})

it.each([false, true])('filters Coding Tools presets while allowing selection from detail view (enabled: %s)', (enabled) => {
  const actions = view({ rows: [
    { id: 'standard', isDefault: false },
    { id: 'ptc', isDefault: false },
    { id: 'minimal', isDefault: true },
    { id: 'cordis', isDefault: false },
    { id: 'redteam', isDefault: false },
    { id: 'mine', name: 'Mine', isDefault: false },
  ] }, vi.fn(), undefined, enabled)
  expect(document.querySelector('[data-agent-preset-id="ptc"]') !== null).toBe(enabled)
  expect(document.querySelector('[data-agent-preset-id="minimal"]') !== null).toBe(enabled)
  for (const id of ['standard', 'cordis', 'redteam', 'mine']) {
    openDetail(id)
    fireEvent.click(screen.getByRole('button', { name: en.setDefault }))
    expect(actions.makeDefault).toHaveBeenLastCalledWith(id)
    fireEvent.click(screen.getByRole('button', { name: en.nav }))
  }
  expect(screen.getByRole<HTMLButtonElement>('button', { name: new RegExp(en.creatorDraft) }).disabled).toBe(false)
})

it('updates visible choices when Developer tools toggles without writing defaults', () => {
  const actions = view({ rows: [
    { id: 'standard', isDefault: false },
    { id: 'ptc', isDefault: false },
    { id: 'minimal', isDefault: true },
    { id: 'cordis', isDefault: false },
  ] })
  const rows = actions.store.getSnapshot().rows
  act(() => { actions.developerTools.set(false) })
  expect(document.querySelector('[data-agent-preset-id="ptc"]')).toBeNull()
  expect(document.querySelector('[data-agent-preset-id="minimal"]')).toBeNull()
  expect(rowFor('standard')).toBeTruthy()
  expect(rowFor('cordis')).toBeTruthy()
  expect(actions.makeDefault).not.toHaveBeenCalled()
  expect(actions.store.getSnapshot().rows).toBe(rows)
  act(() => { actions.developerTools.set(true) })
  expect(rowFor('ptc')).toBeTruthy()
  expect(within(rowFor('minimal')).getByText(en.defaultBadge)).toBeTruthy()
})

it.each(['ptc', 'minimal'])('keeps a named custom %s override visible and selectable with Coding Tools off', (id) => {
  const actions = view({ rows: [{ id, name: 'My mode', isDefault: false }] }, undefined, undefined, false)
  openDetail(id)
  fireEvent.click(screen.getByRole('button', { name: en.setDefault }))
  expect(actions.makeDefault).toHaveBeenCalledWith(id)
})

it('omits an empty group instead of leaving a heading behind', () => {
  view({ rows: [{ id: 'standard', isDefault: true }] })
  expect(screen.getByRole('heading', { name: en.builtInGroup })).toBeTruthy()
  expect(screen.queryByRole('heading', { name: en.customGroup })).toBeNull()
})

it('keeps the custom group and its Creator entry while the custom roster is empty', () => {
  view({ rows: [{ id: 'cordis', isDefault: true }] }, vi.fn())
  const group = screen.getByRole('heading', { name: en.customGroup }).closest('section')
  expect(group).not.toBeNull()
  expect(within(group!).getByRole('button', { name: new RegExp(en.creatorDraft) })).toBeTruthy()
})

it('launches Creator mode from both the custom entry and the cordis detail view', () => {
  const launch = vi.fn()
  const actions = view({ rows: [{ id: 'cordis', isDefault: true }] }, launch)
  fireEvent.click(screen.getByRole('button', { name: new RegExp(en.creatorDraft) }))
  expect(launch).toHaveBeenCalledTimes(1)
  expect(actions.close).toHaveBeenCalledTimes(1)

  openDetail('cordis')
  fireEvent.click(screen.getByRole('button', { name: en.enterCreatorMode }))
  expect(launch).toHaveBeenCalledTimes(2)
  expect(actions.close).toHaveBeenCalledTimes(2)
})

it('offers no Creator entry without the conversation flow or the cordis preset', () => {
  view({ rows: [{ id: 'cordis', isDefault: true }] })
  expect(screen.queryByRole('button', { name: new RegExp(en.creatorDraft) })).toBeNull()
  cleanup()
  view({}, vi.fn())
  expect(screen.queryByRole('button', { name: new RegExp(en.creatorDraft) })).toBeNull()
})

it('disables the Creator entry while a default is being saved', () => {
  const launch = vi.fn()
  view({ saving: true, rows: [{ id: 'cordis', isDefault: true }] }, launch)
  const button = screen.getByRole<HTMLButtonElement>('button', { name: new RegExp(en.creatorDraft) })
  expect(button.disabled).toBe(true)
  fireEvent.click(button)
  expect(launch).not.toHaveBeenCalled()
})

it('loads read-only YAML in detail view for both custom and broken presets and supports copy and retry', async () => {
  vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn(async () => {}) } })
  const actions = view({ rows: [
    { id: 'standard', isDefault: true },
    { id: 'mine', name: 'Mine', isDefault: false },
    { id: 'broken', isDefault: false, broken: 'Missing plugin' },
  ] })
  openDetail('mine')
  await waitFor(() => { expect(actions.view).toHaveBeenCalledWith('mine') })
  expect(document.querySelector('pre')?.textContent).toBe('- id: mine')
  expect(screen.getByRole('button', { name: 'codeBlock.wrap' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: en.guideCopy }))
  await waitFor(() => { expect(screen.getByRole('button', { name: en.guideCopied })).toBeTruthy() })

  fireEvent.click(screen.getByRole('button', { name: en.nav }))
  expect(actions.closeView).toHaveBeenCalled()

  // Simulate read failure with retry inside detail view
  actions.view.mockImplementationOnce(async () => {
    actions.store.set({ ...actions.store.getSnapshot(), view: null, error: 'Read failed' })
  })
  openDetail('broken')
  await waitFor(() => { expect(screen.getByRole('button', { name: en.retryLoad })).toBeTruthy() })
  expect(screen.getAllByRole('alert').some(el => el.textContent?.includes('Missing plugin'))).toBe(true)
  expect(screen.getByRole<HTMLButtonElement>('button', { name: en.brokenBadge }).disabled).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: en.retryLoad }))
  await waitFor(() => { expect(document.querySelector('pre')?.textContent).toBe('- id: broken') })
})

it('returns from detail view on Escape without closing Settings and restores focus', () => {
  const closeSettings = vi.fn()
  const actions = view({}, undefined, closeSettings)
  openDetail('standard')
  const back = screen.getByRole('button', { name: en.nav })
  expect(document.activeElement).toBe(back)
  fireEvent.keyDown(back, { key: 'Enter' })
  expect(screen.getByRole('button', { name: en.nav })).toBeTruthy()
  fireEvent.keyDown(back, { key: 'Escape' })
  expect(closeSettings).not.toHaveBeenCalled()
  expect(actions.close).not.toHaveBeenCalled()
  expect(document.activeElement).toBe(within(rowFor('standard')).getByRole('button'))
})

it('clears an open viewer when the settings section unmounts', () => {
  const actions = view({ view: { id: 'standard', title: 'standard', content: '[]\n' } })
  cleanup()
  expect(actions.closeView).toHaveBeenCalledOnce()
})

it('shows roster errors without hiding the roster', () => {
  view({
    error: 'Roster stale',
    rows: [
      { id: 'broken', isDefault: false, broken: 'Missing plugin' },
      { id: 'mine', name: 'Mine', isDefault: false },
    ],
  })
  expect(screen.getAllByRole('alert').map(node => node.textContent)).toEqual(['Roster stale', 'Missing plugin'])
  openDetail('mine')
  expect(screen.getByRole('alert').textContent).toBe('Roster stale')
})

it.each([
  ['standard', en.presetStandardName, 'How it works', 'Fix a bug'],
  ['ptc', en.presetPtcName, 'How tools are called', 'Check a set of configuration files'],
  ['minimal', en.presetMinimalName, 'What is included', 'Compare performance on a small bug fix'],
  ['cordis', en.presetCordisName, 'What you can create', 'Add a UI'],
  ['vc-curator', en.presetVcCuratorName, 'Online and local sources', 'Find images from mixed sources'],
  ['vc-wallpaper', en.presetVcWallpaperName, 'Import and plan', 'Compose from an original'],
])('opens detail tabs and lazy-renders guide panels for %s without changing default', async (id, name, heading, exampleTitle) => {
  let resolveYaml!: () => void
  const actions = view({ rows: [{ id, isDefault: false }] })
  actions.view.mockImplementationOnce(presetId => new Promise<void>((resolve) => {
    resolveYaml = () => {
      actions.store.set({ ...actions.store.getSnapshot(), view: { id: presetId, title: presetId, content: `- id: ${presetId}\n` } })
      resolve()
    }
  }))
  openDetail(id)
  expect(screen.getByRole('heading', { name })).toBeTruthy()
  expect(screen.getByRole('heading', { name: heading })).toBeTruthy()
  const usageTab = screen.getByRole('tab', { name: en.howToUse })
  fireEvent.click(usageTab)
  expect(usageTab.getAttribute('aria-selected')).toBe('true')
  expect(screen.getByRole('heading', { name: exampleTitle })).toBeTruthy()
  const yamlTab = screen.getByRole('tab', { name: en.view })
  fireEvent.click(yamlTab)
  expect(screen.getByRole('status').textContent).toBe(en.loadingConfig)
  await act(async () => { resolveYaml() })
  await waitFor(() => { expect(actions.view).toHaveBeenCalledWith(id) })
  expect(document.querySelector('pre')?.textContent).toBe(`- id: ${id}`)
  expect(actions.makeDefault).not.toHaveBeenCalled()
})

it('preserves visited detail tab DOM and scroll position while switching tabs', async () => {
  const writeText = vi.fn(async () => {})
  vi.stubGlobal('navigator', { clipboard: { writeText } })
  view()
  openDetail('standard')
  expect(screen.queryByText('Fix a bug')).toBeNull()
  fireEvent.click(screen.getByRole('tab', { name: en.howToUse }))
  const usagePanel = screen.getByRole('tabpanel', { name: en.howToUse })
  fireEvent.click(within(usagePanel).getAllByRole('button', { name: en.guideCopy })[0]!)
  await waitFor(() => { expect(writeText).toHaveBeenCalledWith(expect.stringContaining('Find out why submitting')) })
  expect(within(usagePanel).getByRole('button', { name: en.guideCopied })).toBeTruthy()
  usagePanel.scrollTop = 80
  fireEvent.click(screen.getByRole('tab', { name: en.modeExplanation }))
  expect(usagePanel.isConnected).toBe(true)
  fireEvent.click(screen.getByRole('tab', { name: en.howToUse }))
  expect(screen.getByRole('tabpanel', { name: en.howToUse })).toBe(usagePanel)
  expect(usagePanel.scrollTop).toBe(80)
})

it('does not attach built-in guide tabs to named or unknown presets', () => {
  view({ rows: [{ id: 'ptc', name: 'My PTC', isDefault: false }, { id: 'third-party', isDefault: false }] })
  openDetail('ptc')
  expect(screen.queryByRole('tab', { name: en.modeExplanation })).toBeNull()
  expect(screen.queryByRole('tab', { name: en.howToUse })).toBeNull()
})

it.each([false, true])('only enables the description tooltip when the description overflows: %s', (overflow) => {
  vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockReturnValue(overflow ? 100 : 36)
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(36)
  const disconnect = vi.spyOn(ResizeObserver.prototype, 'disconnect')
  vi.useFakeTimers()
  view({ rows: [{ id: 'mine', isDefault: false, description: 'Preset description' }] })
  const description = screen.getByText('Preset description')
  fireEvent.pointerEnter(description)
  act(() => { vi.advanceTimersByTime(400) })
  expect(screen.queryByRole('tooltip')?.textContent ?? null).toBe(overflow ? 'Preset description' : null)
  fireEvent.pointerLeave(description)
  const disconnectsBeforeCleanup = disconnect.mock.calls.length
  cleanup()
  expect(disconnect.mock.calls.length - disconnectsBeforeCleanup).toBe(1)
})

it('renders descriptions and opens detail view without ResizeObserver', () => {
  vi.stubGlobal('ResizeObserver', undefined)
  const actions = view({ rows: [{ id: 'mine', name: 'Mine', isDefault: false, description: 'Preset description' }] })
  expect(screen.getByText('Preset description')).toBeTruthy()
  openDetail('mine')
  fireEvent.click(screen.getByRole('button', { name: en.setDefault }))
  expect(actions.makeDefault).toHaveBeenCalledWith('mine')
})
