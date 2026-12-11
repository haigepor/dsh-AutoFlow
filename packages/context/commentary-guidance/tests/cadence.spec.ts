/** The cadence fold and the quiet window it opens. */

import { describe, expect, it } from 'vitest'
import { cadenceProjection, quietWindowOpen, type CadenceState } from '../src/cadence.ts'

type CadenceEvent = Parameters<typeof cadenceProjection.apply>[1]

/** One committed assistant message with the prose the model wrote. */
function assistant(turn: number, step: number, text: string | null): CadenceEvent {
  return {
    type: 'assistant/message',
    data: {
      turn,
      step,
      message: { content: text === null ? [] : [{ type: 'text', text }] },
    },
  } as unknown as CadenceEvent
}

/** Fold a sequence of events from the initial state. */
function fold(events: readonly CadenceEvent[], from: CadenceState = cadenceProjection.init()): CadenceState {
  return events.reduce<CadenceState>((state, event) => cadenceProjection.apply(state, event), from)
}

describe('commentary cadence', () => {
  it('records the last narrated step and ignores a tool-only step', () => {
    const state = fold([assistant(1, 1, 'Looking at the entry point.'), assistant(1, 2, null)])

    expect(state).toEqual({ turn: 1, narratedStep: 1 })
  })

  it('keeps a narrated step when a later step writes nothing', () => {
    const state = fold([assistant(1, 2, 'Halfway there.'), assistant(1, 3, '  ')])

    expect(state).toEqual({ turn: 1, narratedStep: 2 })
  })

  it('resets at a new turn', () => {
    const state = fold([assistant(1, 4, 'Done with this phase.'), assistant(2, 1, null)])

    expect(state).toEqual({ turn: 2, narratedStep: null })
  })

  it('ignores events that are not assistant messages', () => {
    const state = fold([{ type: 'tool/result', data: {} } as unknown as CadenceEvent])

    expect(state).toEqual({ turn: 0, narratedStep: null })
  })

  it('keeps the quiet window open for the configured number of steps', () => {
    const state = fold([assistant(1, 3, 'Phase note.')])

    expect(quietWindowOpen(state, 1, 4, 2)).toBe(true)
    expect(quietWindowOpen(state, 1, 5, 2)).toBe(true)
    expect(quietWindowOpen(state, 1, 6, 2)).toBe(false)
  })

  it('stays silent without a note, in a later turn, and on the narrated step itself', () => {
    const state = fold([assistant(1, 3, 'Phase note.')])

    expect(quietWindowOpen(cadenceProjection.init(), 1, 2, 2)).toBe(false)
    expect(quietWindowOpen(state, 2, 4, 2)).toBe(false)
    expect(quietWindowOpen(state, 1, 3, 2)).toBe(false)
  })
})
