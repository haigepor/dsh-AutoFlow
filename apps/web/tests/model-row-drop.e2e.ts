/** Native model reordering accepts drops at the shared edge of adjacent table rows. */
import { chromium } from 'playwright'
import { expect, it, onTestFinished } from 'vitest'
import { launchWebScaffold } from './scaffold.ts'
import { openSettings, ZH_BROWSER_LOCALE } from './support.ts'

it('reorders models by dragging the handle to the shared edge between rows', async () => {
  const scaffold = await launchWebScaffold()
  onTestFinished(() => scaffold.close())
  const browser = await chromium.launch()
  onTestFinished(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, locale: ZH_BROWSER_LOCALE })
  await page.goto(scaffold.authenticatedUrl)
  await openSettings(page, 'zh')
  const dialog = page.getByRole('dialog', { name: '设置' })
  await dialog.getByRole('button', { name: '模型', exact: true }).click()
  await dialog.getByRole('button', { name: '添加模型提供商' }).click()
  await dialog.getByRole('tab', { name: '自定义模型 API' }).click()
  const custom = dialog.getByRole('tabpanel', { name: '自定义模型 API' })
  for (let position = 1; position <= 3; position++) {
    await custom.getByRole('button', { name: '添加模型', exact: true }).click()
    const editor = page.locator('[data-model-editor="true"]:visible')
    await editor.getByLabel(`模型 ID ${String(position)}`, { exact: true }).fill(`gap-model-${String(position)}`)
    await page.getByRole('button', { name: '完成', exact: true }).click()
  }
  const rows = custom.locator('tr[data-row-key]')
  await expect.poll(() => rows.count()).toBe(3)
  const source = rows.first().getByRole('button', { name: '调整模型顺序 1', exact: true })
  await source.scrollIntoViewIfNeeded()
  const point = await rows.evaluateAll((rows) => {
    const a = rows[1]!.getBoundingClientRect()
    const b = rows[2]!.getBoundingClientRect()
    const x = a.left + 20
    const y = (a.bottom + b.top) / 2
    return { x, y, outside: a.right + 20, gap: b.top - a.bottom,
      hitsRow: document.elementFromPoint(x, y)?.closest('[data-row-key]') != null }
  })
  expect(point.gap).toBe(0)
  expect(point.hitsRow).toBe(true)
  await source.hover()
  const from = await source.boundingBox()
  if (from === null) throw new Error('Folded model row is not visible')
  await page.mouse.down()
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2 + 10, { steps: 3 })
  await page.mouse.move(point.outside, point.y)
  await page.mouse.move(point.x, point.y)
  await page.mouse.up()
  await expect.poll(() => rows.evaluateAll(rows => rows.map(row => row.textContent?.match(/gap-model-\d+/)?.[0])))
    .toEqual(['gap-model-2', 'gap-model-1', 'gap-model-3'])
})
