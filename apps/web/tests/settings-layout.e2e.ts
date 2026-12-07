/** Settings pages share content edges and keep General controls reachable at every supported width. */
import { fileURLToPath } from 'node:url'
import { chromium, type Locator } from 'playwright'
import { expect, it, onTestFinished } from 'vitest'
import { launchWebScaffold, watchConsole } from './scaffold.ts'
import { openSettings } from './support.ts'

/** @param body - The settings content column. @returns Visible content and footer edges relative to that column. */
function contentEdges(body: Locator) {
  return body.evaluate((element) => {
    const firstBox = (node: Element): Element | undefined => {
      const style = getComputedStyle(node)
      if (style.display === 'none' || style.position === 'fixed' || style.position === 'absolute') return undefined
      if (style.display === 'contents') return [...node.children].map(firstBox).find(child => child !== undefined)
      return node.getBoundingClientRect().height > 0 ? node : undefined
    }
    const root = [...element.children].map(firstBox).find(child => child !== undefined)
    if (root === undefined) return null
    const column = element.getBoundingClientRect()
    const content = root.getBoundingClientRect()
    const scroll = element.parentElement!
    const scrollBox = scroll.getBoundingClientRect()
    const scrollStyle = getComputedStyle(scroll)
    const heading = root.querySelector('h1')
    const footer = scroll.querySelector(':scope > footer')
    const footerBox = footer !== null && footer.getClientRects().length > 0
      ? footer.getBoundingClientRect() : undefined
    return {
      width: column.width,
      insetStart: parseFloat(scrollStyle.paddingInlineStart),
      insetEnd: parseFloat(scrollStyle.paddingInlineEnd),
      leading: content.left - column.left,
      trailing: column.right - content.right,
      heading: heading === null ? 0 : heading.getBoundingClientRect().left - column.left,
      balance: column.left - scrollBox.left - (scrollBox.right - column.right),
      overflow: scroll.scrollWidth - scroll.clientWidth,
      footerLeading: footerBox === undefined ? 0 : footerBox.left - column.left,
      footerTrailing: footerBox === undefined ? 0 : column.right - footerBox.right,
    }
  })
}

it('aligns every settings page and its actions across themes, breakpoints and the collapsed sidebar', async () => {
  const scaffold = await launchWebScaffold({
    developerTools: false,
    extraOverlayPath: fileURLToPath(new URL('./pin-browse-picker.overlay.yml', import.meta.url)),
  })
  onTestFinished(() => scaffold.close())
  const browser = await chromium.launch()
  onTestFinished(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1680, height: 1000 }, locale: 'en-US', reducedMotion: 'reduce' })
  const tripwire = watchConsole(page)
  await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
  await openSettings(page, 'en')
  const shell = page.locator('[data-settings-page]')
  const labels = (await shell.locator('[data-settings-nav-row]').allTextContents()).map(label => label.trim())
    .filter(label => label !== 'Plugins')
  expect(labels).toContain('General')
  expect(labels).toContain('Models')

  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme })
    for (const width of [1680, 1101, 1100, 841, 840, 390]) {
      await page.setViewportSize({ width, height: 1000 })
      for (const label of labels) {
        await shell.locator('[data-settings-nav-row]').filter({ has: page.getByText(label, { exact: true }) }).click()
        await expect.poll(() => shell.locator('[data-settings-section]').locator('..').getAttribute('aria-label')).toBe(label)
        const body = shell.locator('[data-settings-body]')
        if (label === 'Models') await body.getByRole('heading', { name: 'Models & connections', level: 1, exact: true }).waitFor()
        await expect.poll(() => contentEdges(body), { message: `${label}, ${width}px, ${colorScheme}: content is rendered` }).not.toBeNull()
        const edges = (await contentEdges(body))!
        for (const key of ['leading', 'trailing', 'heading', 'balance', 'footerLeading', 'footerTrailing'] as const) {
          expect(Math.abs(edges[key]), `${label}, ${width}px, ${colorScheme}: ${key}`).toBeLessThanOrEqual(1)
        }
        const gutter = width > 1100 ? 32 : width > 840 ? 24 : 16
        expect(edges.insetStart, `${label}, ${width}px, ${colorScheme}: leading gutter`).toBe(gutter)
        expect(edges.insetEnd, `${label}, ${width}px, ${colorScheme}: trailing gutter`).toBe(gutter)
        expect(edges.width, `${label}, ${width}px, ${colorScheme}: column width`).toBeLessThanOrEqual(960)
        expect(edges.overflow, `${label}, ${width}px: horizontal overflow`).toBe(0)
      }
    }
  }

  await page.setViewportSize({ width: 1680, height: 1000 })
  await shell.getByRole('button', { name: 'General', exact: true }).click()
  await shell.getByRole('heading', { name: 'General', exact: true }).waitFor()
  await shell.getByRole('button', { name: 'Collapse settings sidebar' }).click()
  await expect.poll(async () => Math.abs((await contentEdges(shell.locator('[data-settings-body]')))!.balance)).toBeLessThanOrEqual(1)
  expect((await contentEdges(shell.locator('[data-settings-body]')))!.width).toBe(960)
  expect(tripwire.pageErrors).toEqual([])
}, 180_000)

/** @param row - A settings row with title and description. @returns Its typography and spacing treatment. */
function rowTreatment(row: Locator) {
  return row.evaluate((element) => {
    const style = getComputedStyle(element)
    const text = element.firstElementChild!
    const title = getComputedStyle(text.firstElementChild!)
    const description = getComputedStyle(text.lastElementChild!)
    return {
      paddingTop: style.paddingTop, paddingBottom: style.paddingBottom, gap: style.columnGap,
      titleSize: title.fontSize, titleLine: title.lineHeight, titleWeight: title.fontWeight,
      descriptionSize: description.fontSize, descriptionLine: description.lineHeight, descriptionColor: description.color,
    }
  })
}

it('matches Appearance with flat General rows and preserves selector focus in narrow content', async () => {
  const scaffold = await launchWebScaffold({
    developerTools: false,
    extraOverlayPath: fileURLToPath(new URL('./pin-browse-picker.overlay.yml', import.meta.url)),
  })
  onTestFinished(() => scaffold.close())
  const browser = await chromium.launch()
  onTestFinished(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1280, height: 1000 }, locale: 'en-US', reducedMotion: 'reduce' })
  await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
  await openSettings(page, 'en')
  const shell = page.locator('[data-settings-page]')
  const body = shell.locator('[data-settings-body]')
  await shell.getByRole('button', { name: 'Appearance theme', exact: true }).click()
  const appearance = body.locator('[data-appearance-settings]')
  await appearance.waitFor()
  const reference = await rowTreatment(appearance.locator(':scope > section').first())
  const referenceBackground = await appearance.evaluate(element => getComputedStyle(element).backgroundColor)
  await shell.getByRole('button', { name: 'General', exact: true }).click()
  await body.getByRole('heading', { name: 'General', exact: true }).waitFor()
  const groups = body.locator('section[aria-labelledby]:visible')
  expect(await groups.count()).toBeGreaterThanOrEqual(3)
  for (const group of await groups.all()) {
    expect(await group.getByRole('heading', { level: 2 }).count()).toBe(1)
    const treatment = await group.evaluate((element) => {
      const style = getComputedStyle(element)
      return {
        background: style.backgroundColor, radius: style.borderRadius,
        top: style.borderTopWidth, left: style.borderLeftWidth, right: style.borderRightWidth,
      }
    })
    expect(treatment).toEqual({ background: referenceBackground, radius: '0px', top: '0px', left: '0px', right: '0px' })
  }
  const heading = body.getByRole('heading', { name: 'General', level: 1, exact: true })
  const headingBox = (await heading.boundingBox())!
  const languageBox = (await body.getByText('Language', { exact: true }).boundingBox())!
  const lastRowBox = (await groups.last().locator('[data-slot-item] > :last-child').last().boundingBox())!
  expect(Math.abs(languageBox.x - headingBox.x)).toBeLessThanOrEqual(1)
  expect(Math.abs(lastRowBox.x - headingBox.x)).toBeLessThanOrEqual(1)
  expect(Math.abs(lastRowBox.x + lastRowBox.width - headingBox.x - headingBox.width)).toBeLessThanOrEqual(1)
  const headingGap = () => groups.first().evaluate(element => element.getBoundingClientRect().top
    - element.parentElement!.previousElementSibling!.getBoundingClientRect().bottom)
  expect(await headingGap()).toBe(24)
  const control = body.getByRole('button', { name: 'Workspace Write', exact: true })
  expect(await rowTreatment(control.locator('../..'))).toEqual(reference)
  await control.focus()
  await page.setViewportSize({ width: 390, height: 844 })
  expect(await control.evaluate(element => document.activeElement === element)).toBe(true)
  expect(await headingGap()).toBe(24)
  const geometry = await control.evaluate((element) => {
    const row = element.parentElement!.parentElement!
    const text = row.firstElementChild!
    const box = element.getBoundingClientRect()
    const textBox = text.getBoundingClientRect()
    return { right: row.getBoundingClientRect().right - box.right, below: box.top - textBox.bottom }
  })
  expect(Math.abs(geometry.right)).toBeLessThanOrEqual(1)
  expect(geometry.below).toBeGreaterThanOrEqual(8)
  await control.click()
  await page.getByRole('menu').waitFor()
  await page.keyboard.press('Escape')
  expect(await page.getByRole('menu').count()).toBe(0)
  expect(await control.evaluate(element => document.activeElement === element)).toBe(true)
}, 120_000)
