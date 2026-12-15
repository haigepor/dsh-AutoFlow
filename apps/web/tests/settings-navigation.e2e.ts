/** Keyless browser regression for grouped navigation and cross-page settings search. */
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { expect, it, onTestFinished } from 'vitest'
import {
  captureStableAria, compareOrRefreshGolden, launchWebScaffold, watchConsole, webSnapshotMode,
} from './scaffold.ts'
import { ZH_BROWSER_LOCALE } from './support.ts'

const EXPECTED = fileURLToPath(new URL('./expected/settings-navigation/navigation.expected.md', import.meta.url))
const HEADING_EXPECTED = fileURLToPath(new URL('./expected/settings-navigation/headings.expected.md', import.meta.url))
const ROWS_EXPECTED = fileURLToPath(new URL('./expected/settings-navigation/appearance-rows.expected.md', import.meta.url))

it('groups settings, finds an unmounted page setting, and keeps the rail and content insets usable', async () => {
  const scaffold = await launchWebScaffold({
    extraOverlayPath: fileURLToPath(new URL('./pin-browse-picker.overlay.yml', import.meta.url)),
  })
  const browser = await chromium.launch().catch(async (error: unknown) => {
    try { await scaffold.close() } catch (cleanupError) {
      throw new AggregateError([error, cleanupError], 'Settings navigation startup failed')
    }
    throw error
  })
  onTestFinished(async () => {
    const failures: unknown[] = []
    try { await browser.close() } catch (error) { failures.push(error) }
    try { await scaffold.close() } catch (error) { failures.push(error) }
    if (failures.length > 0) throw new AggregateError(failures, 'Settings navigation cleanup failed')
  })
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: ZH_BROWSER_LOCALE })
  const tripwire = watchConsole(page)
  await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
  await page.getByRole('button', { name: '设置', exact: true }).click()
  const shell = page.locator('[data-settings-page]')
  await shell.getByRole('heading', { name: '偏好设置', exact: true }).waitFor()
  await shell.getByRole('button', { name: '外观主题', exact: true }).hover()
  const highlight = shell.locator('nav [data-glide-placed="true"]')
  await highlight.waitFor()
  const modelRow = shell.getByRole('button', { name: '模型', exact: true })
  await modelRow.hover()
  await expect.poll(async () => {
    const row = await modelRow.boundingBox()
    const layer = await highlight.boundingBox()
    return row && layer && Math.abs(row.y - layer.y) < 1 && Math.abs(row.height - layer.height) < 1
  }).toBe(true)
  await shell.getByRole('heading', { name: '模型与智能体', exact: true }).hover()
  expect(await shell.locator('[data-glide-active], [data-glide-placed]').count()).toBe(0)

  await compareOrRefreshGolden(EXPECTED,
    await captureStableAria(page, '[data-settings-page] nav', scaffold.workspaceCwd), webSnapshotMode())

  const search = shell.getByRole('searchbox', { name: '搜索设置项' })
  await search.fill('字体')
  expect(await page.locator('#appearance-font-heading').count()).toBe(0)
  await shell.getByRole('button', { name: '字体 外观主题', exact: true }).click()
  await expect.poll(() => page.evaluate(() => document.activeElement?.id)).toBe('appearance-font-heading')
  expect(await page.locator('[data-settings-found]').textContent()).toBe('字体')

  await search.fill('语言')
  await shell.getByRole('button', { name: '语言 通用设置', exact: true }).click()
  await expect.poll(() => page.evaluate(() => document.activeElement?.textContent)).toBe('语言')
  await search.fill('不存在的设置项')
  await shell.getByText('未找到匹配的设置项', { exact: true }).waitFor()
  await search.press('Escape')
  expect(await search.inputValue()).toBe('')
  expect(await shell.count()).toBe(1)

  const active = '[data-settings-section]:visible'
  const section = shell.locator(active)
  const headingAria: string[] = []
  const gaps: Record<string, number> = { '通用设置': 20, '外观主题': 20, '模型': 38, '内置插件': 32, 'Agent 预设': 32 }
  const checkSection = async (name: string, inset: number): Promise<void> => {
    await shell.getByRole('button', { name, exact: true }).click()
    await shell.getByRole('region', { name, exact: true }).waitFor()
    await section.locator('h1').waitFor()
    await expect.poll(() => section.locator('[aria-busy="true"]').count(), { timeout: 15_000 }).toBe(0)
    expect(await section.evaluate((element) => {
      const header = element.querySelector('[data-settings-page-header]')!
      const content = header.nextElementSibling!
      const style = getComputedStyle(element)
      const title = getComputedStyle(header.querySelector('h1')!)
      return {
        padding: [style.paddingInlineStart, style.paddingInlineEnd, style.paddingBlockStart],
        heading: [title.fontSize, title.fontWeight, title.lineHeight, title.margin],
        gap: Math.round(content.getBoundingClientRect().top - header.getBoundingClientRect().bottom),
        overflow: element.scrollWidth > element.clientWidth,
      }
    })).toEqual({
      padding: [`${inset}px`, `${inset}px`, '0px'],
      heading: ['19px', '500', '26px', '0px'],
      gap: gaps[name],
      overflow: false,
    })
  }
  for (const name of Object.keys(gaps)) {
    await checkSection(name, 32)
    expect(await shell.locator('nav footer').getByRole('button', { name: '打开配置文件', exact: true }).isVisible()).toBe(true)
    expect(await section.locator('[data-settings-page-header] p, [data-settings-page-header] > [aria-hidden]').count()).toBe(0)
    if (name === '外观主题') {
      const row = shell.locator('section[aria-labelledby="appearance-mode-heading"]')
      const selector = row.getByRole('button', { name: '跟随系统', exact: true })
      await shell.locator('[data-appearance-settings] > header button').focus()
      await page.keyboard.press('Tab')
      expect(await selector.evaluate(element => element.matches(':focus-visible'))).toBe(true)
      const presentation = await row.evaluate((element) => {
        const style = getComputedStyle(element)
        const button = element.querySelector('button')!
        const title = element.querySelector('h2')!
        return {
          layout: style.display, padding: style.padding,
          height: Math.round(element.getBoundingClientRect().height),
          controlHeight: Math.round(button.getBoundingClientRect().height),
          titleFont: getComputedStyle(title).fontSize,
          titleWeight: getComputedStyle(title).fontWeight,
        }
      })
      expect(presentation).toMatchObject({ layout: 'flex', padding: '14px 0px', height: 87, controlHeight: 58, titleFont: '14px', titleWeight: '400' })
      const rows = shell.locator('[data-appearance-settings] [data-settings-content] > section')
      expect(await rows.count()).toBe(6)
      expect(await rows.evaluateAll(elements => new Set(elements.map(element => Math.round(
        (element.querySelector('[role="group"]') ?? element.querySelector('button'))!.getBoundingClientRect().right,
      ))).size)).toBe(1)
      await compareOrRefreshGolden(ROWS_EXPECTED,
        `${JSON.stringify(presentation, null, 2)}\n\n${await captureStableAria(page, '[data-appearance-settings]', scaffold.workspaceCwd)}`, webSnapshotMode())
      expect(await row.getByRole('button').count()).toBe(3)
      for (const mode of ['浅色', '深色', '跟随系统']) {
        const card = row.getByRole('button', { name: mode, exact: true })
        await card.click()
        await expect.poll(() => card.getAttribute('aria-pressed')).toBe('true')
        expect(await page.getByRole('menu').count()).toBe(0)
      }
      const paletteRow = shell.locator('section[aria-labelledby="appearance-palette-heading"]')
      expect(await paletteRow.getByRole('button').count()).toBe(2)
      expect(await paletteRow.locator('svg[data-preview-palette]').count()).toBe(2)
      for (const preset of ['Codex 昼夜主题', '蓝灰']) {
        const card = paletteRow.getByRole('button', { name: preset, exact: true })
        await card.click()
        await expect.poll(() => card.getAttribute('aria-pressed')).toBe('true')
        expect(await page.getByRole('menu').count()).toBe(0)
      }
      await shell.locator('[data-appearance-settings]').getByRole('button', { name: '字体', exact: true }).click()
      await page.evaluate(() => document.fonts.ready)
      const fontFamilies = await page.getByRole('menu').locator('[data-font]').evaluateAll(elements =>
        elements.map(element => getComputedStyle(element).fontFamily))
      expect(new Set(fontFamilies).size).toBe(2)
      expect(fontFamilies[0]).toContain('MiSans')
      expect(fontFamilies[1]).toContain('Microsoft YaHei')
      await page.keyboard.press('Escape')
      expect(await page.getByRole('menu').count()).toBe(0)
    }
    headingAria.push(`## ${name}\n${await captureStableAria(page, `${active} h1`, scaffold.workspaceCwd)}`)
  }
  await compareOrRefreshGolden(HEADING_EXPECTED, headingAria.join('\n\n'), webSnapshotMode())
  await page.setViewportSize({ width: 390, height: 844 })
  for (const name of Object.keys(gaps)) await checkSection(name, 16)
  await shell.getByRole('button', { name: '关闭设置', exact: true }).click()
  await shell.waitFor({ state: 'hidden' })
  expect(tripwire.pageErrors).toEqual([])
  expect(tripwire.warnings).toEqual([])
}, 120_000)
