/** Exercise model switching through the composer with a controllable first-token boundary. */
import { chromium } from 'playwright'
import { expect, it } from 'vitest'
import { LlmAdapter, type GenerateOptions, type StreamChunk } from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-agent-default-model'
import { launchWebScaffold, watchConsole } from './scaffold.ts'
import { connectFreshWorkspaceZh, startWithComposerPresetNoticeDismissed, startWithSessionPanelHidden, writeComposerDraft, ZH_BROWSER_LOCALE } from './support.ts'

class BudgetAdapter extends LlmAdapter {
  readonly respond = Promise.withResolvers<undefined>()

  override async listModels(provider: string) {
    return ['Original', 'Destination'].map(id => ({ provider, id, name: id }))
  }

  override async resolveModel(provider: string, model: string) {
    return { provider, id: model, name: model, context: { contextWindow: 360_000 }, defaultMaxTokens: 65_536 }
  }

  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    if (options.model === 'Destination' && options.tools?.length) await this.respond.promise
    const cached = options.messages.some(message => message.content.some(block => block.type === 'text' && block.text === '检查缓存复用。'))
    const text = '当前模型：' + options.model
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text }
    yield { type: 'block-end', index: 0, block: { type: 'text', text } }
    yield {
      type: 'usage',
      usage: { inputTokens: cached ? 787 : 228_787, cacheReadTokens: cached ? 228_000 : 0, outputTokens: 4, totalTokens: 228_791 },
    }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

it('separates the 360K budget from occupancy and shows the first response after a switch', async () => {
  const scaffold = await launchWebScaffold({ extraOverlayPath: 'apps/web/tests/pin-browse-picker.overlay.yml' })
  const adapter = new BudgetAdapter()
  const provider = 'budget-test'
  try {
    scaffold.ctx.effect(() => scaffold.ctx.llm.registerAdapter([provider], adapter))
    await scaffold.ctx.agentDefaultModel.saveSelection({ provider, model: 'Original' })
    const browser = await chromium.launch()
    try {
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: ZH_BROWSER_LOCALE, colorScheme: 'dark' })
      await startWithComposerPresetNoticeDismissed(page)
      await startWithSessionPanelHidden(page)
      const tripwire = watchConsole(page)
      await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
      await connectFreshWorkspaceZh(page, scaffold.workspaceCwd)
      await page.setViewportSize({ width: 1040, height: 780 })
      const input = page.locator('[data-composer-input]').first()
      const send = async (prompt: string) => {
        await writeComposerDraft(page, input, prompt)
        await input.press('Enter')
      }
      const first = scaffold.whenTurnSettled()
      await send('查看当前上下文预算。')
      await first
      const meter = page.getByRole('button', { name: '上下文已用 64%' })
      await meter.click()
      const budget = page.locator('[data-context-budget]')
      await budget.waitFor()
      expect(await budget.innerText()).toContain('76.11%')
      await page.screenshot({ path: '.artifacts/context-panel.png' })
      await page.keyboard.press('Escape')
      await budget.waitFor({ state: 'hidden' })
      const trigger = page.getByRole('button', { name: /^选择模型，当前/ })
      await trigger.click()
      await page.getByRole('searchbox').fill('Destination')
      await page.getByRole('radio', { name: /Destination/ }).click()
      await expect.poll(() => trigger.getAttribute('aria-label')).toContain('Destination')
      await page.keyboard.press('Escape')
      await expect.poll(() => trigger.getAttribute('aria-expanded')).toBe('false')
      const second = scaffold.whenTurnSettled()
      await send('切换模型后继续。')
      const status = page.locator('[data-chat-running]')
      await expect.poll(() => status.textContent(), { timeout: 6000 }).toMatch(/已切换模型，等待响应 · \d+秒/)
      await page.screenshot({ path: '.artifacts/context-wait.png' })
      adapter.respond.resolve(undefined)
      await second
      await status.waitFor({ state: 'detached' })
      const third = scaffold.whenTurnSettled()
      await send('检查缓存复用。')
      await third
      await page.locator('[data-composer-stat="activity"] button').click()
      const sample = page.locator('[data-request-sample="switch"]')
      await sample.waitFor()
      expect(await sample.innerText()).toContain('228,787')
      expect(await sample.innerText()).toContain('第 2 轮 · 第 1 步')
      expect(await page.locator('[data-request-sample="latest"]').innerText()).toContain('228,000')
      await page.screenshot({ path: '.artifacts/context-stats.png' })
      await page.keyboard.press('Escape')
      await page.setViewportSize({ width: 430, height: 720 })
      await meter.click()
      await budget.waitFor()
      const rect = await budget.boundingBox()
      expect(rect && rect.x + rect.width).toBeLessThanOrEqual(430)
      await page.screenshot({ path: '.artifacts/context-narrow.png' })
      expect(tripwire.pageErrors).toEqual([])
    } finally {
      adapter.respond.resolve(undefined)
      await browser.close()
    }
  } finally {
    await scaffold.close()
  }
})
