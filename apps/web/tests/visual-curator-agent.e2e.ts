/** Both public Visual Curator presets use the shipped Loader composition, native tools and audited approval UI. */
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'
import { chromium, type Page } from 'playwright'
import { expect, it, onTestFinished } from 'vitest'
import { z } from 'zod'
import { LlmAdapter, ToolCallId, type GenerateOptions, type StreamChunk } from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-agent-default-model'
import type {} from '@deepseek-ai/dsh-user-approval'
import { captureStableAria, compareOrRefreshGolden, launchWebScaffold, watchConsole, webSnapshotMode } from './scaffold.ts'
import { connectFreshWorkspaceZh, openSettings, writeComposerDraft } from './support.ts'

const EXPECTED = fileURLToPath(new URL('./expected/visual-curator-agent', import.meta.url))
const SHARED_TOOLS = ['ask_user_question', 'job_kill', 'job_list', 'job_output', 'read', 'read_image', 'skill', 'todo_write']
const CURATOR_TOOLS = [
  'vc_local_files_list', 'vc_operation_apply', 'vc_sourcing_accept_unclear', 'vc_sourcing_handoff_crop',
  'vc_sourcing_history', 'vc_sourcing_more', 'vc_sourcing_runs', 'vc_sourcing_skills', 'vc_sourcing_start', 'vc_sourcing_stop', 'vc_status',
]
const WALLPAPER_TOOLS = [
  'vc_local_files_list', 'vc_operation_apply', 'vc_status', 'vc_wallpaper_batches', 'vc_wallpaper_control',
  'vc_wallpaper_experience', 'vc_wallpaper_preview_review', 'vc_wallpaper_read', 'vc_wallpaper_start',
]

interface ScriptCall {
  readonly name: string
  readonly args: Record<string, unknown> | ((request: GenerateOptions) => Record<string, unknown>)
}

function priorPlan(request: GenerateOptions): { planId: string } {
  const message = request.messages.findLast(message => message.role === 'tool')
  if (message?.role !== 'tool' || message.isError) throw new Error('Expected a successful operation plan')
  const text = message.content.map(block => block.type === 'text' ? block.text : '').join('')
  return z.object({ planId: z.string().min(1) }).parse(JSON.parse(text))
}

class CuratorAdapter extends LlmAdapter {
  readonly requests: GenerateOptions[] = []
  private calls: ScriptCall[] = []
  private nextCall = 0
  private callNumber = 0
  completion = 'Visual curator fixture completed.'
  prepare(calls: ScriptCall[], completion: string): void {
    this.calls = calls
    this.nextCall = 0
    this.completion = completion
  }
  override async listModels(provider: string) { return [{ provider, id: 'fixture', name: 'Visual Curator fixture', contextWindow: 128_000, inputModalities: ['text', 'image'] as const }] }
  override async resolveModel(provider: string, model: string) {
    return { provider, id: model, name: 'Visual Curator fixture', context: { contextWindow: 128_000 }, inputModalities: ['text', 'image'] as const }
  }
  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    if (!options.tools?.length && options.messages.some(message => message.content.some(block => block.type === 'image'))) {
      const pass = { decision: 'pass', evidence: 'The supplied pixels show a clear forest scene.' }
      const text = JSON.stringify({ policy: { R1: pass, R2: pass, R3: pass, R4: pass }, style: pass,
        adaptation: { potential: 'ready', hint: 'Preserve the visible subject and open space.' } })
      yield { type: 'block-start', index: 0, blockType: 'text' }
      yield { type: 'text-delta', index: 0, text }
      yield { type: 'block-end', index: 0, block: { type: 'text', text } }
      yield { type: 'finish', reason: { kind: 'stop' } }
      return
    }
    this.requests.push(options)
    const call = this.calls[this.nextCall++]
    if (call) {
      if (!options.tools?.some(tool => tool.name === call.name)) throw new Error(`Preset omitted scripted tool ${call.name}`)
      const block = { type: 'tool-call' as const, id: ToolCallId(`vc-fixture-${++this.callNumber}`), name: call.name,
        arguments: JSON.stringify(typeof call.args === 'function' ? call.args(options) : call.args) }
      yield { type: 'block-start', index: 0, blockType: 'tool-call' }
      yield { type: 'tool-call-delta', index: 0, id: block.id, name: block.name, argumentsDelta: block.arguments }
      yield { type: 'block-end', index: 0, block }
      yield { type: 'finish', reason: { kind: 'tool-calls' } }
      return
    }
    const text = this.completion
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text }
    yield { type: 'block-end', index: 0, block: { type: 'text', text } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

async function curatorData(
  scaffold: Awaited<ReturnType<typeof launchWebScaffold>>,
  operation: string,
  args: Record<string, unknown>,
): Promise<unknown> {
  const response = await scaffold.hostFetch('/api/visual-curator/data', {
    method: 'POST', headers: { 'content-type': 'application/json', origin: new URL(scaffold.baseUrl).origin },
    body: JSON.stringify({ operation, args }),
  })
  expect(response.ok).toBe(true)
  return z.object({ value: z.unknown() }).parse(await response.json()).value
}

async function selectPreset(page: Page, from: string, to: string): Promise<void> {
  await page.getByRole('button', { name: from, exact: true }).click()
  await page.getByRole('menuitem', { name: new RegExp(`^${to}`) }).click()
  await page.getByRole('button', { name: to, exact: true }).waitFor()
}

it('renders both built-in guides, preserves wallpaper mentions and persists native tool and approval outcomes', async () => {
  const scaffold = await launchWebScaffold({ developerTools: true,
    profile: { packages: [], bundles: ['dsh-plugin-visual-curator'] },
    extraOverlayPath: fileURLToPath(new URL('./pin-browse-picker.overlay.yml', import.meta.url)) })
  onTestFinished(() => scaffold.close())
  const adapter = new CuratorAdapter()
  scaffold.ctx.effect(() => scaffold.ctx.llm.registerAdapter(['vc-fixture'], adapter), 'Visual Curator keyless browser adapter')
  await scaffold.ctx.agentDefaultModel.saveSelection({ provider: 'vc-fixture', model: 'fixture' })
  const { revision } = z.object({ revision: z.string().min(1) }).parse(await curatorData(scaffold, 'config-read', {}))
  await curatorData(scaffold, 'config-save', { revision, source: {},
    vision: { backend: 'native', provider: 'vc-fixture', model: 'fixture', useModelDefaults: true }, limits: { maxRetryAttempts: 0 } })
  const { skill } = z.object({ skill: z.object({ id: z.string().min(1) }) }).parse(await curatorData(scaffold, 'sourcing-skill-save', { criteria: {
    name: '人文纪实', queries: ['documentary portrait daily life', 'candid street portrait', 'environmental portrait daily life'],
    subject: 'People in everyday places, engaged in ordinary activities with natural expressions and gestures.',
    composition: 'An identifiable subject with meaningful environmental context and room for a portrait crop.',
    lighting: 'Available light with readable faces and natural shadows.', color: 'Natural skin tones and restrained color treatment.',
    negatives: 'Fashion editorials, staged glamour, heavy retouching, posed stock imagery and abstract scenes.', markdown: '',
  } }))
  const original = join(scaffold.workspaceCwd, 'forest.jpg')
  await sharp({ create: { width: 800, height: 400, channels: 3, background: '#536f53' } }).jpeg().toFile(original)
  const roster = await scaffold.ctx.agentPresets.list()
  for (const id of ['vc-curator', 'vc-wallpaper']) {
    expect(roster.find(row => row.id === id)).toMatchObject({ id })
    expect(roster.find(row => row.id === id)?.name).toBeUndefined()
    expect(roster.find(row => row.id === id)?.broken).toBeUndefined()
  }
  for (const id of ['visual-curator-batch-main-v1', 'visual-curator-wallpaper-preparation']) {
    expect(roster.find(row => row.id === id)).toMatchObject({ inCatalog: false })
  }
  const browser = await chromium.launch()
  onTestFinished(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, locale: 'zh-CN' })
  await page.addInitScript(() => { localStorage.setItem('dsh.locale', 'zh') })
  const console = watchConsole(page)
  await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
  await openSettings(page, 'zh')
  const settings = page.locator('[data-settings-page]')
  await settings.getByRole('button', { name: 'Agent 预设', exact: true }).click()
  const cards = page.locator('[data-agent-preset-id]')
  await expect.poll(() => cards.count()).toBe(6)
  for (const id of ['visual-curator-batch-main-v1', 'visual-curator-wallpaper-preparation', 'visual-curator-batch-worker-v1']) {
    expect(await page.locator(`[data-agent-preset-id="${id}"]`).count()).toBe(0)
  }
  await compareOrRefreshGolden(join(EXPECTED, 'catalog.zh.expected.md'),
    await captureStableAria(page, '[data-settings-page]', scaffold.workspaceCwd), webSnapshotMode())
  await page.setViewportSize({ width: 390, height: 844 })
  await expect.poll(() => settings.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)
  await page.setViewportSize({ width: 1440, height: 1000 })
  for (const [id, name, heading, example] of [
    ['vc-curator', '视觉策展助手', '联网与本地找图', '混合来源找图'],
    ['vc-wallpaper', '壁纸构图助手', '导入与构图规划', '从原图规划壁纸'],
  ] as const) {
    const card = page.locator(`[data-agent-preset-id="${id}"]`)
    expect(await card.locator('xpath=ancestor::section[1]').locator('h3').textContent()).toBe('内置')
    await card.getByText(name, { exact: true }).waitFor()
    expect(await card.locator(`[data-preset-art="${id}"] [data-agent-avatar="${id}"] svg`).count()).toBe(1)
    await card.getByRole('button').click()
    const detail = page.locator(`[data-agent-preset-detail="${id}"]`)
    await detail.getByRole('heading', { name: heading, exact: true }).waitFor()
    await compareOrRefreshGolden(join(EXPECTED, `${id}-guide.zh.expected.md`),
      await captureStableAria(page, `[data-agent-preset-detail="${id}"]`, scaffold.workspaceCwd), webSnapshotMode())
    await detail.getByRole('tab', { name: '如何使用', exact: true }).click()
    await detail.getByRole('heading', { name: example, exact: true }).waitFor()
    expect(await detail.getByRole('button', { name: '复制', exact: true }).count()).toBe(3)
    await page.setViewportSize({ width: 390, height: 844 })
    await expect.poll(() => detail.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)
    await compareOrRefreshGolden(join(EXPECTED, `${id}-usage.mobile.zh.expected.md`),
      await captureStableAria(page, `[data-agent-preset-detail="${id}"]`, scaffold.workspaceCwd), webSnapshotMode())
    await page.setViewportSize({ width: 1440, height: 1000 })
    await detail.getByRole('button', { name: 'Agent 预设', exact: true }).click()
  }
  const english = await browser.newPage({ viewport: { width: 1440, height: 1000 }, locale: 'en-US' })
  onTestFinished(() => english.close())
  await english.addInitScript(() => { localStorage.setItem('dsh.locale', 'en') })
  await english.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
  await openSettings(english, 'en')
  await english.locator('[data-settings-page]').getByRole('button', { name: 'Agent presets', exact: true }).click()
  for (const [id, name, heading, example] of [
    ['vc-curator', 'Visual curator', 'Online and local sources', 'Find images from mixed sources'],
    ['vc-wallpaper', 'Wallpaper composer', 'Import and plan', 'Compose from an original'],
  ] as const) {
    const card = english.locator(`[data-agent-preset-id="${id}"]`)
    await card.getByText(name, { exact: true }).waitFor()
    expect(await card.locator('xpath=ancestor::section[1]').locator('h3').textContent()).toBe('Built-in')
    await card.getByRole('button').click()
    const detail = english.locator(`[data-agent-preset-detail="${id}"]`)
    await detail.getByRole('heading', { name: heading, exact: true }).waitFor()
    await compareOrRefreshGolden(join(EXPECTED, `${id}-guide.en.expected.md`),
      await captureStableAria(english, `[data-agent-preset-detail="${id}"]`, scaffold.workspaceCwd), webSnapshotMode())
    await detail.getByRole('tab', { name: 'How to use', exact: true }).click()
    await detail.getByRole('heading', { name: example, exact: true }).waitFor()
    expect(await detail.getByRole('button', { name: 'Copy', exact: true }).count()).toBe(3)
    await detail.getByRole('button', { name: 'Agent presets', exact: true }).click()
  }
  await english.close()
  await settings.getByRole('button', { name: '返回', exact: true }).click()
  await connectFreshWorkspaceZh(page, scaffold.workspaceCwd)
  const input = page.locator('[data-composer-input]').first()
  const baselineSettled = scaffold.whenTurnSettled()
  await writeComposerDraft(page, input, '记录当前对话基线')
  await input.press('Enter')
  const sessionId = await baselineSettled
  const agent = scaffold.ctx.agents.get(sessionId)
  if (!agent) throw new Error('Visual Curator fixture requires the live Session Agent')
  await selectPreset(page, '标准模式', '壁纸构图助手')
  await writeComposerDraft(page, input, '@visual')
  await page.getByRole('option', { name: /视觉策展/ }).click()
  await page.getByRole('button', { name: '壁纸构图助手', exact: true }).waitFor()
  expect(scaffold.ctx.agentPresets.composedPreset(agent.ctx)).toBe('vc-wallpaper')
  adapter.prepare([
    { name: 'vc_status', args: {} }, { name: 'vc_wallpaper_batches', args: {} }, { name: 'vc_wallpaper_experience', args: {} },
  ], 'Wallpaper fixture completed.')
  const wallpaperSettled = scaffold.whenTurnSettled()
  await input.press('End')
  await page.keyboard.insertText(' 查看当前壁纸批次与经验')
  const wallpaperFirstRequest = adapter.requests.length
  await input.press('Enter')
  expect(await wallpaperSettled).toBe(sessionId)
  const wallpaperTools = adapter.requests[wallpaperFirstRequest]!.tools!.map(tool => tool.name).sort()
  expect(wallpaperTools).toEqual([...SHARED_TOOLS, ...WALLPAPER_TOOLS].sort())
  await selectPreset(page, '壁纸构图助手', '标准模式')
  await writeComposerDraft(page, input, '@visual')
  await page.getByRole('option', { name: /视觉策展/ }).click()
  await page.getByRole('button', { name: '视觉策展助手', exact: true }).waitFor()
  expect(scaffold.ctx.agentPresets.composedPreset(agent.ctx)).toBe('vc-curator')
  const curatorFirstRequest = adapter.requests.length
  for (const [decision, label] of [['allowed-once', '允许一次'], ['rejected', '拒绝']] as const) {
    adapter.prepare([
      { name: 'vc_status', args: {} },
      { name: 'vc_sourcing_skills', args: {} },
      { name: 'vc_sourcing_start', args: { mode: 'local', skillId: skill.id, query: 'Quiet forest', files: [{ path: original, name: 'forest.jpg' }] } },
      { name: 'vc_operation_apply', args: request => priorPlan(request) },
      { name: 'vc_sourcing_runs', args: {} },
    ], `Curator ${decision} completed.`)
    const settled = scaffold.whenTurnSettled()
    await writeComposerDraft(page, input, `导入本地森林图片 ${decision}`)
    await input.press('Enter')
    const panel = page.locator('[data-approval-key]')
    await panel.waitFor()
    await panel.getByText('确认视觉策展操作', { exact: false }).waitFor()
    await compareOrRefreshGolden(join(EXPECTED, `approval-${decision}.zh.expected.md`),
      await captureStableAria(page, '[data-approval-key]', scaffold.workspaceCwd), webSnapshotMode())
    await panel.getByRole('button', { name: label, exact: true }).click()
    expect(await settled).toBe(sessionId)
    await panel.waitFor({ state: 'hidden' })
    const decisions = agent.session.snapshotEvents().filter(event => event.type === 'approval/decided')
    expect(decisions.at(-1)?.data.outcome).toBe(decision)
  }
  const curatorTools = adapter.requests[curatorFirstRequest]!.tools!.map(tool => tool.name).sort()
  expect(curatorTools).toEqual([...SHARED_TOOLS, ...CURATOR_TOOLS].sort())
  const events = agent.session.snapshotEvents()
  const calls = events.filter(event => event.type === 'tool/call')
  expect(calls.map(event => event.data.name)).toEqual([
    'vc_status', 'vc_wallpaper_batches', 'vc_wallpaper_experience',
    ...Array.from({ length: 2 }, () => ['vc_status', 'vc_sourcing_skills', 'vc_sourcing_start', 'vc_operation_apply', 'vc_sourcing_runs']).flat(),
  ])
  const results = events.filter(event => event.type === 'tool/result')
  expect(results).toHaveLength(calls.length)
  const toolErrors = results.filter(event => event.data.message.isError)
  expect(toolErrors, JSON.stringify(toolErrors.map(event => event.data.message))).toHaveLength(1)
  expect(events.filter(event => event.type === 'approval/asked').map(event => event.data.toolName)).toEqual(['vc_operation_apply', 'vc_operation_apply'])
  expect(events.filter(event => event.type === 'approval/decided').map(event => event.data.outcome)).toEqual(['allowed-once', 'rejected'])
  const saved = z.object({ runs: z.array(z.object({ id: z.string(), status: z.string() })) }).parse(await curatorData(scaffold, 'sourcing-runs-list', {}))
  expect(saved.runs).toHaveLength(1)
  await expect.poll(async () => {
    const current = z.object({ runs: z.array(z.object({ status: z.string() })) }).parse(await curatorData(scaffold, 'sourcing-runs-list', {}))
    return current.runs[0]?.status
  }).toBe('complete')
  await compareOrRefreshGolden(join(EXPECTED, 'session.expected.md'), JSON.stringify({
    calls: calls.map(event => event.data.name),
    approvalOutcomes: events.filter(event => event.type === 'approval/decided').map(event => event.data.outcome),
    toolErrors: results.map(event => !!event.data.message.isError), curatorTools, wallpaperTools,
  }, null, 2), webSnapshotMode())
  expect((await scaffold.ctx.agentPresets.resolve()).id).toBe('standard')
  expect(console.pageErrors).toEqual([])
})
