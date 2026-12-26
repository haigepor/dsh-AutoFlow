/** Reusable event-boundary and recent-message checks for the rewind command. */
import type { MessageId } from '@deepseek-ai/dsh-llm/types'
import type { SessionEvent, SessionSeq } from '@deepseek-ai/dsh-session'

/** Inclusive event boundary before a retracted message's Turn. */
export interface RewindCut {
  readonly boundary: SessionSeq
  readonly turn: number
}

/** Newest retractable turn-opening messages exposed by the rewind command. */
export const REWIND_RECENT_LIMIT = 5

/**
 * Find recent turn-opening human messages, excluding steering input.
 * @param events - Session events in log order.
 * @param limit - Number of recent turn openers to retain.
 * @returns IDs eligible for the recency check.
 */
export function recentRetractableUserMessageIds(
  events: readonly SessionEvent[],
  limit = REWIND_RECENT_LIMIT,
): ReadonlySet<MessageId> {
  const ids: MessageId[] = []
  for (let index = 0; index < events.length; index += 1) {
    const event = events[index]
    if (event?.type !== 'turn/start') continue
    for (let next = index + 1; next < events.length; next += 1) {
      const candidate = events[next]
      if (candidate === undefined || candidate.type === 'turn/end' || candidate.type === 'turn/start') break
      if (candidate.type === 'user/message' && candidate.surfaceOp === 'append' && candidate.data.source.kind === 'user') {
        ids.push(candidate.data.id)
        break
      }
    }
  }
  return new Set(ids.slice(-limit))
}

/**
 * Find the cut before the Turn carrying one turn-opening message.
 * @param events - complete source event log.
 * @param messageId - target durable user message.
 * @returns the inclusive prefix boundary and target Turn, or undefined.
 */
export function boundaryBeforeTurn(events: readonly SessionEvent[], messageId: MessageId): RewindCut | undefined {
  const message = events.findIndex(event => event.type === 'user/message' && event.data.id === messageId)
  if (message < 0) return undefined
  const start = events.findLastIndex((event, index) => index < message && event.type === 'turn/start')
  if (start < 0) return undefined
  if (events.some((event, index) => index > start && index < message && event.type === 'turn/end')) return undefined
  const startEvent = events[start]
  if (startEvent?.type !== 'turn/start') return undefined
  const earlierHuman = events.findIndex((event, index) => index > start && index < message
    && event.type === 'user/message' && event.surfaceOp === 'append' && event.data.source.kind === 'user')
  if (earlierHuman >= 0) return undefined
  let boundary = events.findLastIndex((event, index) => index < start && event.type === 'turn/end')
  if (boundary < 0) return undefined
  for (let index = boundary + 1; index < start; index += 1) {
    const event = events[index]
    if (event === undefined) break
    if ((event.type === 'user/message' && event.surfaceOp === 'append') || event.type === 'agent/inbox/spliced') break
    boundary = index
  }
  const boundaryEvent = events[boundary]
  return boundaryEvent === undefined ? undefined : { boundary: boundaryEvent.seq, turn: startEvent.data.turn }
}
