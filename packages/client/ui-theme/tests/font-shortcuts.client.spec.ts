// @vitest-environment jsdom
/** Whole-window zoom references never mutate the independent typography preferences. */
import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { stubConfigForm } from '@deepseek-ai/dsh-client-test-runtime'
import { ThemeRuntime, type ThemeSnapshot, type ThemeSettings } from '../src/client/index.ts'
import type { Shortcuts, ShortcutContext, ShortcutFixedInput, ShortcutGesture, ShortcutPlatform } from '@deepseek-ai/dsh-client-shortcuts/client'
import { bindingKey, normalizeBinding, presentBinding } from '@deepseek-ai/dsh-client-shortcuts/protocol'
import { ShortcutRegistry } from '../../shortcuts/src/client/registry.ts'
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
        gesture: { code: 'Equal', meta: platform === 'macos', control: platform !== 'macos', alt: false,
          shift: false, repeat: false, composing: false, defaultPrevented: false, ...gesture },
        context: { region: 'page', modal: null, target: null, ...context },
      })
      return consume
    },
    reset: () => { for (const listener of listeners) listener({ type: 'reset' }) },
  }
}

/** Isolate theme write outcomes behind the same registered keyboard input. */
async function keyboardTheme(host = stubConfigForm<ThemeSettings>(), platform: ShortcutPlatform = 'macos', runtime: Shortcuts['runtime'] = 'desktop') {
  const ctx = new Context()
  ctx.provide('locale', new LocaleRuntime(ctx))
  const keyboard = fontKeyboard(ctx, runtime, platform)
  const events: ThemeSnapshot[] = []
  ctx.on('theme/change', (snapshot) => { events.push(snapshot) })
  await ctx.plugin({ apply: (scope) => {
    scope.provide('theme', new ThemeRuntime(scope, host.scope))
  } }).await()
  return { theme: ctx.get('theme') as ThemeRuntime, keyboard, events, host }
}

function expectFontCommands(registry: ShortcutRegistry, platform: ShortcutPlatform): void {
  const primaryAlt = platform === 'macos' ? 'alt+meta' : 'control+alt'
  const primaryAltShift = platform === 'macos' ? 'alt+shift+meta' : 'control+alt+shift'
  expect(registry.fixedCatalog.getSnapshot().map(command => ({
    id: command.id, bindings: command.bindings.map(bindingKey),
  }))).toEqual([
    { id: 'fontSize.increase', bindings: [`${primaryAlt}+Equal`, `${primaryAltShift}+Equal`] },
    { id: 'fontSize.decrease', bindings: [`${primaryAlt}+Minus`] },
  ])
}

describe('native application zoom ownership', () => {
  it.each(['macos', 'windows', 'linux'] as const)('leaves native zoom keys on %s without changing font preferences', async (platform) => {
    const { theme, keyboard, events, host } = await keyboardTheme(undefined, platform)
    const before = theme.getTheme().fontSizes
    for (const code of ['Equal', 'Minus', 'Digit0', 'NumpadAdd', 'NumpadSubtract', 'Numpad0']) {
      expect(keyboard.press({ code })).not.toHaveBeenCalled()
    }
    expect(keyboard.press({ code: 'Equal', shift: true })).not.toHaveBeenCalled()
    expectFontCommands(keyboard.registry, platform)
    expect(theme.getTheme().fontSizes).toEqual(before)
    expect(host.mutate).not.toHaveBeenCalled()
    expect(host.set).not.toHaveBeenCalled()
    expect(events).toEqual([])
  })

  it('keeps manual font controls independent and does not reserve browser zoom', async () => {
    const { theme, keyboard, host } = await keyboardTheme(undefined, 'windows', 'web')
    theme.setFontSize('text', 22)
    theme.setFontSize('code', 10)
    theme.setFontSize('terminal', 20)
    expect(theme.getTheme().fontSizes).toEqual({ text: 22, code: 10, terminal: 20 })
    expect(host.set).toHaveBeenCalledTimes(3)
    expect(keyboard.registry.fixedCatalog.getSnapshot()).toEqual([])
  })

  it('does not take ownership of native shortcuts during theme creation or disposal', async () => {
    const ctx = new Context()
    ctx.provide('locale', new LocaleRuntime(ctx))
    const keyboard = fontKeyboard(ctx)
    await ctx.plugin({ apply: (scope) => { scope.provide('theme', new ThemeRuntime(scope, stubConfigForm<ThemeSettings>().scope)) } }).await()
    expectFontCommands(keyboard.registry, 'macos')
    await ctx.fiber.dispose()
    expect(keyboard.registry.fixedCatalog.getSnapshot()).toEqual([])
  })
})
