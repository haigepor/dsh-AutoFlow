/**
 * The guess producer's pure parts and its tool argument contract: reading an
 * answer as one line, building the tail it reads, refusing a turn that already
 * said its guess, resolving the session route, and rejecting a bad tool call.
 */

import { describe, expect, it } from 'vitest'
import { createAssistantMessage, createSystemMessage, createToolResultMessage, createUserMessage, type Message, type ToolCallId } from '@deepseek-ai/dsh-llm'
import { composeTail } from '../src/host/context.ts'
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
    expect(guessFromAnswer('null')).toBeUndefined()
    expect(guessFromAnswer('继续。')).toBeUndefined()
    expect(guessFromAnswer('继续检查两端的键盘导航')).toBe('继续检查两端的键盘导航')
  })

  it('strips bullets, labels, and quotes while rejecting low-signal filler and assistant voice', () => {
    expect(guessFromAnswer('- Next prompt: "跑一下测试并检查覆盖率"')).toBe('跑一下测试并检查覆盖率')
    expect(guessFromAnswer('好的！')).toBeUndefined()
    expect(guessFromAnswer('改动点在 format：将上限改为 39。')).toBeUndefined()
    expect(guessFromAnswer('next user: 只改 format 的上限，不碰测试。')).toBe('只改 format 的上限，不碰测试。')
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
      createToolResultMessage({ callId: 'c1' as ToolCallId, isError: false, content: [{ type: 'text', text: 'edited' }] }),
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

  it.each([
    ['[exit code: 1]', 'exit code: 1'],
    ['[exit code: -1]', 'exit code: -1'],
    ['[killed by signal: SIGTERM]', 'killed'],
    ['[timed out after 90ms]\n[exit code: 1]', 'timed out'],
    ['[stopped: user]\n[killed by signal: SIGKILL]', 'stopped'],
    ['[still running after 3000ms; moved to background job 5]', 'background'],
    ['[exit code: 1]\nnot the last line', 'returned'],
  ])('distinguishes the final shell marker %s from tool success', (marker, status) => {
    const id = 'shell' as ToolCallId
    const summary = summarizeLatestTurnActivity([
      createAssistantMessage({
        source, content: [{ type: 'tool-call', id, name: 'pwsh', arguments: '{"command":"node --test"}' }],
      }),
      createToolResultMessage({ callId: id, isError: false, content: [{ type: 'text', text: 'private output\n' + marker }] }),
    ])
    expect(summary).toContain('node --test [' + status + ']')
    expect(summary).not.toMatch(/private output|Tool errors/u)
  })

  it('keeps a retry ahead of a failed initial test command without copying output', () => {
    const messages: Message[] = []
    for (const [command, text] of [['npm test', 'first\n[exit code: 1]'], ['npm test -- --runInBand', 'second']] as const) {
      const id = command as ToolCallId
      messages.push(createAssistantMessage({
        source, content: [{ type: 'tool-call', id, name: 'bash', arguments: JSON.stringify({ command }) }],
      }), createToolResultMessage({ callId: id, isError: false, content: [{ type: 'text', text }] }))
    }
    expect(summarizeLatestTurnActivity(messages)).toContain('npm test -- --runInBand [returned] | npm test [exit code: 1]')
  })

  it('counts only confirmed mutations when edit results arrive out of order', () => {
    const ids = ['pending', 'ok', 'failed'] as const
    const summary = summarizeLatestTurnActivity([
      createAssistantMessage({ source, content: ids.map(id => ({
        type: 'tool-call', name: 'apply_patch', id: id as ToolCallId,
        arguments: JSON.stringify({ input: '*** Update File: ' + id + '.ts\n*** Add File: ' + id + '.css\n' }),
      })) }),
      createToolResultMessage({ callId: 'failed' as ToolCallId, isError: true, content: [] }),
      createToolResultMessage({ callId: 'ok' as ToolCallId, isError: false, content: [] }),
    ])
    expect(summary).toContain('Modified files: ok.css, ok.ts')
    expect(summary).not.toMatch(/pending\.|failed\./u)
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

  it('keeps earlier user constraints instead of filling history with intermediate actions', () => {
    const tail = tailOf([
      message('user', '先给我方案，先不要合并'),
      ...Array.from({ length: 7 }, (_, i) => createAssistantMessage({
        source, content: [
          { type: 'text', text: '工具进度' },
          { type: 'tool-call', id: String(i) as ToolCallId, name: 'read', arguments: '{}' },
        ],
      })),
      createAssistantMessage({ source, content: [{ type: 'text', phase: 'commentary', text: '临时说明' }] }),
      message('assistant', '可以先修复导航。'),
      message('user', '按上面的方案做'),
      message('assistant', '导航已修复。'),
    ], 600)
    expect(tail).toContain('先不要合并')
    expect(tail).toContain('可以先修复导航')
    expect(tail).not.toMatch(/工具进度|临时说明/u)
  })

  it('keeps a corrected task and its pending command across four turns on another topic', () => {
    const dialog = [
      message('user', '购物车先改成免费，最后单独运行 node cart.test.mjs'),
      message('assistant', '确认要这样显示吗？'),
      message('user', '纠正：零值显示 0 元，只改实现和断言。'),
      message('assistant', '已更新购物车，未运行。'),
    ]
    for (const request of ['先搁置购物车，只分析角标', '改角标上限', '跑角标测试', '更新角标断言']) {
      dialog.push(message('user', request), message('assistant', '角标结果：' + '细节'.repeat(3000) + '完成。'))
    }
    dialog.push(message('user', '回到购物车，按纠正后的安排继续'), message('assistant', '知道了'))
    const tail = tailOf(dialog, 6000)
    expect(tail.length).toBeLessThanOrEqual(6000)
    expect(tail).toContain('node cart.test.mjs')
    expect(tail).toContain('纠正：零值显示 0 元')
    expect(tail).toContain('已更新购物车，未运行。')
    expect(tail).toContain('先搁置购物车')
    expect(tail).toContain('[Current turn]\nuser: 回到购物车，按纠正后的安排继续\nassistant: 知道了')
  })

  it('keeps repeated requests in separate turns and merges only the live suffix', () => {
    const requests = ['继续', '取消改接口，只改文案', '先确认范围']
    const tail = composeTail([
      message('user', '继续'), message('assistant', '计划改接口。'),
      ...requests.map(text => message('user', text)),
    ], 600, '', requests, '只改文案。')
    expect(tail).toBe([
      'user: 继续', 'assistant: 计划改接口。', '[Current turn]',
      'user: 继续', 'user: 取消改接口，只改文案', 'user: 先确认范围', 'assistant: 只改文案。',
    ].join('\n'))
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
