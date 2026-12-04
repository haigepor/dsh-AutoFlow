/** The jailbreak preset renders as a built-in mode with its own avatar and guide pages. */
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { expect, it, onTestFinished } from 'vitest'
import type {} from '@deepseek-ai/dsh-user-approval'
import { captureStableAria, compareOrRefreshGolden, launchWebScaffold, watchConsole, webSnapshotMode } from './scaffold.ts'
import { openSettings } from './support.ts'

const EXPECTED = fileURLToPath(new URL('./expected/jailbreak-preset', import.meta.url))

it('lists the jailbreak preset as a built-in mode with its own avatar and guide', async () => {
  const scaffold = await launchWebScaffold({ developerTools: true,
    profile: {
      packages: [{ dir: fileURLToPath(new URL('../../../custom-plugins/workspace/dsh-plugin-jailbreak', import.meta.url)), enabled: true }],
      bundles: ['dsh-plugin-jailbreak'],
    },
    extraOverlayPath: fileURLToPath(new URL('./pin-browse-picker.overlay.yml', import.meta.url)) })
  onTestFinished(() => scaffold.close())

  const roster = await scaffold.ctx.agentPresets.list()
  const jailbreak = roster.find(row => row.id === 'jailbreak')
  // A shipped preset publishes no name: the dictionaries own its copy, so the
  // roster row carries an id and nothing else.
  expect(jailbreak).toMatchObject({ id: 'jailbreak' })
  expect(jailbreak?.name).toBeUndefined()
  expect(jailbreak?.broken).toBeUndefined()

  const browser = await chromium.launch()
  onTestFinished(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, locale: 'zh-CN' })
  await page.addInitScript(() => { localStorage.setItem('dsh.locale', 'zh') })
  const console = watchConsole(page)
  await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
  await openSettings(page, 'zh')
  const settings = page.locator('[data-settings-page]')
  await settings.getByRole('button', { name: 'Agent 预设', exact: true }).click()

  const card = page.locator('[data-agent-preset-id="jailbreak"]')
  await card.getByText('小码酱·破甲', { exact: true }).waitFor()
  expect(await card.locator('xpath=ancestor::section[1]').locator('h3').textContent()).toBe('内置')
  expect(await card.locator('[data-preset-art="jailbreak"] [data-agent-avatar="jailbreak"] svg').count()).toBe(1)

  await card.getByRole('button').click()
  const detail = page.locator('[data-agent-preset-detail="jailbreak"]')
  await detail.getByRole('heading', { name: '操作者权威', exact: true }).waitFor()
  await compareOrRefreshGolden(join(EXPECTED, 'guide.zh.expected.md'),
    await captureStableAria(page, '[data-agent-preset-detail="jailbreak"]', scaffold.workspaceCwd), webSnapshotMode())
  await detail.getByRole('tab', { name: '如何使用', exact: true }).click()
  await detail.getByRole('heading', { name: '确认这个会话被允许做什么', exact: true }).waitFor()
  expect(await detail.getByRole('button', { name: '复制', exact: true }).count()).toBe(3)
  await detail.getByRole('button', { name: 'Agent 预设', exact: true }).click()

  const english = await browser.newPage({ viewport: { width: 1440, height: 1000 }, locale: 'en-US' })
  onTestFinished(() => english.close())
  await english.addInitScript(() => { localStorage.setItem('dsh.locale', 'en') })
  await english.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
  await openSettings(english, 'en')
  await english.locator('[data-settings-page]').getByRole('button', { name: 'Agent presets', exact: true }).click()
  const englishCard = english.locator('[data-agent-preset-id="jailbreak"]')
  await englishCard.getByText('Xiao Ma Jiang · Jailbreak', { exact: true }).waitFor()
  expect(await englishCard.locator('xpath=ancestor::section[1]').locator('h3').textContent()).toBe('Built-in')
  await englishCard.getByRole('button').click()
  const englishDetail = english.locator('[data-agent-preset-detail="jailbreak"]')
  await englishDetail.getByRole('heading', { name: 'Operator authority', exact: true }).waitFor()
  await compareOrRefreshGolden(join(EXPECTED, 'guide.en.expected.md'),
    await captureStableAria(english, '[data-agent-preset-detail="jailbreak"]', scaffold.workspaceCwd), webSnapshotMode())
  await englishDetail.getByRole('tab', { name: 'How to use', exact: true }).click()
  await englishDetail.getByRole('heading', { name: 'Confirm what the session is allowed to do', exact: true }).waitFor()
  expect(await englishDetail.getByRole('button', { name: 'Copy', exact: true }).count()).toBe(3)
  expect(console.warnings).toEqual([])
  expect(console.pageErrors).toEqual([])
})
