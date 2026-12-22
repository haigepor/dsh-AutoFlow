/** The AI step title preference is independent of the language of General settings. */
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { expect, it } from 'vitest'
import { acknowledgeReloadConnectionLoss, launchWebScaffold, watchConsole } from './scaffold.ts'
import { openSettings } from './support.ts'

it('switches the model’s step title language without changing the UI language', async () => {
  const scaffold = await launchWebScaffold({ extraOverlayPath: 'apps/web/tests/pin-browse-picker.overlay.yml' })
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({ viewport: { width: 1240, height: 900 }, locale: 'zh-CN' })
    const log = watchConsole(page)
    await page.emulateMedia({ colorScheme: 'dark' })
    const titles = async () => (await scaffold.ctx.systemPrompt.assemble()).contexts
      .find(entry => entry.name === 'step-title-language')?.text
    await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
    await openSettings(page, 'zh')
    const dialog = page.getByRole('dialog', { name: '设置', exact: true })
    const selector = dialog.getByRole('button', { name: '步骤标题语言', exact: true })
    const ui = dialog.getByRole('button', { name: '中文', exact: true })
    await ui.waitFor()
    expect(await titles()).toContain('titles in English')
    await expect.poll(() => selector.count()).toBe(1)
    expect(await selector.textContent()).toContain('English')
    await selector.click()
    const menu = page.getByRole('menuitem')
    await expect.poll(() => menu.count()).toBe(8)
    expect(await menu.allTextContents()).toEqual(['中文', 'English', '日本語', 'Español', 'Français', 'Deutsch', 'Русский', 'Português'])
    await page.getByRole('menuitem', { name: '日本語', exact: true }).click()
    await expect.poll(titles).toContain('titles in Japanese')
    expect(await ui.isVisible()).toBe(true)
    await expect.poll(() => readFile(join(scaffold.harnessHome, 'profiles', 'scaffold', 'cordis.patch.yml'), 'utf8'))
      .toContain('titleLanguage: ja')
    const warnings = log.warnings.length
    await page.reload({ waitUntil: 'load' })
    acknowledgeReloadConnectionLoss(log, warnings)
    await openSettings(page, 'zh')
    await expect.poll(() => selector.textContent()).toContain('日本語')
    await selector.click()
    await page.getByRole('menuitem', { name: '中文', exact: true }).click()
    await expect.poll(titles).toContain('titles in Simplified Chinese')
    expect(await ui.isVisible()).toBe(true)
    await expect.poll(() => selector.textContent()).toContain('中文')
    await page.setViewportSize({ width: 390, height: 844 })
    await expect.poll(() => selector.evaluate(element => element.getBoundingClientRect().right <= window.innerWidth)).toBe(true)
    expect(log.pageErrors).toEqual([])
  } finally {
    await browser.close()
    await scaffold.close()
  }
})
