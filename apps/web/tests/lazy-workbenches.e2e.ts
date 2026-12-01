/** Keyless acceptance of deferred plugin pages, recoverable chunk loads, and retained workspaces. */
import { chromium, type Browser } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { launchWebScaffold, type WebScaffold } from './scaffold.ts'

let scaffold: WebScaffold
let browser: Browser

async function capture(page: import('playwright').Page, name: string): Promise<void> {
  const directory = process.env.DSH_LAZY_WORKBENCH_SCREENSHOT_DIR
  if (directory === undefined) return
  await mkdir(directory, { recursive: true })
  await page.screenshot({ path: join(directory, `${name}.png`), fullPage: true })
}

beforeAll(async () => {
  scaffold = await launchWebScaffold({
    extraOverlayPath: 'apps/web/tests/pin-browse-picker.overlay.yml',
    profile: { packages: [], bundles: ['dsh-boot-animation', 'dsh-plugin-afp', 'dsh-plugin-visual-curator', 'dsh-plugin-style-prompt'] },
  })
  browser = await chromium.launch()
}, 180_000)

afterAll(async () => {
  await browser?.close()
  await scaffold?.close()
})

it('loads the Style Prompt canvas on first open, retries its failed chunk and keeps its workspace on return', async () => {
  const page = await browser.newPage({ locale: 'en-US', reducedMotion: 'reduce' })
  let requests = 0
  try {
    await page.route('**/plugins/dsh-plugin-style-prompt/client.workbench.js?*', async (route) => {
      requests++
      if (requests === 1) { await route.abort('failed'); return }
      await route.continue()
    })
    await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
    await page.waitForSelector('html[data-dsh-startup-state="ready"]')
    const navigation = page.getByRole('navigation', { name: 'Global panels' })
    const entry = navigation.getByRole('button', { name: 'Style Prompt', exact: true })
    await entry.waitFor({ state: 'visible' })
    expect(requests).toBe(0)
    await entry.click()
    await page.getByText('The workspace could not load. Check the connection and try again.', { exact: true }).waitFor({ state: 'visible' })
    await capture(page, 'style-prompt-retry')
    await page.getByRole('button', { name: 'Retry loading', exact: true }).click()
    const canvas = page.locator('.sp-canvas-page')
    await canvas.waitFor({ state: 'visible' })
    await expect.poll(() => canvas.getAttribute('data-canvas-id')).toBeTruthy()
    const original = await canvas.getAttribute('data-canvas-id')
    await page.getByRole('button', { name: 'New canvas', exact: true }).click()
    await expect.poll(() => canvas.getAttribute('data-canvas-id')).not.toBe(original)
    const created = await canvas.getAttribute('data-canvas-id')
    await navigation.getByRole('button', { name: 'Plugins', exact: true }).click()
    await entry.click()
    await canvas.waitFor({ state: 'visible' })
    expect({ requests, canvasRetained: await canvas.getAttribute('data-canvas-id') === created, canvasVisible: await canvas.isVisible() }).toMatchInlineSnapshot(`
      {
        "canvasRetained": true,
        "canvasVisible": true,
        "requests": 2,
      }
    `)
    await capture(page, 'style-prompt-ready')
  } finally { await page.close() }
}, 60_000)

it('registers Visual Curator without its page, retries a failed first open and reuses its loaded workbench', async () => {
  const page = await browser.newPage({ locale: 'en-US', reducedMotion: 'reduce' })
  let requests = 0
  try {
    await page.route('**/plugins/dsh-plugin-visual-curator/client.workbench.js?*', async (route) => {
      requests++
      if (requests === 1) { await route.abort('failed'); return }
      await route.continue()
    })
    await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
    await page.waitForSelector('html[data-dsh-startup-state="ready"]')
    const navigation = page.getByRole('navigation', { name: 'Global panels' })
    await navigation.getByRole('button', { name: 'Plugins', exact: true }).click()
    const panel = page.locator('[data-plugin-panel]')
    await panel.locator('[data-plugin-package="dsh-plugin-visual-curator"]').getByRole('button', { name: /^View / }).click()
    const detail = panel.locator('[data-plugin-detail="dsh-plugin-visual-curator"]')
    const feature = detail.getByRole('switch', { name: 'Enable feature Global panel', exact: true })
    await feature.waitFor()
    if (await feature.getAttribute('aria-checked') === 'false') await feature.click()
    const entry = navigation.locator('button').filter({ has: page.locator('svg[data-icon="dsw-icon-inspect-outline-regular"]') })
    await entry.waitFor({ state: 'visible' })
    expect(requests).toBe(0)
    await entry.click()
    await page.getByText('The workbench could not load. Retry to open it.', { exact: true }).waitFor({ state: 'visible' })
    await capture(page, 'visual-curator-retry')
    await page.locator('.vc-entry-loading[role="alert"]').getByRole('button', { name: 'Retry', exact: true }).click()
    const workbench = page.locator('.vc-workbench')
    await workbench.waitFor({ state: 'visible' })
    await navigation.getByRole('button', { name: 'Plugins', exact: true }).click()
    await entry.click()
    await workbench.waitFor({ state: 'visible' })
    expect({ requests, workbenchVisible: await workbench.isVisible(), loadingFailed: await page.getByText('The workbench could not load. Retry to open it.', { exact: true }).count() > 0 }).toMatchInlineSnapshot(`
      {
        "loadingFailed": false,
        "requests": 2,
        "workbenchVisible": true,
      }
    `)
    await capture(page, 'visual-curator-ready')
  } finally { await page.close() }
}, 60_000)
