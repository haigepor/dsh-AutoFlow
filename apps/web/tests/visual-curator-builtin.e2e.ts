/** Visual Curator uses the native plugin detail page beside AFP. */
import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, type Locator } from 'playwright'
import { expect, it, onTestFinished } from 'vitest'
import { z } from 'zod'
import { documentarySkill, sourcingSkillSchema } from '../../../custom-plugins/workspace/dsh-plugin-visual-curator/src/shared/sourcing.ts'
import { launchWebScaffold, watchConsole } from './scaffold.ts'
import { PLUGIN_TOGGLE_SETTLE_MS, ZH_BROWSER_LOCALE } from './support.ts'

type BundleManifest = { dependencies: Record<string, string>; dsh: { profile: { bundles: string[] } } }

const photoName = 'plugin-bundle-hero.jpg'
const namesS = [photoName, 'canvas-style-cover-v1.webp', 'gallery-recovery-v2.webp'] as const
const namesA = ['welcome-photo-stack-v1.webp', 'reference-collection-empty-v1.webp', 'gallery-preview-loading-v1.webp'] as const
const negative = ['plugin-logo-v2.webp'], ungraded = ['reference-unavailable-v1.webp']

async function importSkillSamples(scaffold: Awaited<ReturnType<typeof launchWebScaffold>>) {
  const sampleAssets = new URL('../../../custom-plugins/workspace/dsh-plugin-visual-curator/assets/', import.meta.url)
  const webAssets = new URL('../public/assets/', import.meta.url)
  const saved = z.object({ value: z.object({ skill: sourcingSkillSchema }) })
  const created = await scaffold.hostFetch('/api/visual-curator/data', {
    method: 'POST', headers: { 'content-type': 'application/json', origin: new URL(scaffold.baseUrl).origin },
    body: JSON.stringify({ operation: 'sourcing-skill-save', args: { criteria: documentarySkill.criteria } }),
  })
  const createdBody = await created.text()
  expect(created.ok, createdBody).toBe(true)
  let { skill } = saved.parse(JSON.parse(createdBody)).value
  for (const [role, grade, names] of [
    ['positive', 'S', namesS], ['positive', 'A', namesA], ['negative', 'S', negative], ['negative', undefined, ungraded],
  ] as const) {
    const files = names.map(name => ({ name, path: fileURLToPath(new URL(name, name === photoName ? webAssets : sampleAssets)) }))
    const response = await scaffold.hostFetch('/api/visual-curator/data', {
      method: 'POST', headers: { 'content-type': 'application/json', origin: new URL(scaffold.baseUrl).origin },
      body: JSON.stringify({ operation: 'sourcing-skill-add-samples', args: {
        id: skill.id, revision: skill.revision, role, grade, files,
      } }),
    })
    const body = await response.text()
    expect(response.ok, body).toBe(true)
    skill = saved.parse(JSON.parse(body)).value.skill
  }
}

it('shows native Visual Curator details and artwork without mounting the removed workbench', async () => {
  const scaffold = await launchWebScaffold({ profile: { packages: [], bundles: ['dsh-plugin-afp'] } })
  onTestFinished(() => scaffold.close())
  const browser = await chromium.launch()
  onTestFinished(() => browser.close())
  const page = await browser.newPage({ locale: ZH_BROWSER_LOCALE, viewport: { width: 1440, height: 960 } })
  const tripwire = watchConsole(page), settle = { timeout: PLUGIN_TOGGLE_SETTLE_MS }
  const manifest = async (): Promise<BundleManifest> =>
    JSON.parse(await readFile(join(scaffold.harnessHome, 'profiles', 'scaffold', 'package.json'), 'utf8')) as BundleManifest
  await page.goto(scaffold.authenticatedUrl)
  await page.getByRole('button', { name: '插件', exact: true }).click()
  const card = page.locator('[data-plugin-package="dsh-plugin-visual-curator"]')
  await card.waitFor()
  const toggle = card.getByRole('switch')
  await expect.poll(() => toggle.getAttribute('aria-checked'), settle).toBe('false')
  await toggle.click()
  await expect.poll(() => toggle.getAttribute('aria-checked'), settle).toBe('true')
  await card.getByRole('button', { name: /视觉策展/ }).click()
  await page.getByRole('heading', { name: '视觉策展', exact: true }).waitFor()
  const detail = page.locator('[data-plugin-detail="dsh-plugin-visual-curator"]')
  await expect.poll(() => detail.locator('img').first().evaluate(image => (image as HTMLImageElement).naturalWidth), settle).toBe(512)
  expect(await detail.locator('[data-feature-group="skill"]').getByRole('switch').count()).toBe(0)
  expect(await detail.locator('[data-feature-group="script"]').getByRole('switch').count()).toBe(0)
  const pages = detail.locator('[data-feature-group="ui"]').getByRole('switch')
  expect(await pages.count()).toBe(3)
  expect(await pages.evaluateAll(elements => elements.every(element => element.getAttribute('aria-checked') === 'false'))).toBe(true)
  expect(await page.locator('.vc-root, [data-plugin-config]').count()).toBe(0)
  expect(await page.getByRole('navigation', { name: '全局面板' }).getByRole('button', { name: '视觉策展', exact: true }).count()).toBe(0)
  expect(await page.getByRole('tab', { name: '找图与裁图', exact: true }).count()).toBe(0)
  expect(await page.locator('style[data-visual-curator]').count()).toBe(0)
  await page.setViewportSize({ width: 390, height: 844 })
  await expect.poll(() => detail.evaluate(element => element.scrollWidth <= element.clientWidth), settle).toBe(true)
  await page.setViewportSize({ width: 1440, height: 960 })
  await detail.getByRole('button', { name: '返回插件', exact: true }).click()
  await card.waitFor()
  await card.getByRole('switch').click()
  await expect.poll(() => card.getByRole('switch').getAttribute('aria-checked'), settle).toBe('false')
  await page.reload()
  await page.getByRole('button', { name: '插件', exact: true }).click()
  await card.waitFor()
  expect(await card.getByRole('switch').getAttribute('aria-checked')).toBe('false')
  await card.getByRole('switch').click()
  await expect.poll(() => card.getByRole('switch').getAttribute('aria-checked'), settle).toBe('true')
  const saved = await manifest()
  expect(saved.dependencies).not.toHaveProperty('dsh-plugin-visual-curator')
  expect(saved.dsh.profile.bundles).toContain('dsh-plugin-visual-curator')
  expect(saved.dsh.profile.bundles).toContain('dsh-plugin-afp')
  await page.getByRole('button', { name: 'AFP 图片策展', exact: true }).click()
  await page.getByRole('heading', { name: 'AFP 工作台', exact: true }).waitFor()
  expect(tripwire.pageErrors).toEqual([])
  expect(tripwire.warnings).toEqual([])
})

it('opens the five-view Visual Curator sourcing workbench with desktop inspector and responsive layout', async () => {
  const scaffold = await launchWebScaffold({
    extraOverlayPath: 'apps/web/tests/pin-browse-picker.overlay.yml',
    profile: { packages: [], bundles: ['dsh-plugin-visual-curator'] },
  })
  onTestFinished(() => scaffold.close())
  await importSkillSamples(scaffold)
  const browser = await chromium.launch()
  onTestFinished(() => browser.close())
  const page = await browser.newPage({ locale: ZH_BROWSER_LOCALE, viewport: { width: 1440, height: 960 }, reducedMotion: 'reduce' })
  const tripwire = watchConsole(page), settle = { timeout: PLUGIN_TOGGLE_SETTLE_MS }
  const screenshots = process.env.DSH_VC_SCREENSHOT_DIR
  if (screenshots) await mkdir(screenshots, { recursive: true })
  const capture = async (name: string) => {
    if (screenshots) await page.screenshot({ path: join(screenshots, `${name}.png`) })
  }

  await page.goto(scaffold.authenticatedUrl)
  const panels = page.getByRole('navigation', { name: '全局面板' })
  await panels.getByRole('button', { name: '插件', exact: true }).click()
  await page.locator('[data-plugin-package="dsh-plugin-visual-curator"]').getByRole('button', { name: /视觉策展/ }).click()
  const detail = page.locator('[data-plugin-detail="dsh-plugin-visual-curator"]')
  const feature = detail.getByRole('switch', { name: /全局面板/ })
  await feature.waitFor()
  if (await feature.getAttribute('aria-checked') === 'false') await feature.click()
  await expect.poll(() => feature.getAttribute('aria-checked'), settle).toBe('true')
  await panels.locator('button').filter({ has: page.locator('svg[data-icon="dsw-icon-inspect-outline-regular"]') }).click()

  const workbench = page.locator('.vc-workbench')
  const navigation = workbench.getByRole('navigation', { name: '视觉策展' })
  const search = navigation.getByRole('button', { name: '找图台', exact: true })
  await search.waitFor()
  expect(await navigation.getByRole('button').count()).toBe(5)
  expect(await search.getAttribute('aria-current')).toBe('page')
  const inspector = workbench.locator('.vc-sourcing-inspector')
  const toggleInspector = workbench.locator('.vc-sourcing-inspector-toggle')
  const expectInspectorClosed = async () => {
    await expect.poll(() => inspector.evaluate((element) => {
      const rect = element.getBoundingClientRect()
      return element.getAttribute('aria-hidden') === 'true' && element.hasAttribute('inert') && (rect.width <= 1 || rect.height === 0)
    }), settle).toBe(true)
    expect(await toggleInspector.getAttribute('aria-expanded')).toBe('false')
  }
  await toggleInspector.waitFor()
  await inspector.waitFor({ state: 'visible' })
  expect(await toggleInspector.getAttribute('aria-expanded')).toBe('true')
  await workbench.getByRole('button', { name: '风格 Skill', exact: true }).click()
  await page.getByRole('menuitem', { name: '运动瞬间人文', exact: true }).waitFor()
  await capture('sports-skill-choice-desktop')
  await page.getByRole('menuitem', { name: '人文纪实', exact: true }).click()
  await workbench.locator('.vc-sourcing-search').getByText('人文纪实', { exact: true }).waitFor()
  await workbench.getByRole('button', { name: '本地图片', exact: true }).waitFor()
  const duplicates = workbench.getByRole('checkbox', { name: '允许重复', exact: true })
  const expectCheckboxFits = async () => {
    await expect.poll(() => duplicates.locator('xpath=..').evaluate(control => control.getBoundingClientRect().width), settle)
      .toBe(14)
    await expect.poll(() => duplicates.locator('xpath=../..').evaluate(label => label.scrollWidth <= label.clientWidth), settle)
      .toBe(true)
  }
  await expectCheckboxFits()
  await duplicates.check()
  expect(await duplicates.isChecked()).toBe(true)
  await duplicates.uncheck()
  expect(await duplicates.isChecked()).toBe(false)
  await capture('search-desktop')
  await inspector.getByRole('heading', { name: '找图任务', exact: true }).waitFor()
  await inspector.getByText('暂无任务', { exact: true }).waitFor()
  expect(await inspector.getByText('选择候选图片，查看大图及审核依据').count()).toBe(0)
  const columns = await workbench.locator('.vc-sourcing-sidebar, .vc-sourcing-search, .vc-sourcing-inspector').evaluateAll(elements =>
    elements.map(element => ({ left: element.getBoundingClientRect().left, right: element.getBoundingClientRect().right })))
  const [sidebar, center, right] = columns
  if (!sidebar || !center || !right) throw new Error('Expected sidebar, content and inspector columns')
  expect(sidebar.right).toBeLessThanOrEqual(center.left)
  expect(center.right).toBeLessThanOrEqual(right.left)
  await capture('search-inspector-desktop')
  await inspector.getByRole('button', { name: '收起任务栏' }).click()
  await expectInspectorClosed()
  await expect.poll(() => toggleInspector.evaluate(button => button === document.activeElement), settle).toBe(true)

  await navigation.getByRole('button', { name: '找图技能库', exact: true }).click()
  const skills = workbench.locator('.vc-sourcing-skills')
  await skills.getByRole('button', { name: '人文纪实', exact: true }).click()
  await skills.getByRole('heading', { name: '基本信息' }).waitFor()
  const strip = skills.locator('.vc-skills-sample-strip-grid')
  expect(await strip.locator('li').count()).toBe(6)
  expect(await strip.locator('li[data-grade="S"]').count()).toBe(4)
  expect(await strip.locator('li[data-grade="A"]').count()).toBe(2)
  const openPhoto = (area: Locator) => area.getByRole('button', { name: `查看 ${photoName}`, exact: true })
  const thumbnailWidth = () => openPhoto(strip).locator('img').evaluate((image: HTMLImageElement) => image.naturalWidth)
  await expect.poll(thumbnailWidth, settle).toBeGreaterThan(0)
  expect(await thumbnailWidth()).toBeLessThan(1983)
  await capture('skills-desktop')
  await openPhoto(strip).click()
  const lightbox = page.locator('.vc-sample-preview-modal')
  const fullPhoto = lightbox.getByRole('img', { name: photoName, exact: true })
  await expect.poll(() => fullPhoto.evaluate((image: HTMLImageElement) => image.naturalWidth), settle).toBe(1983)
  await capture('skills-preview-desktop')
  await page.keyboard.press('Escape')
  await lightbox.waitFor({ state: 'hidden' })
  await expect.poll(() => openPhoto(strip).evaluate(button => button === document.activeElement), settle).toBe(true)

  const detailTabs = skills.getByRole('tablist', { name: '技能详情分区' })
  await detailTabs.getByRole('tab', { name: /^样图库/ }).click()
  const library = skills.locator('.vc-skills-library-grid')
  const sampleTabs = skills.getByRole('tablist', { name: '样图角色' })
  const filters = skills.getByRole('group', { name: '评级筛选' })
  const cards = library.locator('.vc-sample-thumbnail')
  const filter = (label: string) => filters.getByRole('button').filter({ hasText: new RegExp('^' + label) })
  await expect.poll(() => cards.allTextContents(), settle).toEqual([...namesS, ...namesA])
  for (const [label, names] of [['A', namesA], ['S', namesS]] as const) {
    await filter(label).click()
    expect(await filter(label).getAttribute('aria-pressed')).toBe('true')
    expect(await cards.allTextContents()).toEqual(names)
  }
  await sampleTabs.getByRole('tab', { name: '反例' }).click()
  expect(await cards.allTextContents()).toEqual(negative)
  await filter('未评级').click()
  expect(await cards.allTextContents()).toEqual(ungraded)
  await filter('全部').click()
  expect(await cards.allTextContents()).toEqual([...negative, ...ungraded])
  await sampleTabs.getByRole('tab', { name: '正例' }).click()
  expect(await cards.allTextContents()).toEqual([...namesS, ...namesA])
  await filter('S').click()
  await capture('skills-gallery-desktop')
  await openPhoto(library).click()
  await fullPhoto.waitFor()
  await lightbox.locator('.vc-sample-preview-next').click()
  await lightbox.getByRole('img', { name: namesS[1], exact: true }).waitFor()
  await page.keyboard.press('Escape')
  await lightbox.waitFor({ state: 'hidden' })
  await expect.poll(() => openPhoto(library).evaluate(button => button === document.activeElement), settle).toBe(true)
  expect(await filter('S').getAttribute('aria-pressed')).toBe('true')

  await navigation.getByRole('button', { name: '直接裁剪', exact: true }).click()
  await workbench.locator('.vc-crop-workbench-body:not([hidden])').waitFor()
  await capture('direct-desktop')

  await navigation.getByRole('button', { name: '准入规则', exact: true }).click()
  const policy = workbench.locator('.vc-sourcing-policy')
  for (const rule of ['R1', 'R2', 'R3', 'R4']) await policy.getByText(rule, { exact: true }).waitFor()
  await capture('policy-desktop')

  await navigation.getByRole('button', { name: '设置', exact: true }).click()
  const settings = workbench.locator('.vc-sourcing-settings-page')
  const tabs = settings.getByRole('tablist').first()
  const visionTab = tabs.getByRole('tab', { name: '视觉模型' })
  const sourceTab = tabs.getByRole('tab', { name: '图库来源' })
  await visionTab.waitFor()
  expect(await tabs.getByRole('tab').count()).toBe(4)
  expect(await visionTab.getAttribute('aria-selected')).toBe('true')
  expect(await settings.locator('input[type="password"]:visible').count()).toBe(0)
  await capture('settings-vision-desktop')
  await sourceTab.click()
  const accounts = settings.locator('.vc-gallery-settings')
  await accounts.waitFor()
  await accounts.getByRole('button', { name: '添加账号', exact: true }).waitFor()
  expect(await accounts.locator('input[type="password"]').count()).toBe(0)
  await capture('settings-source-desktop')
  await tabs.getByRole('tab', { name: '生图来源' }).click()
  await settings.locator('.vc-image-settings-grid').waitFor()
  await accounts.waitFor({ state: 'hidden' })
  await search.click()
  await page.setViewportSize({ width: 390, height: 844 })
  await expect.poll(() => workbench.evaluate(element => element.scrollWidth <= element.clientWidth), settle).toBe(true)
  await expectCheckboxFits()
  await expectInspectorClosed()
  await capture('search-mobile')
  await toggleInspector.click()
  await inspector.getByRole('heading', { name: '找图任务', exact: true }).waitFor()
  await inspector.getByRole('button', { name: '收起任务栏' }).click()
  await expectInspectorClosed()
  await navigation.getByRole('button', { name: '找图技能库', exact: true }).click()
  await expect.poll(() => skills.evaluate(element => element.scrollWidth <= element.clientWidth), settle).toBe(true)
  await library.waitFor()
  expect(await cards.allTextContents()).toEqual(namesS)
  await expect.poll(() => library.evaluate(element => element.scrollWidth <= element.clientWidth), settle).toBe(true)
  await capture('skills-gallery-mobile')
  await openPhoto(library).click()
  await expect.poll(() => fullPhoto.evaluate((image: HTMLImageElement) => image.naturalWidth), settle).toBe(1983)
  await expect.poll(() => lightbox.evaluate((element) => {
    const rect = element.getBoundingClientRect()
    return element.scrollWidth <= element.clientWidth && rect.left >= 0 && rect.right <= window.innerWidth
  }), settle).toBe(true)
  await capture('skills-preview-mobile')
  await page.keyboard.press('Escape')
  await lightbox.waitFor({ state: 'hidden' })
  await expect.poll(() => openPhoto(library).evaluate(button => button === document.activeElement), settle).toBe(true)
  await navigation.getByRole('button', { name: '设置', exact: true }).click()
  await expect.poll(() => settings.evaluate(element => element.scrollWidth <= element.clientWidth), settle).toBe(true)
  await settings.getByRole('button', { name: '添加 API Key', exact: true }).click()
  const keyDialog = page.getByRole('dialog', { name: '添加 API Key', exact: true })
  await keyDialog.waitFor()
  await expect.poll(() => keyDialog.evaluate((element) => {
    const rect = element.getBoundingClientRect()
    return element.scrollWidth <= element.clientWidth && rect.left >= 0 && rect.right <= window.innerWidth
  }), settle).toBe(true)
  await capture('settings-key-dialog-mobile')
  await keyDialog.getByRole('button', { name: '取消', exact: true }).click()
  await keyDialog.waitFor({ state: 'hidden' })
  expect(tripwire.pageErrors).toEqual([])
  expect(tripwire.warnings).toEqual([])
}, 180_000)
