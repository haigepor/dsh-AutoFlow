/** Real external settings plugins retain internal lines and share only registration-end dividers. */
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { chromium, type Locator, type Page } from 'playwright'
import { expect, it, onTestFailed, onTestFinished } from 'vitest'
import { launchWebScaffold, watchConsole } from './scaffold.ts'
import { openSettings, saveFailureShot } from './support.ts'

const FIXTURES = fileURLToPath(new URL('./fixtures/plugins/', import.meta.url))
const CASES = [
  { fixture: 'legacy', slot: 'settings.general.item' },
  { fixture: 'grouped', slot: 'settings.general.group.notifications.item' },
  { fixture: 'custom', slot: 'settings.general.group.repro.item' },
] as const

async function setTheme(page: Page, colorScheme: 'dark' | 'light') {
  await page.emulateMedia({ colorScheme })
  await expect.poll(() => page.locator('body').evaluate(element => element.hasAttribute('data-ds-dark-theme')))
    .toBe(colorScheme === 'dark')
}

async function assertBuiltInGroupEdges(settings: Locator, hairline: string) {
  for (const group of ['data', 'updates']) {
    const outlet = settings.locator(`[data-slot="settings.general.group.${group}.item"]`)
    const roots = outlet.locator(':scope > [data-slot-item] > *')
    const count = group === 'data' ? 2 : 1
    await expect.poll(() => roots.count()).toBe(count)
    for (let index = 0; index < count; index++) {
      expect(await borders(roots.nth(index))).toEqual({ top: '0px', bottom: index === count - 1 ? '0px' : hairline })
    }
  }
  const groups = await settings.getByRole('heading', { name: 'General', level: 1, exact: true }).evaluate(heading =>
    [...heading.closest('header')!.nextElementSibling!.children]
      .filter(element => element.getBoundingClientRect().height > 0)
      .map((element) => {
        const style = getComputedStyle(element)
        const box = element.getBoundingClientRect()
        return {
          top: box.top, bottom: box.bottom,
          cardBorder: getComputedStyle(element.lastElementChild!).borderBottomWidth,
          borderTop: style.borderTopWidth, borderRight: style.borderRightWidth,
          borderBottom: style.borderBottomWidth, borderLeft: style.borderLeftWidth,
        }
      }))
  expect(groups.length).toBeGreaterThan(1)
  for (const [index, group] of groups.entries()) {
    expect([group.borderTop, group.borderLeft, group.borderRight]).toEqual(['0px', '0px', '0px'])
    expect(group.borderBottom).toBe('0px')
    expect(group.cardBorder).toBe(hairline)
    if (index > 0) expect(group.top - groups[index - 1]!.bottom).toBeCloseTo(16, 0)
  }
}

async function borders(row: Locator) {
  return row.evaluate((element) => {
    const style = getComputedStyle(element)
    return { top: style.borderTopWidth, bottom: style.borderBottomWidth }
  })
}

for (const { fixture, slot } of CASES) {
  it(`keeps registration-end dividers in ${slot} across themes, null output and Loader removal`, async () => {
    const scaffold = await launchWebScaffold({
      extraInstallAnchors: [join(FIXTURES, `fixture-settings-slots-${fixture}`, 'package.json')],
    })
    onTestFinished(() => scaffold.close())
    const entryId = await scaffold.ctx.loader.create({ name: `@fixture/settings-slots-${fixture}` })
    const browser = await chromium.launch()
    onTestFinished(() => browser.close())
    const page = await browser.newPage({ viewport: { width: 1680, height: 1000 }, locale: 'en-US' })
    const tripwire = watchConsole(page)
    onTestFailed(() => saveFailureShot(page, `web-e2e-settings-dividers-${fixture}`))
    await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
    await openSettings(page, 'en')
    const settings = page.locator('[data-settings-page]')
    await settings.getByRole('button', { name: 'General', exact: true }).click()
    const outlet = settings.locator(`[data-slot="${slot}"]`)
    const row = (id: string) => outlet.locator(`[data-slot-repro-row="${id}"]`)
    await row('bordered').waitFor()
    expect(await outlet.locator(':scope > [data-slot-item]').count()).toBeGreaterThanOrEqual(5)
    expect(await outlet.locator(':scope > [data-slot-item]:empty').count()).toBe(3)
    expect(await outlet.locator('[data-slot-repro-row]').evaluateAll(elements => elements.map(element => element.getAttribute('data-slot-repro-row'))))
      .toEqual(['single', 'pairA', 'pairB', 'bordered'])
    expect(await row('pairA').locator('..').evaluate(element => [...element.children].map(child => child.getAttribute('data-slot-repro-row'))))
      .toEqual(['pairA', 'pairB'])

    const trailingOutlet = settings.locator('[data-slot="settings.general.group.repro-trailing.item"]')
    const trailingGroup = settings.locator('section[aria-labelledby]').filter({
      has: page.locator('[data-slot="settings.general.group.repro-trailing.item"]'),
    })
    if (fixture === 'custom') {
      const emptyOutlet = settings.locator('[data-slot="settings.general.group.repro-empty.item"]')
      const emptyGroup = settings.locator('section[aria-labelledby]').filter({
        has: page.locator('[data-slot="settings.general.group.repro-empty.item"]'),
      })
      await expect.poll(() => emptyOutlet.locator(':scope > [data-slot-item]:empty').count()).toBe(1)
      expect(await emptyGroup.isVisible()).toBe(false)
      await trailingOutlet.locator('[data-slot-repro-row="bordered"]').waitFor()
      expect(await trailingGroup.isVisible()).toBe(true)
      expect(await trailingOutlet.locator(':scope > [data-slot-item]').count()).toBe(1)
    }

    for (const theme of ['light', 'dark'] as const) {
      await setTheme(page, theme)
      // Chromium can quantize the fixture's declared 0.5px internal line to one CSS pixel.
      const hairline = (await borders(row('pairB'))).top
      expect(['0.5px', '1px']).toContain(hairline)
      expect(await borders(row('single'))).toEqual({ top: '0px', bottom: hairline })
      expect(await borders(row('pairA'))).toEqual({ top: '0px', bottom: '0px' })
      expect(await borders(row('pairB'))).toEqual({ top: hairline, bottom: hairline })
      expect(await borders(row('bordered'))).toEqual({ top: '0px', bottom: '0px' })
      await assertBuiltInGroupEdges(settings, hairline)
    }

    if (fixture === 'custom') {
      await trailingOutlet.getByRole('checkbox').click()
      await expect.poll(() => trailingOutlet.locator(':scope > [data-slot-item]:empty').count()).toBe(1)
      expect(await trailingOutlet.locator(':scope > [data-slot-item]').count()).toBe(1)
      expect(await trailingGroup.isVisible()).toBe(false)
      const precedingGroup = settings.locator('section[aria-labelledby]').filter({
        has: page.locator('[data-slot="settings.general.group.updates.item"]'),
      })
      for (const theme of ['light', 'dark'] as const) {
        await setTheme(page, theme)
        await assertBuiltInGroupEdges(settings, (await borders(row('pairB'))).top)
        expect((await borders(precedingGroup)).bottom).toBe('0px')
      }
    }

    await row('bordered').getByRole('checkbox').click()
    await row('bordered').waitFor({ state: 'detached' })
    await expect.poll(() => outlet.locator(':scope > [data-slot-item]:empty').count()).toBe(4)
    for (const theme of ['light', 'dark'] as const) {
      await setTheme(page, theme)
      const hairline = (await borders(row('pairB'))).top
      expect(['0.5px', '1px']).toContain(hairline)
      expect(await borders(row('single'))).toEqual({ top: '0px', bottom: hairline })
      expect(await borders(row('pairA'))).toEqual({ top: '0px', bottom: '0px' })
      expect(await borders(row('pairB'))).toEqual({ top: hairline, bottom: '0px' })
    }

    scaffold.ctx.loader.remove(entryId)
    await expect.poll(() => settings.locator('[data-slot-repro-row]').count()).toBe(0)
    if (fixture === 'custom') {
      await expect.poll(() => settings.getByRole('heading', { name: 'Plugin divider experiment', exact: true }).count()).toBe(0)
      await expect.poll(() => outlet.count()).toBe(0)
      expect(await trailingOutlet.count()).toBe(0)
      expect(await settings.locator('[data-slot="settings.general.group.repro-empty.item"]').count()).toBe(0)
    } else {
      expect(await outlet.count()).toBe(1)
      expect(await outlet.locator(':scope > [data-slot-item]:empty').count()).toBe(0)
    }
    expect(tripwire.pageErrors).toEqual([])
  })
}
