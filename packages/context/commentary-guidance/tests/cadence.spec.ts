/** The cadence fold and the quiet window it opens. */

import { describe, expect, it } from 'vitest'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { cadenceProjection, progressDue, quietWindowOpen, type CadenceState } from '../src/cadence.ts'

type CadenceEvent = Parameters<typeof cadenceProjection.apply>[1]

/** One committed assistant message with the prose the model wrote. */
function assistant(turn: number, step: number, text: string | null, time = 0): CadenceEvent {
  return {
    type: 'assistant/message',
    time,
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

const limits = { quietSteps: 4, minResults: 8, minSeconds: 90, longWaitSeconds: 180 }

function results(count: number, time: number): CadenceEvent[] {
  return Array.from({ length: count }, () => ({ type: 'tool/result', time, data: { turn: 1 } } as CadenceEvent))
}

describe('commentary cadence', () => {
  it('records the last narrated step and ignores a tool-only step', () => {
    const state = fold([assistant(1, 1, 'Looking at the entry point.'), assistant(1, 2, null)])

    expect(state).toMatchObject({ turn: 1, narratedStep: 1 })
  })

  it('keeps a narrated step when a later step writes nothing', () => {
    const state = fold([assistant(1, 2, 'Halfway there.'), assistant(1, 3, '  ')])

    expect(state).toMatchObject({ turn: 1, narratedStep: 2 })
  })

  it('resets at a new turn', () => {
    const state = fold([assistant(1, 4, 'Done with this phase.'), assistant(2, 1, null)])

    expect(state).toMatchObject({ turn: 2, narratedStep: null })
  })

  it('ignores results outside the tracked turn', () => {
    const state = fold([{ type: 'tool/result', data: {} } as unknown as CadenceEvent])

    expect(state).toMatchObject({ turn: 0, narratedStep: null })
  })

  it('keeps the quiet window open for the configured number of steps', () => {
    const state = fold([assistant(1, 3, 'Phase note.'), ...results(8, 90_000)])
    const custom = { ...limits, quietSteps: 2 }

    expect(quietWindowOpen(state, 1, 4, custom)).toBe(true)
    expect(quietWindowOpen(state, 1, 5, custom)).toBe(true)
    expect(quietWindowOpen(state, 1, 6, custom)).toBe(false)
  })

  it('batches fast commands and sparse results, releasing a slow result after three minutes', () => {
    const note = assistant(1, 1, 'Starting.', 500)
    const quiet = (count: number, ms: number) =>
      quietWindowOpen(fold([note, ...results(count, ms + 500)]), 1, 10, limits)

    expect(quiet(12, 89_999)).toBe(true)
    expect(quiet(7, 90_000)).toBe(true)
    expect(quiet(8, 90_000)).toBe(false)
    expect(quiet(1, 179_999)).toBe(true)
    expect(quietWindowOpen(fold([note, ...results(1, 180_500)]), 1, 2, limits)).toBe(false)
  })

  it('resumes the same result count from a checkpoint and restarts after new prose', () => {
    const prefix = [assistant(1, 1, 'Starting.'), ...results(7, 60_000)]
    const suffix = [assistant(1, 7, null), ...results(1, 90_000)]
    const restored = cadenceProjection.stateSchema.parse(JSON.parse(JSON.stringify(fold(prefix))))
    const state = fold(suffix, restored)
    expect(state).toEqual(fold([...prefix, ...suffix]))
    expect(quietWindowOpen(state, 1, 8, limits)).toBe(false)
    expect(fold([assistant(1, 8, 'Found a blocker.', 95_000)], state))
      .toMatchObject({ results: 0, elapsedMs: 0, narratedAt: 95_000 })
    expect(cadenceProjection.stateSchema.safeParse({ turn: 1, narratedStep: 1 }).success).toBe(false)
  })

  it('requests a checkpoint once per long interval, even when the model skips its opening', () => {
    const start = { type: 'step/start', data: { turn: 1, step: 1 }, time: 0 } as CadenceEvent
    const request: CadenceEvent = {
      type: 'user/message', time: 180_000, seq: 3 as CadenceEvent['seq'], surfaceOp: 'append',
      data: createUserMessage({
        content: [{ type: 'text', text: 'Update' }],
        source: { kind: 'commentary-guidance', form: 'snapshot', sections: [{ name: 'progress-checkpoint', text: 'Update' }] },
      }),
    }
    const due = fold([start, ...results(1, 180_000)])
    expect(progressDue(due, 1, 180)).toBe(true)
    expect(progressDue(due, 2, 180)).toBe(false)
    const requested = fold([request], due)
    const resumed = cadenceProjection.stateSchema.parse(JSON.parse(JSON.stringify(requested)))
    expect(progressDue(fold(results(3, 359_999), resumed), 1, 180)).toBe(false)
    expect(progressDue(fold(results(1, 360_000), resumed), 1, 180)).toBe(true)
    const fresh = fold([assistant(1, 4, 'One step left.', 350_000), ...results(1, 360_000)], resumed)
    expect(progressDue(fresh, 1, 180)).toBe(false)
  })

  it('stays silent without a note, in a later turn, and on the narrated step itself', () => {
    const state = fold([assistant(1, 3, 'Phase note.')])

    expect(quietWindowOpen(cadenceProjection.init(), 1, 2, limits)).toBe(false)
    expect(quietWindowOpen(state, 2, 4, limits)).toBe(false)
    expect(quietWindowOpen(state, 1, 3, limits)).toBe(false)
  })
})
