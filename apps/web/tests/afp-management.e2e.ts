/** Keyless profile report management and account-local bindings through authenticated Web actions. */
import { fileURLToPath } from 'node:url'
import { access, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium, type Request } from 'playwright'
import { expect, it } from 'vitest'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import { compareOrRefreshGolden, launchWebScaffold, watchConsole, webSnapshotMode } from './scaffold.ts'
import { ZH_BROWSER_LOCALE } from './support.ts'

type FixtureRun = { id: string; status: string; createdAt: number }
type Collection = { id: string; name: string; isPrivate: boolean; docsCount: number }
interface AfpFixtureService {
  config: Record<string, JsonValue>
  store: {
    profile: string
    createRun(categories: string[], config: Record<string, JsonValue>): Promise<FixtureRun>
    readRun(id: string): Promise<FixtureRun>
    saveRun(run: FixtureRun): Promise<void>
    readBindings(account: string): Promise<{ values: Record<string, { id: string; name: string } | null> }>
  }
  connection: { open(signal: AbortSignal): Promise<{ account: string; client: { listSelections(): Promise<Collection[]> } }> }
  startRefresh(args: { categories: string[] }, owner: undefined, signal: AbortSignal): Promise<{ runId: string }>
}

it('pauses and archives local reports, retains refresh geometry and persists category bindings without AFP writes', async () => {
  const scaffold = await launchWebScaffold({
    profile: { packages: [{ dir: fileURLToPath(new URL('../../../custom-plugins/workspace/dsh-plugin-afp/', import.meta.url)), enabled: true }] },
    extraOverlayPath: fileURLToPath(new URL('./pin-browse-picker.overlay.yml', import.meta.url)),
  })
  const browser = await chromium.launch()
  try {
    // 测试替身只替换此隔离 profile 的 AFP 连接；报告、锁、任务、绑定和页面 RPC 均用真实实现。
    const afp = scaffold.ctx.get('afp') as AfpFixtureService
    const selections: Collection[] = [
      { id: 'food-default', name: 'AutoFlow_食物', isPrivate: true, docsCount: 0 },
      { id: 'food-custom', name: '私有绑定夹具', isPrivate: true, docsCount: 0 },
    ]
    let connecting = false, entered: (() => void) | undefined
    afp.connection.open = async (signal) => {
      if (connecting) {
        entered?.()
        await new Promise<void>((resolve) => { signal.addEventListener('abort', () => { resolve() }, { once: true }) })
        signal.throwIfAborted()
      }
      return { account: 'binding-fixture', client: { listSelections: async () => selections } }
    }
    const older = await afp.store.createRun(['animals'], afp.config)
    older.status = 'paused'; older.createdAt = 10; await afp.store.saveRun(older)
    const next = await afp.store.createRun(['landscape'], afp.config)
    next.status = 'paused'; next.createdAt = 20; await afp.store.saveRun(next)
    connecting = true
    const connected = new Promise<void>((resolve) => { entered = resolve })
    const active = await afp.startRefresh({ categories: ['food'] }, undefined, new AbortController().signal)
    await connected
    const page = await browser.newPage({ viewport: { width: 1440, height: 960 }, locale: ZH_BROWSER_LOCALE })
    const tripwire = watchConsole(page)
    let releaseHistory: (() => void) | undefined, heldHistory: Promise<void> | undefined
    const isHistoryRequest = (request: Request) => {
      if (!request.url().endsWith('/api/afp/workbench-data')) return false
      const input: unknown = request.postDataJSON()
      return input !== null && typeof input === 'object' && 'operation' in input && input.operation === 'history-list'
    }
    await page.route('**/api/afp/workbench-data', async (route) => {
      if (heldHistory && isHistoryRequest(route.request())) await heldHistory
      await route.continue()
    })
    await page.goto(scaffold.authenticatedUrl)
    await page.getByRole('button', { name: 'AFP 图片策展', exact: true }).click()
    const workbench = page.locator('.afp-workbench')
    const reports = workbench.getByRole('button', { name: /^筛选报告/ })
    const rows = workbench.locator('.afp-session-item')
    const showReports = async () => {
      await reports.waitFor()
      if (await reports.getAttribute('aria-expanded') === 'false') await reports.click()
      await rows.first().waitFor()
    }
    await showReports()
    await expect.poll(() => rows.count()).toBe(3)
    const activeRow = rows.filter({ hasText: '食物' })
    await activeRow.getByRole('button', { name: '停止', exact: true }).click()
    await expect.poll(async () => (await afp.store.readRun(active.runId)).status).toBe('paused')
    await expect.poll(() => activeRow.getAttribute('data-status')).toBe('paused')
    expect(await activeRow.textContent()).toContain('已暂停')
    connecting = false
    const geometry = () => rows.evaluateAll(elements => elements.map(element => element.getBoundingClientRect().height))
    const initialGeometry = await geometry()
    const more = workbench.getByRole('button', { name: '更多操作', exact: true })
    const refresh = page.getByRole('menuitem', { name: '刷新状态', exact: true })
    await more.click()
    await refresh.waitFor()
    await page.keyboard.press('Escape')
    await refresh.waitFor({ state: 'hidden' })
    heldHistory = new Promise<void>((resolve) => { releaseHistory = resolve })
    const history = page.waitForRequest(isHistoryRequest)
    await more.click()
    await refresh.click()
    const pending = await history
    try {
      expect(await geometry()).toEqual(initialGeometry)
    } finally {
      heldHistory = undefined
      releaseHistory?.()
    }
    expect((await pending.response())?.ok()).toBe(true)
    await expect.poll(geometry).toEqual(initialGeometry)
    const batch = workbench.getByRole('button', { name: '批量删除', exact: true })
    const selectAll = workbench.getByRole('button', { name: '全选当前已加载报告', exact: true })
    const checks = workbench.getByRole('checkbox', { name: /^选择报告/ })
    await batch.click()
    await selectAll.click()
    await expect.poll(() => checks.count()).toBe(3)
    const allChecked = (checked: boolean) => checks.evaluateAll((elements, expected) =>
      elements.length === 3 && elements.every(element => element instanceof HTMLInputElement && element.checked === expected), checked)
    expect(await allChecked(true)).toBe(true)
    await workbench.getByRole('button', { name: '取消全选', exact: true }).click()
    expect(await allChecked(false)).toBe(true)
    await workbench.getByRole('button', { name: '取消', exact: true }).click()
    const artifacts = fileURLToPath(new URL('../../../.artifacts/afp-management-20261010/', import.meta.url))
    await mkdir(artifacts, { recursive: true })
    for (const dark of [false, true]) {
      await page.evaluate(value => document.body.toggleAttribute('data-ds-dark-theme', value), dark)
      for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: 960 })
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await page.screenshot({ path: join(artifacts, `reports-${dark ? 'dark' : 'light'}-${width}.png`), fullPage: true })
        await expect.poll(() => page.locator('.afp-session-list').evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)
      }
    }
    await page.setViewportSize({ width: 1440, height: 960 })
    await page.evaluate(() => { document.body.removeAttribute('data-ds-dark-theme') })
    const chooseFood = async () => {
      const picker = workbench.getByRole('button', { name: '策展 Skill', exact: true })
      if (!(await picker.innerText()).includes('食物策展')) {
        await picker.click()
        await page.getByRole('menuitem', { name: '食物策展', exact: true }).click()
      }
    }
    await chooseFood()
    const manageFood = page.getByRole('button', { name: '管理分类收藏夹 · 食物', exact: true }).filter({ visible: true })
    await manageFood.focus(); await page.keyboard.press('Enter')
    const dialog = page.getByRole('dialog', { name: '管理分类收藏夹 · 食物', exact: true })
    await dialog.getByRole('button', { name: '选择收藏夹', exact: true }).click()
    await page.getByRole('menuitem', { name: '私有绑定夹具', exact: true }).click()
    await dialog.getByRole('button', { name: '保存绑定', exact: true }).click()
    await expect.poll(async () => (await afp.store.readBindings('binding-fixture')).values.food?.id).toBe('food-custom')
    await expect.poll(() => dialog.count()).toBe(0)
    await manageFood.click()
    await dialog.getByRole('button', { name: '删除绑定', exact: true }).click()
    await expect.poll(async () => (await afp.store.readBindings('binding-fixture')).values.food).toBeNull()
    await expect.poll(() => dialog.count()).toBe(0)
    await page.reload()
    await page.getByRole('button', { name: 'AFP 图片策展', exact: true }).click()
    await chooseFood()
    await manageFood.click()
    expect(await dialog.getByRole('button', { name: '新增绑定', exact: true }).isEnabled()).toBe(false)
    await page.keyboard.press('Escape')
    await showReports()
    await rows.filter({ hasText: '动物' }).getByRole('button', { name: '删除', exact: true }).click()
    await expect.poll(() => rows.count()).toBe(2)
    await access(join(afp.store.profile, 'archived-runs', `${older.id}.json`))
    await expect.poll(() => workbench.locator('.afp-session-skeleton').count()).toBe(0)
    await expect.poll(() => rows.locator('.afp-session-open:enabled').count()).toBe(2)
    await batch.click()
    await selectAll.click()
    await workbench.getByRole('button', { name: '删除 (2)', exact: true }).click()
    await expect.poll(() => rows.count()).toBe(0)
    await access(join(afp.store.profile, 'archived-runs', `${next.id}.json`))
    await access(join(afp.store.profile, 'archived-runs', `${active.runId}.json`))
    expect(tripwire.pageErrors).toEqual([])
    expect(tripwire.warnings).toEqual([])
    await compareOrRefreshGolden(fileURLToPath(new URL('./expected/afp-debug/management.expected.md', import.meta.url)),
      JSON.stringify({ pausedCheckpoint: true, archivedReports: 3, remainingReports: 0, manualRefreshRetainsRows: true,
        batchScope: 'loaded-reports', bindingPersistsAfterReload: null, remoteWrites: 0, menuEscape: true, themes: ['light', 'dark'], widths: [1440, 390] }, null, 2), webSnapshotMode())
  } finally {
    try { await browser.close() } finally { await scaffold.close() }
  }
})
