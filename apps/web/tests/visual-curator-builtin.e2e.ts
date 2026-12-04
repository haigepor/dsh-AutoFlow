/** Visual Curator uses the native plugin detail page beside AFP. */
import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, type Locator } from 'playwright'
import { expect, it, onTestFinished } from 'vitest'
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
  let revision = 1
  for (const [role, grade, names] of [
    ['positive', 'S', namesS], ['positive', 'A', namesA], ['negative', 'S', negative], ['negative', undefined, ungraded],
  ] as const) {
    const files = names.map(name => ({ name, path: fileURLToPath(new URL(name, name === photoName ? webAssets : sampleAssets)) }))
    const response = await scaffold.hostFetch('/api/visual-curator/data', {
      method: 'POST', headers: { 'content-type': 'application/json', origin: new URL(scaffold.baseUrl).origin },
      body: JSON.stringify({ operation: 'sourcing-skill-add-samples', args: {
        id: 'documentary', revision, role, grade, files,
      } }),
    })
    const body = await response.text()
    expect(response.ok, body).toBe(true)
    revision = (JSON.parse(body) as { value: { skill: { revision: number } } }).value.skill.revision
  }
}

function visibleSampleNames(track: Locator) {
  return track.evaluate(list => {
    const bounds = list.getBoundingClientRect()
    return [...list.querySelectorAll('button')].filter(button => {
      const rect = button.getBoundingClientRect()
      return rect.width > 0 && rect.left >= bounds.left - 1 && rect.right <= bounds.right + 1
    }).map(button => button.textContent?.trim())
  })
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
  await toggleInspector.waitFor()
  await inspector.waitFor({ state: 'hidden' })
  expect(await toggleInspector.getAttribute('aria-expanded')).toBe('false')
  await workbench.locator('.vc-sourcing-search').getByText('人文纪实', { exact: true }).waitFor()
  await capture('search-desktop')
  await toggleInspector.click()
  await inspector.waitFor({ state: 'visible' })
  expect(await toggleInspector.getAttribute('aria-expanded')).toBe('true')
  for (const rule of ['R1', 'R2', 'R3', 'R4']) await inspector.getByText(rule, { exact: true }).waitFor()
  expect(await inspector.getByText('选择候选图片，查看大图及审核依据').count()).toBe(0)
  const columns = await workbench.locator('.vc-sourcing-sidebar, .vc-sourcing-search, .vc-sourcing-inspector').evaluateAll(elements =>
    elements.map(element => ({ left: element.getBoundingClientRect().left, right: element.getBoundingClientRect().right })))
  const [sidebar, center, right] = columns
  expect(sidebar!.right).toBeLessThanOrEqual(center!.left)
  expect(center!.right).toBeLessThanOrEqual(right!.left)
  await capture('search-inspector-desktop')
  await inspector.getByRole('button', { name: '收起候选详情' }).click()
  await inspector.waitFor({ state: 'hidden' })
  await expect.poll(() => toggleInspector.evaluate(button => button === document.activeElement), settle).toBe(true)

  await navigation.getByRole('button', { name: '找图技能库', exact: true }).click()
  const skills = workbench.locator('.vc-sourcing-skills')
  await skills.locator('.vc-skills-strip').getByRole('button', { name: /人文纪实/ }).waitFor()
  await skills.getByRole('heading', { name: '基本信息' }).waitFor()
  const pane = skills.locator('.vc-skills-samples-pane')
  const rowS = pane.locator('[data-grade="S"]'), rowA = pane.locator('[data-grade="A"]')
  const trackS = rowS.locator('.vc-grade-track'), trackA = rowA.locator('.vc-grade-track')
  const expectFirstPair = async (track: Locator, names: readonly string[]) => {
    await expect.poll(() => visibleSampleNames(track), settle).toEqual(names.slice(0, 2))
    await expect.poll(() => track.locator('img').evaluateAll(images => images.slice(0, 2).filter(image =>
      image instanceof HTMLImageElement && image.naturalWidth > 0 && image.getBoundingClientRect().height > 0).length), settle).toBe(2)
  }
  await expectFirstPair(trackS, namesS)
  await expectFirstPair(trackA, namesA)
  const [editor, samplePane] = await Promise.all([skills.locator('form').boundingBox(), pane.boundingBox()])
  expect(editor!.x + editor!.width).toBeLessThanOrEqual(samplePane!.x)
  expect(samplePane!.y + samplePane!.height).toBeLessThanOrEqual(editor!.y + editor!.height + 2)
  expect((await rowS.boundingBox())!.y).toBeLessThan((await rowA.boundingBox())!.y)
  await capture('skills-desktop')
  await rowS.getByRole('button', { name: '下一组缩略图' }).click()
  await expect.poll(() => visibleSampleNames(trackS), settle).toEqual(namesS.slice(1))
  expect(await visibleSampleNames(trackA)).toEqual(namesA.slice(0, 2))
  await rowA.getByRole('button', { name: '下一组缩略图' }).click()
  await expect.poll(() => visibleSampleNames(trackA), settle).toEqual(namesA.slice(1))
  expect(await visibleSampleNames(trackS)).toEqual(namesS.slice(1))

  const sampleTabs = skills.getByRole('tablist', { name: '样图角色' })
  await sampleTabs.getByRole('tab', { name: '反例' }).click()
  expect(await sampleTabs.getByRole('tab', { name: '反例' }).getAttribute('aria-selected')).toBe('true')
  expect(await visibleSampleNames(trackS)).toEqual(negative)
  expect(await rowA.getByRole('button', { name: /^查看 / }).count()).toBe(0)
  await sampleTabs.getByRole('tab', { name: '正例' }).click()
  const openPhoto = (area: Locator) => area.getByRole('button', { name: `查看 ${photoName}`, exact: true })
  const thumbnailWidth = () => openPhoto(rowS).locator('img').evaluate((image: HTMLImageElement) => image.naturalWidth)
  await expect.poll(thumbnailWidth, settle).toBeGreaterThan(0)
  expect(await thumbnailWidth()).toBeLessThan(1983)
  await openPhoto(rowS).click()
  const lightbox = page.getByRole('dialog', { name: '样图预览', exact: true })
  const fullPhoto = lightbox.getByRole('img', { name: photoName, exact: true })
  await expect.poll(() => fullPhoto.evaluate((image: HTMLImageElement) => image.naturalWidth), settle).toBe(1983)
  await capture('skills-preview-desktop')
  await page.keyboard.press('Escape')
  await lightbox.waitFor({ state: 'hidden' })
  await expect.poll(() => openPhoto(rowS).evaluate(button => button === document.activeElement), settle).toBe(true)

  const viewAll = pane.getByRole('button', { name: '查看全部', exact: true })
  await viewAll.click()
  const gallery = page.getByRole('dialog', { name: '全部样图', exact: true })
  const filters = gallery.getByRole('group', { name: '评级筛选' })
  const cards = gallery.getByRole('button', { name: /^查看 / })
  await expect.poll(() => cards.allTextContents(), settle).toEqual([...namesS, ...namesA, ...negative, ...ungraded])
  for (const [label, names] of [['A', namesA], ['未评级', ungraded], ['S', [...namesS, ...negative]]] as const) {
    const filter = filters.getByRole('button', { name: label, exact: true })
    await filter.click()
    expect(await filter.getAttribute('aria-pressed')).toBe('true')
    expect(await cards.allTextContents()).toEqual(names)
  }
  await capture('skills-gallery-desktop')
  await openPhoto(gallery).click()
  await fullPhoto.waitFor()
  await lightbox.getByRole('button', { name: '下一张图片' }).click()
  await lightbox.getByRole('img', { name: namesS[1], exact: true }).waitFor()
  await page.keyboard.press('Escape')
  await lightbox.waitFor({ state: 'hidden' })
  await expect.poll(() => openPhoto(gallery).evaluate(button => button === document.activeElement), settle).toBe(true)
  expect(await filters.getByRole('button', { name: 'S', exact: true }).getAttribute('aria-pressed')).toBe('true')
  await page.keyboard.press('Escape')
  await gallery.waitFor({ state: 'hidden' })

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
  const unsplashTab = tabs.getByRole('tab', { name: 'Unsplash API' })
  await visionTab.waitFor()
  expect(await tabs.getByRole('tab').count()).toBe(4)
  expect(await visionTab.getAttribute('aria-selected')).toBe('true')
  expect(await settings.locator('input[type="password"]:visible').count()).toBe(0)
  await capture('settings-vision-desktop')
  await unsplashTab.click()
  const provider = settings.locator('.vc-sourcing-provider')
  await provider.getByRole('heading', { name: /Unsplash/ }).waitFor()
  expect(await provider.locator('input[type="password"]').count()).toBe(1)
  expect(await provider.getByRole('switch').count()).toBe(0)
  await capture('settings-unsplash-desktop')
  await tabs.getByRole('tab', { name: '图库来源' }).click()
  await settings.locator('.vc-gallery-settings').waitFor()
  await provider.waitFor({ state: 'hidden' })
  await capture('settings-source-desktop')
  await tabs.getByRole('tab', { name: '生图来源' }).click()
  await settings.locator('.vc-image-settings-grid').waitFor()

  await search.click()
  await workbench.getByRole('button', { name: '配置 Unsplash' }).click()
  expect(await unsplashTab.getAttribute('aria-selected')).toBe('true')
  await search.click()
  await page.setViewportSize({ width: 390, height: 844 })
  await expect.poll(() => workbench.evaluate(element => element.scrollWidth <= element.clientWidth), settle).toBe(true)
  await inspector.waitFor({ state: 'hidden' })
  await capture('search-mobile')
  await toggleInspector.click()
  await inspector.getByText('R4', { exact: true }).waitFor()
  await inspector.getByRole('button', { name: '收起候选详情' }).click()
  await inspector.waitFor({ state: 'hidden' })
  await navigation.getByRole('button', { name: '找图技能库', exact: true }).click()
  await expect.poll(() => skills.evaluate(element => element.scrollWidth <= element.clientWidth), settle).toBe(true)
  await expectFirstPair(trackS, namesS)
  await expectFirstPair(trackA, namesA)
  const [mobileEditor, mobilePane] = await Promise.all([skills.locator('form').boundingBox(), pane.boundingBox()])
  expect(mobileEditor!.y + mobileEditor!.height).toBeLessThanOrEqual(mobilePane!.y + 1)
  await pane.scrollIntoViewIfNeeded()
  await capture('skills-mobile')
  await viewAll.click()
  await gallery.waitFor()
  await expect.poll(() => gallery.evaluate(element => element.scrollWidth <= element.clientWidth && element.getBoundingClientRect().right <= window.innerWidth), settle).toBe(true)
  await capture('skills-gallery-mobile')
  await page.keyboard.press('Escape')
  await gallery.waitFor({ state: 'hidden' })
  await navigation.getByRole('button', { name: '设置', exact: true }).click()
  await expect.poll(() => settings.evaluate(element => element.scrollWidth <= element.clientWidth), settle).toBe(true)
  expect(tripwire.pageErrors).toEqual([])
  expect(tripwire.warnings).toEqual([])
}, 180_000)
