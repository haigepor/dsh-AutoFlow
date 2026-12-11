/**
 * The guess producer's pure parts and its tool argument contract: reading an
 * answer as one line, building the tail it reads, refusing a turn that already
 * said its guess, resolving the session route, and rejecting a bad tool call.
 */

import { describe, expect, it } from 'vitest'
import type { Message } from '@deepseek-ai/dsh-llm'
import {
  alreadySuggested, assertGuess, GUESS_CHARS, guessFromAnswer, resolveRoute, SUGGEST_TOOL_NAME, tailOf,
} from '../src/host/plugin.ts'

function message(role: 'system' | 'user' | 'assistant', text: string): Message {
  return { role, content: [{ type: 'text', text }] }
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

  it('caps the line at the row limit', () => {
    expect(guessFromAnswer('x'.repeat(GUESS_CHARS + 20))).toHaveLength(GUESS_CHARS)
  })
})

describe('tailOf', () => {
  it('keeps the newest messages inside the character budget', () => {
    expect(tailOf([message('user', 'first'), message('assistant', 'second')], 500))
      .toBe('user: first\nassistant: second')
    // A budget smaller than the newest message keeps its head instead of nothing.
    expect(tailOf([message('user', 'first request'), message('assistant', 'second reply')], 20))
      .toBe('assistant: second re')
  })

  it('skips messages with no readable text', () => {
    expect(tailOf([{ role: 'user', content: [] }, message('assistant', 'only text')], 100))
      .toBe('assistant: only text')
    expect(tailOf([], 100)).toBe('')
  })
})

describe('alreadySuggested', () => {
  const toolCall: Message = {
    role: 'assistant',
    content: [{ type: 'tool-call', id: 'call-1' as never, name: SUGGEST_TOOL_NAME, arguments: '{}' }],
  }

  it('sees the in-turn route in the last assistant message', () => {
    expect(alreadySuggested([message('user', 'go'), toolCall])).toBe(true)
  })

  it('ignores other tools and turns without an assistant message', () => {
    expect(alreadySuggested([
      message('user', 'go'),
      { role: 'assistant', content: [{ type: 'tool-call', id: 'call-2' as never, name: 'todo_write', arguments: '{}' }] },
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
