/** Live Host task results reach the application inbox without a model request. */
import { chromium } from 'playwright'
import { expect, it } from 'vitest'
import { launchWebScaffold, watchConsole } from './scaffold.ts'
import { newEnglishPage } from './support.ts'

it('aligns expanded notification settings and clears only displayed result versions', async () => {
  const scaffold = await launchWebScaffold({ extraOverlayPath: 'apps/web/tests/pin-browse-picker.overlay.yml' })
  const browser = await chromium.launch()
  try {
    const page = await newEnglishPage(browser)
    await page.addInitScript(() => {
      Object.assign(window, { dshDesktop: { protocolVersion: 1, taskAttention: {
        present: (state: { count: number; banner?: { test: boolean } }) => {
          document.documentElement.dataset.unread = String(state.count)
          return Promise.resolve(!state.banner || state.banner.test)
        },
        subscribe: (open: (id: string) => void) => {
          const onTrayClick = () => { open('center') }
          window.addEventListener('test-tray-click', onTrayClick)
          return () => { window.removeEventListener('test-tray-click', onTrayClick) }
        },
      } } })
    })
    const consoleCheck = watchConsole(page)
    await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    const panel = page.locator('[data-settings-page]')
    await panel.locator('nav').getByText('General', { exact: true }).click()
    const types = panel.locator('details').filter({ hasText: 'Notify me about' })
    const sounds = panel.locator('details').filter({ hasText: 'Scenario sounds' })
    await types.locator('summary').click()
    await sounds.locator('summary').click()
    expect(await types.getByRole('switch').count()).toBe(6)
    await types.getByRole('switch', { name: 'Background job', exact: true }).click()
    expect(await sounds.getByRole('button', { name: /Preview sound/ }).count()).toBe(4)
    for (const width of [1440, 450]) {
      await page.setViewportSize({ width, height: 1360 })
      await page.emulateMedia({ colorScheme: width === 450 ? 'dark' : 'light' })
      for (const list of [types, sounds]) {
        const fits = await list.evaluate(el => el.clientWidth > 0 && el.clientWidth === el.parentElement?.parentElement?.clientWidth
          && el.scrollWidth === el.clientWidth)
        expect(fits).toBe(true)
      }
    }
    await panel.getByRole('button', { name: 'Send test notification' }).click()
    await page.getByText('Test notification sent', { exact: true }).waitFor()
    await page.keyboard.press('Escape')
    const service = scaffold.ctx.get('sessionStatus') as {
      recordTask(item: { source: string; target: string; operation: string; outcome: string; completed?: number }): void
    }
    service.recordTask({ source: 'job', operation: 'job', target: 'build', outcome: 'completed' })
    service.recordTask({ source: 'job', operation: 'job', target: 'probe', outcome: 'error' })
    await page.evaluate(() => { window.dispatchEvent(new Event('test-tray-click')) })
    const dialog = page.getByRole('dialog', { name: 'Task notifications' })
    await dialog.getByText('2 unread', { exact: true }).waitFor()
    expect(await dialog.getByText('Background job · Completed').count()).toBe(1)
    expect(await dialog.getByText('Background job · Failed').count()).toBe(1)
    expect(await page.locator('html').getAttribute('data-unread')).toBe('0')
    service.recordTask({ source: 'afp', operation: 'download', target: 'first', outcome: 'partial', completed: 26 })
    service.recordTask({ source: 'curator', operation: 'crop', target: 'second', outcome: 'completed', completed: 48 })
    service.recordTask({ source: 'afp', operation: 'download', target: 'first', outcome: 'pending', completed: 27 })
    await page.locator('html[data-unread="2"]').waitFor()
    await dialog.getByText('4 unread', { exact: true }).waitFor()
    await dialog.getByText(/Check results.*27/).waitFor()
    expect(await dialog.getByText(/Batch crop.*48/).count()).toBe(1)
    await dialog.getByRole('button', { name: 'Mark all as read' }).click()
    await page.keyboard.press('Escape')
    await page.locator('html[data-unread="0"]').waitFor()
    expect(consoleCheck.pageErrors).toEqual([])
    expect(consoleCheck.warnings).toEqual([])
  } finally {
    await browser.close()
    await scaffold.close()
  }
}, 90000)
