// The guess reader over a replayed session window: both writers — the in-turn
// tool call and the auxiliary plugin record — resolve to one line, and the turn
// boundary is what expires it.

import { describe, expect, it, vi } from 'vitest'
import { MutableSessionEventSource, type AssistantLiveChunkEvent, type SessionEventLikeEntry } from '@deepseek-ai/dsh-api-session-controller/client'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { ToolCallId, LlmAttemptId, StreamChunk } from '@deepseek-ai/dsh-llm/types'
import type { SessionEvent, SessionSeq } from '@deepseek-ai/dsh-session/types'
import {
  followGuess, guessFromArguments, guessFromEntries, guessFromPayload, guessFromRecord,
} from '../src/client/guess.ts'
import { SUGGESTION_CHARS, SUGGEST_TOOL_NAME } from '../src/client/tool-contract.ts'

/** One committed event of any type, including a type outside the released map. */
function logged(type: string, data: unknown, seq = 1, ignorable = false): SessionEventLikeEntry {
  const event = {
    type,
    seq: seq as SessionSeq,
    time: 0,
    data,
    ...ignorable ? { ignorable: true as const } : {},
  } as SessionEvent
  return { type: 'event', event }
}

function call(name: string, message: string, turn = 1, seq = 1): SessionEventLikeEntry {
  return logged('tool/call', { turn, step: 1, callId: brandString<ToolCallId>(`call-${seq}`), name, arguments: JSON.stringify({ message }) }, seq)
}

function turnStart(turn: number, seq: number): SessionEventLikeEntry {
  return logged('turn/start', { turn }, seq)
}

function guessRecord(message: string, seq: number): SessionEventLikeEntry {
  return logged('plugin:next-prompt/guess', { message }, seq, true)
}

function chunk(seq: number): SessionEventLikeEntry {
  const live: AssistantLiveChunkEvent = {
    type: 'assistant/live-chunk',
    seq,
    time: 0,
    data: { attemptId: 'attempt-1' as LlmAttemptId, turn: 1, step: 1, chunk: { type: 'text-delta', index: 0, text: '…' } satisfies StreamChunk },
  }
  return { type: 'transient', event: live }
}

describe('guessFromPayload and guessFromArguments', () => {
  it.each([
    '按最小方案修改 src/shipping.mjs，不改测试，也不提交，然后重新运行 node --test shipping.test.mjs 验证。',
    '先分析差异，再修改两个模块。',
    '运行测试，失败时先停下，然后提交。',
    'Fix the boundary and run the tests.',
  ])('keeps a second stage out of the draft from either writer: %s', (message) => {
    expect(guessFromEntries([turnStart(1, 1), call(SUGGEST_TOOL_NAME, message, 1, 2)])).toBeUndefined()
    expect(guessFromEntries([turnStart(1, 1), guessRecord(message, 2)])).toBeUndefined()
  })

  it.each([
    '按方案修改 src/a.ts 和 src/b.ts，不要运行测试，不提交。',
    '运行现有测试，验证修改结果，不要改文件。',
    'Edit both modules and preserve the public API. Do not run tests.',
  ])('preserves one stage and its restrictions: %s', (message) => {
    expect(guessFromPayload({ message })).toBe(message)
  })

  it('reads the message a writer submits', () => {
    expect(guessFromPayload({ message: 'run the suite' })).toBe('run the suite')
    expect(guessFromArguments(JSON.stringify({ message: 'run the suite' }))).toBe('run the suite')
  })

  it('keeps the first non-empty line and drops the rest', () => {
    expect(guessFromPayload({ message: '\n\n  run the suite \nand report' })).toBe('run the suite')
  })

  it('rejects malformed, absent, and empty payloads', () => {
    expect(guessFromArguments('{not json')).toBeUndefined()
    expect(guessFromPayload({})).toBeUndefined()
    expect(guessFromPayload({ message: 42 })).toBeUndefined()
    expect(guessFromPayload({ message: '   ' })).toBeUndefined()
  })

  it('caps an over-long message at the row limit', () => {
    const long = 'x'.repeat(SUGGESTION_CHARS + 40)
    expect(guessFromPayload({ message: long })).toHaveLength(SUGGESTION_CHARS)
  })
})

describe('guessFromRecord', () => {
  it('reads a stored record and rejects anything else', () => {
    expect(guessFromRecord({ message: 'run the suite' })).toBe('run the suite')
    expect(guessFromRecord(null)).toBeUndefined()
    expect(guessFromRecord('run the suite')).toBeUndefined()
    expect(guessFromRecord({ message: ['x'] })).toBeUndefined()
  })
})

describe('guessFromEntries', () => {
  it('reports the in-turn call with its turn', () => {
    const guess = guessFromEntries([
      turnStart(2, 1), call('todo_write', 'ignored', 2, 2), call(SUGGEST_TOOL_NAME, 'run the suite', 2, 3),
    ])
    expect(guess).toEqual({ message: 'run the suite', turn: 2 })
  })

  it('reports the auxiliary record when the turn made no call', () => {
    expect(guessFromEntries([turnStart(3, 1), guessRecord('open the failing test', 4)]))
      .toEqual({ message: 'open the failing test', turn: 3 })
  })

  it('prefers whichever writer spoke last in the same turn', () => {
    const guess = guessFromEntries([
      turnStart(4, 1), call(SUGGEST_TOOL_NAME, 'from the tool', 4, 2), guessRecord('from the record', 3),
    ])
    expect(guess).toEqual({ message: 'from the record', turn: 4 })
  })

  it('ignores other tools, other records, and live chunks', () => {
    const guess = guessFromEntries([
      turnStart(1, 1), chunk(2), call('todo_write', 'ignored', 1, 3),
      logged('plugin:other-pkg/record', { message: 'ignored' }, 4, true),
      call(SUGGEST_TOOL_NAME, 'run the suite', 1, 5),
    ])
    expect(guess).toEqual({ message: 'run the suite', turn: 1 })
  })

  it('expires the guess once a later turn starts', () => {
    expect(guessFromEntries([turnStart(1, 1), call(SUGGEST_TOOL_NAME, 'run the suite', 1, 2), turnStart(2, 3)]))
      .toBeUndefined()
  })

  it('answers nothing for an empty window or an unusable payload', () => {
    expect(guessFromEntries([])).toBeUndefined()
    expect(guessFromEntries([turnStart(1, 1), call(SUGGEST_TOOL_NAME, '', 1, 2)])).toBeUndefined()
  })

  it('keeps a guess from a window trimmed before its turn boundary', () => {
    expect(guessFromEntries([guessRecord('run the suite', 1)])).toEqual({ message: 'run the suite', turn: -1 })
  })
})

it('reads history only for a new suggestion or a changed window, including after replay', () => {
  const feed = new MutableSessionEventSource()
  feed.replace([guessRecord('continue', 2)], true)
  const publish = vi.fn()
  const stop = followGuess(feed, publish)
  expect(publish).toHaveBeenLastCalledWith({ message: 'continue', turn: -1 })
  feed.prepend([turnStart(1, 1)], false)
  expect(publish).toHaveBeenLastCalledWith({ message: 'continue', turn: 1 })

  feed.append(turnStart(2, 3))
  expect(publish).toHaveBeenLastCalledWith(undefined)
  feed.append(call(SUGGEST_TOOL_NAME, 'check', 2, 4))
  expect(publish).toHaveBeenLastCalledWith({ message: 'check', turn: 2 })
  feed.append(guessRecord('review', 5))
  expect(publish).toHaveBeenLastCalledWith({ message: 'review', turn: 2 })
  stop()
  feed.replace([], false)
  expect(publish).toHaveBeenCalledTimes(5)
})

it('leaves the full history lazy during a stream and assistant settlement', () => {
  const feed = new MutableSessionEventSource()
  const reads: Array<() => number> = []
  feed.subscribe(() => {
    const spy = vi.spyOn(feed.getSnapshot(), 'entries', 'get')
    reads.push(() => spy.mock.calls.length)
  })
  const publish = vi.fn()
  const stop = followGuess(feed, publish)
  for (let index = 1; index <= 120; index++) feed.append(chunk(index))
  feed.append(call('other', 'unrelated', 1, 121))
  feed.settleAssistant('attempt-1' as LlmAttemptId)
  expect(publish).toHaveBeenCalledTimes(1)
  stop()
  expect(reads.map(count => count())).toEqual(Array(122).fill(0))
})
