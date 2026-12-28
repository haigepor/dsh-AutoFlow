/** Exercise turn ownership and speculative completion against the production loop and Session store. */
import { setImmediate as nextTick } from 'node:timers/promises'
import { Context } from '@deepseek-ai/cordis'
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } from '@deepseek-ai/dsh-agent-loop-testkit'
import { createUserMessage, LlmAdapter, type GenerateOptions, type StreamChunk, type ToolCallId } from '@deepseek-ai/dsh-llm'
import type { SessionId } from '@deepseek-ai/dsh-session'
import { pluginRecordOf } from '@deepseek-ai/dsh-session-store'
import { expect, it, onTestFinished } from 'vitest'
import * as plugin from '../src/host/plugin.ts'

const summary = '已完成图标替换和构建，当前版本使用透明的 WebP 图标，列表和详情页都能显示。'

class Responses extends LlmAdapter {
  readonly requests: GenerateOptions[] = []
  readonly replies: string[] = []
  readonly answers: (string | Promise<string>)[] = []
  finishSummary: Promise<void> = Promise.resolve()
  phase: 'final_answer' | 'commentary' | undefined = 'final_answer'
  offer = ''
  suffix = ''
  constructor() { super() }

  override async resolveModel(provider: string, model: string) {
    return { provider, id: model, name: model }
  }

  override async * stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    if (options.purpose === 'next-prompt') {
      this.requests.push(options)
      const text = await this.answers.shift() ?? 'NONE'
      yield { type: 'text-delta', index: 0, text }
    } else {
      const text = this.replies.shift() ?? summary
      yield { type: 'block-start', index: 0, blockType: 'text', ...this.phase && { phase: this.phase } }
      yield { type: 'text-delta', index: 0, text }
      if (this.offer) {
        const id = 'offer' as ToolCallId
        const name = plugin.SUGGEST_TOOL_NAME
        const args = JSON.stringify({ message: this.offer })
        this.offer = ''
        this.phase = 'final_answer'
        yield { type: 'block-start', index: 1, blockType: 'tool-call' }
        yield { type: 'tool-call-delta', index: 1, id, name, argumentsDelta: args }
        yield { type: 'block-end', index: 1, block: { type: 'tool-call', id, name, arguments: args } }
        yield { type: 'finish', reason: { kind: 'tool-calls' } }
        return
      }
      await this.finishSummary
      if (this.suffix) yield { type: 'text-delta', index: 0, text: this.suffix }
    }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

async function setup(prewarmMinChars = 32) {
  const ctx = new Context()
  onTestFinished(async () => { await ctx.fiber.dispose() })
  await mountAgentLoopTestDependencies(ctx)
  const adapter = new Responses()
  ctx.llm.registerAdapter(['local'], adapter)
  await ctx.plugin(plugin, { provider: '', model: '', timeoutMs: 5000, maxOutputTokens: 512, maxInputChars: 600, prewarmMinChars })
  const loop = await mountAgentLoopTestHarness(ctx)
  const agent = await loop.create('suggestion' as SessionId, { provider: 'local', model: 'sample' })
  const offers: string[] = []
  const suggestions: unknown[] = []
  ctx.on('session/event', (_, event) => {
    if (event.type === 'tool/call' && event.data.name === plugin.SUGGEST_TOOL_NAME) offers.push(event.data.arguments)
    const record = pluginRecordOf(event)
    if (record?.type === plugin.GUESS_RECORD) suggestions.push(record.data)
  })
  const send = (text: string) => {
    agent.followup(createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } }))
    return agent.whenIdle()
  }
  return { adapter, agent, offers, suggestions, send }
}

it('warms before the final reply settles, then publishes once without a second request', async () => {
  const { adapter, agent, suggestions, send } = await setup()
  const gate = Promise.withResolvers<void>()
  adapter.finishSummary = gate.promise
  adapter.answers.push('再检查一下浅色主题')
  const idle = send('优化图标')
  try {
    await nextTick()
    expect(agent.status).toBe('running')
    expect(adapter.requests).toHaveLength(1)
    expect(adapter.requests[0]?.messages[0]?.content).toEqual([{ type: 'text', text: 'user: 优化图标\nassistant: ' + summary }])
    expect(suggestions).toEqual([])
  } finally {
    gate.resolve()
    await idle
  }
  await nextTick()
  expect(adapter.requests).toHaveLength(1)
  expect(suggestions).toEqual([{ message: '再检查一下浅色主题' }])
})

it('cancels a late response and lets the next turn request its own suggestion', async () => {
  const { adapter, suggestions, send } = await setup()
  const late = Promise.withResolvers<string>()
  adapter.answers.push(late.promise, '检查第二轮的结果')
  try {
    await send('第一轮')
    await send('第二轮')
    await nextTick()
    expect(adapter.requests).toHaveLength(2)
    expect(adapter.requests[0]?.signal?.aborted).toBe(true)
  } finally {
    late.resolve('检查第一轮的结果')
  }
  await nextTick()
  expect(suggestions).toEqual([{ message: '检查第二轮的结果' }])
})

it('discards a provisional guess when the outcome changes and uses the final question', async () => {
  const { adapter, suggestions, send } = await setup()
  adapter.phase = undefined
  adapter.suffix = '但是打包失败，要检查日志吗？'
  adapter.answers.push('发布新版', '检查打包日志')
  await send('替换图标并验证打包')
  await nextTick()
  expect(adapter.requests).toHaveLength(2)
  expect(JSON.stringify(adapter.requests[1]?.messages)).toContain(adapter.suffix)
  expect(suggestions).toEqual([{ message: '检查打包日志' }])
})

it('discards a guess based on a partial list even when the suffix is only data', async () => {
  const { adapter, suggestions, send } = await setup()
  adapter.replies.push('已读取三个文件，下面是各文件的明细和最终合计。\n- alpha.txt：17')
  adapter.suffix = '\n- bravo.txt：26\n- charlie.txt：38\n合计：81'
  adapter.answers.push('请补全另外两项和合计。', 'NONE')
  await send('给出三项明细和合计')
  await nextTick()
  expect(adapter.requests).toHaveLength(2)
  expect(adapter.requests[0]?.signal?.aborted).toBe(true)
  expect(JSON.stringify(adapter.requests[1]?.messages)).toContain('合计：81')
  expect(suggestions).toEqual([])
})

it('can wait for the complete result and offer a specific next action with one request', async () => {
  const { adapter, suggestions, send } = await setup(0)
  const gate = Promise.withResolvers<void>()
  adapter.finishSummary = gate.promise
  adapter.suffix = '窄屏预览还没检查。'
  const draft = '在浏览器用窄屏检查列表和详情页的图标，确认透明背景和尺寸都正常。'
  adapter.answers.push(draft)
  const idle = send('先替换图标，之后我还想看窄屏效果。')
  try {
    await nextTick()
    expect(adapter.requests).toHaveLength(0)
  } finally {
    gate.resolve()
    await idle
  }
  await nextTick()
  expect(adapter.requests).toHaveLength(1)
  expect(JSON.stringify(adapter.requests[0]?.messages)).toContain(adapter.suffix)
  expect(suggestions).toEqual([{ message: draft }])
})

it('waits for idle on short replies and preserves user input across oversized summaries', async () => {
  const { adapter, suggestions, send } = await setup()
  const gate = Promise.withResolvers<void>()
  adapter.finishSummary = gate.promise
  adapter.replies.push('已检查。')
  adapter.suffix = '详情'.repeat(2000) + '还需要检查窄屏吗？'
  adapter.answers.push('检查窄屏')
  const idle = send('调整布局，保留筛选')
  try {
    await nextTick()
    expect(adapter.requests).toHaveLength(0)
  } finally {
    gate.resolve()
    await idle
  }
  await nextTick()
  const text = JSON.stringify(adapter.requests[0]?.messages)
  expect(text).toContain('调整布局，保留筛选')
  expect(text).toContain('还需要检查窄屏吗？')
  expect(suggestions).toEqual([{ message: '检查窄屏' }])
})

it('aborts a warmed request immediately when the user cancels the turn', async () => {
  const { adapter, agent, suggestions, send } = await setup()
  const gate = Promise.withResolvers<void>()
  adapter.finishSummary = gate.promise
  adapter.answers.push('检查图标')
  const idle = send('调整图标')
  try {
    await nextTick()
    expect(adapter.requests).toHaveLength(1)
    agent.cancel({ kind: 'user' })
    expect(adapter.requests[0]?.signal?.aborted).toBe(true)
  } finally {
    gate.resolve()
    await idle
  }
  await nextTick()
  expect(suggestions).toEqual([])
})

it('ignores commentary and leaves the in-turn suggestion to the tool', async () => {
  const { adapter, offers, suggestions, send } = await setup()
  adapter.phase = 'commentary'
  adapter.offer = '检查浅色主题'
  await send('优化图标')
  await nextTick()
  expect(offers).toEqual([JSON.stringify({ message: '检查浅色主题' })])
  expect(adapter.requests).toEqual([])
  expect(suggestions).toEqual([])
})
