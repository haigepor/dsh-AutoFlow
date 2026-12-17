/**
 * The guess producer's pure parts and its tool argument contract: reading an
 * answer as one line, building the tail it reads, refusing a turn that already
 * said its guess, resolving the session route, and rejecting a bad tool call.
 */

import { describe, expect, it } from 'vitest'
import { createAssistantMessage, createSystemMessage, createToolResultMessage, createUserMessage, type Message, type ToolCallId } from '@deepseek-ai/dsh-llm'
import {
  alreadySuggested, assertGuess, GUESS_CHARS, guessFromAnswer, resolveRoute,
  SUGGEST_TOOL_NAME, summarizeLatestTurnActivity, tailOf,
} from '../src/host/plugin.ts'

const source = { provider: 'test', model: 'sample' }

function message(role: 'system' | 'user' | 'assistant', text: string): Message {
  if (role === 'system') return createSystemMessage(text)
  const content = [{ type: 'text' as const, text }]
  if (role === 'user') return createUserMessage({ content, source: { kind: 'user' } })
  return createAssistantMessage({ content, source })
}

describe('guessFromAnswer', () => {
  it('reads the first meaningful line', () => {
    expect(guessFromAnswer('\n\nrun the suite\nand report')).toBe('run the suite')
    expect(guessFromAnswer('```sh\nrun the suite\n```')).toBe('run the suite')
  })

  it('strips a label and one pair of quotes', () => {
    expect(guessFromAnswer('Next message: "run the suite"')).toBe('run the suite')
    expect(guessFromAnswer('用户：「再跑一遍测试」')).toBe('再跑一遍测试')
    expect(guessFromAnswer('Suggestion：`跑一下测试`')).toBe('跑一下测试')
  })

  it('treats an empty answer and NONE as no guess', () => {
    expect(guessFromAnswer('')).toBeUndefined()
    expect(guessFromAnswer('  \n ')).toBeUndefined()
    expect(guessFromAnswer('NONE')).toBeUndefined()
    expect(guessFromAnswer('none.')).toBeUndefined()
  })

  it('strips bullets, labels, and quotes while rejecting low-signal filler and assistant voice', () => {
    expect(guessFromAnswer('- Next prompt: "跑一下测试并检查覆盖率"')).toBe('跑一下测试并检查覆盖率')
    expect(guessFromAnswer('好的！')).toBeUndefined()
    expect(guessFromAnswer('Thanks!')).toBeUndefined()
    expect(guessFromAnswer('需要我帮你运行测试吗？')).toBeUndefined()
    expect(guessFromAnswer('Would you like me to commit these changes?')).toBeUndefined()
  })

  it('caps the line at the row limit', () => {
    expect(guessFromAnswer('x'.repeat(GUESS_CHARS + 20))).toHaveLength(GUESS_CHARS)
  })
})

describe('tailOf', () => {
  it('keeps the newest messages inside the character budget', () => {
    expect(tailOf([message('user', 'first'), message('assistant', 'second')], 500))
      .toBe('user: first\nassistant: second')
    // A budget smaller than the newest message keeps a head+tail slice or head when tiny.
    expect(tailOf([message('user', 'first request'), message('assistant', 'second reply')], 20))
      .toBe('assistant: second re')
  })

  it('filters synthetic context injections and raw tool outputs while summarizing latest turn activity', () => {
    const msgs: Message[] = [
      message('user', '修一下登录超时'),
      message('user', '<system-reminder>\nquiet window\n</system-reminder>'),
      createAssistantMessage({
        source,
        content: [
          { type: 'tool-call', id: 'c1' as ToolCallId, name: 'edit', arguments: JSON.stringify({ path: 'src/auth.ts' }) },
          { type: 'tool-call', id: 'c2' as ToolCallId, name: 'bash', arguments: JSON.stringify({ command: 'pnpm test' }) },
        ],
      }),
      createToolResultMessage({ callId: 'c2' as ToolCallId, isError: true, content: [{ type: 'text', text: 'A'.repeat(5000) }] }),
      message('assistant', '已调整超时配置，但单测还报 1 个 mock 错误。要我顺手修掉单测吗？'),
    ]
    const summary = summarizeLatestTurnActivity(msgs)
    expect(summary).toContain('Modified files: src/auth.ts')
    expect(summary).toContain('Commands run: pnpm test')
    expect(summary).toContain('Tool errors: 1')

    const tail = tailOf(msgs, 1200)
    expect(tail).toContain('[Latest turn activity]')
    expect(tail).toContain('user: 修一下登录超时')
    expect(tail).toContain('要我顺手修掉单测吗？')
    expect(tail).not.toContain('quiet window')
    expect(tail).not.toContain('AAAA')
  })

  it('preserves both head and tail of an oversized final assistant reply', () => {
    const longReply = `结论：核心重构已完成。${'中间详情'.repeat(400)}结尾提问：是否现在执行 git commit？`
    const tail = tailOf([message('assistant', longReply)], 300)
    expect(tail).toContain('结论：核心重构已完成。')
    expect(tail).toContain('是否现在执行 git commit？')
  })

  it('keeps the latest command outcome, user intent and closing question in the same budget', () => {
    const calls = ['stale', 'read', 'list', 'build', 'pnpm test'].map(command => createAssistantMessage({
      source, content: [{ type: 'tool-call', id: command as ToolCallId, name: 'pwsh', arguments: JSON.stringify({ command }) }],
    }))
    const tail = tailOf([
      message('user', '保留原有的快捷键'),
      ...calls,
      createToolResultMessage({ callId: 'pnpm test' as ToolCallId, isError: true, content: [] }),
      message('assistant', '已完成。' + '细节'.repeat(4000) + '要排查最后的失败吗？'),
    ], 600)
    expect(tail.length).toBeLessThanOrEqual(600)
    expect(tail).toContain('pnpm test [error]')
    expect(tail).not.toContain('stale')
    expect(tail).toContain('保留原有的快捷键')
    expect(tail).toContain('已完成。')
    expect(tail).toContain('要排查最后的失败吗？')
  })

  it('keeps the previous plan when a short follow-up leads to a long answer', () => {
    const tail = tailOf([
      message('user', '优化图标'),
      message('assistant', '建议使用 WebP。' + '详情'.repeat(2000) + '保留透明度。'),
      message('user', '按照上面的方案做'),
      message('assistant', '图标已替换。' + '细节'.repeat(2000) + '要预览吗？'),
    ], 600)
    expect(tail.length).toBeLessThanOrEqual(600)
    expect(tail).toContain('优化图标')
    expect(tail).toContain('建议使用 WebP')
    expect(tail).toContain('保留透明度')
    expect(tail).toContain('按照上面的方案做')
    expect(tail).toContain('要预览吗？')
  })

  it('skips messages with no readable text', () => {
    expect(tailOf([createUserMessage({ content: [], source: { kind: 'user' } }), message('assistant', 'only text')], 100))
      .toBe('assistant: only text')
    expect(tailOf([], 100)).toBe('')
  })
})

describe('alreadySuggested', () => {
  const toolCall = createAssistantMessage({
    source,
    content: [{ type: 'tool-call', id: 'call-1' as ToolCallId, name: SUGGEST_TOOL_NAME, arguments: '{}' }],
  })

  it('sees the in-turn route in the last assistant message', () => {
    expect(alreadySuggested([message('user', 'go'), toolCall])).toBe(true)
  })

  it('ignores other tools and turns without an assistant message', () => {
    expect(alreadySuggested([
      message('user', 'go'),
      createAssistantMessage({ source, content: [{ type: 'tool-call', id: 'call-2' as ToolCallId, name: 'todo_write', arguments: '{}' }] }),
    ])).toBe(false)
    expect(alreadySuggested([message('user', 'go')])).toBe(false)
    expect(alreadySuggested([])).toBe(false)
  })
})

describe('resolveRoute', () => {
  const follow = { provider: '', model: '' }

  it('follows the session model while no override is set', () => {
    expect(resolveRoute(follow, { provider: 'session', model: 'big' }))
      .toEqual({ provider: 'session', model: 'big' })
  })

  it('uses the global override when it names both halves', () => {
    expect(resolveRoute({ provider: 'acme', model: 'fast' }, { provider: 'session', model: 'big' }))
      .toEqual({ provider: 'acme', model: 'fast' })
  })

  it('takes each override half independently, trimmed', () => {
    expect(resolveRoute({ provider: ' acme ', model: '' }, { provider: 'session', model: 'big' }))
      .toEqual({ provider: 'acme', model: 'big' })
  })

  it('answers nothing while neither side names a complete route', () => {
    expect(resolveRoute(follow, undefined)).toBeUndefined()
    expect(resolveRoute({ provider: '', model: 'fast' }, undefined)).toBeUndefined()
    expect(resolveRoute(follow, { provider: 'session', model: '' })).toBeUndefined()
  })
})

describe('assertGuess', () => {
  it('accepts one trimmed line', () => {
    expect(assertGuess('  run the suite  ')).toBe('run the suite')
  })

  it('refuses an empty, multi-line, or over-long guess', () => {
    expect(() => assertGuess('   ')).toThrow(/non-empty/u)
    expect(() => assertGuess('one\ntwo')).toThrow(/single line/u)
    expect(() => assertGuess('x'.repeat(GUESS_CHARS + 1))).toThrow(/at most/u)
  })
})
