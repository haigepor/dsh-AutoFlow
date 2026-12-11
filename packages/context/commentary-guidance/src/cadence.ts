/**
 * Which step of the current turn last carried written prose.
 *
 * The guidance paragraph alone cannot hold a model to one note per phase: every
 * step is its own request, and a narrated step leaves the next request free to
 * narrate again. This projection answers the one question the quiet window
 * needs — when did the model last write something — from the Session log, so a
 * resumed turn reaches the same decision as a live one.
 *
 * @module @deepseek-ai/dsh-commentary-guidance/cadence
 */

import { z } from 'zod'
import type { ProjectionDefinition } from '@deepseek-ai/dsh-session-projection'

/** Projection key carrying the cadence state. */
export const CADENCE_PROJECTION = 'commentaryCadence'

const cadenceSchema = z.object({
  /** Turn the recorded step belongs to. */
  turn: z.number(),
  /** Last step of that turn whose assistant message contained prose, or null. */
  narratedStep: z.number().nullable(),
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
  stateVersion: 1,
  stateSchema: cadenceSchema,
  init: () => ({ turn: 0, narratedStep: null }),
  apply: (state, event) => {
    if (event.type !== 'assistant/message') return state
    const { turn, step, message } = event.data
    const narrated = hasProse(message) ? step : null
    if (turn !== state.turn) return { turn, narratedStep: narrated }
    return narrated === null ? state : { ...state, narratedStep: narrated }
  },
} satisfies ProjectionDefinition<typeof CADENCE_PROJECTION, CadenceState>

/**
 * Whether the step about to run still sits inside the window that follows a
 * written note.
 *
 * The window is `(narratedStep, narratedStep + quietSteps]`: the step after a
 * note runs silent, and speech resumes once the window closes, which is the
 * point where several results can be summarized together.
 * @param state - folded cadence state for the Session.
 * @param turn - turn the coming step belongs to.
 * @param step - ordinal of the coming step.
 * @param quietSteps - how many steps after a note stay silent.
 * @returns true when this step must ask for no new prose.
 */
export function quietWindowOpen(state: CadenceState, turn: number, step: number, quietSteps: number): boolean {
  if (state.narratedStep === null || state.turn !== turn) return false
  const gap = step - state.narratedStep
  return gap > 0 && gap <= quietSteps
}
