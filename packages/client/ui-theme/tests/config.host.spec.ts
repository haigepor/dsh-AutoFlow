import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import type { IndexInjection, WebServer } from '@deepseek-ai/dsh-host-webserver'
import * as HostPlugin from '../src/index.ts'
import { liveConfig, omitsGeneratedPage } from '../../../settings/settings/tests/live-config.ts'
import { configurationFixture } from '../../../settings/settings/tests/configuration-fixture.ts'
import { plainConfig } from '../../../settings/settings/src/schema.ts'
import {
  DEFAULT_PREFERENCE, Config, apply, THEME_SETTINGS_NAMESPACE,
} from '@deepseek-ai/dsh-client-ui-theme'

/** The Peer an index render speaks for; this listener reads no field of it. */
const PAGE_PEER = { principal: { kind: 'owner' } } as Parameters<WebServer['renderIndex']>[1]


/** Collect the injection table the way an index render or boot payload does. */
function collect(ctx: Context): IndexInjection[] {
  const table: IndexInjection[] = []
  ctx.emit('webserver/index-inject', table, PAGE_PEER)
  return table
}

/** Narrow a theme style or script row and return its text. */
function rowText(row: IndexInjection | undefined): string {
  if (row?.kind !== 'script' && row?.kind !== 'style') throw new Error('expected a style or script row')
  return row.text
}

describe('ui-theme host', () => {
  it('registers, validates, and disposes the durable theme namespace with its fiber', async () => {
    const ctx = new Context()
    const configuration = await liveConfig(ctx, { Config, apply })
    const { fiber } = configuration
    expect(plainConfig(configuration.fiber.effectiveConfig)).toEqual({
      codeFontSize: 11, terminalFontSize: 13, textFontFamily: '', codeFontFamily: '', terminalFontFamily: '', preference: DEFAULT_PREFERENCE, fontSize: 14, accent: 'iris', themeSet: 'official', glideDuration: 220, fontFamily: 'system', corners: 'standard', sessionLoader: 'orbit',
    })
    await configuration.update({ codeFontSize: 11, terminalFontSize: 13, textFontFamily: '', codeFontFamily: '', terminalFontFamily: '', preference: 'dark', fontSize: 10, accent: 'ocean', themeSet: 'current', glideDuration: 300, fontFamily: 'inter', corners: 'soft', sessionLoader: 'dots' })
    expect(plainConfig(configuration.fiber.effectiveConfig)).toEqual({
      codeFontSize: 11, terminalFontSize: 13, textFontFamily: '', codeFontFamily: '', terminalFontFamily: '', preference: 'dark', fontSize: 10, accent: 'ocean', themeSet: 'current', glideDuration: 300, fontFamily: 'inter', corners: 'soft', sessionLoader: 'dots',
    })
    await configuration.update({ fontSize: 22 })
    expect(plainConfig(configuration.fiber.effectiveConfig)).toMatchObject({ fontSize: 22 })
    await expect(configuration.update({ preference: 'sepia' })).rejects.toThrow()
    await expect(configuration.update({ fontSize: 9 })).rejects.toThrow()
    await expect(configuration.update({ fontSize: 23 })).rejects.toThrow()
    await expect(configuration.update({ accent: 'unknown' })).rejects.toThrow()
    await expect(configuration.update({ fontFamily: 'unknown' })).rejects.toThrow()
    await expect(configuration.update({ corners: 'unknown' })).rejects.toThrow()
    await expect(configuration.update({ themeSet: 'unknown' })).rejects.toThrow()
    await expect(configuration.update({ glideDuration: 100 })).rejects.toThrow()
    await expect(configuration.update({ sessionLoader: 'unknown' })).rejects.toThrow()
    await fiber.dispose()
  })

  it('answers each collection with the current durable preference until disposal', async () => {
    const ctx = new Context()
    ctx.on('webserver/index-inject', (table) => {
      table.push({ kind: 'script', placement: 'head', text: 'window.afterTheme=true' })
    })
    const configuration = await liveConfig(ctx, { Config, apply })
    const { fiber } = configuration
    const rows = collect(ctx)
    expect(rows).toHaveLength(3)
    expect(rows[0]).toMatchObject({ kind: 'style' })
    expect(rows[1]).toMatchObject({ kind: 'script', placement: 'body' })
    expect(rows[2]).toMatchObject({ kind: 'script', placement: 'head', text: 'window.afterTheme=true' })
    expect(rowText(rows[0])).toContain('@media(prefers-color-scheme:dark)')
    expect(rowText(rows[1])).toContain('const preference = "system"')
    expect(rowText(rows[1])).toContain('"14px"')
    expect(rowText(rows[1])).not.toContain('--dsh-font-family')
    await configuration.update({ preference: 'dark', fontSize: 22, terminalFontSize: 18, terminalFontFamily: 'MesloLGS NF' })
    expect(rowText(collect(ctx)[1])).toContain('"--dsh-terminal-font-size", "18px"')
    expect(rowText(collect(ctx)[1])).toContain('"--dsh-font-family-terminal", "\\"MesloLGS NF\\""')
    expect(rowText(collect(ctx)[0])).toContain('color-scheme:dark')
    expect(rowText(collect(ctx)[1])).toContain('const preference = "dark"')
    expect(rowText(collect(ctx)[1])).toContain('"22px"')
    await fiber.dispose()
    expect(collect(ctx)).toEqual([{ kind: 'script', placement: 'head', text: 'window.afterTheme=true' }])
  })

  it('uses the system preference without a settings provider', async () => {
    const ctx = new Context()
    await ctx.plugin({ Config, apply }).await()
    expect(rowText(collect(ctx)[1])).toContain('const preference = "system"')
  })

  it('refreshes its saved palette only for theme updates and preserves live appearance changes', async () => {
    const { ctx } = await configurationFixture({ hmr: false })
    ctx.loader.builtins.theme = HostPlugin
    await ctx.configEditor.insert({ id: THEME_SETTINGS_NAMESPACE, name: 'cordis:theme' }, () => {})
    const namespaces = ctx.settings.describe()
    const read = vi.spyOn(ctx.settings, 'describe')
    onTestFinished(() => { read.mockRestore() })

    for (const row of namespaces.filter(row => row.ns !== THEME_SETTINGS_NAMESPACE)) {
      ctx.emit('settings/document-updated', row.ns, row.revision)
    }
    expect(read).not.toHaveBeenCalled()
    for (const row of namespaces.filter(row => row.ns === THEME_SETTINGS_NAMESPACE)) {
      ctx.emit('settings/document-updated', row.ns, row.revision)
    }
    expect(read).toHaveBeenCalledOnce()

    await ctx.settings.update(THEME_SETTINGS_NAMESPACE, { themeSet: 'current', preference: 'dark', accent: 'ocean' })
    expect(rowText(collect(ctx)[0])).toContain('color-scheme:dark')
    expect(rowText(collect(ctx)[1])).toContain('document.body.dataset.dsPalette = "current"')
    expect(rowText(collect(ctx)[1])).toContain('document.body.dataset.dsLegacyAccent = "false"')
  })


})

it('keeps its own instance off the generated Settings pages', () => omitsGeneratedPage(ctx => ctx.plugin(HostPlugin)))
