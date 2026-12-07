/** Theme settings section registration and Host-backed preference updates. */
import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { SlotRegistry } from '@deepseek-ai/dsh-client-ui-renderer/client'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { TestRemote, stubConfigForm } from '@deepseek-ai/dsh-client-test-runtime'
import { apply as settingsApply, inject as settingsInject } from '@deepseek-ai/dsh-client-ui-settings/client'
import { apply, inject, SETTINGS_NS, ThemeRuntime } from '@deepseek-ai/dsh-client-ui-theme/client'
import { THEME_SETTINGS_NAMESPACE, ThemeSettingsSchema, type ThemeSettings } from '../src/theme-settings.ts'
import { ThemeSettingsPage, type ThemeSettingsPageInjected } from '../src/client/ThemeSettingsPage.tsx'
import type { createThemePageStore } from '../src/client/settings-store.ts'
import type { ThemeSnapshot } from '@deepseek-ai/dsh-client-ui-theme/client'
import type { SlotRendererHost } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { Shortcuts, ShortcutContext, ShortcutFixedInput, ShortcutGesture, ShortcutPlatform } from '@deepseek-ai/dsh-client-shortcuts/client'
import { bindingKey, normalizeBinding, presentBinding } from '@deepseek-ai/dsh-client-shortcuts/protocol'
import { ShortcutRegistry } from '../../shortcuts/src/client/registry.ts'

const SLOT = 'settings.section'

async function bench(isLoopback = true) {
  const ctx = new Context()
  await ctx.plugin(SlotRegistry).await()
  const locale = new LocaleRuntime(ctx)
  locale.setLocale('zh')
  ctx.provide('locale', locale)
  const section: Record<string, unknown> = {
    codeFontSize: 11, terminalFontSize: 13, textFontFamily: '', codeFontFamily: '', terminalFontFamily: '', preference: 'system', fontSize: 14, accent: 'iris', themeSet: 'official', glideDuration: 220, fontFamily: 'system', corners: 'standard', sessionLoader: 'orbit',
  }
  const namespace = () => ({
    ns: THEME_SETTINGS_NAMESPACE, schema: ThemeSettingsSchema.toJSON(), value: { ...section },
    autoGenerate: true, applies: 'live' as const, secrets: [], revision: 0,
  })
  const describe = vi.fn(() => Promise.resolve({
    ok: true as const, value: { writable: true, hasDocument: true, namespaces: [namespace()] },
  }))
  const mutate = vi.fn((_ns: string, ops: { path: string[]; value: unknown }[]) => {
    for (const op of ops) section[op.path[0]!] = op.value
    return Promise.resolve({ ok: true as const, value: namespace() })
  })
  const events = new TestRemote(ctx, { settings: { describe, mutate } })
  events.$host = { home: undefined, isLoopback }
  await ctx.plugin({ inject: [...settingsInject], apply: settingsApply }).await()
  return { ctx, slots: ctx.get('slots') as SlotRegistry, locale, describe, mutate, events,
    setHostSection: (next: Record<string, unknown>) => { Object.assign(section, next) } }
}

function declareSection(slots: SlotRegistry): () => void {
  return slots.register(
    { name: 'root', children: { [SLOT]: { kind: 'list', scope: 'root' } } } as never,
    () => null,
  )
}

function faceOf(slots: SlotRegistry) {
  const entry = slots.entries(SLOT).find(row => row.component === ThemeSettingsPage)!
  const instance = (entry.store as ReturnType<typeof createThemePageStore>).create()
  const injectPage = entry.inject as NonNullable<typeof entry.inject>
    & ((actions: typeof instance.actions) => ThemeSettingsPageInjected)
  const face = injectPage(instance.actions)
  return { entry, instance, face }
}

/** Deliver the keyboard service's arbitrated input while keeping its real catalog and bindings. */
function fontKeyboard(ctx: Context, runtime: Shortcuts['runtime'] = 'desktop', platform: ShortcutPlatform = 'macos') {
  onTestFinished(() => ctx.fiber.dispose())
  const registry = new ShortcutRegistry(runtime, platform)
  const listeners = new Set<(input: ShortcutFixedInput) => void>()
  const shortcuts: Pick<Shortcuts, 'runtime' | 'platform' | 'registerFixed' | 'describeBinding' | 'observeFixedInput'> = {
    runtime, platform,
    registerFixed: command => registry.registerFixed(command),
    describeBinding: (candidate) => {
      const binding = candidate === null ? null : normalizeBinding(candidate, platform)
      return { binding, keys: presentBinding(binding, platform).keys, issue: null, conflicts: [] }
    },
    observeFixedInput: (listener) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
  }
  ctx.provide('shortcuts', shortcuts)
  return {
    registry,
    press: (gesture: Partial<ShortcutGesture> = {}, context: Partial<ShortcutContext> = {}) => {
      const consume = vi.fn()
      for (const listener of listeners) listener({
        type: 'keydown', consume,
        gesture: { code: 'Equal', meta: platform === 'macos', control: platform !== 'macos', alt: true,
          shift: false, repeat: false, composing: false, defaultPrevented: false, ...gesture },
        context: { region: 'page', modal: null, target: null, ...context },
      })
      return consume
    },
    reset: () => { for (const listener of listeners) listener({ type: 'reset' }) },
  }
}

/** Isolate theme write outcomes behind the same registered keyboard input. */
async function keyboardTheme(host = stubConfigForm<ThemeSettings>()) {
  const ctx = new Context()
  ctx.provide('locale', new LocaleRuntime(ctx))
  const keyboard = fontKeyboard(ctx)
  const events: ThemeSnapshot[] = []
  ctx.on('theme/change', (snapshot) => { events.push(snapshot) })
  await ctx.plugin({ apply: (scope) => {
    scope.provide('theme', new ThemeRuntime(scope, host.scope))
  } }).await()
  return { theme: ctx.get('theme') as ThemeRuntime, keyboard, events, host }
}

describe('ui-theme apply', () => {
  it('publishes the useTheme standard prop over the live snapshot and withdraws it with the plugin', async () => {
    const b = await bench()
    declareSection(b.slots)
    let host: SlotRendererHost | undefined
    b.slots.install({ renderRoot: (value) => { host = value; return null } })
    void b.slots.renderSlot('root', {})
    if (host === undefined) throw new Error('the root renderer did not receive its host')
    const root = host.root
    const fiber = b.ctx.plugin({ inject: [...inject], apply })
    await fiber.await()
    const theme = b.ctx.get('theme') as ThemeRuntime
    const source = root.getSnapshot().hooks['theme']
    if (source === undefined) throw new Error('ui-theme did not publish its theme source')
    expect(source.getSnapshot()).toBe(theme.getTheme())
    const changed = vi.fn()
    const unsubscribe = source.subscribe(changed)
    theme.setTheme('dark')
    expect(changed).toHaveBeenCalledOnce()
    expect(source.getSnapshot()).toBe(theme.getTheme())
    unsubscribe()
    theme.setTheme('light')
    expect(changed).toHaveBeenCalledOnce()
    await fiber.dispose()
    expect(root.getSnapshot().hooks['theme']).toBeUndefined()
    await b.ctx.fiber.dispose()
  })

  it('steps all font sizes in one settings mutation and one snapshot', async () => {
    const { theme, keyboard, events, host } = await keyboardTheme()
    keyboard.press()
    expect(theme.getTheme().fontSizes).toEqual({ text: 15, code: 12, terminal: 14 })
    expect(host.mutate).toHaveBeenCalledExactlyOnceWith([
      { op: 'set', path: ['fontSize'], value: 15 },
      { op: 'set', path: ['codeFontSize'], value: 12 },
      { op: 'set', path: ['terminalFontSize'], value: 14 },
    ])
    expect(host.set).not.toHaveBeenCalled()
    expect(events).toHaveLength(1)
    expect(events[0]?.fontSizes).toEqual({ text: 15, code: 12, terminal: 14 })
  })

  it('continues stepping other font roles when one has reached its own limit', async () => {
    const { theme, keyboard, host } = await keyboardTheme()
    theme.setFontSize('text', 22)
    theme.setFontSize('code', 10)
    theme.setFontSize('terminal', 20)
    keyboard.press()
    expect(theme.getTheme().fontSizes).toEqual({ text: 22, code: 11, terminal: 20 })
    expect(host.mutate).toHaveBeenCalledExactlyOnceWith([
      { op: 'set', path: ['codeFontSize'], value: 11 },
    ])
    keyboard.press({ code: 'Minus' })
    expect(theme.getTheme().fontSizes).toEqual({ text: 21, code: 10, terminal: 19 })
    keyboard.press({ code: 'Minus' })
    expect(theme.getTheme().fontSizes).toEqual({ text: 20, code: 10, terminal: 18 })
    expect(host.mutate).toHaveBeenLastCalledWith([
      { op: 'set', path: ['fontSize'], value: 20 },
      { op: 'set', path: ['terminalFontSize'], value: 18 },
    ])
  })

  it('adopts all durable font sizes together after a refused batch settles', async () => {
    const host = stubConfigForm<ThemeSettings>()
    const section: ThemeSettings = { accent: 'iris', themeSet: 'official', glideDuration: 220, fontFamily: 'system', corners: 'standard', sessionLoader: 'orbit', preference: 'system', fontSize: 14, codeFontSize: 11, terminalFontSize: 13,
      textFontFamily: '', codeFontFamily: '', terminalFontFamily: '' }
    host.publish({ status: 'ready', value: section, revision: 1, writable: true })
    const { theme, keyboard } = await keyboardTheme(host)
    const write = Promise.withResolvers<boolean>()
    host.mutate.mockReturnValue(write.promise)
    keyboard.press()
    host.publish({ value: section, revision: 2 })
    expect(theme.getTheme().fontSizes).toEqual({ text: 15, code: 12, terminal: 14 })
    write.resolve(false)
    await vi.waitFor(() => { expect(theme.getTheme().fontSizes).toEqual({ text: 14, code: 11, terminal: 13 }) })
  })

  it.each(['macos', 'windows', 'linux'] as const)('shares %s font shortcuts with the settings control and durable values', async (platform) => {
    const b = await bench()
    const keyboard = fontKeyboard(b.ctx, 'desktop', platform)
    declareSection(b.slots)
    const fiber = b.ctx.plugin({ inject: [...inject], apply })
    await fiber.await()
    const theme = b.ctx.get('theme') as ThemeRuntime
    const { instance, face } = faceOf(b.slots)

    expect(keyboard.press()).toHaveBeenCalledOnce()
    expect(theme.getTheme().fontSizes).toEqual({ text: 15, code: 12, terminal: 14 })
    keyboard.press({ shift: true }, { region: 'editable' })
    expect(instance.getSnapshot().fontSizes).toEqual({ text: 16, code: 13, terminal: 15 })
    keyboard.press({ code: 'Minus' })
    expect(instance.getSnapshot().fontSizes).toEqual({ text: 15, code: 12, terminal: 14 })
    face.setRoleFontSize('text', 20)
    keyboard.press()
    expect(theme.getTheme().fontSizes).toEqual({ text: 21, code: 13, terminal: 15 })
    await vi.waitFor(() => { expect(b.mutate).toHaveBeenCalledTimes(5) })
    expect(b.mutate.mock.calls.at(-1)?.[1]).toEqual([
      { op: 'set', path: ['fontSize'], value: 21 },
      { op: 'set', path: ['codeFontSize'], value: 13 },
      { op: 'set', path: ['terminalFontSize'], value: 15 },
    ])
    expect(theme.getTheme().fontSizes).toEqual({ text: 21, code: 13, terminal: 15 })

    await fiber.dispose()
    expect(keyboard.registry.fixedCatalog.getSnapshot()).toEqual([])
    expect(keyboard.press()).not.toHaveBeenCalled()
    expect(theme.getTheme().fontSizes.text).toBe(21)
    await b.ctx.fiber.dispose()
  })

  it('presents both desktop font actions with their accepted physical combinations', async () => {
    const b = await bench()
    const keyboard = fontKeyboard(b.ctx)
    await b.ctx.plugin({ inject: [...inject], apply }).await()
    expect(keyboard.registry.fixedCatalog.getSnapshot().map(row => ({
      label: row.label, keys: row.keys, bindings: row.bindings.map(bindingKey),
    }))).toMatchInlineSnapshot(`
      [
        {
          "bindings": [
            "alt+meta+Equal",
            "alt+shift+meta+Equal",
          ],
          "keys": [
            "⌥",
            "⌘",
            "=",
          ],
          "label": "增大字号",
        },
        {
          "bindings": [
            "alt+meta+Minus",
          ],
          "keys": [
            "⌥",
            "⌘",
            "-",
          ],
          "label": "减小字号",
        },
      ]
    `)
    await b.ctx.fiber.dispose()
  })

  it('consumes font shortcuts at either size limit without persisting another write', async () => {
    const b = await bench()
    const keyboard = fontKeyboard(b.ctx)
    await b.ctx.plugin({ inject: [...inject], apply }).await()
    const theme = b.ctx.get('theme') as ThemeRuntime
    theme.setFontSize('text', 22)
    theme.setFontSize('code', 16)
    theme.setFontSize('terminal', 20)
    await vi.waitFor(() => { expect(b.mutate).toHaveBeenCalledTimes(3) })
    expect(keyboard.press()).toHaveBeenCalledOnce()
    expect(keyboard.press({ shift: true })).toHaveBeenCalledOnce()
    theme.setFontSize('text', 10)
    theme.setFontSize('code', 10)
    theme.setFontSize('terminal', 10)
    await vi.waitFor(() => { expect(b.mutate).toHaveBeenCalledTimes(6) })
    expect(keyboard.press({ code: 'Minus' })).toHaveBeenCalledOnce()
    expect(theme.getTheme().fontSizes).toEqual({ text: 10, code: 10, terminal: 10 })
    expect(b.mutate).toHaveBeenCalledTimes(6)
    await b.ctx.fiber.dispose()
  })

  it('leaves browser zoom and locally owned input unchanged', async () => {
    const browser = await bench()
    const web = fontKeyboard(browser.ctx, 'web')
    await browser.ctx.plugin({ inject: [...inject], apply }).await()
    expect(web.registry.fixedCatalog.getSnapshot()).toEqual([])
    expect(web.press()).not.toHaveBeenCalled()
    await browser.ctx.fiber.dispose()

    const b = await bench()
    const keyboard = fontKeyboard(b.ctx)
    await b.ctx.plugin({ inject: [...inject], apply }).await()
    for (const gesture of [
      { composing: true }, { defaultPrevented: true }, { repeat: true }, { alt: false },
      { meta: false }, { control: true }, { code: 'KeyA' }, { code: 'Minus', shift: true },
    ]) expect(keyboard.press(gesture)).not.toHaveBeenCalled()
    expect(keyboard.press({}, { region: 'terminal' })).not.toHaveBeenCalled()
    keyboard.reset()
    expect((b.ctx.get('theme') as ThemeRuntime).getTheme().fontSizes.text).toBe(14)
    expect(b.mutate).not.toHaveBeenCalled()
    await b.ctx.fiber.dispose()
  })

})

describe('ui-theme settings section', () => {
  it('registers after or before the shell declaration, with localized navigation copy', async () => {
    expect(inject).toEqual(['slots', 'locale', 'remote', 'configForms'])
    const before = await bench()
    declareSection(before.slots)
    await before.ctx.plugin({ inject: [...inject], apply }).await()
    expect(before.slots.entries(SLOT)).toHaveLength(1)
    expect(faceOf(before.slots).entry.options).toMatchObject({ id: 'appearance-theme', order: 5 })
    expect(before.locale.bind(SETTINGS_NS)('page.title')).toBe('外观主题')
    before.locale.setLocale('en')
    expect(before.locale.bind(SETTINGS_NS)('page.title')).toBe('Appearance theme')

    const after = await bench()
    await after.ctx.plugin({ inject: [...inject], apply }).await()
    expect(after.slots.entries(SLOT)).toHaveLength(0)
    declareSection(after.slots)
    await Promise.resolve()
    expect(after.slots.entries(SLOT)).toHaveLength(1)
  })

  it('mirrors snapshots and sends every page choice through the theme service', async () => {
    const b = await bench()
    declareSection(b.slots)
    await b.ctx.plugin({ inject: [...inject], apply }).await()
    const theme = b.ctx.get('theme') as ThemeRuntime
    theme.setTheme('dark')
    const { instance, face } = faceOf(b.slots)
    expect(instance.getSnapshot().preference).toBe('dark')
    face.setAccent('ocean')
    face.setThemeSet('current')
    face.setFontFamily('inter')
    face.setCorners('soft')
    face.setFontSize(16)
    face.setSessionLoader('dots')
    expect(theme.getTheme()).toMatchObject({ accent: 'ocean', themeSet: 'current', fontFamily: 'inter', corners: 'soft', sessionLoader: 'dots', fontSize: 16 })
    expect(instance.getSnapshot()).toMatchObject({ accent: 'ocean', themeSet: 'current', fontFamily: 'inter', corners: 'soft', sessionLoader: 'dots', fontSize: 16 })
    await vi.waitFor(() => { expect(b.mutate).toHaveBeenCalledTimes(7) })
  })

  it('adopts Host updates and keeps non-loopback changes process-local', async () => {
    const b = await bench()
    b.setHostSection({ preference: 'dark', accent: 'forest', fontFamily: 'noto-sans-sc' })
    b.events.emit('settings/document-updated', [THEME_SETTINGS_NAMESPACE, 0])
    await b.ctx.plugin({ inject: [...inject], apply }).await()
    const theme = b.ctx.get('theme') as ThemeRuntime
    await vi.waitFor(() => { expect(theme.getTheme().accent).toBe('forest') })
    expect(theme.getTheme().fontFamily).toBe('noto-sans-sc')
    const remote = await bench(false)
    await remote.ctx.plugin({ inject: [...inject], apply }).await()
    const remoteTheme = remote.ctx.get('theme') as ThemeRuntime
    remoteTheme.setTheme('dark')
    await vi.waitFor(() => {
      expect(remote.mutate).toHaveBeenCalledWith(THEME_SETTINGS_NAMESPACE, [{ op: 'set', path: ['preference'], value: 'dark' }], 0)
    })
  })

  it('recovers after section collapse and removes its entry and copy on disposal', async () => {
    const b = await bench()
    const host = declareSection(b.slots)
    const fiber = b.ctx.plugin({ inject: [...inject], apply })
    await fiber.await()
    expect(b.slots.entries(SLOT)).toHaveLength(1)
    host()
    expect(b.slots.entries(SLOT)).toHaveLength(0)
    declareSection(b.slots)
    await Promise.resolve()
    expect(b.slots.entries(SLOT)).toHaveLength(1)
    await fiber.dispose()
    expect(b.slots.entries(SLOT)).toHaveLength(0)
    expect(b.locale.bind(SETTINGS_NS)('page.title')).toBe('page.title')
  })
})
