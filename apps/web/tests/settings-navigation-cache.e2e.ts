/** Settings navigation preserves local views and shares content geometry with the model directory. */
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { expect, it, onTestFinished } from 'vitest'
import {
  captureStableAria, compareOrRefreshGolden, launchWebScaffold, watchConsole, webSnapshotMode,
} from './scaffold.ts'
import { ZH_BROWSER_LOCALE } from './support.ts'

it('keeps preference edges aligned and retains model search and font disclosure between pages', async () => {
  const scaffold = await launchWebScaffold({
    profile: { packages: [] },
    extraOverlayPath: fileURLToPath(new URL('./pin-browse-picker.overlay.yml', import.meta.url)),
  })
  onTestFinished(() => scaffold.close())
  const browser = await chromium.launch()
  onTestFinished(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: ZH_BROWSER_LOCALE })
  const initialCatalog = Promise.withResolvers<undefined>()
  onTestFinished(() => { initialCatalog.resolve(undefined) })
  await page.route('**/api/llm/listProviders', async (route) => {
    await initialCatalog.promise
    await route.continue()
  })
  const tripwire = watchConsole(page)
  await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
  await page.getByRole('button', { name: '设置', exact: true }).click()
  const shell = page.locator('[data-settings-page]')
  const section = (id: string) => shell.locator(`[data-settings-section="${id}"]:visible`)
  await shell.getByRole('button', { name: '模型', exact: true }).click()
  const models = section('models')
  const skeleton = models.locator('[data-models-skeleton]')
  await skeleton.waitFor()
  expect(await skeleton.locator('img, button, input').count()).toBe(0)
  expect(await skeleton.locator('table tbody tr').count()).toBe(4)
  await shell.getByRole('button', { name: '通用设置', exact: true }).click()
  await shell.getByRole('button', { name: '模型', exact: true }).click()
  await skeleton.waitFor()
  initialCatalog.resolve(undefined)
  await models.getByRole('table').waitFor()
  await skeleton.waitFor({ state: 'detached' })
  const reference = (await models.locator('[data-settings-content]').boundingBox())!
  const tabRadius = await models.getByRole('tab', { name: '模型目录', exact: true })
    .evaluate(element => getComputedStyle(element).borderRadius)
  for (const [id, label] of [
    ['account', '账号与余额'], ['general', '通用设置'], ['appearance-theme', '外观主题'],
  ] as const) {
    const nav = shell.locator('[data-settings-nav-row]').getByText(label, { exact: true })
    await nav.click()
    const content = section(id).locator('[data-settings-content]')
    await content.waitFor()
    const box = (await content.boundingBox())!
    expect(Math.abs(box.x - reference.x), label).toBeLessThanOrEqual(1)
    expect(Math.abs(box.x + box.width - reference.x - reference.width), label).toBeLessThanOrEqual(1)
    expect(await nav.locator('..').evaluate(element => getComputedStyle(element).borderRadius)).toBe(tabRadius)
  }
  const appearance = section('appearance-theme')
  const disclosure = appearance.getByRole('button', { name: '更多字体设置', exact: true })
  await disclosure.click()
  expect(await disclosure.getAttribute('aria-expanded')).toBe('true')
  await compareOrRefreshGolden(
    fileURLToPath(new URL('./expected/settings-navigation-fonts.expected.md', import.meta.url)),
    await captureStableAria(page, '[data-settings-section="appearance-theme"] [data-font-settings]', scaffold.workspaceCwd),
    webSnapshotMode(),
  )
  await shell.getByRole('button', { name: '模型', exact: true }).click()
  const search = models.getByRole('searchbox', { name: '搜索模型名称或 ID', exact: true })
  await search.fill('flash')
  await shell.getByRole('button', { name: '通用设置', exact: true }).click()
  await shell.getByRole('button', { name: '模型', exact: true }).click()
  expect(await search.inputValue()).toBe('flash')
  expect(await models.locator('[data-models-skeleton]').count()).toBe(0)
  await shell.getByRole('button', { name: '外观主题', exact: true }).click()
  expect(await disclosure.getAttribute('aria-expanded')).toBe('true')
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme })
    await page.setViewportSize({ width: 390, height: 844 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    expect(await disclosure.isVisible()).toBe(true)
    await shell.getByRole('button', { name: '通用设置', exact: true }).click()
    await shell.getByRole('button', { name: '外观主题', exact: true }).click()
    expect(await disclosure.getAttribute('aria-expanded')).toBe('true')
  }
  await page.setViewportSize({ width: 1440, height: 900 })
  await shell.getByRole('button', { name: 'Agent 预设', exact: true }).click()
  const preset = section('agent-presets')
  const hoverFills: string[] = []
  for (const id of ['minimal', 'redteam']) {
    const card = preset.locator(`[data-agent-preset-id="${id}"]`)
    const button = card.getByRole('button')
    await button.waitFor()
    const cardBox = (await card.boundingBox())!
    const before = (await button.boundingBox())!
    const borders = await card.evaluate((element) => {
      const style = getComputedStyle(element)
      return { top: parseFloat(style.borderTopWidth), bottom: parseFloat(style.borderBottomWidth) }
    })
    expect(before.height, id).toBeCloseTo(cardBox.height - borders.top - borders.bottom, 1)
    expect(before.y, id).toBeCloseTo(cardBox.y + borders.top, 1)
    await button.hover()
    expect(await button.boundingBox()).toEqual(before)
    hoverFills.push(await button.evaluate(element => getComputedStyle(element).backgroundColor))
  }
  expect(new Set(hoverFills).size).toBe(1)
  await preset.locator('[data-agent-preset-id="standard"]').getByRole('button').click()
  const usage = preset.getByRole('tab', { name: '如何使用', exact: true })
  await usage.click()
  await shell.getByRole('button', { name: '通用设置', exact: true }).click()
  await shell.getByRole('button', { name: 'Agent 预设', exact: true }).click()
  expect(await usage.getAttribute('aria-selected')).toBe('true')
  await preset.getByRole('button', { name: 'Agent 预设', exact: true }).click()
  await page.keyboard.press('Escape')
  await shell.waitFor({ state: 'detached' })
  await page.getByRole('button', { name: '设置', exact: true }).click()
  await shell.getByRole('button', { name: '外观主题', exact: true }).click()
  expect(await disclosure.getAttribute('aria-expanded')).toBe('false')
  expect(tripwire.pageErrors).toEqual([])
})
