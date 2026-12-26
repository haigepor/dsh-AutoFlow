/** The preset settings page selects a preset and shows what it declares; creating one starts a Creator-mode task. */
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import type { Browser, Page } from 'playwright'
import { chromium } from 'playwright'
import { afterAll, beforeAll, describe, expect, it, onTestFailed, vi } from 'vitest'
import { captureStableAria, compareOrRefreshGolden, launchWebScaffold, watchConsole, webSnapshotMode, type WebScaffold } from './scaffold.ts'
import { openSettings, ZH_BROWSER_LOCALE, connectFreshWorkspaceZh, saveFailureShot } from './support.ts'

const EXPECTED = fileURLToPath(new URL('./expected/agent-preset-authoring', import.meta.url))
const mode = webSnapshotMode()

describe('web e2e: preset roster guidance', () => {
  let scaffold: WebScaffold
  let browser: Browser
  let page: Page
  let tripwire: ReturnType<typeof watchConsole>
  let restoreInitialList: (() => void) | undefined
  const initialRead = Promise.withResolvers<undefined>()
  beforeAll(async () => {
    scaffold = await launchWebScaffold({ profile: { packages: [] }, extraOverlayPath: fileURLToPath(new URL('./pin-browse-picker.overlay.yml', import.meta.url)) })
    browser = await chromium.launch()
    page = await browser.newPage({ viewport: { width: 1680, height: 1000 }, locale: ZH_BROWSER_LOCALE })
    tripwire = watchConsole(page)
    await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
    await openSettings(page, 'zh')
    const originalList = scaffold.ctx.agentPresets.list.bind(scaffold.ctx.agentPresets)
    const initialList = vi.spyOn(scaffold.ctx.agentPresets, 'list').mockImplementationOnce(async () => {
      await initialRead.promise
      return originalList()
    })
    restoreInitialList = () => { initialList.mockRestore() }
    await page.locator('[data-settings-page]').getByRole('button', { name: 'Agent 预设' }).click()
    await page.getByRole('heading', { name: 'Agent 预设' }).waitFor()
  }, 120_000)
  afterAll(async () => { initialRead.resolve(undefined); restoreInitialList?.(); await browser?.close(); await scaffold?.close() })

  it('shows four non-interactive loading cards with the real title until the roster arrives', async () => {
    try {
      await page.locator('[data-agent-presets-skeleton]').waitFor()
      expect(await page.locator('[data-preset-skeleton-card]').count()).toBe(4)
      expect(await page.locator('[data-settings-section="agent-presets"] [aria-busy]').getAttribute('aria-busy')).toBe('true')
      expect(await page.locator('[data-agent-preset-id]').count()).toBe(0)
      const firstCard = page.locator('[data-preset-skeleton-card]').first()
      const placeholder = firstCard.locator(':scope > div')
      const initialFill = await placeholder.evaluate(element => getComputedStyle(element).backgroundColor)
      await placeholder.hover()
      expect(await placeholder.evaluate(element => getComputedStyle(element).backgroundColor)).toBe(initialFill)
      const cardBox = await firstCard.boundingBox()
      const placeholderBox = await placeholder.boundingBox()
      expect(placeholderBox!.x + placeholderBox!.width).toBeLessThanOrEqual(cardBox!.x + cardBox!.width)
      const snapshot = await captureStableAria(page, '[data-settings-section="agent-presets"]', scaffold.workspaceCwd)
      await compareOrRefreshGolden(join(EXPECTED, 'loading.expected.md'), snapshot, mode)
      await page.emulateMedia({ reducedMotion: 'reduce' })
      expect(await page.locator('[data-preset-skeleton-card] span').first().evaluate(el => getComputedStyle(el).animationName)).toBe('none')
      await page.emulateMedia({ reducedMotion: 'no-preference' })
    } finally { initialRead.resolve(undefined) }
    await expect.poll(() => page.locator('[data-agent-preset-id]').count()).toBe(5)
    expect(await page.locator('[data-agent-presets-skeleton]').count()).toBe(0)
  })

  it('shows the shipped roster with mode help and a read-only view, and no editing actions', async () => {
    onTestFailed(() => saveFailureShot(page, 'preset-roster-section'))
    await expect.poll(() => page.locator('[data-agent-preset-id]').count()).toBe(5)
    const snapshot = await captureStableAria(page, '[data-settings-section="agent-presets"]', scaffold.workspaceCwd)
    await compareOrRefreshGolden(join(EXPECTED, 'section.expected.md'), snapshot, mode)
    expect(snapshot).toContain('让 Agent 帮我创建预设模式')
    expect(snapshot).toContain('standard')
    expect(snapshot).toContain('默认')
    expect(snapshot).not.toContain('点击任意预设进入详情页')
    expect(snapshot).not.toContain('复制预设')
    expect(snapshot).not.toContain('编辑插件')
    expect(snapshot).not.toContain('打开目录')
    expect(snapshot).not.toContain('删除')
  })

  it('reads mode details and examples inside detail view without changing the new-task default', async () => {
    onTestFailed(() => saveFailureShot(page, 'preset-roster-guide'))
    const settings = page.locator('[data-settings-page]')
    const ptcRow = settings.locator('[data-agent-preset-id="ptc"]')
    await ptcRow.getByRole('button').click()
    const detail = settings.locator('[data-agent-preset-detail="ptc"]')
    await detail.getByRole('heading', { name: '怎样调用工具', exact: true }).waitFor()
    await compareOrRefreshGolden(join(EXPECTED, 'detail.expected.md'),
      await captureStableAria(page, '[data-agent-preset-detail="ptc"]', scaffold.workspaceCwd), mode)
    await detail.getByRole('tab', { name: '如何使用', exact: true }).click()
    await detail.getByRole('heading', { name: '批量检查配置文件', exact: true }).waitFor()
    await detail.getByRole('tab', { name: '如何使用', exact: true }).press('Escape')
    await detail.waitFor({ state: 'detached' })
    expect(await ptcRow.getByRole('button').evaluate(element => document.activeElement === element)).toBe(true)
    expect(await settings.locator('[data-agent-preset-id="standard"]').textContent()).toContain('默认')
  })

  it('renders a borderless two-column grid with fixed Humation SVG avatars and collapses cleanly on narrow viewports', async () => {
    const settings = page.locator('[data-settings-page]')
    const boxes = await settings.locator('[data-agent-preset-id]').evaluateAll(es => es.map((el) => {
      const box = el.getBoundingClientRect()
      return { top: box.top, width: box.width }
    }))
    expect(boxes).toHaveLength(5)
    expect(boxes[1]!.top).toBeCloseTo(boxes[0]!.top, 0)
    expect(boxes[2]!.top).toBeGreaterThan(boxes[0]!.top + 20)
    expect(boxes[3]!.top).toBeCloseTo(boxes[2]!.top, 0)
    expect(Math.abs(boxes[0]!.width - boxes[1]!.width)).toBeLessThan(2)

    expect(await settings.getByRole('radio').count()).toBe(0)
    const rowStyles = await settings.locator('[data-agent-preset-id] button').evaluateAll(buttons => buttons.map((button) => {
      const style = getComputedStyle(button)
      return { shadow: style.boxShadow, borderTopWidth: style.borderTopWidth }
    }))
    expect(rowStyles.every(style => style.shadow === 'none' && style.borderTopWidth === '0px')).toBe(true)

    await expect.poll(() => settings.locator('[data-preset-art] [data-agent-avatar] svg').count()).toBe(5)

    await page.setViewportSize({ width: 390, height: 844 })
    const narrowTops = await settings.locator('[data-agent-preset-id]').evaluateAll(es => es.map(el => el.getBoundingClientRect().top))
    expect(narrowTops[1]!).toBeGreaterThan(narrowTops[0]!)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.setViewportSize({ width: 1680, height: 1000 })
  })

  it('views a shipped composition read-only inside detail view', async () => {
    onTestFailed(() => saveFailureShot(page, 'preset-roster-view'))
    const settings = page.locator('[data-settings-page]')
    await settings.locator('[data-agent-preset-id="ptc"]').getByRole('button').click()
    const detail = settings.locator('[data-agent-preset-detail="ptc"]')
    await detail.getByRole('tab', { name: '查看配置', exact: true }).click()
    await detail.locator('pre').waitFor({ timeout: 10_000 })
    // The real shipped declaration, not a golden: the viewer shows whatever
    // the deployment ships, and this lane only asserts it is shown read-only
    // in the Loader's own dialect.
    const shown = await detail.locator('pre').textContent()
    expect(shown).toContain("- id: persona\n  name: '@deepseek-ai/dsh-persona'\n")
    expect(shown).toContain('- id: tool-subagent\n')
    expect(shown).toContain("disabled: !!js process.platform === 'win32'\n")
    expect(shown).not.toContain('__jsExpr')
    expect(await detail.getByRole('textbox').count()).toBe(0)
    await detail.getByRole('button', { name: 'Agent 预设', exact: true }).click()
    await detail.waitFor({ state: 'detached', timeout: 10_000 })
    expect(await settings.locator('[data-agent-preset-id="standard"]').textContent()).toContain('默认')
  })

  it('shows switching feedback before a delayed Host write and confirms the persisted default', async () => {
    onTestFailed(() => saveFailureShot(page, 'preset-roster-switching'))
    const write = scaffold.ctx.settings.update.bind(scaffold.ctx.settings)
    const gate = Promise.withResolvers<undefined>()
    const delayed = vi.spyOn(scaffold.ctx.settings, 'update').mockImplementationOnce(async (...args) => {
      await gate.promise
      await write(...args)
    })
    const settings = page.locator('[data-settings-page]')
    try {
      await settings.locator('[data-agent-preset-id="ptc"]').getByRole('button').click()
      const ptcDetail = settings.locator('[data-agent-preset-detail="ptc"]')
      await ptcDetail.getByRole('button', { name: '设为新任务默认', exact: true }).click()
      await expect.poll(() => ptcDetail.getByRole('button', { name: '切换中…', exact: true }).isDisabled()).toBe(true)
      expect(scaffold.ctx.agentPresets.defaultId).toBe('standard')
      gate.resolve(undefined)
      await expect.poll(() => settings.locator('[data-settings-section="agent-presets"] [aria-busy]').getAttribute('aria-busy')).toBe('false')
      await ptcDetail.getByText('新任务默认', { exact: true }).waitFor()
      expect(scaffold.ctx.agentPresets.defaultId).toBe('ptc')
      await ptcDetail.getByRole('button', { name: 'Agent 预设', exact: true }).click()
    } finally {
      gate.resolve(undefined)
      delayed.mockRestore()
    }
    await settings.locator('[data-agent-preset-id="standard"]').getByRole('button').click()
    const standardDetail = settings.locator('[data-agent-preset-detail="standard"]')
    await standardDetail.getByRole('button', { name: '设为新任务默认', exact: true }).click()
    await expect.poll(() => settings.locator('[data-settings-section="agent-presets"] [aria-busy]').getAttribute('aria-busy')).toBe('false')
    await standardDetail.getByRole('button', { name: 'Agent 预设', exact: true }).click()
    expect(scaffold.ctx.agentPresets.defaultId).toBe('standard')
  })

  it('runs without page errors or model calls', () => { expect(tripwire.pageErrors).toEqual([]) })
})

describe('web e2e: Creator entry navigation', () => {
  let scaffold: WebScaffold
  let browser: Browser
  let page: Page
  let tripwire: ReturnType<typeof watchConsole>

  beforeAll(async () => {
    scaffold = await launchWebScaffold({ profile: { packages: [] }, extraOverlayPath: fileURLToPath(new URL('./pin-browse-picker.overlay.yml', import.meta.url)) })
    browser = await chromium.launch()
    page = await browser.newPage({ viewport: { width: 1680, height: 1000 }, locale: ZH_BROWSER_LOCALE })
    tripwire = watchConsole(page)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
    await connectFreshWorkspaceZh(page, scaffold.workspaceCwd)
  }, 120_000)
  afterAll(async () => { await browser?.close(); await scaffold?.close() })

  it.each(['conversation', 'plugins'] as const)('opens the Creator conversation after entering Settings from %s', async (panel) => {
    onTestFailed(() => saveFailureShot(page, 'preset-roster-creator'))
    if (panel === 'plugins') await page.getByRole('button', { name: '插件', exact: true }).click()
    await openSettings(page, 'zh')
    const settings = page.locator('[data-settings-page]')
    await settings.getByRole('button', { name: 'Agent 预设' }).click()
    await settings.getByRole('button', { name: '让 Agent 帮我创建预设模式', exact: true }).click()
    await settings.waitFor({ state: 'detached', timeout: 10_000 })
    await page.locator('[data-composer-input][contenteditable="true"]').waitFor({ state: 'visible', timeout: 10_000 })
    await page.getByRole('button', { name: '创造模式', exact: true }).waitFor({ state: 'visible', timeout: 10_000 })
    if (panel === 'plugins') {
      const snapshot = await captureStableAria(page, '[data-conversation-main]', scaffold.workspaceCwd)
      await compareOrRefreshGolden(join(EXPECTED, 'creator.expected.md'), snapshot, mode)
    }
    await expect.poll(async () => {
      const response = await scaffold.hostFetch('/api/session/list', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          type: 'client-request', rpcId: 'creator-draft-stage', method: 'session/list',
          payload: { args: { _request: {} } },
        }),
      })
      const body = await response.json() as {
        result: { value?: { items: { projections?: { values: { agentPreset?: string | null } } }[] } }
      }
      return body.result.value?.items
        .map(item => item.projections?.values.agentPreset)
        .filter(preset => typeof preset === 'string') ?? []
    }, { timeout: 15_000 }).toContain('cordis')
    expect(scaffold.ctx.agentPresets.defaultId).toBe('standard')
    expect(tripwire.pageErrors).toEqual([])
  })
})
