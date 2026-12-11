/** The shared Session overview keeps the conversation width stable while Sessions switch. */
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import type { Browser, Page } from 'playwright'
import { chromium } from 'playwright'
import { afterAll, beforeAll, describe, expect, it, onTestFailed } from 'vitest'
import type { SessionId } from '@deepseek-ai/dsh-session'
import { brandString } from '@deepseek-ai/dsh-brand'
import { launchWebScaffold, seedSession, watchConsole, webSnapshotMode, type WebScaffold } from './scaffold.ts'
import { saveFailureShot, showSessionPanel } from './support.ts'

const FIXTURE = fileURLToPath(new URL('../../../snapshots/web/fresh-round-trip/session.v3.jsonl', import.meta.url))
const MODE = webSnapshotMode()
const FIRST = brandString<SessionId>('session-panel-switch-first')
const SECOND = brandString<SessionId>('session-panel-switch-second')

/** Open one Session from the sidebar, expanding its containing group when needed. */
async function openSession(page: Page, id: SessionId): Promise<void> {
  const row = page.locator(`[data-row-key="session:${id}"]`)
  await expect.poll(async () => {
    if (await row.isVisible()) return true
    const group = page.locator('[role="treeitem"][aria-expanded]').first()
    if (await group.count() > 0 && await group.getAttribute('aria-expanded') === 'false') await group.click()
    return row.isVisible()
  }, { timeout: 20_000 }).toBe(true)
  await row.click()
  await expect.poll(() => page.locator('[data-conversation-content]').getAttribute('data-conversation-session'), { timeout: 20_000 }).toBe(id)
  await page.locator('[data-session-panel-probe]').waitFor({ state: 'attached', timeout: 30_000 })
  await page.locator('[data-chat-flow]').first().waitFor({ state: 'visible', timeout: 30_000 })
}

/** The measured conversation body, rail reservation, transcript, and panel. */
function layout(page: Page) {
  return page.evaluate(() => {
    const body = document.querySelector<HTMLElement>('[data-conversation-content]')!
    const scroll = document.querySelector<HTMLElement>('[data-conversation-scroll]')!
    const flow = document.querySelector<HTMLElement>('[data-chat-flow]')!.getBoundingClientRect()
    const panel = document.querySelector<HTMLElement>('[data-session-panel]')
    return {
      session: body.dataset['conversationSession'],
      body: body.getBoundingClientRect().width,
      padding: Number.parseFloat(getComputedStyle(scroll).paddingInlineEnd),
      flow: { width: flow.width, left: flow.left },
      panel: panel === null ? null : { width: panel.getBoundingClientRect().width, presentation: panel.dataset['sessionPanel'] },
    }
  })
}

describe.skipIf(MODE === 'record')('web e2e: Session panel keeps layout across Session switches', () => {
  let scaffold: WebScaffold
  let browser: Browser
  let page: Page

  beforeAll(async () => {
    scaffold = await launchWebScaffold()
    const fixture = await readFile(FIXTURE, 'utf8')
    await seedSession(scaffold, fixture, FIRST, undefined, { createdAt: Date.now() - 120_000 })
    await seedSession(scaffold, fixture, SECOND, undefined, { createdAt: Date.now() - 60_000 })
    browser = await chromium.launch()
    page = await browser.newPage({ viewport: { width: 1680, height: 1000 }, locale: 'en-US', timezoneId: 'Asia/Shanghai' })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
  }, 120_000)

  afterAll(async () => {
    const failures: unknown[] = []
    try { await browser?.close() } catch (error) { failures.push(error) }
    try { await scaffold?.close() } catch (error) { failures.push(error) }
    if (failures.length > 0) throw new AggregateError(failures, 'Session panel switch teardown failed')
  })

  it('keeps the expanded overview and rail reservation while switching back and forth', async () => {
    onTestFailed(() => saveFailureShot(page, `web-e2e-session-panel-switch-${MODE}-${process.pid}`))
    const tripwire = watchConsole(page)
    await openSession(page, FIRST)
    await showSessionPanel(page)
    await expect.poll(async () => (await layout(page)).panel?.presentation, { timeout: 20_000 }).toBe('docked')
    const first = await layout(page)
    expect(first.padding).toBeGreaterThan(0)

    await page.evaluate(() => {
      const samples: number[] = []
      ;(window as unknown as { __switchPaddingSamples: number[] }).__switchPaddingSamples = samples
      const started = performance.now()
      const tick = (): void => {
        const scroll = document.querySelector<HTMLElement>('[data-conversation-scroll]')
        if (scroll !== null) samples.push(Math.round(Number.parseFloat(getComputedStyle(scroll).paddingInlineEnd)))
        if (performance.now() - started < 2_000) requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
    })
    await openSession(page, SECOND)
    await expect.poll(async () => (await layout(page)).panel?.presentation, { timeout: 20_000 }).toBe('docked')
    const second = await layout(page)
    expect(second).toMatchObject({ body: first.body, padding: first.padding, flow: first.flow, panel: first.panel })
    const switchPadding = await page.evaluate(() => (window as unknown as { __switchPaddingSamples: number[] }).__switchPaddingSamples)
    expect([...new Set(switchPadding)]).toEqual([first.padding])

    await openSession(page, FIRST)
    await expect.poll(async () => (await layout(page)).panel?.presentation, { timeout: 20_000 }).toBe('docked')
    expect(await layout(page)).toMatchObject({ body: first.body, padding: first.padding, flow: first.flow, panel: first.panel })
    expect(tripwire.pageErrors).toEqual([])
  })
})
