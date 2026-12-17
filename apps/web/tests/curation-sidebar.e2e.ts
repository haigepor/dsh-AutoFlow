/** Workbenches with their own navigation temporarily collapse the shell sidebar. */
import { chromium } from 'playwright'
import { expect, it, onTestFinished } from 'vitest'
import { launchWebScaffold } from './scaffold.ts'
import { PLUGIN_TOGGLE_SETTLE_MS, ZH_BROWSER_LOCALE } from './support.ts'

it('collapses the sidebar on entering either image workbench and lets the user reopen it', async () => {
  const scaffold = await launchWebScaffold({
    extraOverlayPath: 'apps/web/tests/pin-browse-picker.overlay.yml',
    profile: { packages: [], bundles: ['dsh-plugin-afp', 'dsh-plugin-visual-curator'] },
  })
  onTestFinished(() => scaffold.close())
  const browser = await chromium.launch()
  onTestFinished(() => browser.close())
  const page = await browser.newPage({ locale: ZH_BROWSER_LOCALE, viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' })
  await page.goto(scaffold.authenticatedUrl)
  const panels = page.getByRole('navigation', { name: '全局面板' })
  const plugins = panels.getByRole('button', { name: '插件', exact: true })
  const folded = page.locator('[data-sidebar-collapsed="true"]')
  await plugins.click()
  await page.locator('[data-plugin-package="dsh-plugin-visual-curator"]').getByRole('button', { name: /视觉策展|训练图片工作台/ }).click()
  const feature = page.locator('[data-plugin-detail="dsh-plugin-visual-curator"]').getByRole('switch', { name: /全局面板/ })
  if (await feature.getAttribute('aria-checked') === 'false') await feature.click()
  await expect.poll(() => feature.getAttribute('aria-checked'), { timeout: PLUGIN_TOGGLE_SETTLE_MS }).toBe('true')

  for (const [name, selector] of [['AFP 图片策展', '.afp-workbench'], ['训练图片工作台', '.vc-workbench']] as const) {
    await panels.getByRole('button', { name, exact: true }).click()
    await page.locator(selector).waitFor()
    await folded.waitFor()
    if (process.env.DSH_CURATION_SCREENSHOTS) await page.screenshot({ path: process.env.DSH_CURATION_SCREENSHOTS + '/' + name + '.png' })
    await page.locator('[data-sidebar-toggle]').click()
    await folded.waitFor({ state: 'detached' })
  }
  await plugins.click()
  expect(await folded.count()).toBe(0)
})
