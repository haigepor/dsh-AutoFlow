/** Exercise draft-only rewriting through the installed optimizer and the replay provider. */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { expect, it } from 'vitest'
import type { ReplayOverrideDoc } from '@deepseek-ai/dsh-llm-replay'
import { createChatScrollFixture } from './chat-scroll-fixture.ts'
import { launchWebScaffold, seedSession, webSnapshotMode } from './scaffold.ts'
import { connectFreshWorkspace, newEnglishPage, writeComposerDraft } from './support.ts'

it('keeps the docked composer and transcript in place when the optimizer hint opens and closes', async () => {
  const history = await createChatScrollFixture({ markerPrefix: 'OPTIMIZER', title: 'Optimizer hint', turns: 1 })
  const scaffold = await launchWebScaffold({
    extraOverlayPath: 'apps/web/tests/pin-browse-picker.overlay.yml',
    profile: { packages: [], bundles: ['dsh-plugin-prompt-optimizer'] },
  })
  try {
    await seedSession(scaffold, history.log, 'optimizer-hint')
    const browser = await chromium.launch()
    try {
      const page = await newEnglishPage(browser, 760)
      await page.goto(scaffold.authenticatedUrl)
      await page.getByText('Ungrouped', { exact: true }).waitFor()
      await page.getByRole('button', { name: 'Search sessions' }).click()
      await page.getByRole('textbox', { name: 'Search sessions', exact: true }).fill(history.markers.user(1))
      await page.getByRole('tree', { name: 'Search results' }).getByRole('treeitem').click()
      await page.getByText(history.markers.assistant(1), { exact: false }).last().waitFor()
      const action = page.locator('.dsh-po-btn:visible')
      const layout = () => page.locator('[data-conversation-scroll]:visible').evaluate(host => ({
        height: host.scrollHeight, top: host.scrollTop,
        composer: host.querySelector('[data-composer-card]')!.getBoundingClientRect().top,
      }))
      const before = await layout()
      await action.hover()
      const hint = page.getByRole('tooltip').filter({ hasText: 'Type a draft first' })
      await hint.waitFor()
      expect(await layout()).toEqual(before)
      const bounds = await hint.boundingBox()
      const button = await action.boundingBox()
      if (!bounds || !button) throw new Error('Missing optimizer hint or action')
      expect(bounds.y).toBeGreaterThanOrEqual(0)
      expect(bounds.y + bounds.height).toBeLessThanOrEqual(button.y)
      await page.mouse.move(0, 0)
      await hint.waitFor({ state: 'hidden' })
      expect(await layout()).toEqual(before)

      await writeComposerDraft(page, page.locator('[data-composer-input]').last(), 'Continue')
      await action.hover()
      const shortcut = page.getByRole('tooltip').filter({ hasText: 'Optimize prompt' })
      await shortcut.waitFor()
      expect(await layout()).toEqual(before)
      await action.click()
      await shortcut.waitFor({ state: 'hidden' })
      expect(await layout()).toEqual(before)
    } finally {
      await browser.close()
    }
  } finally {
    await scaffold.close()
  }
}, 90_000)

it.skipIf(webSnapshotMode() === 'record')('keeps a rewrite in the composer and restores the exact draft', async () => {
  const original = 'Check the width.'
  const optimized = 'Check the width with both sidebars open.'
  const replay: ReplayOverrideDoc = [{
    kind: 'chunks',
    chunks: [
      { type: 'block-start', index: 0, blockType: 'text' },
      { type: 'text-delta', index: 0, text: optimized },
      { type: 'block-end', index: 0, block: { type: 'text', text: optimized } },
      { type: 'usage', usage: { inputTokens: 16, outputTokens: 8 } },
      { type: 'finish', reason: { kind: 'stop' } },
    ],
  }]
  const directory = await mkdtemp(join(tmpdir(), 'dsh-web-optimizer-'))
  try {
    const replayOverride = join(directory, 'replay.override.json')
    await writeFile(replayOverride, JSON.stringify(replay))
    const scaffold = await launchWebScaffold({
      extraOverlayPath: 'apps/web/tests/pin-browse-picker.overlay.yml',
      profile: { packages: [{ dir: join(process.cwd(), 'custom-plugins/workspace/dsh-plugin-prompt-optimizer'), enabled: true }] },
      replayFixture: join(directory, 'override-only.jsonl'), replayOverride,
    })
    try {
      const browser = await chromium.launch()
      try {
        const page = await newEnglishPage(browser)
        await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
        await connectFreshWorkspace(page, scaffold.workspaceCwd, 'optimize')
        const editor = page.locator('[data-composer-input]').last()
        await writeComposerDraft(page, editor, original)
        const action = page.locator('.dsh-po-btn:visible')
        const card = page.locator('[data-composer-card]:visible')
        const bounds = await card.boundingBox()
        const corner = await action.boundingBox()
        if (!bounds || !corner) throw new Error('Composer action missing')
        expect(corner.width).toBe(24)
        expect(corner.height).toBe(24)
        expect(corner.y - bounds.y).toBeCloseTo(8, 0)
        expect(bounds.x + bounds.width - corner.x - corner.width).toBeCloseTo(12, 0)
        const backing = card.locator('.dsh-po-backing')
        const workspace = page.locator('[data-hero-workspace-row]:visible')
        await workspace.waitFor()
        expect(await backing.evaluate(path => getComputedStyle(path).fill))
          .toBe(await workspace.evaluate(row => getComputedStyle(row).backgroundColor))
        expect(await backing.evaluate((path) => {
          if (!(path instanceof SVGGeometryElement)) return false
          const box = path.closest('[data-composer-card]')!.getBoundingClientRect()
          const at = (y: number) => path.isPointInFill(new DOMPoint(box.width - 24, y))
          return at(0) && at(20) && !at(42)
        })).toBe(true)
        const outline = card.locator('.dsh-po-outline > path[stroke]')
        const idlePath = await outline.getAttribute('d')
        // The cutout should clear the button equally at the sides and diagonal.
        const clearances = await outline.evaluate((path) => {
          if (!(path instanceof SVGGeometryElement)) throw new Error('Missing outline')
          const x = path.closest('[data-composer-card]')!.getBoundingClientRect().width - 24
          return [0, Math.PI / 4, Math.PI / 2].map((angle) => {
            const inside = (r: number) => path.isPointInFill(new DOMPoint(x - r * Math.cos(angle), 20 + r * Math.sin(angle)))
            return !inside(17.5) && inside(18.5)
          })
        })
        expect(clearances).toEqual([true, true, true])
        // Hold the request, not the response, so even instant replay exposes the cancel control.
        const pending = Promise.withResolvers<undefined>()
        await page.route('**/prompt-optimizer/api/optimize', async (route) => {
          await pending.promise
          await route.continue()
        }, { times: 1 })
        try {
          await action.click()
          await action.locator('.dsh-po-ring').waitFor()
          expect(await action.locator('rect').isVisible()).toBe(true)
          await page.mouse.move(0, 0)
          expect(await action.locator('rect').isVisible()).toBe(true)
          expect(await outline.getAttribute('d')).toBe(idlePath)
        } finally {
          pending.resolve(undefined)
        }
        await page.locator('.dsh-po-btn:is([data-state="done"],[data-state="error"])').waitFor({ timeout: 15_000 })
        expect(await action.getAttribute('data-state')).toBe('done')
        expect(await editor.textContent()).toBe(optimized)
        await action.locator('.dsh-po-check').waitFor()
        await action.hover()
        await action.locator('.dsh-po-undo').waitFor()
        expect(await outline.getAttribute('d')).toBe(idlePath)
        await action.click()
        expect(await editor.textContent()).toBe(original)

        // A continuation does not consume a replay response or create a new undo target.
        await writeComposerDraft(page, editor, 'Continue')
        await action.click()
        await card.getByRole('status').filter({ hasText: 'Original draft kept' }).waitFor({ timeout: 5_000 })
        expect(await editor.textContent()).toBe('Continue')
        expect(await action.getAttribute('data-state')).toBe('idle')
      } finally {
        await browser.close()
      }
    } finally {
      await scaffold.close()
    }
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}, 90_000)
