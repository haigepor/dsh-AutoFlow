/**
 * Replay reading of the next-message guess. Two writers land in the same
 * window: the in-turn `suggest_next_prompt` call, and the auxiliary plugin
 * record an idle turn appends. Both resolve to one line here, and the turn
 * boundary is what expires it.
 */

import type { SessionEventLikeEntry } from '@deepseek-ai/dsh-api-session-controller/client'
import type { NextPrompt } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { GUESS_RECORD_NAME, SUGGESTION_CHARS, SUGGEST_TOOL_NAME } from './tool-contract.ts'

/** Shape a logged tool-call argument string or a record payload is read as. */
interface GuessPayload {
  readonly message?: unknown
}

/**
 * The envelope fields one committed event needs to read as a plugin record.
 * The browser bundle cannot call the Host's `pluginRecordOf` (a cross-plugin
 * value import the client purity gate rejects), so this reads the same fields.
 */
interface CommittedRecordLike {
  readonly type: string
  readonly ignorable?: true
  readonly data: unknown
}

/**
 * Read one committed event as an ignorable record.
 * @param event - a committed event from the session window.
 * @returns the record name and its stored data, or undefined for a required event.
 */
function recordOf(event: CommittedRecordLike): { readonly type: string; readonly data: unknown } | undefined {
  return event.ignorable === true ? { type: event.type, data: event.data } : undefined
}

/**
 * Read one writer's payload as a guess line.
 * @param payload - the tool argument JSON, or the record's stored data.
 * @returns the first non-empty line, at most {@link SUGGESTION_CHARS} characters, or undefined.
 */
export function guessFromPayload(payload: GuessPayload | undefined): string | undefined {
  if (payload === undefined || typeof payload.message !== 'string') return undefined
  const line = payload.message.split('\n').map(part => part.trim()).find(part => part !== '')
  if (line === undefined) return undefined
  const capped = [...line].slice(0, SUGGESTION_CHARS).join('')
  return capped === '' ? undefined : capped
}

/**
 * Read the message out of one logged tool-call argument string.
 * @param raw - the `tool/call` argument JSON.
 * @returns the guess line, or undefined when the arguments are unusable.
 */
export function guessFromArguments(raw: string): string | undefined {
  let parsed: GuessPayload
  try {
    parsed = JSON.parse(raw) as GuessPayload
  } catch {
    return undefined
  }
  return guessFromPayload(parsed)
}

/**
 * Read one committed plugin record as a guess line.
 * @param data - the record's stored data, of whatever shape an earlier build wrote.
 * @returns the guess line, or undefined when the record carries nothing usable.
 */
export function guessFromRecord(data: unknown): string | undefined {
  if (typeof data !== 'object' || data === null) return undefined
  return guessFromPayload(data as GuessPayload)
}

/**
 * Read the guess the window's newest turn still owns.
 * @param entries - the committed session window, oldest first.
 * @returns the guess with its turn, or undefined when the newest turn began
 * after any guess, neither writer said anything usable, or a trimmed window
 * carries no boundary (the turn is then unknown and reported as `-1`).
 */
export function guessFromEntries(entries: readonly SessionEventLikeEntry[]): NextPrompt | undefined {
  let pending: string | undefined
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index]
    if (entry === undefined || entry.type !== 'event') continue
    const event = entry.event
    // Reaching the turn boundary settles it: a guess seen before it belongs to
    // this turn, and reaching it first means the newest turn has no guess yet.
    if (event.type === 'turn/start') {
      return pending === undefined ? undefined : { message: pending, turn: event.data.turn }
    }
    if (pending !== undefined) continue
    if (event.type === 'tool/call') {
      if (event.data.name === SUGGEST_TOOL_NAME) pending = guessFromArguments(event.data.arguments)
      continue
    }
    const record = recordOf(event)
    if (record?.type === GUESS_RECORD_NAME) pending = guessFromRecord(record.data)
  }
  return pending === undefined ? undefined : { message: pending, turn: -1 }
}
