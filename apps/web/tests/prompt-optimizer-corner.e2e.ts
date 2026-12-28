/** Exercise draft-only rewriting through the installed optimizer and the replay provider. */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { expect, it } from 'vitest'
import type { ReplayOverrideDoc } from '@deepseek-ai/dsh-llm-replay'
import { launchWebScaffold, webSnapshotMode } from './scaffold.ts'
import { connectFreshWorkspace, newEnglishPage, writeComposerDraft } from './support.ts'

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
        expect(corner.y - bounds.y).toBeCloseTo(2, 0)
        expect(bounds.x + bounds.width - corner.x - corner.width).toBeCloseTo(2, 0)
        await action.click()
        await page.locator('.dsh-po-btn:is([data-state="done"],[data-state="error"])').waitFor({ timeout: 15_000 })
        expect(await action.getAttribute('data-state')).toBe('done')
        expect(await editor.textContent()).toBe(optimized)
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
