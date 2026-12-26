// @vitest-environment jsdom
/**
 * Settings shell registration inside the assembled web client: the shell
 * occupies the `sidebar.settings` hole ui-sidebar declares, its ledger
 * projections read the product's real sections, its connection control is the
 * roster's Connection, and it survives a Loader rebuild of the declarer.
 */
import { describe, expect, onTestFinished, vi } from 'vitest'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import { createClientTest, type TestClient, webApp } from '@deepseek-ai/dsh-client-test-runtime/src/assembly/index.ts'
import { ok } from '@deepseek-ai/dsh-remote-mock'
import { inject } from '../src/client/index.ts'
import type { SettingsRootInjected } from '../src/client/shell-contract.ts'
import { createSettingsShellStore } from '../src/client/shell-store.ts'
import { SettingsRoot } from '../src/client/SettingsRoot.tsx'
import { SettingsPage } from '../src/client/SettingsPage.tsx'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type { DesktopUpdatePresentation } from '../src/types.ts'

const SELF = '@deepseek-ai/dsh-client-ui-settings-general'
const SIDEBAR = '@deepseek-ai/dsh-client-ui-sidebar'
const it = createClientTest({ roster: webApp })
const withoutSettingsAccess = createClientTest({ roster: webApp }, { access: action => action !== 'settings/describe' })
/** The whole roster's first boot pays the cold module transform of every plugin package. */
const COLD_BOOT_TIMEOUT_MS = 60_000

function injectedOf(c: TestClient): SettingsRootInjected {
  const entry = c.ctx.slots.entries('sidebar.settings')[0]!
  return (entry.inject as () => SettingsRootInjected)()
}

/** The slots this package declares, through the shell or the `settings.section.view` Factory. */
const CHILD_SPECS = {
  'settings.launcher': { kind: 'single', scope: 'root' },
  'settings.notice': { kind: 'single', scope: 'root' },
  'settings.trigger': { kind: 'single', scope: 'root' },
  'settings.header': { kind: 'single', scope: 'root' },
  'settings.action': { kind: 'list', scope: 'root' },
  'settings.close': { kind: 'single', scope: 'root' },
  'settings.section': { kind: 'list', scope: 'root' },
  'settings.section.icon': { kind: 'list', scope: 'root', inline: true },
  'settings.onboarding': { kind: 'list', scope: 'root' },
} as const
const CHILD_NAMES = Object.keys(CHILD_SPECS) as Array<keyof typeof CHILD_SPECS>

/**
 * Section ids the web-app roster registers, in nav order: this package, then
 * ui-settings-models, ui-settings-plugins, ui-agent-preset, ui-settings-mcp and ui-settings-skills. A plugin
 * adding a section changes this list.
 */
const PRODUCT_SECTIONS: readonly string[] = [
  'account', 'general', 'appearance-theme', 'models', 'plugins', 'agent-presets', 'remote-connection', 'mcp', 'skills', 'archived-sessions',
]
/** Onboarding steps the web-app roster registers, in coordinator order; both come from ui-settings-models. */
const PRODUCT_ONBOARDING: readonly { id: string; order: number }[] = [
  { id: 'welcome-notice', order: -100 },
  { id: 'deepseek-official', order: 0 },
]

describe('ui-settings-general shell', () => {
  it('preloads each resource once per dialog, follows invalidations, and releases pins on close', async ({ start }) => {
    const c = await start()
    const settings = injectedOf(c)
    const preload = vi.fn<(id: string, signal: AbortSignal) => void>()
    const offPreload = c.ctx.on('settings/preload', preload)
    onTestFinished(() => { offPreload() })
    const mcp = c.ctx.resources.source('dsh-resource://mcp-servers/list')
    const skills = c.ctx.resources.source('dsh-resource://skill-inventory/list?workspace=')
    settings.preloadSection('mcp')
    expect(preload).not.toHaveBeenCalled()
    const firstVisit = mcp.subscribe(vi.fn())
    onTestFinished(firstVisit)
    await vi.waitFor(() => { expect(mcp.getSnapshot().status).toBe('live') })
    firstVisit()
    const secondVisit = mcp.subscribe(vi.fn())
    onTestFinished(secondVisit)
    await vi.waitFor(() => { expect(mcp.getSnapshot().status).toBe('live') })
    secondVisit()
    await c.flush()
    expect(c.mock.remote.mcpSettings.list).toHaveBeenCalledTimes(2)
    c.mock.remote.mcpSettings.list.mockClear()
    settings.openSettings()
    settings.preloadSection('missing-section')
    settings.preloadSection('mcp')
    settings.preloadSection('skills')
    settings.preloadSection('mcp')
    settings.preloadSection('skills')
    await vi.waitFor(() => {
      expect(mcp.getSnapshot().status).toBe('live')
      expect(skills.getSnapshot().status).toBe('live')
    })
    expect(preload).toHaveBeenCalledTimes(2)
    expect(c.mock.remote.mcpSettings.list).toHaveBeenCalledOnce()
    expect(c.mock.remote.skillManagement.list).toHaveBeenCalledExactlyOnceWith('')
    const leave = mcp.subscribe(vi.fn())
    leave()
    const revisit = mcp.subscribe(vi.fn())
    revisit()
    expect(c.mock.remote.mcpSettings.list).toHaveBeenCalledOnce()
    const latest = {
      servers: [],
      defaults: {
        serverName: 'refreshed', transport: 'stdio' as const, command: '', args: [], cwd: '', url: '', env: {}, headers: {},
        toolCallTimeoutMs: 60000,
        reconnect: { enabled: true, initialDelayMs: 500, maxDelayMs: 30000, maxAttempts: 10 },
      },
    }
    c.mock.remote.mcpSettings.list.mockResolvedValue(ok(latest))
    c.mock.streams.push('$events', { type: 'emit', event: 'mcp-settings/changed', args: [] })
    await vi.waitFor(() => { expect(mcp.getSnapshot().value).toEqual(latest) })
    expect(c.mock.remote.mcpSettings.list).toHaveBeenCalledTimes(2)
    const signals = preload.mock.calls.map(([, signal]) => signal)
    settings.closeSettings(false)
    await vi.waitFor(() => {
      expect(signals.every(signal => signal.aborted)).toBe(true)
      expect(mcp.getSnapshot().value).toBeUndefined()
      expect(skills.getSnapshot().value).toBeUndefined()
    })
    c.mock.streams.push('$events', { type: 'emit', event: 'mcp-settings/changed', args: [] })
    await c.flush()
    expect(c.mock.remote.mcpSettings.list).toHaveBeenCalledTimes(2)
    settings.openSettings()
    settings.preloadSection('mcp')
    await vi.waitFor(() => { expect(mcp.getSnapshot().status).toBe('live') })
    expect(c.mock.remote.mcpSettings.list).toHaveBeenCalledTimes(3)
    expect(preload.mock.calls.at(-1)?.[1].aborted).toBe(false)
    await c.unload(SELF)
    await c.flush()
    expect(preload.mock.calls.at(-1)?.[1].aborted).toBe(true)
    expect(mcp.getSnapshot().value).toBeUndefined()
  }, COLD_BOOT_TIMEOUT_MS)

  it('releases an unregistered page and prepares a replacement with the same id independently', async ({ start }) => {
    const c = await start()
    const settings = injectedOf(c)
    const preload = vi.fn<(id: string, signal: AbortSignal) => void>()
    const offPreload = c.ctx.on('settings/preload', preload)
    onTestFinished(() => { offPreload() })
    const remove = c.ctx.slots.register({ name: 'settings.section', id: 'cache-test', label: 'Cache test' }, () => null)
    settings.openSettings()
    settings.preloadSection('cache-test')
    settings.preloadSection('cache-test')
    expect(preload).toHaveBeenCalledOnce()
    const first = preload.mock.calls[0]![1]
    remove()
    await c.flush()
    expect(first.aborted).toBe(true)
    c.ctx.slots.register({ name: 'settings.section', id: 'cache-test', label: 'Replacement' }, () => null)
    settings.preloadSection('cache-test')
    expect(preload).toHaveBeenCalledTimes(2)
    const second = preload.mock.calls[1]![1]
    expect(second).not.toBe(first)
    expect(second.aborted).toBe(false)
    settings.closeSettings(false)
    await c.flush()
    expect(second.aborted).toBe(true)
  }, COLD_BOOT_TIMEOUT_MS)

  it('releases prepared resources when their contributing plugin unloads', async ({ start }) => {
    const c = await start()
    const settings = injectedOf(c)
    const preload = vi.fn<(id: string, signal: AbortSignal) => void>()
    const offPreload = c.ctx.on('settings/preload', preload)
    onTestFinished(() => { offPreload() })
    const mcp = c.ctx.resources.source('dsh-resource://mcp-servers/list')
    settings.openSettings()
    settings.preloadSection('mcp')
    await vi.waitFor(() => { expect(mcp.getSnapshot().status).toBe('live') })
    const signal = preload.mock.calls[0]![1]
    await c.unload('@deepseek-ai/dsh-client-ui-settings-mcp')
    await c.flush()
    expect(signal.aborted).toBe(true)
    expect(mcp.getSnapshot()).toEqual({ status: 'none', value: undefined, failure: undefined })
    settings.preloadSection('mcp')
    expect(preload).toHaveBeenCalledOnce()
  }, COLD_BOOT_TIMEOUT_MS)

  it('projects one navigation item for a shadowed section and restores its original label', async ({ start }) => {
    const c = await start()
    const rows = injectedOf(c).hooks.sections
    const original = rows.getSnapshot().find(row => row.id === 'general')!
    const remove = c.ctx.slots.register({ name: 'settings.section', id: 'general', priority: -1, label: 'Local settings' }, () => null)
    expect(rows.getSnapshot().filter(row => row.id === 'general')).toEqual([{ id: 'general', order: 0, label: 'Local settings' }])
    remove()
    expect(rows.getSnapshot().filter(row => row.id === 'general')).toEqual([original])
  }, COLD_BOOT_TIMEOUT_MS)

  it('shares one carrier subscription between both update locations and releases it on unload', async ({ start }) => {
    const initial = Promise.withResolvers<DesktopUpdatePresentation>()
    let publish: ((state: DesktopUpdatePresentation) => void) | undefined
    const off = vi.fn()
    const subscribe = vi.fn((listener: typeof publish) => { publish = listener; return off })
    const open = vi.fn(async () => {})
    vi.stubGlobal('dshDesktop', { protocolVersion: 1, updates: { status: () => initial.promise, subscribe, open } })
    onTestFinished(() => { vi.unstubAllGlobals(); initial.resolve({ phase: 'idle' }) })
    const c = await start()
    const row = injectedOf(c)
    const badge = (c.ctx.slots.entries('sidebar.toggle.badge')[0]!.inject as () => Pick<SettingsRootInjected, 'hooks'>)()
    expect(badge.hooks.desktopUpdate).toBe(row.hooks.desktopUpdate)
    expect(subscribe).toHaveBeenCalledOnce()
    const status = { phase: 'available' as const, version: '1.0.1' }
    publish!(status)
    expect(row.hooks.desktopUpdate.getSnapshot().presentation).toEqual(status)
    row.openDesktopUpdate()
    await c.flush()
    expect(open).toHaveBeenCalledOnce()
    await c.unload(SELF)
    await c.flush()
    expect(off).toHaveBeenCalledOnce()
    expect(c.ctx.slots.entries('sidebar.toggle.badge')).toHaveLength(0)
    publish!({ phase: 'error', version: status.version, failure: 'install' })
    expect(row.hooks.desktopUpdate.getSnapshot().presentation).toEqual(status)
  }, COLD_BOOT_TIMEOUT_MS)

  it('declares its services', () => {
    expect(inject).toEqual(['slots', 'locale', 'connection', 'remote', 'remote:settings', 'configForms', 'shortcuts', 'layout', 'settingsSearch', 'modules', 'remoteAccess'])
  })

  it('occupies sidebar.settings and shell.overlay, and declares every child slot', async ({ start }) => {
    const c = await start()
    expect(c.ctx.slots.entries('sidebar.settings').map(entry => entry.component)).toEqual([SettingsRoot])
    expect(c.ctx.slots.entries('shell.overlay').find(entry => entry.options.id === 'settings-modal')?.component).toBe(SettingsPage)
    for (const name of CHILD_NAMES) expect(c.ctx.slots.spec(name)).toEqual(CHILD_SPECS[name])
  }, COLD_BOOT_TIMEOUT_MS)

  it('keeps the active main panel untouched while opening and closing the settings modal', async ({ start }) => {
    const c = await start()
    const settings = injectedOf(c)
    const disposeTask = c.ctx.slots.register({ name: 'main', key: 'tasks' as MainPanelId }, () => null)
    for (const page of [null, 'plugins', 'tasks'] as const) {
      if (page !== null) c.ctx.layout.selectPanel(page as MainPanelId)
      settings.openSettings('models')
      expect(c.ctx.layout.panelInfo.getSnapshot().activePanelId).toBe(page)
      settings.closeSettings(false)
      expect(c.ctx.layout.panelInfo.getSnapshot().activePanelId).toBe(page)
    }
    disposeTask()
  })

  it('opens the shared settings dialog on a section through settingsNavigation and withdraws it with the shell', async ({ start }) => {
    const c = await start()
    const store = c.ctx.slots.entries('sidebar.settings')[0]!.store as ReturnType<typeof createSettingsShellStore>
    c.ctx.settingsNavigation.open({ section: 'models' })
    expect(store.create().getSnapshot()).toMatchObject({ open: true, activeId: 'models' })
    await c.unload(SELF)
    await c.flush()
    expect(c.ctx.get('settingsNavigation')).toBeUndefined()
  }, COLD_BOOT_TIMEOUT_MS)

  withoutSettingsAccess('leaves sidebar.settings unoccupied while the current Peer may not read the settings description', async ({ start }) => {
    const c = await start()
    expect(c.ctx.slots.entries('sidebar.settings')).toEqual([])
  }, COLD_BOOT_TIMEOUT_MS)

  it('projects the section ledger: product sections in order, defaults for bare rows, stable snapshots', async ({ start }) => {
    const c = await start()
    const { sections } = injectedOf(c).hooks
    const product = sections.getSnapshot()
    expect(product.map(row => row.id)).toEqual(PRODUCT_SECTIONS)
    c.ctx.slots.register({ name: 'settings.section', id: 'z', order: 1_000, label: 'Z' } as never, () => null)
    // No order and no label: both projection defaults apply, and order 0 sorts among the product rows.
    c.ctx.slots.register({ name: 'settings.section', id: 'a' } as never, () => null)
    const rows = sections.getSnapshot()
    expect(rows.at(-1)).toEqual({ id: 'z', order: 1_000, label: 'Z' })
    expect(rows.find(row => row.id === 'a')).toEqual({ id: 'a', order: 0, label: '' })
    expect(rows.map(row => row.order)).toEqual([...rows.map(row => row.order)].sort((x, y) => x - y))
    // Snapshot identity is stable until the ledger moves (uSES contract).
    expect(sections.getSnapshot()).toBe(rows)
    const listener = vi.fn()
    const off = sections.subscribe(listener)
    c.ctx.slots.register({ name: 'settings.section', id: 'b', order: 1, label: 'B' } as never, () => null)
    await Promise.resolve()
    expect(listener).toHaveBeenCalled()
    expect(sections.getSnapshot()).not.toBe(rows)
    off()
  })

  it('keeps Account settings reachable on Desktop before sign-in and after sign-out', async ({ start }) => {
    vi.stubGlobal('dshDesktop', {})
    onTestFinished(() => { vi.unstubAllGlobals() })
    const c = await start()
    const { sections } = injectedOf(c).hooks
    await c.mock.streams.opened('account/watch', 1)
    expect(sections.getSnapshot().map(row => row.id)).toEqual(PRODUCT_SECTIONS.filter(id => id !== 'remote-connection'))
    c.mock.streams.push('account/watch', { type: 'snapshot', state: { status: 'credential-stored', attempt: null } })
    await vi.waitFor(() => {
      expect(sections.getSnapshot().map(row => row.id)).toEqual(PRODUCT_SECTIONS.filter(id => id !== 'remote-connection'))
    })
    c.mock.streams.push('account/watch', { type: 'snapshot', state: { status: 'credential-stored', attempt: null } })
    await vi.waitFor(() => { expect(sections.getSnapshot().filter(row => row.id === 'account')).toHaveLength(1) })
    c.mock.streams.push('account/watch', { type: 'snapshot', state: { status: 'signed-out', attempt: null } })
    await vi.waitFor(() => { expect(sections.getSnapshot().map(row => row.id)).toEqual(PRODUCT_SECTIONS.filter(id => id !== 'remote-connection')) })
  })

  it('projects the roster Connection control without copying its state; reconnect opens a new $events generation', async ({ start }) => {
    const c = await start()
    const injected = injectedOf(c)
    expect(injected.hooks.connectionState).toBe(c.connection.state)
    expect(injected.hooks.connectionState.getSnapshot()).toBe('connected')
    injected.reconnect()
    await c.mock.streams.opened('$events', 2)
    await vi.waitFor(() => { expect(c.connection.state.getSnapshot()).toBe('connected') })
  })

  it('projects onboarding entries into stable coordinator order', async ({ start }) => {
    const c = await start()
    const { onboardingSteps } = injectedOf(c).hooks
    expect(onboardingSteps.getSnapshot()).toEqual(PRODUCT_ONBOARDING)
    c.ctx.slots.register({ name: 'settings.onboarding', id: 'credential', order: 0 } as never, () => null)
    c.ctx.slots.register({ name: 'settings.onboarding', id: 'welcome', order: -100 } as never, () => null)
    c.ctx.slots.register({ name: 'settings.onboarding', id: 'default-order' } as never, () => null)
    const steps = onboardingSteps.getSnapshot()
    expect(steps.filter(step => !PRODUCT_ONBOARDING.some(known => known.id === step.id))).toEqual([
      { id: 'welcome', order: -100 },
      { id: 'credential', order: 0 },
      { id: 'default-order', order: 0 },
    ])
    expect(onboardingSteps.getSnapshot()).toBe(steps)
    const listener = vi.fn()
    const off = onboardingSteps.subscribe(listener)
    c.ctx.slots.register({ name: 'settings.onboarding', id: 'later', order: 10 } as never, () => null)
    await Promise.resolve()
    expect(listener).toHaveBeenCalledOnce()
    off()
  })

  it('indexes feature-owned labels and removes a catalog entry when its contributor unloads', async ({ start }) => {
    const c = await start()
    const { searchEntries } = injectedOf(c).hooks
    const initial = searchEntries.getSnapshot()
    expect(searchEntries.getSnapshot()).toBe(initial)
    expect(initial.find(row => row.id === 'general.language')?.sectionId).toBe('general')
    expect(initial.find(row => row.id === 'catalog.appearance.font')?.target).toBe('#appearance-font-heading')
    const catalog = c.ctx.settingsSearch
    await c.unload('@deepseek-ai/dsh-client-ui-theme')
    await c.flush()
    expect(catalog.getSnapshot().some(row => row.sectionId === 'appearance-theme')).toBe(false)
  }, COLD_BOOT_TIMEOUT_MS)

  it('re-registers after the declarer reloads: the cascade removes the shell, the rebuilt declaration takes it back', async ({ start }) => {
    const c = await start()
    const before = c.ctx.slots.entries('sidebar.settings')[0]
    expect(before).toBeDefined()
    await c.reload(SIDEBAR)
    await c.flush()
    expect(c.ctx.slots.entries('sidebar.settings').map(entry => entry.component)).toEqual([SettingsRoot])
    expect(c.ctx.slots.entries('sidebar.settings')[0]).not.toBe(before)
    for (const name of CHILD_NAMES) expect(c.ctx.slots.spec(name)).toEqual(CHILD_SPECS[name])
  })

  it('unregisters the shell and collapses every child slot when its row unloads', async ({ start }) => {
    const c = await start()
    await c.unload(SELF)
    await c.flush()
    expect(c.ctx.slots.entries('sidebar.settings')).toHaveLength(0)
    for (const name of CHILD_NAMES) expect(c.ctx.slots.spec(name)).toBeUndefined()
  })
})
