/**
 * Track completed work since the last visible update using recorded event times.
 * @module @deepseek-ai/dsh-commentary-guidance/cadence
 */

import { z } from 'zod'
import type { ProjectionDefinition } from '@deepseek-ai/dsh-session-projection'

/** Projection key carrying the cadence state. */
export const CADENCE_PROJECTION = 'commentaryCadence'

/** Section identity recorded when a long task needs a progress checkpoint. */
export const PROGRESS_SECTION = 'progress-checkpoint'

const cadenceSchema = z.object({
  /** Turn the recorded step belongs to. */
  turn: z.number(),
  /** Last step of that turn whose assistant message contained prose, or null. */
  narratedStep: z.number().nullable(),
  narratedAt: z.number(),
  results: z.number(),
  elapsedMs: z.number(),
  requestedAtMs: z.number(),
})

/** Folded cadence state. */
export type CadenceState = z.infer<typeof cadenceSchema>

/**
 * Whether one assistant message carries prose the user can read, as opposed to
 * tool calls alone.
 * @param message - committed assistant message.
 * @returns true when at least one text block has non-blank content.
 */
function hasProse(message: { content: readonly { type: string; text?: string }[] }): boolean {
  return message.content.some(block => block.type === 'text' && (block.text ?? '').trim().length > 0)
}

/**
 * Fold the turn's narrated steps. A step that only called tools keeps the last
 * narrated step, so the quiet window counts from the last note rather than from
 * the previous request.
 */
export const cadenceProjection = {
  key: CADENCE_PROJECTION,
  stateVersion: 2,
  stateSchema: cadenceSchema,
  init: () => ({ turn: 0, narratedStep: null, narratedAt: 0, results: 0, elapsedMs: 0, requestedAtMs: 0 }),
  apply: (state, event) => {
    if (event.type === 'step/start' && event.data.turn !== state.turn) {
      return { turn: event.data.turn, narratedStep: null, narratedAt: event.time, results: 0, elapsedMs: 0, requestedAtMs: 0 }
    }
    if (event.type === 'user/message') {
      const source = event.data.source
      if (source.kind === 'commentary-guidance' && source.form === 'snapshot'
        && source.sections.some(section => section.name === PROGRESS_SECTION)) {
        return { ...state, requestedAtMs: state.elapsedMs }
      }
      return state
    }
    if (event.type === 'tool/result' && event.data.turn === state.turn) {
      return {
        ...state,
        results: state.results + 1,
        elapsedMs: Math.max(state.elapsedMs, event.time - state.narratedAt),
      }
    }
    if (event.type !== 'assistant/message') return state
    const { turn, step, message } = event.data
    if (hasProse(message)) return { turn, narratedStep: step, narratedAt: event.time, results: 0, elapsedMs: 0, requestedAtMs: 0 }
    return turn === state.turn ? state : { turn, narratedStep: null, narratedAt: 0, results: 0, elapsedMs: 0, requestedAtMs: 0 }
  },
} satisfies ProjectionDefinition<typeof CADENCE_PROJECTION, CadenceState>

/**
 * Only ask again after another full interval of recorded work, even if the
 * model ignored the previous request. A fresh note starts a new interval.
 * @param state - progress and reminder positions from recorded events.
 * @param turn - upcoming turn number.
 * @param seconds - maximum interval of silent tool work.
 * @returns whether the next request should ask for a progress sentence.
 */
export function progressDue(state: CadenceState, turn: number, seconds: number): boolean {
  return state.turn === turn && state.results > 0 && state.elapsedMs - state.requestedAtMs >= seconds * 1000
}

/** Minimum work before an optional routine update and the allowance for slow operations. */
interface CadenceLimits {
  quietSteps: number
  minResults: number
  minSeconds: number
  longWaitSeconds: number
}

/**
 * Decide whether to request tool-only output during routine work.
 * @param state - folded history through the preceding step.
 * @param turn - turn about to run.
 * @param step - upcoming step ordinal.
 * @param limits - deployment settings for batching and slow operations.
 * @returns whether to attach a reminder, without constraining questions or final replies.
 */
export function quietWindowOpen(state: CadenceState, turn: number, step: number, limits: CadenceLimits): boolean {
  if (state.narratedStep === null || state.turn !== turn || step <= state.narratedStep) return false
  if (state.elapsedMs >= limits.longWaitSeconds * 1000) return false
  return step - state.narratedStep <= limits.quietSteps
    || state.results < limits.minResults || state.elapsedMs < limits.minSeconds * 1000
}
