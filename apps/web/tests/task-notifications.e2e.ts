/** Live Host task results reach the application inbox without a model request. */
import { chromium } from 'playwright'
import { expect, it } from 'vitest'
import { launchWebScaffold, watchConsole } from './scaffold.ts'
import { newEnglishPage } from './support.ts'

it('groups committed task results by batch and clears only displayed versions', async () => {
  const scaffold = await launchWebScaffold({ extraOverlayPath: 'apps/web/tests/pin-browse-picker.overlay.yml' })
  const browser = await chromium.launch()
  try {
    const page = await newEnglishPage(browser)
    const consoleCheck = watchConsole(page)
    await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
    const trigger = page.getByRole('button', { name: /^Task notifications/ })
    await trigger.waitFor({ timeout: 30000 })
    const service = scaffold.ctx.get('sessionStatus') as {
      recordTask(item: { source: string; target: string; operation: string; outcome: string; completed: number }): void
    }
    service.recordTask({ source: 'afp', operation: 'download', target: 'first', outcome: 'partial', completed: 26 })
    service.recordTask({ source: 'curator', operation: 'crop', target: 'second', outcome: 'completed', completed: 48 })
    service.recordTask({ source: 'afp', operation: 'download', target: 'first', outcome: 'pending', completed: 27 })
    await page.getByRole('button', { name: /Task notifications.*2 unread/ }).click()
    const dialog = page.getByRole('dialog', { name: 'Task notifications' })
    await dialog.getByText(/Check results.*27/).waitFor()
    expect(await dialog.getByText(/Batch crop.*48/).count()).toBe(1)
    await dialog.getByRole('button', { name: 'Mark all as read' }).click()
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: /Task notifications.*0 unread/ }).waitFor()
    expect(consoleCheck.pageErrors).toEqual([])
    expect(consoleCheck.warnings).toEqual([])
  } finally {
    await browser.close()
    await scaffold.close()
  }
}, 90000)
