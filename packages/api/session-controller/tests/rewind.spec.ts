// @vitest-environment node

import { describe, expect, it } from 'vitest'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { SessionSeq, type SessionEvent } from '@deepseek-ai/dsh-session'
import { REWIND_RECENT_LIMIT, recentRetractableUserMessageIds } from '../src/rewind.ts'

function message(id: string, turn: number): SessionEvent[] {
  return [
    { type: 'turn/start', seq: SessionSeq(turn * 10), time: turn, data: { turn } },
    {
      type: 'user/message', seq: SessionSeq(turn * 10 + 1), time: turn,
      data: createUserMessage({ id: id as never, content: [{ type: 'text', text: id }], source: { kind: 'user' } }),
      surfaceOp: 'append',
    },
  ]
}

function turnEnd(turn: number): SessionEvent {
  return { type: 'turn/end', seq: SessionSeq(turn * 10 + 9), time: turn, data: { turn, reason: { kind: 'completed' } } }
}

describe('rewind recent-message selection', () => {
  it('keeps only the newest five turn-opening human messages', () => {
    const events: SessionEvent[] = []
    for (let turn = 1; turn <= 7; turn += 1) events.push(...message(`m${turn}`, turn), turnEnd(turn))
    const ids = recentRetractableUserMessageIds(events)
    expect(REWIND_RECENT_LIMIT).toBe(5)
    const expected = events.filter(event => event.type === 'user/message').slice(-5).map(event => event.data.id)
    expect([...ids]).toEqual(expected)
  })

  it('does not count steering messages as action slots', () => {
    const events: SessionEvent[] = [
      ...message('m1', 1), turnEnd(1),
      { type: 'turn/start', seq: SessionSeq(20), time: 2, data: { turn: 2 } },
      {
        type: 'user/message', seq: SessionSeq(21), time: 2,
        data: createUserMessage({ id: 'm2' as never, content: [{ type: 'text', text: 'm2' }], source: { kind: 'user' } }),
        surfaceOp: 'append',
      },
      {
        type: 'user/message', seq: SessionSeq(22), time: 2,
        data: createUserMessage({ id: 'steer' as never, content: [{ type: 'text', text: 'steer' }], source: { kind: 'user' } }),
        surfaceOp: 'append',
      },
      turnEnd(2),
    ]
    const expected = events.filter(event => event.type === 'user/message').slice(0, 2).map(event => event.data.id)
    expect([...recentRetractableUserMessageIds(events)]).toEqual(expected)
  })
})
