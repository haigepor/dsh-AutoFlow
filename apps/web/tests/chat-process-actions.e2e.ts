/** Recorded tool events drive real disclosure, icon and reduced-motion behavior without external services. */
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, type Locator, type Page } from 'playwright'
import { expect, it } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import { AssistantStreamAccumulator, type LlmAttemptId, type StreamChunk, type ToolCallId, createAssistantMessage, createToolResultMessage, createUserMessage } from '@deepseek-ai/dsh-llm'
import { launchWebScaffold, watchConsole } from './scaffold.ts'
import { connectFreshWorkspaceZh, openSettings } from './support.ts'

const plugin = fileURLToPath(new URL('../../../custom-plugins/workspace/dsh-plugin-codex-subscription/', import.meta.url))

async function showStandardSteps(page: Page) {
  await openSettings(page, 'zh')
  const dialog = page.getByRole('dialog', { name: '设置', exact: true })
  const details = dialog.getByText('工作步骤展示', { exact: true }).locator('../..')
  await details.getByRole('button').click()
  await page.getByRole('menuitem', { name: '标准', exact: true }).click()
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
}

it('shows only the foreground action moving, retaining the same milestones and fold height', async () => {
  const scaffold = await launchWebScaffold({
    extraOverlayPath: ['apps/web/tests/pin-browse-picker.overlay.yml', plugin + 'cordis.patch.yml'],
    extraInstallAnchors: [plugin + 'package.json'],
  })
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 906 }, locale: 'zh-CN' })
    const log = watchConsole(page)
    await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'no-preference' })
    await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
    await page.waitForSelector('[class*="frame"]', { timeout: 30_000 })
    await connectFreshWorkspaceZh(page, scaffold.workspaceCwd)
    await showStandardSteps(page)
    const agent = scaffold.ctx.agents.list()[0]
    if (!agent) throw new Error('Missing connected agent')
    const { session } = agent
    const turn = 1
    const source = { provider: 'fixture', model: 'fixture' }
    const chat = page.locator('[data-conversation-scroll]:not([data-sidebar-chat] [data-conversation-scroll])')
    const capture = async (name: string) => {
      const directory = process.env.DSH_STEP_PREVIEW
      if (directory) await chat.screenshot({ path: join(directory, name + '.png') })
    }
    const headers = chat.locator('button[data-process-activity]:visible')
    const live = chat.locator('[data-step-process-icon] [data-running]:visible')
    async function checkAlignment() {
      const misaligned = await headers.evaluateAll(buttons => buttons.flatMap((button) => {
        const center = button.getBoundingClientRect().top + parseFloat(getComputedStyle(button).lineHeight) / 2
        const icons = button.querySelectorAll('[data-step-process-icon], [data-step-process-chevron]')
        return Array.from(icons).flatMap((icon) => {
          const rect = icon.getBoundingClientRect()
          const delta = rect.top + rect.height / 2 - center
          return Math.abs(delta) > 0.5 ? [{ title: button.textContent, delta }] : []
        })
      }))
      expect(misaligned).toEqual([])
    }
    const milestone = '已确认主题切换时存在额外的页面重绘。'
    const intermediate = '首帧仍有额外布局，原因是布局回调。现在改用另一种布局再测。'
    session.append('turn/start', { turn })
    session.append('user/message', createUserMessage({
      content: [{ type: 'text', text: '排查主题切换动画，修改后运行测试。' }], source: { kind: 'user' },
    }), { surfaceOp: 'append' })
    let step = 0
    async function check(symbol: string) {
      await expect.poll(() => live.evaluateAll(items => items.map(item => item.getAttribute('data-process-symbol'))), { timeout: 6000 }).toEqual([symbol])
      expect(await live.evaluate(el => el.getBoundingClientRect().width)).toBeCloseTo(14, 3)
      // A wrapper pulse or a blinking glyph is not an action animation.
      await expect.poll(() => live.evaluate((el) => {
        if (!(el instanceof SVGSVGElement) || el.getAnimations().length) return false
        return el.getAnimations({ subtree: true }).some(({ effect }) => {
          if (!(effect instanceof KeyframeEffect) || !(effect.target instanceof SVGGeometryElement)) return false
          const motion = ['strokeDashoffset', 'd', 'transform', 'clipPath', 'fillOpacity']
          return effect.getKeyframes().some(frame => motion.some(property => property in frame))
        })
      })).toBe(true)
    }
    async function checkHeld(header: Locator, symbol: string) {
      await expect.poll(() => header.getAttribute('data-process-activity')).toBe('thinking')
      const slot = header.locator('[data-step-process-icon]')
      await expect.poll(() => slot.evaluate(el => ({
        width: el.getBoundingClientRect().width,
        opacity: getComputedStyle(el).opacity,
        symbol: el.querySelector('[data-process-symbol]:not([data-running])')?.getAttribute('data-process-symbol'),
        animations: el.getAnimations({ subtree: true }).length,
      }))).toEqual({ width: 16, opacity: '1', symbol, animations: 0 })
    }
    async function checkCollapsed() {
      await expect.poll(() => headers.evaluateAll(buttons => buttons.filter((button) => {
        if (button.getAttribute('aria-expanded') !== 'false') return false
        const chevron = button.querySelector('[data-step-process-chevron]')!
        return Math.abs(button.clientHeight - parseFloat(getComputedStyle(button).lineHeight)) > 1
          || button.scrollWidth > button.clientWidth + 1
          || chevron.getBoundingClientRect().right > button.getBoundingClientRect().right + 1
      }).map(button => button.textContent))).toEqual([])
    }
    async function action(
      name: string, description: string, symbol: string, command = '', image?: 'sent' | 'queued' | 'cancelled' | 'failed',
      result?: 'error' | 'background',
    ) {
      step++
      const callId = brandString<ToolCallId>('step-' + String(step))
      const args = JSON.stringify({
        description, command, run_in_background: result === 'background', file_path: 'profile_page.dart',
        ...symbol === 'retouch' && { referenceAttachmentIds: ['latest'] },
        ...name === 'job_output' && { wait: symbol === 'poll' },
      })
      session.append('step/start', { turn, step })
      session.append('assistant/message', { turn, step, stream: [], message: createAssistantMessage({ source, content: [
        ...step === 1 ? [{ type: 'text' as const, text: milestone, phase: 'commentary' as const }] : [],
        ...step === 10 ? [{ type: 'text' as const, text: intermediate, phase: 'commentary' as const }] : [],
        { type: 'tool-call', name, id: callId, arguments: args },
      ] }) }, { surfaceOp: 'append' })
      const call = session.append('tool/call', { turn, step, callId, name, arguments: args })
      if (!image) {
        await check(symbol)
        const shimmer = headers.last().locator('[data-shimmer]')
        await expect.poll(() => shimmer.evaluate(el => el.getAnimations({ subtree: true }).length)).toBeGreaterThan(0)
      }
      if (step === 2) {
        const slot = headers.first().locator('[data-step-process-icon]')
        await expect.poll(() => slot.evaluate(el => el.getBoundingClientRect().width)).toBe(16)
        await capture('actions-group-search')
      }
      if (symbol === 'present') {
        await headers.last().getByText(/正在交付文件/).waitFor()
        await capture('actions-device')
      }
      if (symbol === 'poll') {
        const hand = live.locator('path').last()
        const angle = () => hand.evaluate(el => getComputedStyle(el).transform)
        const start = await angle()
        expect(start).not.toBe('none')
        await expect.poll(angle).not.toBe(start)
      }
      if (symbol === 'test' || symbol === 'build' || symbol === 'poll') {
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await expect.poll(() => live.evaluate(el => el.getAnimations({ subtree: true }).length)).toBe(0)
        expect(await headers.last().locator('[data-shimmer]').evaluate(el => el.getAnimations({ subtree: true }).length)).toBe(0)
        await page.emulateMedia({ reducedMotion: 'no-preference' })
        await check(symbol)
      }
      if (symbol === 'test') {
        await page.setViewportSize({ width: 1100, height: 870 })
        await headers.last().getByText(/正在运行测试/).waitFor()
        await capture('actions-live')
      }
      if (symbol === 'poll' && command.startsWith('Start-Sleep')) await capture('actions-cycle-wait')
      if (description === '' || name === 'custom_probe') {
        const header = headers.last()
        await header.scrollIntoViewIfNeeded()
        await checkCollapsed()
        const text = header.locator('[data-shimmer] > span:first-child > span:first-child')
        expect(await text.evaluate(el => el.scrollWidth > el.clientWidth && getComputedStyle(el).textOverflow === 'ellipsis')).toBe(true)
        if (description === '') expect(await text.textContent()).toContain('node scripts/')
        else {
          const status = header.locator('[data-shimmer] > span:first-child > span:nth-child(2)')
          expect(await status.evaluate(el => el.clientWidth >= el.scrollWidth)).toBe(true)
        }
        await header.evaluate(el => Promise.all(el.getAnimations({ subtree: true })
          .filter(animation => animation.effect?.getTiming().iterations === 1)
          .map(animation => animation.finished)).then(() => undefined))
        await capture(description === '' ? 'actions-command' : 'actions-single-line')
      }
      const output = result === 'error' ? 'Edit conflict' : result === 'background' ? 'Started' : symbol === 'test' ? '3 passed' : 'Ready'
      session.append('tool/result', {
        turn, step,
        ...image && { meta: { codexImage: {
          version: 1, taskId: callId, state: image, createdAt: call.time, deadlineAt: call.time + 60_000, assets: [],
        } } },
        message: createToolResultMessage({ callId, content: [{ type: 'text', text: output }], isError: result === 'error' }),
      }, { sourceEventSeqs: [call.seq], surfaceOp: 'append' })
      if (image) {
        await chat.locator(`[data-codex-image-summary][data-state="${image}"]`).last().waitFor({ timeout: 6000 })
        if (image === 'sent') {
          await check(symbol)
          const header = headers.last()
          const gap = () => header.evaluate((button) => {
            const range = document.createRange()
            range.selectNodeContents(button.querySelector('[data-codex-image-summary] [data-shimmer] > span:first-child > span:nth-child(2)')!)
            const chevron = button.querySelector('[data-step-process-chevron]')!
            return chevron.getBoundingClientRect().left - range.getBoundingClientRect().right
          })
          await expect.poll(gap).toBeCloseTo(6, 0)
          if (symbol === 'generate') await capture('actions-image')
          else {
            await header.click()
            await expect.poll(() => header.getAttribute('aria-expanded')).toBe('true')
            await expect.poll(gap).toBeCloseTo(6, 0)
            const phrase = header.locator('[data-codex-image-summary] [data-shimmer] > span:first-child > span:nth-child(2)')
            const initial = await phrase.textContent()
            await expect.poll(() => phrase.textContent(), { timeout: 16_000 }).not.toBe(initial)
            expect(await header.innerText()).toContain('调整灯塔光线')
            await expect.poll(gap).toBeCloseTo(6, 0)
            await capture('actions-retouch-open')
            await header.click()
            await expect.poll(() => header.getAttribute('aria-expanded')).toBe('false')
          }
        } else expect(await live.count()).toBe(0)
      }
      session.append('step/end', { turn, step })
    }
    // Inspect both tracks at the commit, before the short transitions can finish.
    const rolls = await chat.evaluateHandle((root) => {
      const seen = new Set<string>()
      const observer = new MutationObserver(() => {
        for (const animation of root.getAnimations({ subtree: true })) {
          const effect = animation.effect
          if (!(effect instanceof KeyframeEffect) || !effect.target) continue
          const frames = effect.getKeyframes()
          const target = effect.target
          if (target.parentElement?.hasAttribute('data-step-process-icon') && frames[0]?.opacity) seen.add('icon')
          if (String(frames[0]?.transform) === 'translateY(100%)') {
            if (target.hasAttribute('data-shimmer')) seen.add('title in')
            else if (target.closest('[data-shimmer]')) seen.add('status in')
          }
          if (String(frames.at(-1)?.transform) === 'translateY(-100%)') {
            seen.add(target.getAttribute('data-title') ? 'title out' : 'status out')
          }
        }
      })
      observer.observe(root, { subtree: true, attributes: true, attributeFilter: ['data-suffix'] })
      return { seen, observer }
    })
    await action('pwsh', '检查当前设备', 'device', 'adb devices')
    const firstGroup = await headers.first().getAttribute('aria-controls')
    await checkHeld(headers.first(), 'device')
    await action('grep', '查看主题切换的入口', 'search')
    expect(await rolls.evaluate(({ observer, seen }) => {
      observer.disconnect()
      return [...seen].sort()
    })).toEqual(['icon', 'status in', 'status out', 'title in', 'title out'])
    await rolls.dispose()
    await action('pwsh', '核对设备分辨率', 'device', 'adb shell wm size')
    await action('read', '查找主题状态更新的调用位置', 'read')
    expect(await headers.count()).toBe(1)
    expect(await headers.first().getAttribute('aria-controls')).toBe(firstGroup)

    step++
    session.append('step/start', { turn, step })
    const attemptId = brandString<LlmAttemptId>('live-heading')
    const stream = new AssistantStreamAccumulator()
    let index = 0
    const push = (chunk: StreamChunk) => {
      const time = Date.now()
      stream.push({ time, chunk })
      scaffold.ctx.emit('agent/assistant-stream', {
        agent, frame: { type: 'chunk', attemptId, revision: index + 2, index, time, chunk },
      })
      index++
    }
    scaffold.ctx.emit('agent/assistant-stream', { agent, frame: { type: 'start', attemptId, revision: 1, turn, step } })
    push({ type: 'block-start', index: 0, blockType: 'reasoning' })
    const start = '正在核对主题切换前后的'
    push({ type: 'reasoning-delta', index: 0, text: start })
    const preview = headers.first().locator('[data-live-step-preview]')
    const geometry = () => preview.evaluate((el) => {
      const button = el.closest('button')!
      const rect = button.getBoundingClientRect()
      return {
        y: rect.top, height: rect.height, left: el.getBoundingClientRect().left,
        arrow: button.querySelector('[data-step-process-chevron]')!.getBoundingClientRect().left,
        timer: document.querySelector('[data-chat-running]')!.getBoundingClientRect().top,
      }
    })
    await expect.poll(() => preview.textContent({ timeout: 5000 })).toBe(start)
    await checkHeld(headers.first(), 'read')
    await preview.evaluate(el => Promise.all(el.closest('button')!.getAnimations({ subtree: true })
      .filter(animation => animation.effect?.getTiming().iterations === 1)
      .map(animation => animation.finished)).then(() => undefined))
    const short = await geometry()
    await capture('jump-short')
    const mixed = '布局。 Compare layout changes before and after switching tabs. '.repeat(4) + '确认首帧'
    push({ type: 'reasoning-delta', index: 0, text: mixed })
    await expect.poll(() => preview.evaluate(el => el.textContent?.endsWith('确认首帧'))).toBe(true)
    expect(await geometry()).toEqual(short)
    await capture('jump-long')
    const motion = await preview.evaluateHandle((el) => {
      const slides: string[][] = []
      const observer = new MutationObserver(() => {
        for (const animation of el.getAnimations({ subtree: true })) {
          if (animation.effect instanceof KeyframeEffect) {
            slides.push(animation.effect.getKeyframes().map(frame => String(frame.transform)))
          }
        }
      })
      observer.observe(el, { subtree: true, characterData: true, childList: true })
      return { observer, slides }
    })
    const addition = '耗时 12ms'
    push({ type: 'reasoning-delta', index: 0, text: addition })
    await expect.poll(() => preview.evaluate(el => el.textContent?.endsWith('12ms'))).toBe(true)
    await expect.poll(() => preview.evaluate(el => Math.abs(el.lastElementChild!.getBoundingClientRect().right
      - el.getBoundingClientRect().right))).toBeLessThan(1)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const reduced = '，再测一帧'
    push({ type: 'reasoning-delta', index: 0, text: reduced })
    await expect.poll(() => preview.evaluate(el => el.textContent?.endsWith('再测一帧'))).toBe(true)
    expect(await motion.evaluate(({ observer, slides }) => {
      observer.disconnect()
      return slides
    })).toEqual([[expect.stringMatching(/^translateX\([1-9]/), 'translateX(0px)']])
    await motion.dispose()
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    const next = '\n\n' + start
    push({ type: 'reasoning-delta', index: 0, text: next })
    await expect.poll(() => preview.textContent()).toBe(start)
    expect(await geometry()).toEqual(short)
    await headers.first().click()
    const inner = chat.locator('[data-variant="think"][data-state="running"] [data-streaming]:not([inert] *):visible')
    await expect.poll(() => inner.textContent({ timeout: 5000 })).toBe(start)
    const suffix = '页面重绘范围。'
    push({ type: 'reasoning-delta', index: 0, text: suffix })
    await expect.poll(() => Promise.all([preview.textContent(), inner.textContent()])).toEqual([start + suffix, start + suffix])
    await checkHeld(headers.first(), 'read')
    await capture('actions-group-live')
    const extra = '逐项比对页面元素。'.repeat(25) + '最新一帧'
    const height = await headers.first().evaluate(el => el.clientHeight)
    push({ type: 'reasoning-delta', index: 0, text: extra })
    for (const row of [preview, inner]) {
      await expect.poll(() => row.evaluate(el => el.textContent?.endsWith('最新一帧'))).toBe(true)
      const overflow = await row.evaluate((el) => {
        const end = el.lastElementChild
        if (!end) throw new Error('Missing preview content')
        return end.getBoundingClientRect().right - el.getBoundingClientRect().right
      })
      expect(overflow).toBeLessThan(1)
    }
    expect(await headers.first().evaluate(el => el.clientHeight)).toBe(height)
    await expect.poll(() => preview.evaluate(el => getComputedStyle(el, '::after').backdropFilter)).toBe('none')
    expect(await preview.evaluate(el => getComputedStyle(el, '::after').maskImage)).toBe('none')
    await capture('actions-group-long')
    await page.setViewportSize({ width: 390, height: 844 })
    await expect.poll(() => preview.evaluate(el => el.clientWidth)).toBeGreaterThan(220)
    await expect.poll(() => headers.first().evaluate((el) => {
      const rect = el.getBoundingClientRect()
      return el.contains(document.elementFromPoint(rect.left + 1, rect.top + 10))
    })).toBe(true)
    await headers.first().click()
    await expect.poll(() => headers.first().getAttribute('aria-expanded')).toBe('false')
    await checkCollapsed()
    expect(await preview.evaluate(el => el.clientWidth)).toBeGreaterThan(45)
    await capture('actions-group-mobile')
    await checkAlignment()
    expect(await headers.first().evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThan(2)
    await page.setViewportSize({ width: 1440, height: 906 })
    await page.mouse.move(640, 410)
    const block = { type: 'reasoning' as const, text: start + mixed + addition + reduced + next + suffix + extra }
    push({ type: 'block-end', index: 0, block })
    const settlement = session.append('assistant/message', {
      turn, step, stream: [...stream.snapshot()], message: createAssistantMessage({ source, content: [block] }),
    }, { surfaceOp: 'append' })
    scaffold.ctx.emit('agent/assistant-stream', {
      agent, frame: { type: 'end', attemptId, revision: index + 2, index,
        outcome: { kind: 'committed', eventType: 'assistant/message', seq: settlement.seq } },
    })
    session.append('step/end', { turn, step })
    await expect.poll(() => preview.count()).toBe(0)
    await action('apply_patch', '修改分段栏布局', 'edit', '', undefined, 'error')
    await headers.last().getByText('有工具调用失败').waitFor({ timeout: 5000 })
    await checkHeld(headers.last(), 'edit')
    await capture('actions-step-error')
    await action('pwsh', '回归分段栏相关测试', 'test', 'flutter test')
    await action('read', '查看分段栏实现', 'read')
    expect(await headers.last().textContent()).not.toContain('有工具调用失败')
    await action('edit', '修改主题切换逻辑并缩小页面重绘范围', 'edit')
    const revision = await headers.last().getAttribute('aria-controls')
    await action('write', '写入页面状态更新与回归测试代码', 'write')
    await action('pwsh', '验证主题切换时分段指示器的动画时长', 'test', 'flutter test')
    await action('pwsh', '确认布局探针文件是否存在', 'commands', 'Test-Path layout.dart')
    await action('pwsh', '再次运行布局探针验证重排范围', 'test', 'flutter test probe', undefined, 'background')
    await headers.last().getByText(/已启动后台任务/).waitFor()
    await action('pwsh', '查看移除 LayoutBuilder 后的重排对象', 'poll', 'Start-Sleep 1; Get-Content report')
    await checkHeld(headers.last(), 'poll')
    await action('read', '查看 Viewport offset 更新触发重排的原因', 'read')
    expect(await headers.last().getAttribute('aria-controls')).toBe(revision)
    await action('write', '调整探针检查范围', 'write')
    await action('pwsh', '检查主题切换时的 Viewport offset', 'test', 'flutter test probe', undefined, 'background')
    await headers.last().getByText(/已启动后台任务/).waitFor()
    expect(await headers.first().getAttribute('aria-controls')).toBe(firstGroup)
    expect(await headers.nth(1).getAttribute('aria-controls')).toBe(revision)
    expect(await headers.allTextContents()).toMatchInlineSnapshot(`
      [
        "查找主题状态更新的调用位置",
        "查看 Viewport offset 更新触发重排的原因",
        "检查主题切换时的 Viewport offset · 已启动后台任务",
      ]
    `)
    const current = await headers.last().getAttribute('aria-controls')
    const note = chat.getByText(intermediate, { exact: true })
    expect(await note.isVisible()).toBe(false)
    await checkCollapsed()
    await capture('actions-stages')
    await headers.nth(1).click()
    const panel = chat.locator('[data-step-process-body]:visible').first()
    await expect.poll(() => panel.locator('[data-chat-flow-kind="tool-call"]').count()).toBe(10)
    await note.waitFor({ state: 'visible' })
    await capture('actions-stages-expanded')
    await action('read', '核对探针的最终结果', 'read')
    expect(await headers.nth(1).getAttribute('aria-expanded')).toBe('true')
    expect(await headers.last().getAttribute('aria-expanded')).toBe('false')
    expect(await headers.last().getAttribute('aria-controls')).toBe(current)
    expect(await panel.locator('[data-chat-flow-kind="tool-call"]').count()).toBe(10)
    await headers.nth(1).click()
    await note.waitFor({ state: 'hidden' })
    await action('web_search', '搜索图片库的官方迁移说明', 'webSearch')
    expect(await headers.count()).toBe(3)
    await action('web_fetch', '阅读缓存参数的更新说明', 'webFetch')
    await action('read_image', '查看轮播图的裁剪效果', 'readImage')
    await action('codex_image_generate', '生成海岸海报', 'generate', '', 'sent')
    expect(await headers.nth(2).innerText()).toBe('阅读缓存参数的更新说明')
    expect(await headers.last().innerText()).toContain('生成海岸海报')
    await action('codex_image_generate', '调整灯塔光线', 'retouch', '', 'sent')
    expect(await headers.last().innerText()).toContain('调整灯塔光线')
    await action('codex_image_generate', '等待绘制', 'queued', '', 'queued')
    expect(await chat.getByText('图片任务已转入后台', { exact: true }).count()).toBe(2)
    await action('codex_image_generate', '取消绘制', 'cancelled', '', 'cancelled')
    await action('codex_image_generate', '生成失败', 'failed', '', 'failed')
    await action('pwsh', '查看构建环境', 'commands', 'flutter --version')
    await action('pwsh', '核对工作区状态', 'repository', 'git status --short')
    await action('pwsh', '构建应用', 'build', 'flutter build apk')
    await action('pwsh', '等待安装完成', 'poll', '$deadline=60; while($deadline){ Start-Sleep 3 }')
    await action('pwsh', '检查前台应用', 'device', '$adb="adb"; & $adb shell dumpsys activity')
    await action('pwsh', '复测轮播帧耗时', 'performance', '. ./env.ps1; & $dart metrics.dart')
    await action('pwsh', '截取浅色主题', 'capture', '& $adb -s device exec-out screencap -p')
    await action('job_list', '检查后台进程', 'jobs')
    await action('job_kill', '结束采集任务', 'stopJob')
    await action('skill', '加载页面检查技能', 'skill')
    await action('mcp__playwright__browser_click', '在浏览器中切换主题', 'browser')
    await action('mcp__playwright__browser_take_screenshot', '截取浏览器画面', 'capture')
    await action('present', '交付复测报告', 'present')
    await action('pwsh', '查看代码差异', 'diff', 'git diff')
    expect(await headers.count()).toBe(10)
    await page.emulateMedia({ colorScheme: 'light' })
    await expect.poll(() => headers.last().innerText()).toContain('查看代码差异')
    await expect.poll(() => headers.first().evaluate(el => el.getAnimations({ subtree: true }).length)).toBe(0)
    await checkAlignment()
    await capture('actions-light')
    await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'no-preference' })
    await action('glob', '查看目录结构', 'structure')
    await action('pwsh', '下载报告', 'download', 'curl -o report.json https://example.invalid/report')
    await action('pwsh', '重新连接设备', 'retry', 'adb reconnect')
    await action('run_code', '计算平均耗时', 'code')
    await action('todo_write', '更新复测计划', 'plan')
    await action('subagent', '并行检查', 'subagents')
    await action('job_output', '查看构建日志', 'jobs')
    await action('job_output', '等待构建完成', 'poll')
    await action('pwsh', '获取项目依赖', 'dependencies', 'flutter pub get')
    await action('pwsh', '检查静态类型', 'analysis', 'flutter analyze')
    await page.setViewportSize({ width: 390, height: 844 })
    await action('pwsh', '', 'commands', 'node scripts/collect-profile.mjs --device emulator-5554 --output ./artifacts/performance/reports/frames.json')
    await action('custom_probe', '检查工作区内剩余的临时文件与测试进程，确认轮播复测报告和截图已保存', 'tools')
    await checkHeld(headers.last(), 'tools')
    expect(await live.count()).toBe(0)
    await page.emulateMedia({ colorScheme: 'light' })
    await checkCollapsed()
    const last = headers.last()
    const room = () => chat.locator('[data-chat-turn-spacer]').evaluate(el => el.getBoundingClientRect().height)
    const before = await room()
    await last.scrollIntoViewIfNeeded()
    await last.click()
    await expect.poll(() => last.getAttribute('aria-expanded')).toBe('true')
    const expanded = chat.locator('[data-step-process-body]:visible').last()
    await expanded.waitFor()
    await expect.poll(() => expanded.evaluate(el => el.getBoundingClientRect().height)).toBeGreaterThan(22)
    expect(await last.evaluate(el => el.clientHeight > parseFloat(getComputedStyle(el).lineHeight) * 2)).toBe(true)
    await checkAlignment()
    await capture('actions-expanded')
    await last.click()
    await expect.poll(() => last.getAttribute('aria-expanded')).toBe('false')
    await expect.poll(() => room()).toBeLessThanOrEqual(before + 1)
    await expect.poll(() => chat.getByText(milestone, { exact: true }).count()).toBe(1)
    await checkCollapsed()
    session.append('turn/end', { turn, reason: { kind: 'completed' } })
    await scaffold.ctx.sessions.flush(session)
    await expect.poll(() => live.count()).toBe(0)
    expect(log.pageErrors).toEqual([])
  } finally {
    await browser.close()
    await scaffold.close()
  }
})

it('shows a concise final report directly below the work, including on narrow screens', async () => {
  const scaffold = await launchWebScaffold({ extraOverlayPath: 'apps/web/tests/pin-browse-picker.overlay.yml' })
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({ viewport: { width: 1380, height: 940 }, locale: 'zh-CN' })
    const log = watchConsole(page)
    await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
    await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
    await connectFreshWorkspaceZh(page, scaffold.workspaceCwd)
    const agent = scaffold.ctx.agents.list()[0]
    if (!agent) throw new Error('Missing connected agent')
    const { session } = agent
    const turn = 1
    const step = 1
    const source = { provider: 'fixture', model: 'fixture' }
    const chat = page.locator('[data-conversation-scroll]:not([data-sidebar-chat] [data-conversation-scroll])')
    const report = [
      '## 轮播更流畅，切换主题时首帧仍超标',
      '',
      '在 90 Hz 真机上，首页轮播的栅格化超标率从 **65.1% 降到 12.5%**。切换主题时，后续帧更快，但首帧耗时反而增加。',
      '',
      '| 关键指标 | v6 | v8 |',
      '| --- | --- | --- |',
      '| 轮播 · 栅格化超标帧 | 28 / 43 | **5 / 40** |',
      '| 轮播 · 栅格化中位数 | 12.3 ms | **9.9 ms** |',
      '| 切浅色 · 首帧 UI | 39.1 ms | **42.8 ms** |',
      '| 切深色 · 首帧 UI | 27.1 ms | **34.4 ms** |',
      '',
      '522 项测试全部通过，轮播隐藏后仍为 0 帧。个人页滚动的超标帧从 1/195 增至 2/194，单次采样不足以判断是否回退。',
      '',
      '**建议优先排查主题切换时的整页文字重排。** 切到浅色时，仅首帧布局就用了 32.4 ms，接近 3 帧的时间。',
    ].join('\n')
    session.append('turn/start', { turn })
    session.append('user/message', createUserMessage({
      content: [{ type: 'text', text: '总结示例应用的真机复测结果，对比 v6 和 v8 的关键数据。' }], source: { kind: 'user' },
    }), { surfaceOp: 'append' })
    session.append('step/start', { turn, step })
    session.append('assistant/message', { turn, step, stream: [], message: createAssistantMessage({
      source, content: [{ type: 'text', text: report, phase: 'final_answer' }],
    }) }, { surfaceOp: 'append' })
    session.append('step/end', { turn, step })
    session.append('turn/end', { turn, reason: { kind: 'completed' } })
    await scaffold.ctx.sessions.flush(session)
    const answer = chat.locator('[data-answer]')
    await answer.getByRole('heading', { name: '轮播更流畅，切换主题时首帧仍超标' }).waitFor({ timeout: 8000 })
    const resultSize = await answer.locator('h2').evaluate(el => parseFloat(getComputedStyle(el).fontSize))
    const bodySize = await answer.locator('p').first().evaluate(el => parseFloat(getComputedStyle(el).fontSize))
    expect(resultSize).toBeGreaterThan(bodySize)
    expect(await answer.locator('table tbody tr').count()).toBe(4)
    expect(await answer.locator('details, summary, [aria-expanded]').count()).toBe(0)
    expect(await answer.locator('td strong').allTextContents()).toEqual(['5 / 40', '9.9 ms', '42.8 ms', '34.4 ms'])
    for (const colorScheme of ['dark', 'light'] as const) {
      if (colorScheme === 'light') await page.setViewportSize({ width: 390, height: 844 })
      await page.emulateMedia({ colorScheme })
      await page.evaluate(async () => { await document.fonts.ready })
      await expect.poll(() => answer.evaluate((el) => {
        const box = el.getBoundingClientRect()
        return [...el.querySelectorAll('h2, p, table')].every((child) => {
          const rect = child.getBoundingClientRect()
          return rect.width > 0 && rect.left >= box.left - 1 && rect.right <= box.right + 1
        })
      })).toBe(true)
      expect(await answer.getByText('建议优先排查主题切换时的整页文字重排。', { exact: true }).isVisible()).toBe(true)
      const directory = process.env.DSH_STEP_PREVIEW
      if (directory) await chat.screenshot({ path: join(directory, 'final-answer-' + colorScheme + '.png') })
    }
    expect(log.pageErrors).toEqual([])
  } finally {
    await browser.close()
    await scaffold.close()
  }
})

it('keeps inline image results visible through group and turn folding', async () => {
  const scaffold = await launchWebScaffold({
    extraOverlayPath: ['apps/web/tests/pin-browse-picker.overlay.yml', plugin + 'cordis.patch.yml'],
    extraInstallAnchors: [plugin + 'package.json'],
  })
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({ viewport: { width: 1240, height: 920 }, locale: 'zh-CN' })
    const log = watchConsole(page)
    await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'no-preference' })
    const portrait = fileURLToPath(new URL('../../desktop/installer/assets/uninstaller-sidebar.png', import.meta.url))
    const landscape = join(plugin, '../dsh-plugin-visual-curator/assets/workbench-layout-v4.png')
    await page.route('**/api/codex-subscription/media?*', route => route.fulfill({
      contentType: 'image/png', path: new URL(route.request().url()).searchParams.get('asset') === 'portrait' ? portrait : landscape,
    }))
    await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
    await page.waitForSelector('[class*="frame"]', { timeout: 30_000 })
    await connectFreshWorkspaceZh(page, scaffold.workspaceCwd)
    await showStandardSteps(page)
    const agent = scaffold.ctx.agents.list()[0]
    if (!agent) throw new Error('Missing connected agent')
    const { session } = agent
    const turn = 1
    const source = { provider: 'fixture', model: 'fixture' }
    const chat = page.locator('[data-conversation-scroll]:not([data-sidebar-chat] [data-conversation-scroll])')
    const headers = chat.locator('button[data-process-activity]:visible')
    const preview = chat.locator('.ci-result:visible')
    const capture = async (name: string) => {
      const directory = process.env.DSH_STEP_PREVIEW
      if (directory) await chat.screenshot({ path: join(directory, name + '.png') })
    }
    session.append('turn/start', { turn })
    session.append('user/message', createUserMessage({
      content: [{ type: 'text', text: '对照截图，绘制竖版和横版设计稿。' }], source: { kind: 'user' },
    }), { surfaceOp: 'append' })
    let step = 0
    async function call(name: string, args: Record<string, string>, state?: 'sent' | 'succeeded') {
      step++
      const callId = brandString<ToolCallId>('visual-' + String(step))
      session.append('step/start', { turn, step })
      session.append('assistant/message', { turn, step, stream: [], message: createAssistantMessage({ source, content: [
        { type: 'tool-call', name, id: callId, arguments: JSON.stringify(args) },
      ] }) }, { surfaceOp: 'append' })
      const event = session.append('tool/call', { turn, step, callId, name, arguments: JSON.stringify(args) })
      if (name === 'codex_image_generate') {
        const icon = headers.first().locator('[data-process-symbol="generate"][data-running]')
        await icon.waitFor({ timeout: 5000 })
        expect(await icon.evaluate(el => el.getAnimations({ subtree: true }).length)).toBeGreaterThan(0)
      }
      const assets = state === 'succeeded' ? [
        { id: 'portrait', mimeType: 'image/png', name: 'portrait.png', width: 164, height: 314 },
        { id: 'landscape', mimeType: 'image/png', name: 'landscape.png', width: 1536, height: 1024 },
      ] : []
      session.append('tool/result', {
        turn, step,
        ...state && { meta: { codexImage: { version: 1, operation: state === 'sent' ? 'generate' : 'result',
          taskId: 'visual-task', state, createdAt: event.time, deadlineAt: event.time + 60_000, assets } } },
        message: createToolResultMessage({ callId, content: [{ type: 'text', text: 'Ready' }], isError: false }),
      }, { sourceEventSeqs: [event.seq], surfaceOp: 'append' })
      session.append('step/end', { turn, step })
    }
    await call('pwsh', { description: '截取当前页面', command: 'adb exec-out screencap -p' })
    await call('read_image', { description: '查看参考图' })
    await expect.poll(() => headers.count(), { timeout: 6000 }).toBe(1)
    const header = headers.first()
    const id = await header.getAttribute('aria-controls')
    await call('codex_image_generate', { description: '绘制横竖版设计稿', prompt: 'A private prompt' }, 'sent')
    await expect.poll(() => header.innerText()).toContain('正在生成图片')
    expect(await header.getAttribute('aria-controls')).toBe(id)
    expect(await preview.count()).toBe(0)
    await call('codex_image_result', { taskId: 'visual-task' }, 'succeeded')
    await expect.poll(() => preview.count()).toBe(2)
    expect(await headers.count()).toBe(1)
    expect(await header.getAttribute('aria-expanded')).toBe('false')
    expect(await header.innerText()).toContain('绘制横竖版设计稿')
    expect(await header.innerText()).toContain('已完成')
    await expect.poll(() => chat.locator('.ci-result img[data-ready="true"]').count()).toBe(2)
    const ratios = await preview.evaluateAll(buttons => buttons.map((button) => {
      const image = button.querySelector('img')!
      return Math.abs(button.clientWidth - button.clientHeight * image.naturalWidth / image.naturalHeight)
    }))
    expect(Math.max(...ratios)).toBeLessThan(1)
    await expect.poll(() => preview.evaluateAll(items => items.every(item =>
      getComputedStyle(item.querySelector('img')!).opacity === '1'))).toBe(true)
    await capture('inline-images')
    await header.click()
    await expect.poll(() => header.getAttribute('aria-expanded')).toBe('true')
    const details = chat.locator('[data-step-process-body]:visible')
    await details.locator('.ci-inspect').waitFor({ timeout: 5000 })
    expect(await details.locator('.ci-result, .ci-tool [aria-expanded]').count()).toBe(0)
    expect(await details.locator('[data-chat-flow-kind="tool-call"]').count()).toBe(4)
    await capture('inline-details')
    await header.click()
    await preview.first().click()
    const full = page.locator('.ci-gallery-image[data-ready="true"]')
    await expect.poll(() => full.getAttribute('alt', { timeout: 3000 })).toBe('portrait.png')
    await page.keyboard.press('ArrowRight')
    await expect.poll(() => full.getAttribute('alt', { timeout: 3000 })).toBe('landscape.png')
    await page.keyboard.press('Escape')
    await page.locator('.ci-gallery').waitFor({ state: 'hidden', timeout: 4000 })
    await page.setViewportSize({ width: 550, height: 850 })
    await expect.poll(() => chat.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
    await capture('inline-narrow')
    step++
    session.append('step/start', { turn, step })
    session.append('assistant/message', { turn, step, stream: [], message: createAssistantMessage({ source,
      content: [{ type: 'text', phase: 'final_answer', text: '两张设计稿已生成。' }],
    }) }, { surfaceOp: 'append' })
    session.append('step/end', { turn, step })
    session.append('turn/end', { turn, reason: { kind: 'completed' } })
    await scaffold.ctx.sessions.flush(session)
    await chat.getByText('两张设计稿已生成。', { exact: true }).waitFor({ timeout: 6000 })
    await expect.poll(() => preview.count()).toBe(1)
    const rail = chat.locator('.ci-filmstrip')
    const choices = rail.getByRole('button')
    await expect.poll(() => choices.count()).toBe(2)
    await choices.nth(1).click()
    await expect.poll(() => preview.locator('img').getAttribute('alt')).toBe('landscape.png')
    await page.keyboard.press('ArrowUp')
    await expect.poll(() => preview.locator('img').getAttribute('alt')).toBe('portrait.png')
    expect(await choices.first().getAttribute('aria-current')).toBe('true')
    await preview.click()
    await expect.poll(() => full.getAttribute('alt', { timeout: 3000 })).toBe('portrait.png')
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('Escape')
    await expect.poll(() => preview.locator('img').getAttribute('alt')).toBe('landscape.png')
    await capture('inline-finished')
    expect(log.pageErrors).toEqual([])
  } finally {
    await browser.close()
    await scaffold.close()
  }
})
