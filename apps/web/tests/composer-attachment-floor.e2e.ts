/**
 * A blank Session's hero composer reserves two placeholder lines; a draft that
 * carries an image hides the placeholder and must not keep that second line.
 */
import { fileURLToPath } from 'node:url'
import type { Browser, Page } from 'playwright'
import { chromium } from 'playwright'
import { afterAll, beforeAll, describe, expect, it, onTestFailed } from 'vitest'
import { launchWebScaffold, watchConsole, type WebScaffold } from './scaffold.ts'
import { connectFreshWorkspace, newEnglishPage, saveFailureShot } from './support.ts'

const PNG = fileURLToPath(new URL('../../../snapshots/session/read-image/workspace/red.png', import.meta.url))

describe('web e2e: composer floor with a draft attachment', () => {
  let scaffold: WebScaffold
  let browser: Browser
  let page: Page
  let tripwire: ReturnType<typeof watchConsole>

  beforeAll(async () => {
    scaffold = await launchWebScaffold({})
    browser = await chromium.launch()
    page = await newEnglishPage(browser)
    tripwire = watchConsole(page)
    await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
    await page.waitForSelector('[class*="frame"]', { timeout: 30_000 })
    await connectFreshWorkspace(page, scaffold.workspaceCwd)
  })

  afterAll(async () => {
    await browser?.close()
    await scaffold?.close()
  })

  it('drops the hero two-line floor once an image suppresses the placeholder', async () => {
    onTestFailed(() => saveFailureShot(page, 'composer-attachment-floor'))
    const geometry = () => page.evaluate(() => {
      const composer = document.querySelector<HTMLElement>('[data-composer-card]')
      const input = document.querySelector<HTMLElement>('[data-composer-input]')
      if (composer === null || input === null) throw new Error('composer is missing')
      return {
        card: Math.round(composer.getBoundingClientRect().height),
        floor: parseFloat(getComputedStyle(input).minHeight),
        attachments: composer.hasAttribute('data-composer-attachments'),
      }
    })
    // Blank Session: the hero floor fits the two-line placeholder (8 top pad +
    // 52 floor + 12 gap + 44 button row).
    expect(await geometry()).toEqual({ card: 116, floor: 52, attachments: false })

    await page.locator('input[type="file"]').setInputFiles(PNG)
    await page.getByRole('button', { name: 'Remove image red.png', exact: true }).waitFor({ state: 'visible' })
    // The rail (2 pad + 64 thumbnail - 6 pull-back + 12 gap) replaces the empty
    // second line, so the card keeps the docked composition.
    expect(await geometry()).toEqual({ card: 172, floor: 36, attachments: true })

    await page.getByRole('button', { name: 'Remove image red.png', exact: true }).click()
    await expect.poll(async () => (await geometry()).card, { timeout: 10_000 }).toBe(116)
    expect(tripwire.pageErrors).toEqual([])
  })
})
