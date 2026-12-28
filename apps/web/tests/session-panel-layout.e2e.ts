/** Unified Session overview states and layout in the shipped Web composition. */
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import type { Browser, Page } from 'playwright'
import { chromium } from 'playwright'
import { afterAll, beforeAll, describe, expect, it, onTestFailed, onTestFinished } from 'vitest'
import { createLaunchEnvironmentSnapshot } from '@deepseek-ai/dsh-launch-environment'
import type { SessionId } from '@deepseek-ai/dsh-session'
import { brandString } from '@deepseek-ai/dsh-brand'
import { launchWebScaffold, seedSession, watchConsole, webSnapshotMode, type WebScaffold } from './scaffold.ts'
import { saveFailureShot, showSessionPanel } from './support.ts'

const FIXTURE = fileURLToPath(new URL('../../../snapshots/web/fresh-round-trip/session.v3.jsonl', import.meta.url))
const MODE = webSnapshotMode()
const SEED_ID = brandString<SessionId>('session-panel-layout-web-e2e')

/** A fresh origin has the overview visible as a capsule. */
function newPanelPage(browser: Browser): Promise<Page> {
  return browser.newPage({ viewport: { width: 1680, height: 1000 }, locale: 'en-US', timezoneId: 'Asia/Shanghai' })
}

/** Open the seeded Session and wait for the mounted rail's container probe. */
async function openSeed(page: Page): Promise<void> {
  const session = page.locator(`[data-row-key="session:${SEED_ID}"]`)
  await expect.poll(async () => {
    if (await session.isVisible()) return true
    const group = page.locator('[role="treeitem"][aria-expanded]').first()
    if (await group.count() > 0 && await group.getAttribute('aria-expanded') === 'false') await group.click()
    return session.isVisible()
  }, { timeout: 15_000 }).toBe(true)
  await session.click()
  await page.locator('[data-session-panel-probe]').waitFor({ state: 'attached', timeout: 30_000 })
  await page.locator('[data-chat-flow]').first().waitFor({ state: 'visible', timeout: 30_000 })
}

/** Read the body, rail, transcript, and composer after the width observer settles. */
function layout(page: Page) {
  return page.evaluate(() => {
    const need = (selector: string): HTMLElement => {
      const element = document.querySelector<HTMLElement>(selector)
      if (element === null) throw new Error(`${selector} is missing`)
      return element
    }
    const body = need('[data-conversation-content]')
    const scroll = need('[data-conversation-scroll]')
    const bodyBox = body.getBoundingClientRect()
    const flow = need('[data-chat-flow]').getBoundingClientRect()
    const card = need('[data-composer-card]').getBoundingClientRect()
    const panel = document.querySelector<HTMLElement>('[data-session-panel]')
    const box = panel?.getBoundingClientRect()
    const capsule = document.querySelector('[data-session-panel-capsule]')
    const toggle = need('[data-session-panel-toggle]')
    return {
      body: bodyBox.width,
      padding: parseFloat(getComputedStyle(scroll).paddingInlineEnd),
      probe: need('[data-session-panel-probe]').getBoundingClientRect().width,
      presentation: panel?.dataset['sessionPanel'] ?? (capsule === null ? 'hidden' : 'capsule'),
      pressed: toggle.getAttribute('aria-pressed'),
      controls: document.querySelectorAll('[data-session-panel-toggle]').length,
      composerOffset: (card.left + card.right - flow.left - flow.right) / 2,
      sideways: scroll.scrollWidth - scroll.clientWidth,
      panel: box === undefined ? null : { width: box.width, edge: bodyBox.right - box.right, top: box.top - bodyBox.top },
    }
  })
}

/** Wait for a stable overview presentation and its matching horizontal reservation. */
async function shows(page: Page, presentation: 'docked' | 'overlay' | 'capsule' | null): Promise<void> {
  await expect.poll(async () => {
    const state = await layout(page)
    const expected = presentation ?? 'hidden'
    const padding = presentation === 'docked' && state.panel !== null ? state.panel.width + 20 : 0
    return state.presentation === expected && Math.abs(state.padding - padding) < 1
  }, { timeout: 10_000 }).toBe(true)
}

/** Expand the Environment section only when a case needs its rows. */
async function showEnvironment(page: Page): Promise<void> {
  const environment = page.locator('[data-session-panel-section="environment"]')
  const toggle = environment.locator('button[aria-controls]').first()
  if (await toggle.getAttribute('aria-expanded') === 'false') await toggle.click()
  await environment.locator('[data-session-panel-project]').waitFor()
}

/**
 * The working folder row as laid out: its line, how far the centers of its
 * icon and menu columns sit from its edges, the room after its text, and what
 * the pointer state shows. `menu` is null while the menu part renders nothing.
 */
function rowLayout(page: Page) {
  return page.locator('[data-session-panel] [data-session-panel-project]').evaluate((element) => {
    const box = element.getBoundingClientRect()
    const icon = element.querySelector('[data-row-part="icon"]')!.getBoundingClientRect()
    const content = element.querySelector('[data-row-part="content"]')!
    const menu = element.querySelector<HTMLElement>('[data-row-part="menu"]')!
    const column = menu.getBoundingClientRect()
    const button = menu.querySelector('button')?.getBoundingClientRect()
    return {
      height: box.height,
      iconCenter: icon.left + icon.width / 2 - box.left,
      iconSize: [icon.width, icon.height],
      clipped: getComputedStyle(content).textOverflow,
      afterText: box.right - content.getBoundingClientRect().right,
      menu: button === undefined
        ? null
        : {
          center: box.right - (column.left + column.width / 2),
          target: [button.width, button.height],
          opacity: getComputedStyle(menu).opacity,
        },
      hovered: element.matches(':hover'),
      highlighted: getComputedStyle(element).backgroundColor !== 'rgba(0, 0, 0, 0)',
    }
  })
}

describe.skipIf(MODE === 'record')('web e2e: Session panel layout', () => {
  let scaffold: WebScaffold
  let browser: Browser
  let page: Page
  let tripwire: ReturnType<typeof watchConsole>
  let chrome = 0

  /** Set the Conversation container width independently of the sidebar and scrollbar. */
  async function setFrame(width: number): Promise<void> {
    await page.setViewportSize({ width: width + chrome, height: page.viewportSize()!.height })
    await expect.poll(async () => (await layout(page)).body).toBe(width)
  }

  function forgetWidth(): Promise<void> {
    return page.evaluate(() => { localStorage.removeItem('dsh.conversation.contentWidth') })
  }

  beforeAll(async () => {
    scaffold = await launchWebScaffold()
    await seedSession(scaffold, await readFile(FIXTURE, 'utf8'), SEED_ID)
    browser = await chromium.launch()
    page = await newPanelPage(browser)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    tripwire = watchConsole(page)
    await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
  }, 120_000)

  async function openSession(): Promise<void> {
    if (chrome !== 0) return
    await openSeed(page)
    chrome = page.viewportSize()!.width - (await layout(page)).body
  }

  afterAll(async () => {
    const failures: unknown[] = []
    try { await browser?.close() } catch (error) { failures.push(error) }
    try { await scaffold?.close() } catch (error) { failures.push(error) }
    if (failures.length > 0) throw new AggregateError(failures, 'Session panel layout teardown failed')
  })

  it('keeps the overview absent on the home page before entering a conversation', async () => {
    onTestFailed(() => saveFailureShot(page, 'web-e2e-session-panel-home'))
    await page.locator('[data-conversation-main][data-phase="hero"]').waitFor({ state: 'visible', timeout: 30_000 })
    expect(await page.locator('[data-session-panel-capsule]').count()).toBe(0)
    expect(await page.locator('[data-session-panel]').count()).toBe(0)
    expect(await page.locator('[data-session-panel-section]').count()).toBe(0)
    expect(await page.locator('[data-session-panel-probe]').count()).toBe(0)
    expect(tripwire.pageErrors).toEqual([])
  })

  it('starts docked and uses one header visibility control to restore the prior expanded state', async () => {
    onTestFailed(() => saveFailureShot(page, 'web-e2e-session-panel-states'))
    await openSession()
    await shows(page, 'docked')
    expect(await layout(page)).toMatchObject({ controls: 1, pressed: 'true' })
    expect((await layout(page)).padding).toBeGreaterThan(0)
    const toggle = page.locator('[data-session-panel-toggle]')
    await toggle.click()
    await shows(page, null)
    expect((await layout(page)).pressed).toBe('false')
    await toggle.click()
    await shows(page, 'docked')
    const expanded = await layout(page)
    expect(expanded.panel?.edge).toBeCloseTo(16, 0)
    expect(expanded.panel?.top).toBeCloseTo(12, 0)
    expect(Math.abs(expanded.composerOffset)).toBeLessThanOrEqual(5)
    expect(expanded.sideways).toBe(0)
    await toggle.click()
    await shows(page, null)
    await toggle.click()
    await shows(page, 'docked')
    await page.getByRole('button', { name: 'Collapse session overview', exact: true }).click()
    await shows(page, 'capsule')
    expect(await page.locator('[data-session-panel-toggle]').evaluate(element => document.activeElement === element)).toBe(true)
    await page.locator('[data-session-panel-capsule]').click()
    await shows(page, 'docked')
    await expect.poll(() => page.locator('[data-session-panel] h2 button').evaluate(element => element === document.activeElement)).toBe(true)
    expect(tripwire.pageErrors).toEqual([])
  })

  it('renders live task updates inside the overview and summarizes their progress in its capsule', async () => {
    onTestFailed(() => saveFailureShot(page, 'web-e2e-session-panel-todos'))
    await openSession()
    const agent = scaffold.ctx.agents.get(SEED_ID)
    if (agent === undefined) throw new Error('the seeded Session has no live Agent')
    const longTask = 'Review the implementation details and confirm that long task descriptions remain readable. '.repeat(3)
    agent.session.append('todo/write', { todos: [
      { content: 'Inspect the shared overview', status: 'completed' },
      { content: longTask, status: 'in_progress' },
      { content: 'Verify the resulting layout', status: 'pending' },
    ] })
    const panel = await showSessionPanel(page)
    const todos = panel.getByRole('region', { name: 'To-dos', exact: true })
    await todos.getByText(longTask, { exact: true }).waitFor()
    const plan = todos.getByRole('button')
    expect(await plan.getAttribute('aria-expanded')).toBe('false')
    expect(await plan.evaluate(element => element.getBoundingClientRect().height)).toBe(28)
    await plan.click()
    expect(await todos.getByRole('listitem').count()).toBe(2)
    expect(await todos.getByText('Inspect the shared overview').count()).toBe(0)
    await plan.click()
    await panel.getByRole('button', { name: 'Collapse session overview', exact: true }).click()
    await shows(page, 'capsule')
    expect(await page.locator('[data-session-panel-capsule]').textContent()).toContain('Tasks 1/3')
    await showSessionPanel(page)
    await shows(page, 'docked')
    expect(tripwire.pageErrors).toEqual([])
  })

  it('docks at 920px and hides automatically when the container is narrower', async () => {
    onTestFailed(() => saveFailureShot(page, 'web-e2e-session-panel-breakpoint'))
    await openSession()
    await showSessionPanel(page)
    await setFrame(920)
    await shows(page, 'docked')
    expect((await layout(page)).probe).toBe(1)
    for (const [width, rail] of [[920, 264], [1200, 288], [1400, 304]] as const) {
      await setFrame(width)
      await expect.poll(async () => (await layout(page)).panel?.width).toBe(rail)
      const overview = page.locator('[data-session-panel]')
      expect(await overview.locator('[data-turn-overview], [data-jobs-empty]').count()).toBe(0)
      expect(await overview.evaluate(node => node.scrollWidth - node.clientWidth)).toBe(0)
    }
    // Narrowing hides the overview instead of covering the transcript.
    await setFrame(919)
    await shows(page, null)
    expect((await layout(page)).probe).toBe(0)
    const toggle = page.locator('[data-session-panel-toggle]')
    expect(await toggle.getAttribute('aria-disabled')).toBe('true')
    expect(await page.locator('[data-session-panel]').count()).toBe(0)
    await page.setViewportSize({ width: 390, height: 1000 })
    await shows(page, null)
    expect((await layout(page)).sideways).toBe(0)
    await setFrame(920)
    await shows(page, 'docked')
    expect((await layout(page)).sideways).toBe(0)
    await setFrame(1400)
    expect(tripwire.pageErrors).toEqual([])
  })

  it('keeps Environment last and collapsed until requested, and restores the expanded overview across a reload', async () => {
    onTestFailed(() => saveFailureShot(page, 'web-e2e-session-panel-environment'))
    await openSession()
    await showSessionPanel(page)
    const environment = page.locator('[data-session-panel-section="environment"]')
    expect(await environment.locator('button[aria-controls]').first().getAttribute('aria-expanded')).toBe('false')
    expect(await environment.locator('[data-session-panel-project]').isVisible()).toBe(false)
    await showEnvironment(page)
    expect(await environment.locator('[data-session-panel-project]').isVisible()).toBe(true)
    await page.locator('[data-session-panel-toggle]').click()
    await shows(page, null)
    await page.reload({ waitUntil: 'load' })
    await openSeed(page)
    await shows(page, null)
    // Both the hidden preference and the expansion survive the reload.
    await page.locator('[data-session-panel-toggle]').click()
    await shows(page, 'docked')
    expect(await environment.locator('button[aria-controls]').first().getAttribute('aria-expanded')).toBe('true')
    await environment.locator('button[aria-controls]').first().click()
    expect(tripwire.pageErrors).toEqual([])
  })

  it('keeps the rail reservation stable while a width handle resizes the reading column', async () => {
    onTestFailed(() => saveFailureShot(page, 'web-e2e-session-panel-width'))
    await openSession()
    await setFrame(1800)
    await showSessionPanel(page)
    await shows(page, 'docked')
    onTestFinished(forgetWidth)
    const before = await layout(page)
    const handle = page.locator('[data-width-handle="right"]')
    const box = (await handle.boundingBox())!
    expect(box.width).toBeGreaterThan(0)
    await page.mouse.move(box.x + box.width / 2, box.y + 250)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width / 2 - 40, box.y + 250, { steps: 5 })
    await page.mouse.up()
    await expect.poll(() => page.evaluate(() => localStorage.getItem('dsh.conversation.contentWidth'))).not.toBeNull()
    await shows(page, 'docked')
    const after = await layout(page)
    expect(after.panel).toEqual(before.panel)
    expect(after.padding).toBeCloseTo(before.padding, 0)
    expect(Math.abs(after.composerOffset)).toBeLessThanOrEqual(5)
    expect(after.sideways).toBe(0)
    const firstWidth = await page.evaluate(() => localStorage.getItem('dsh.conversation.contentWidth'))
    const leftHandle = (await page.locator('[data-width-handle="left"]').boundingBox())!
    expect(leftHandle.width).toBeGreaterThan(0)
    await page.mouse.move(leftHandle.x + leftHandle.width / 2, leftHandle.y + 250)
    await page.mouse.down()
    await page.mouse.move(leftHandle.x + leftHandle.width / 2 + 20, leftHandle.y + 250, { steps: 5 })
    await page.mouse.up()
    await expect.poll(() => page.evaluate(() => localStorage.getItem('dsh.conversation.contentWidth'))).not.toBe(firstWidth)
    await shows(page, 'docked')
    expect((await layout(page)).padding).toBeCloseTo(before.padding, 0)
    await setFrame(1400)
    expect(tripwire.pageErrors).toEqual([])
  })

  it('caps a user message at 70.2% of the content width, and at 82% of a column narrower than that', async () => {
    const own = await newPanelPage(browser)
    onTestFinished(() => own.close())
    onTestFailed(() => saveFailureShot(own, 'web-e2e-user-message-width'))
    await own.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
    await openSeed(own)
    // Content wider than any cap, so the message always has the largest width it may take. The cap is on the
    // stack of a message's parts, which holds the bubble.
    await own.locator('[data-message-bubble]').last().evaluate((bubble) => {
      const wide = bubble.ownerDocument.createElement('div')
      wide.style.cssText = 'width: 4000px; height: 1px'
      bubble.append(wide)
    })
    /**
     * Resize the window with a stored width, or none, and compare the message with the cap of a content width.
     */
    const check = async (window: number, stored: string | null): Promise<void> => {
      await own.evaluate((value) => {
        if (value === null) localStorage.removeItem('dsh.conversation.contentWidth')
        else localStorage.setItem('dsh.conversation.contentWidth', value)
      }, stored)
      await own.setViewportSize({ width: window, height: 1000 })
      const sizes = () => own.evaluate(() => ({
        content: parseFloat(getComputedStyle(document.querySelector('[data-conversation-content]')!).getPropertyValue('--dsh-chat-content-width-resolved')),
        column: document.querySelector('[data-chat-flow]')!.getBoundingClientRect().width,
        message: [...document.querySelectorAll('[data-message-bubble]')].at(-1)!.parentElement!.getBoundingClientRect().width,
      }))
      await expect.poll(async () => {
        const { content, column, message } = await sizes()
        return content > 0 && column <= content + 0.1 && Math.abs(message - Math.min(content * 0.702, column * 0.82)) < 0.1
      }, { message: `window ${window}, stored width ${stored}` }).toBe(true)
    }

    await check(2200, null)
    await check(740, null)
    await check(620, null)
    await check(2200, '1000')
    await check(690, '1000')
  })

  it('reorders sections by dragging a title row, keeps Environment last, and keeps the order across a reload', async () => {
    onTestFailed(() => saveFailureShot(page, 'web-e2e-session-panel-order'))
    await openSession()
    await setFrame(1400)
    await showSessionPanel(page)
    await shows(page, 'docked')
    const empty = page.locator('[data-session-panel-section="background-jobs"]')
    expect(await empty.isVisible()).toBe(false)
    // Give the Session a subagent and a running background job, so the panel shows three sections.
    const agent = scaffold.ctx.agents.get(SEED_ID)
    if (agent === undefined) throw new Error('the seeded Session has no live Agent')
    const release = Promise.withResolvers<{ status: 'completed' }>()
    onTestFinished(() => { release.resolve({ status: 'completed' }) })
    agent.session.append('subagent/catalog', {
      version: 2, childId: brandString<SessionId>('session-panel-layout-external'), childCreatedAt: Date.now(), mode: 'external',
      label: 'Review the docking rules',
    })
    scaffold.ctx.jobs.start({
      kind: 'bash', label: 'pnpm run build', owner: agent.id,
      run: () => ({ done: release.promise, cancel: () => { release.resolve({ status: 'completed' }) } }),
    })
    const panel = page.locator('[data-session-panel]')
    const section = (id: string) => panel.locator(`[data-session-panel-section="${id}"]`)
    const head = (id: string) => section(id).locator(':scope > div').first()
    /** The ids of the sections that show, top to bottom. */
    const order = (): Promise<(string | null)[]> => panel.evaluate(element => [...element.querySelectorAll('[data-session-panel-section]')]
      .filter(node => getComputedStyle(node).display !== 'none').map(node => node.getAttribute('data-session-panel-section')))
    const stored = async (): Promise<unknown> =>
      JSON.parse(await page.evaluate(() => localStorage.getItem('dsh.sessionPanel.sectionOrder')) ?? 'null')
    const registered = ['subagents', 'background-jobs', 'environment']
    await expect.poll(order, { timeout: 20_000 }).toEqual(registered)
    const surfaces = panel.locator('[data-panel-surface]')
    await expect.poll(() => surfaces.evaluateAll(groups => groups.map(group => group.getAttribute('data-panel-group'))))
      .toEqual(['session', 'activity', 'project'])
    expect(await surfaces.evaluateAll(groups => groups.slice(1).map((group, i) =>
      Math.round(group.getBoundingClientRect().top - groups[i]!.getBoundingClientRect().bottom)))).toEqual([0, 0])
    expect(await panel.locator('[data-session-panel-section]:visible h3').evaluateAll(headings =>
      headings.map(heading => heading.getBoundingClientRect().height))).toEqual([28, 28, 28])

    await page.emulateMedia({ reducedMotion: 'no-preference' })
    const symbol = head('subagents').locator('[data-panel-symbol]')
    const icons = () => symbol.evaluate(mark => [...mark.children].map(icon => getComputedStyle(icon).opacity))
    await page.mouse.move(5, 5)
    await expect.poll(icons).toEqual(['1', '0'])
    const restingBox = await symbol.boundingBox()
    await head('subagents').hover()
    await expect.poll(icons).toEqual(['0', '1'])
    expect(await symbol.boundingBox()).toEqual(restingBox)
    await page.mouse.move(5, 5)
    await expect.poll(icons).toEqual(['1', '0'])

    const panelMotion = () => panel.evaluate(node => node.getAnimations().map(anim => anim.effect?.getTiming().delay))
    await panel.locator('h2 button').press('Escape')
    expect(await panelMotion()).toEqual([0])
    expect(await panel.getAttribute('inert')).toBe('')
    expect(await page.locator('[data-session-panel-toggle]').evaluate(toggle => document.activeElement === toggle)).toBe(true)
    await shows(page, 'capsule')
    await page.locator('[data-session-panel-capsule]').click()
    expect(await panelMotion()).toEqual([0])
    await shows(page, 'docked')
    const settled = () => panel.evaluate(node => node.getAnimations().length === 0
      && node.querySelectorAll('[data-panel-surface]').length === 3)
    await expect.poll(settled).toBe(true)

    const toggle = page.locator('[data-session-panel-toggle]')
    const instance = await panel.elementHandle()
    if (!instance) throw new Error('Missing overview before reversing its exit')
    try {
      await toggle.click()
      expect(await panel.getAttribute('inert')).toBe('')
      await toggle.click()
      await expect.poll(settled).toBe(true)
      expect(await instance.evaluate(node => node.isConnected && !node.hasAttribute('inert'))).toBe(true)
    } finally {
      await instance.dispose()
    }
    await page.emulateMedia({ reducedMotion: 'reduce' })

    await toggle.click()
    await shows(page, null)
    const dot = toggle.locator('[data-jobs-running]')
    expect(await dot.evaluate((element) => {
      const box = element.getBoundingClientRect()
      const button = element.closest('button')!.getBoundingClientRect()
      return [box.width, box.height, box.top - button.top, button.right - box.right]
    })).toEqual([6, 6, 5, 5])
    expect(await page.getByRole('button', { name: /Background jobs running: 1/u }).count()).toBe(1)
    await toggle.click()
    await shows(page, 'docked')
    expect(await dot.count()).toBe(0)

    // The handle gets its own column so hovering cannot hide a warning or move a count.
    await page.mouse.move(5, 5)
    const handle = (id: string) => head(id).evaluate((element) => {
      const mark = element.querySelector<HTMLElement>('[data-session-panel-grip]')!
      const trailing = element.children[1] as HTMLElement
      const box = element.getBoundingClientRect()
      const target = mark.getBoundingClientRect()
      return {
        cursor: getComputedStyle(element).cursor,
        opacity: getComputedStyle(mark).opacity,
        size: [target.width, target.height],
        center: box.right - (target.left + target.width / 2),
        trailing: trailing.textContent,
        trailingEnd: box.right - trailing.getBoundingClientRect().right,
        shown: getComputedStyle(trailing).visibility === 'visible',
      }
    })
    const resting = { cursor: 'grab', size: [24, 24], center: 14, trailing: '1 external', trailingEnd: 30 }
    expect(await handle('subagents')).toEqual({ ...resting, opacity: '0', shown: true })
    await head('subagents').hover()
    await expect.poll(async () => (await handle('subagents')).opacity).toBe('1')
    expect(await handle('subagents')).toEqual({ ...resting, opacity: '1', shown: true })
    expect(await head('background-jobs').locator('[data-session-panel-grip]').evaluate(element => getComputedStyle(element).opacity)).toBe('0')
    await head('background-jobs').hover()
    expect(await handle('background-jobs')).toMatchObject({ cursor: 'grab', opacity: '1', shown: true })
    // Environment does not move: its title row is no drag source and has no handle.
    expect(await head('environment').evaluate(element => ({
      draggable: (element as HTMLElement).draggable,
      cursor: getComputedStyle(element).cursor,
      handles: element.querySelectorAll('[data-session-panel-grip]').length,
    }))).toEqual({ draggable: false, cursor: 'auto', handles: 0 })
    // The handle is a mark: the panel's title rows hold no button for it.
    expect(await panel.locator('h3 ~ [data-session-panel-grip]').evaluateAll(marks => marks.map(mark => mark.tagName))).toEqual(['SPAN', 'SPAN', 'SPAN'])

    /** Drag a section's title row to a point `dy` below the top of another section, resting there. */
    const dragOnto = async (from: string, onto: string, dy: number): Promise<void> => {
      const source = (await head(from).boundingBox())!
      const target = (await section(onto).boundingBox())!
      await page.mouse.move(source.x + 40, source.y + source.height / 2)
      await page.mouse.down()
      await page.mouse.move(source.x + 40, source.y - 12, { steps: 4 })
      await page.mouse.move(target.x + 40, target.y + dy, { steps: 8 })
      // A move onto a new element reports only the enter and the leave; one more within it reports the drag over it.
      await page.mouse.move(target.x + 42, target.y + dy)
    }
    const marks = () => panel.evaluate(element => [...element.querySelectorAll<HTMLElement>('[data-session-panel-section]')]
      .filter(node => getComputedStyle(node).display !== 'none')
      .map(node => [node.dataset['sessionPanelSection'], node.hasAttribute('data-dragging'), node.dataset['dropTarget'] ?? null]))

    // Drag Background jobs by its title row onto the upper half of Subagents.
    await dragOnto('background-jobs', 'subagents', 6)
    await expect.poll(marks).toEqual([['subagents', false, 'before'], ['background-jobs', true, null], ['environment', false, null]])
    // The landing line: 2px in the accent color on Subagents' top edge; the dragged section dims.
    const line = await section('subagents').evaluate((element) => {
      const style = getComputedStyle(element, '::after')
      return { height: style.height, top: style.top, painted: style.backgroundColor !== 'rgba(0, 0, 0, 0)' }
    })
    expect(line).toEqual({ height: '2px', top: '-1px', painted: true })
    expect(await section('background-jobs').evaluate(element => getComputedStyle(element).opacity)).toBe('0.5')
    await page.mouse.up()
    await expect.poll(order).toEqual(['background-jobs', 'subagents', 'environment'])
    // The stored order names every live section, including Shared tasks, which shows nothing in this Session.
    expect(await stored()).toEqual(['background-jobs', 'subagents', 'shared-tasks', 'environment'])
    await expect.poll(marks).toEqual([['background-jobs', false, null], ['subagents', false, null], ['environment', false, null]])

    // Environment stays last: a section dropped on it lands immediately before it.
    await dragOnto('background-jobs', 'environment', 6)
    await expect.poll(marks).toEqual([['background-jobs', true, null], ['subagents', false, null], ['environment', false, 'before']])
    await page.mouse.up()
    await expect.poll(order).toEqual(registered)
    expect(await stored()).toEqual(['subagents', 'shared-tasks', 'background-jobs', 'environment'])

    // The order survives a reload.
    await dragOnto('background-jobs', 'subagents', 6)
    await page.mouse.up()
    await expect.poll(order).toEqual(['background-jobs', 'subagents', 'environment'])
    await page.reload({ waitUntil: 'load' })
    await openSeed(page)
    await showSessionPanel(page)
    await shows(page, 'docked')
    await expect.poll(order, { timeout: 20_000 }).toEqual(['background-jobs', 'subagents', 'environment'])
    // Plain arrows leave the order alone. Alt+Arrow moves the focused section.
    await head('background-jobs').click()
    await page.keyboard.press('ArrowDown')
    expect(await order()).toEqual(['background-jobs', 'subagents', 'environment'])
    await head('background-jobs').locator('[data-session-panel-grip]').press('Alt+ArrowDown')
    await expect.poll(order).toEqual(['subagents', 'background-jobs', 'environment'])
    await page.keyboard.press('Escape')
    await shows(page, 'capsule')
    expect(await toggle.evaluate(element => element === document.activeElement)).toBe(true)
    await showSessionPanel(page)
    expect(tripwire.pageErrors).toEqual([])
  })

  it('lays the working folder row out by its marks, with no room or highlight for a menu that renders nothing', async () => {
    onTestFailed(() => saveFailureShot(page, 'web-e2e-session-panel-row'))
    await openSession()
    await setFrame(1400)
    await showSessionPanel(page)
    await shows(page, 'docked')
    await showEnvironment(page)
    const row = page.locator('[data-session-panel] [data-session-panel-project]')
    await row.waitFor()
    await page.mouse.move(5, 5)
    // This composition registers no directory menu entries, so the shared More button renders nothing:
    // the text runs to the row's 6px padding, and the row has nothing to highlight for.
    const resting = { height: 28, iconCenter: 14, iconSize: [16, 16], clipped: 'ellipsis', afterText: 6, menu: null, highlighted: false }
    expect(await rowLayout(page)).toEqual({ ...resting, hovered: false })
    await row.hover()
    expect(await rowLayout(page)).toEqual({ ...resting, hovered: true })
    expect(tripwire.pageErrors).toEqual([])
  })

  it('puts a rendered menu on the panel end column and shows it, with the row highlight, on hover', async () => {
    // The directory context menu comes from Open In; SSH facts keep it from probing this runner's native applications.
    const withMenu = await launchWebScaffold({ openInAppEnvironment: createLaunchEnvironmentSnapshot([
      { source: 'process', values: { SSH_CONNECTION: '10.0.0.2 55000 10.0.0.9 22' } },
    ]) })
    onTestFinished(() => withMenu.close())
    await seedSession(withMenu, await readFile(FIXTURE, 'utf8'), SEED_ID)
    const other = await newPanelPage(browser)
    onTestFinished(() => other.close())
    onTestFailed(() => saveFailureShot(other, 'web-e2e-session-panel-row-menu'))
    await other.emulateMedia({ reducedMotion: 'reduce' })
    const errors = watchConsole(other)
    // Wide enough for the gutter to hold the docked panel.
    await other.setViewportSize({ width: 2200, height: 1000 })
    await other.goto(withMenu.authenticatedUrl, { waitUntil: 'load' })
    await openSeed(other)
    await showSessionPanel(other)
    await shows(other, 'docked')
    await showEnvironment(other)
    const row = other.locator('[data-session-panel] [data-session-panel-project]')
    await row.locator('[data-row-part="menu"] button').waitFor({ state: 'attached' })
    await other.mouse.move(5, 5)
    // The 16px menu column and the 8px gap before it follow the text; the 24px target reaches past the column.
    const resting = { height: 28, iconCenter: 14, iconSize: [16, 16], clipped: 'ellipsis', afterText: 30 }
    expect(await rowLayout(other)).toEqual({
      ...resting, menu: { center: 14, target: [24, 24], opacity: '0' }, hovered: false, highlighted: false,
    })
    await row.hover()
    await expect.poll(async () => (await rowLayout(other)).menu?.opacity).toBe('1')
    expect(await rowLayout(other)).toEqual({
      ...resting, menu: { center: 14, target: [24, 24], opacity: '1' }, hovered: true, highlighted: true,
    })
    await other.mouse.move(5, 5)
    await expect.poll(async () => (await rowLayout(other)).highlighted).toBe(false)
    // The row's open menu keeps the row highlighted and the More button shown after the pointer leaves for the menu.
    await row.locator('[data-row-part="menu"] button').click()
    await other.getByRole('menu').waitFor()
    await other.mouse.move(5, 5)
    expect(await rowLayout(other)).toEqual({
      ...resting, menu: { center: 14, target: [24, 24], opacity: '1' }, hovered: false, highlighted: true,
    })
    await other.keyboard.press('Escape')
    await expect.poll(async () => (await rowLayout(other)).highlighted).toBe(false)
    expect(errors.pageErrors).toEqual([])
  })

  it('coordinates rightbar toggles across 920px, updates clearance on 24cqi width changes, and preserves manual capsule', async () => {
    onTestFailed(() => saveFailureShot(page, 'web-e2e-session-panel-rightbar'))
    await openSession()
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    onTestFinished(() => page.emulateMedia({ reducedMotion: 'reduce' }))

    // 1. Wide coexistence: opening the rightbar keeps center >= 920px and updates paddingInlineEnd to match new panel width.
    await setFrame(1400)
    await showSessionPanel(page)
    await shows(page, 'docked')
    const wideBefore = await layout(page)
    expect(wideBefore.panel?.width).toBe(304)
    expect(wideBefore.padding).toBeCloseTo(324, 0)

    const toggleRight = async (): Promise<void> => {
      const collapse = page.getByRole('button', { name: 'Collapse right sidebar', exact: true })
      if (await collapse.isVisible().catch(() => false)) {
        await collapse.click()
        return
      }
      await page.getByRole('button', { name: 'Open right sidebar', exact: true }).click()
    }
    await toggleRight()
    await expect.poll(async () => (await layout(page)).body, { timeout: 10_000 }).toBeLessThan(1200)
    await shows(page, 'docked')
    const wideAfter = await layout(page)
    expect(wideAfter.panel?.width).toBeLessThan(304)
    expect(wideAfter.padding).toBeCloseTo((wideAfter.panel?.width ?? 0) + 20, 0)
    expect(wideAfter.sideways).toBe(0)

    // Close rightbar and switch to a width where opening the rightbar crosses below 920px.
    await toggleRight()
    await expect.poll(async () => (await layout(page)).body, { timeout: 10_000 }).toBeGreaterThanOrEqual(1350)
    await setFrame(1000)
    await shows(page, 'docked')

    // 2. Open rightbar across 920px -> hides completely with zero clearance and zero overflow.
    await toggleRight()
    await shows(page, null)
    expect(await page.locator('[data-session-panel]').count()).toBe(0)
    expect((await layout(page)).sideways).toBe(0)

    // 3. Close rightbar across 920px -> docks again cleanly with settled animations.
    await toggleRight()
    await shows(page, 'docked')
    const settled = () => page.locator('[data-session-panel]').evaluate(
      node => node.getAnimations().length === 0 && node.querySelectorAll('[data-panel-surface]').length > 0,
    )
    await expect.poll(settled, { timeout: 10_000 }).toBe(true)

    // 4. Rapid reverse toggle settles without leaving inert or stuck animations.
    await toggleRight()
    await page.waitForTimeout(80)
    await toggleRight()
    await shows(page, 'docked')
    await expect.poll(settled, { timeout: 10_000 }).toBe(true)
    expect(await page.locator('[data-session-panel]').getAttribute('inert')).toBeNull()

    // 5. Manual capsule stays collapsed across rightbar hide -> reopen.
    await page.getByRole('button', { name: 'Collapse session overview', exact: true }).click()
    await shows(page, 'capsule')
    await toggleRight()
    await shows(page, null)
    await toggleRight()
    await shows(page, 'capsule')
    expect(await page.locator('[data-session-panel]').count()).toBe(0)
    expect(tripwire.pageErrors).toEqual([])
  })
})
