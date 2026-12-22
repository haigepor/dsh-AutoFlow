/**
 * Track completed work since the last visible update using recorded event times.
 * @module @deepseek-ai/dsh-commentary-guidance/cadence
 */

import { createHash } from 'node:crypto'
import { reportsMilestone, routineProgressDue } from './shared.ts'
import { z } from 'zod'
import type { ProjectionDefinition } from '@deepseek-ai/dsh-session-projection'

/** Projection key carrying the cadence state. */
export const CADENCE_PROJECTION = 'commentaryCadence'

/** Section identity recorded when a quiet window suppresses routine chatter. */
export const QUIET_SECTION = 'quiet-window'

/** Section identity recorded when a long task needs a progress checkpoint. */
export const PROGRESS_SECTION = 'progress-checkpoint'

/** A single follow-up when the first request produced tools alone. */
export const RETRY_SECTION = 'progress-retry'

/** Section identity recorded when a long silent batch gets a non-mandatory phase self-check. */
export const SOFT_CHECK_SECTION = 'progress-soft-check'

/** Maximum quiet-window reminders sent per quiet phase before relying on UI grouping alone. */
export const MAX_QUIET_REMINDERS = 2

const CHECKPOINT_MS = 720_000

const cadenceSchema = z.object({
  /** Turn the recorded step belongs to. */
  turn: z.number(),
  /** Last step of that turn whose assistant message established a milestone note, or null. */
  narratedStep: z.number().nullable(),
  /** Last step of that turn whose assistant message emitted any visible prose, including mid-window notes. */
  lastProseStep: z.number().nullable(),
  narratedAt: z.number(),
  results: z.number(),
  elapsedMs: z.number(),
  requestedAtMs: z.number().nullable(),
  checkpointAtMs: z.number().nullable(),
  requestedChanges: z.number(),
  requestedFailures: z.number(),
  changes: z.number(),
  beforeFirstChange: z.number().nullable(),
  failures: z.number(),
  consecutiveFailures: z.number(),
  quietRemindersSent: z.number(),
  pendingChanges: z.array(z.string()),
  requestedStep: z.number().nullable(),
  step: z.number(),
  noteDigest: z.string(),
})

/** Folded cadence state. */
export type CadenceState = z.infer<typeof cadenceSchema>

function initial(turn: number, time: number, step: number): CadenceState {
  return {
    turn, step, narratedStep: null, lastProseStep: null, narratedAt: time, noteDigest: '',
    results: 0, elapsedMs: 0, requestedAtMs: null, checkpointAtMs: null, requestedStep: null,
    requestedChanges: 0, requestedFailures: 0, changes: 0, beforeFirstChange: null,
    failures: 0, consecutiveFailures: 0, quietRemindersSent: 0, pendingChanges: [],
  }
}

/** Track confirmed notes separately from reminder delivery. Only the digest of visible text survives a checkpoint. */
export const cadenceProjection = {
  key: CADENCE_PROJECTION,
  stateVersion: 7,
  stateSchema: cadenceSchema,
  init: () => initial(0, 0, 0),
  apply: (state, event) => {
    if (event.type === 'step/start') {
      return event.data.turn === state.turn ? { ...state, step: event.data.step }
        : initial(event.data.turn, event.time, event.data.step)
    }
    if (event.type === 'user/message') {
      const source = event.data.source
      if (source.kind !== 'commentary-guidance' || source.form !== 'snapshot') return state
      if (source.sections.some(section => section.name === QUIET_SECTION)) {
        return { ...state, quietRemindersSent: state.quietRemindersSent + 1 }
      }
      if (source.sections.some(section => section.name === PROGRESS_SECTION)) {
        return {
          ...state, requestedAtMs: state.elapsedMs, checkpointAtMs: state.elapsedMs, requestedStep: state.step,
          requestedChanges: state.changes, requestedFailures: state.failures,
        }
      }
      if (source.sections.some(section => section.name === SOFT_CHECK_SECTION)) {
        return {
          ...state, requestedAtMs: state.elapsedMs,
          requestedChanges: state.changes, requestedFailures: state.failures,
        }
      }
      if (source.sections.some(section => section.name === RETRY_SECTION)) {
        return { ...state, requestedStep: null }
      }
      return state
    }
    if (event.type === 'tool/call' && event.data.turn === state.turn) {
      const { name, callId } = event.data
      if (name !== 'edit' && name !== 'write' && name !== 'apply_patch') return state
      return { ...state, pendingChanges: [...state.pendingChanges, callId] }
    }
    if (event.type === 'tool/result' && event.data.turn === state.turn) {
      const { toolCallId } = event.data.message
      const isError = event.data.message.isError === true
      const changed = state.pendingChanges.includes(toolCallId)
      return {
        ...state,
        results: state.results + 1,
        pendingChanges: changed ? state.pendingChanges.filter(id => id !== toolCallId) : state.pendingChanges,
        changes: state.changes + Number(changed && !isError),
        beforeFirstChange: changed && !isError ? state.beforeFirstChange ?? state.results : state.beforeFirstChange,
        failures: state.failures + Number(isError),
        consecutiveFailures: isError ? state.consecutiveFailures + 1 : 0,
        elapsedMs: Math.max(state.elapsedMs, event.time - state.narratedAt),
      }
    }
    if (event.type !== 'assistant/message') return state
    const { turn, step, message } = event.data
    const textBlocks = message.content.filter(block => block.type === 'text')
    const text = textBlocks.map(block => block.text).join('').trim()
    const current = turn === state.turn ? state : initial(turn, event.time, step)
    if (!text || event.data.interrupted) return current
    const digest = createHash('sha256').update(text).digest('hex')
    const hasFinalPhase = textBlocks.some(block => block.phase === 'final_answer')
    const commentaryPhaseOnly = !hasFinalPhase && textBlocks.some(block => block.phase === 'commentary')
      && textBlocks.every(block => block.text.trim() === '' || block.phase === 'commentary')
    const tools = message.content.filter(block => block.type === 'tool-call')
    const interactiveTool = tools.some(tool => tool.name === 'ask_user_question' || tool.name === 'request_user_input')
    const routineMidTurn = !hasFinalPhase && !interactiveTool && (commentaryPhaseOnly || tools.length > 0)
    // Routine commentary inside a quiet run must not postpone the next checkpoint,
    // while lastProseStep still advances so one follow-up quiet reminder can fire.
    if (current.narratedStep !== null && current.results > 0 && current.consecutiveFailures < 2 && routineMidTurn) {
      const elapsed = event.time - current.narratedAt
      // A concrete result can arrive before the next batch threshold.
      const finding = reportsMilestone(text)
      if (digest === current.noteDigest || (!finding && current.checkpointAtMs === null && !routineProgressDue(current.results, elapsed))) {
        return { ...current, lastProseStep: step }
      }
    }
    return { ...initial(turn, event.time, step), narratedStep: step, lastProseStep: step, noteDigest: digest }
  },
} satisfies ProjectionDefinition<typeof CADENCE_PROJECTION, CadenceState>

/**
 * Ask after a substantial batch or a slow result. If two requests went unanswered,
 * wait for new evidence of a change or repeated failures before requesting more.
 * @param state - work and acknowledged progress in the active turn.
 * @param turn - upcoming turn number.
 * @param limits - minimum batch and slow operation settings.
 * @returns whether to ask for a finding on this request.
 */
export function progressDue(state: CadenceState, turn: number, limits: CadenceLimits): boolean {
  if (state.turn !== turn || state.results === 0 || state.requestedStep !== null) return false
  if (state.requestedAtMs !== null) {
    const changed = state.requestedChanges === 0 && state.changes > 0
    const blocked = state.requestedFailures < 2 && state.failures >= 2
    if ((!changed && !blocked) || state.elapsedMs - state.requestedAtMs < limits.minSeconds * 1000) return false
  }
  if (state.elapsedMs >= limits.longWaitSeconds * 1000) return true
  const firstChange = state.beforeFirstChange !== null && state.beforeFirstChange >= limits.minResults
  return (firstChange || state.elapsedMs >= limits.minSeconds * 1000) && state.results >= limits.minResults
    && state.step - (state.narratedStep ?? 0) >= limits.quietSteps
}

/**
 * Allow one follow-up after two steps without a visible response.
 * @param state - recorded request and confirmation positions.
 * @param turn - active turn.
 * @param step - next model step.
 * @returns whether the checkpoint went unanswered for two steps.
 */
export function retryDue(state: CadenceState, turn: number, step: number): boolean {
  return state.turn === turn && state.requestedStep !== null && step >= state.requestedStep + 2
}

/** Minimum work before an optional routine update and the allowance for slow operations. */
interface CadenceLimits {
  quietSteps: number
  minResults: number
  minSeconds: number
  longWaitSeconds: number
}

/**
 * Offer one optional check after a substantial batch or sparse slow work.
 * @param state - recorded work since the last visible note.
 * @param turn - upcoming turn.
 * @returns whether the model should look for a reportable result.
 */
export function softCheckDue(state: CadenceState, turn: number): boolean {
  return state.turn === turn && state.requestedAtMs === null && routineProgressDue(state.results, state.elapsedMs)
}

/**
 * An ignored optional check must not postpone a required update.
 * @param state - recorded work since the last visible note.
 * @param turn - upcoming turn.
 * @returns whether a long silent interval needs a user-visible status.
 */
export function silenceDue(state: CadenceState, turn: number): boolean {
  return state.turn === turn && state.results > 0 && state.requestedStep === null
    && state.elapsedMs - (state.checkpointAtMs ?? 0) >= CHECKPOINT_MS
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
  if (state.consecutiveFailures >= 2) return false
  return step - state.narratedStep <= limits.quietSteps
    || state.results < limits.minResults || state.elapsedMs < limits.minSeconds * 1000
}
