/** The cadence fold and the quiet window it opens. */

import { describe, expect, it } from 'vitest'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { cadenceProjection, progressDue, quietWindowOpen, retryDue, silenceDue, softCheckDue, type CadenceState } from '../src/cadence.ts'

type CadenceEvent = Parameters<typeof cadenceProjection.apply>[1]

/** One committed assistant message with the prose the model wrote. */
function assistant(
  turn: number,
  step: number,
  text: string | null,
  time = 0,
  withTool = false,
  phase?: 'commentary' | 'final_answer',
): CadenceEvent {
  return {
    type: 'assistant/message',
    time,
    data: {
      turn,
      step,
      message: {
        content: [
          ...text === null ? [] : [{ type: 'text', text, ...phase === undefined ? {} : { phase } }],
          ...withTool ? [{ type: 'tool-call', name: 'read' }] : [],
        ],
      },
    },
  } as unknown as CadenceEvent
}

/** Fold a sequence of events from the initial state. */
function fold(events: readonly CadenceEvent[], from: CadenceState = cadenceProjection.init()): CadenceState {
  return events.reduce<CadenceState>((state, event) => cadenceProjection.apply(state, event), from)
}

const limits = { quietSteps: 4, minResults: 8, minSeconds: 90, longWaitSeconds: 180 }

function results(count: number, time: number): CadenceEvent[] {
  return Array.from({ length: count }, () => ({ type: 'tool/result', time, data: { turn: 1, message: { isError: false, toolCallId: 'call' } } } as CadenceEvent))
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

  it('retries a missed checkpoint once and waits for changed evidence even across recovery', () => {
    const start = { type: 'step/start', data: { turn: 1, step: 1 }, time: 0 } as CadenceEvent
    const request: CadenceEvent = {
      type: 'user/message', time: 180_000, seq: 3 as CadenceEvent['seq'], surfaceOp: 'append',
      data: createUserMessage({
        content: [{ type: 'text', text: 'Update' }],
        source: { kind: 'commentary-guidance', form: 'snapshot', sections: [{ name: 'progress-checkpoint', text: 'Update' }] },
      }),
    }
    const due = fold([start, ...results(1, 180_000)])
    expect(progressDue(due, 1, limits)).toBe(true)
    expect(progressDue(due, 2, limits)).toBe(false)
    const requested = fold([request], due)
    const resumed = cadenceProjection.stateSchema.parse(JSON.parse(JSON.stringify(requested)))
    expect(progressDue(fold(results(3, 359_999), resumed), 1, limits)).toBe(false)
    expect(retryDue(resumed, 1, 2)).toBe(false)
    expect(retryDue(resumed, 1, 3)).toBe(true)
    expect(retryDue(resumed, 2, 3)).toBe(false)
    const retry: CadenceEvent = {
      ...request, data: createUserMessage({
        content: [{ type: 'text', text: 'Retry' }],
        source: { kind: 'commentary-guidance', form: 'snapshot', sections: [{ name: 'progress-retry', text: 'Retry' }] },
      }),
    }
    const ignored = fold([retry, ...results(15, 360_000)], resumed)
    expect(progressDue(ignored, 1, limits)).toBe(false)
    expect(retryDue(ignored, 1, 10)).toBe(false)
    const edit = { type: 'tool/call', data: { turn: 1, name: 'apply_patch', callId: 'call' } } as CadenceEvent
    const started = fold([edit], ignored)
    expect(progressDue(started, 1, limits)).toBe(false)
    expect(progressDue(fold(results(1, 361_000), started), 1, limits)).toBe(true)
    const fresh = fold([assistant(1, 4, 'One step left.', 350_000), ...results(1, 360_000)], resumed)
    expect(progressDue(fresh, 1, limits)).toBe(false)
    expect(retryDue(fresh, 1, 10)).toBe(false)
  })

  it('treats the first successful change after a substantial batch as a new phase', () => {
    const step = { type: 'step/start', data: { turn: 1, step: 6 }, time: 40_000 } as CadenceEvent
    const edit = { type: 'tool/call', data: { turn: 1, name: 'write', callId: 'call' } } as CadenceEvent
    const failed = { type: 'tool/result', time: 42_000, data: {
      turn: 1, message: { isError: true, toolCallId: 'call' },
    } } as CadenceEvent
    const batch = fold([assistant(1, 1, 'Starting'), ...results(8, 40_000), step, edit])
    expect(progressDue(batch, 1, limits)).toBe(false)
    expect(progressDue(fold([failed], batch), 1, limits)).toBe(false)
    expect(progressDue(fold(results(1, 42_000), batch), 1, limits)).toBe(true)
  })

  it('only confirms a new visible note, keeping routine and duplicate notes out of the clock', () => {
    const quietLimits = { quietSteps: 8, minResults: 15, minSeconds: 180, longWaitSeconds: 300 }
    const step = { type: 'step/start', data: { turn: 1, step: 10 }, time: 170_000 } as CadenceEvent
    const state = fold([assistant(1, 1, 'Opening'), ...results(14, 150_000), step, assistant(1, 10, 'Routine', 170_000, true)])
    expect(state.narratedStep).toBe(1)
    expect(progressDue(state, 1, quietLimits)).toBe(false)
    const batch = fold(results(1, 180_000), state)
    expect(progressDue(batch, 1, quietLimits)).toBe(true)
    expect(fold([assistant(1, 11, 'Opening', 181_000, true)], batch)).toEqual({ ...batch, lastProseStep: 11 })
    expect(fold([assistant(1, 11, 'Verified', 181_000, true)], batch)).toMatchObject({ narratedStep: 11, lastProseStep: 11, results: 0 })
  })

  it('checks an eight-minute batch or ten minutes of sparse work and escalates after twelve minutes', () => {
    const start = { type: 'step/start', data: { turn: 1, step: 1 }, time: 0 } as CadenceEvent
    const work = (count: number, ms: number) => fold([start, ...results(count, ms)])
    expect(softCheckDue(work(30, 479_999), 1)).toBe(false)
    expect(softCheckDue(work(13, 480_000), 1)).toBe(false)
    expect(softCheckDue(work(14, 480_000), 1)).toBe(true)
    expect(softCheckDue(work(1, 599_999), 1)).toBe(false)
    const slow = work(1, 600_000)
    expect(softCheckDue(slow, 1)).toBe(true)
    const softNotice: CadenceEvent = {
      type: 'user/message', time: 600_000, seq: 9 as CadenceEvent['seq'], surfaceOp: 'append',
      data: createUserMessage({
        content: [{ type: 'text', text: 'Soft check' }],
        source: { kind: 'commentary-guidance', form: 'snapshot', sections: [{ name: 'progress-soft-check', text: 'Soft check' }] },
      }),
    }
    const afterCheck = fold([softNotice], slow)
    expect(softCheckDue(afterCheck, 1)).toBe(false)
    expect(retryDue(afterCheck, 1, 10)).toBe(false)
    expect(silenceDue(fold(results(1, 719_999), afterCheck), 1)).toBe(false)
    const overdue = fold(results(1, 720_000), afterCheck)
    expect(silenceDue(overdue, 1)).toBe(true)
    expect(silenceDue(overdue, 2)).toBe(false)
    expect(silenceDue(fold([assistant(1, 4, 'Still waiting.', 725_000, true)], overdue), 1)).toBe(false)
  })

  it('keeps experimental adjustments on the same clock until a decision or verified result', () => {
    const events = [
      assistant(1, 1, '开始采集。'), ...results(12, 320_000),
      assistant(1, 8, '首帧仍慢，原因是布局回调。现在改用另一种布局再测。', 350_000, true),
    ]
    const state = fold(events)
    expect(state).toMatchObject({ narratedStep: 1, results: 12 })
    const more = [...results(2, 490_000), assistant(1, 10, '本轮数据不支持优化，决定回退改动。', 500_000, true)]
    expect(fold(more, cadenceProjection.stateSchema.parse(state))).toEqual(fold([...events, ...more]))
    expect(fold(more, state).narratedStep).toBe(10)
  })

  it('starts a fresh interval after an early verified outcome', () => {
    const state = fold([assistant(1, 1, 'Starting'), ...results(7, 130_000), assistant(1, 8, '全量 522 项测试已通过。', 140_000, true)])
    expect(state).toMatchObject({ narratedStep: 8, results: 0, narratedAt: 140_000 })
  })

  it('tracks prose steps, quiet reminder budgets, consecutive failures, and explicit phases', () => {
    const quietReminder: CadenceEvent = {
      type: 'user/message', time: 1_000, seq: 2 as CadenceEvent['seq'], surfaceOp: 'append',
      data: createUserMessage({
        content: [{ type: 'text', text: 'Quiet' }],
        source: { kind: 'commentary-guidance', form: 'snapshot', sections: [{ name: 'quiet-window', text: 'Quiet' }] },
      }),
    }
    const otherSnapshot: CadenceEvent = {
      type: 'user/message', time: 1_500, seq: 3 as CadenceEvent['seq'], surfaceOp: 'append',
      data: createUserMessage({
        content: [{ type: 'text', text: 'Other' }],
        source: { kind: 'commentary-guidance', form: 'snapshot', sections: [{ name: 'other', text: 'Other' }] },
      }),
    }
    const plainUser: CadenceEvent = {
      type: 'user/message', time: 1_600, seq: 4 as CadenceEvent['seq'], surfaceOp: 'append',
      data: createUserMessage({
        content: [{ type: 'text', text: 'hello' }],
        source: { kind: 'user' },
      }),
    }
    const readCall = { type: 'tool/call', data: { turn: 1, name: 'read', callId: 'read-1' } } as CadenceEvent
    const fail = (time: number): CadenceEvent => ({
      type: 'tool/result', time, data: { turn: 1, message: { isError: true, toolCallId: 'c' } },
    } as CadenceEvent)

    // Non-edit tool calls and non-guidance user messages leave cadence state unchanged.
    const stepStart = { type: 'step/start', data: { turn: 1, step: 5 }, time: 0 } as CadenceEvent
    const noNarrationDue = fold([stepStart, plainUser, readCall, ...results(8, 90_000)])
    expect(progressDue(noNarrationDue, 1, limits)).toBe(true)

    // Long routine commentary inside a quiet window advances lastProseStep without resetting narratedStep.
    const longNote = 'x'.repeat(200)
    const afterLong = fold([
      assistant(1, 1, 'Opening', 0, true),
      quietReminder,
      otherSnapshot,
      plainUser,
      readCall,
      ...results(2, 10_000),
      assistant(1, 2, longNote, 12_000, true),
    ])
    expect(afterLong).toMatchObject({ narratedStep: 1, lastProseStep: 2, quietRemindersSent: 1 })
    expect(quietWindowOpen(afterLong, 1, 3, limits)).toBe(true)

    // Explicit commentary phase without a tool call still stays inside the quiet window.
    const afterPhaseCommentary = fold([assistant(1, 3, 'Brief update', 15_000, false, 'commentary')], afterLong)
    expect(afterPhaseCommentary).toMatchObject({ narratedStep: 1, lastProseStep: 3 })

    // A single failure keeps the quiet window open; two consecutive failures break it.
    const oneFail = fold([fail(20_000)], afterPhaseCommentary)
    expect(oneFail.consecutiveFailures).toBe(1)
    expect(quietWindowOpen(oneFail, 1, 4, limits)).toBe(true)
    const twoFails = fold([fail(25_000)], oneFail)
    expect(twoFails.consecutiveFailures).toBe(2)
    expect(quietWindowOpen(twoFails, 1, 4, limits)).toBe(false)

    // Explicit final_answer resets the cadence state even during a quiet window.
    const afterFinal = fold([assistant(1, 4, 'Done.', 21_000, false, 'final_answer')], oneFail)
    expect(afterFinal).toMatchObject({ narratedStep: 4, lastProseStep: 4, results: 0, quietRemindersSent: 0 })
  })

  it('stays silent without a note, in a later turn, and on the narrated step itself', () => {
    const state = fold([assistant(1, 3, 'Phase note.')])

    expect(quietWindowOpen(cadenceProjection.init(), 1, 2, limits)).toBe(false)
    expect(quietWindowOpen(state, 2, 4, limits)).toBe(false)
    expect(quietWindowOpen(state, 1, 3, limits)).toBe(false)
  })
})
