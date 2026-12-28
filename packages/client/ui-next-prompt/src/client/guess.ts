/**
 * Replay reading of the next-message guess. Two writers land in the same
 * window: the in-turn `suggest_next_prompt` call, and the auxiliary plugin
 * record an idle turn appends. Both resolve to one line here, and the turn
 * boundary is what expires it.
 */

import type { SessionEventLikeEntry, SessionEventSource } from '@deepseek-ai/dsh-api-session-controller/client'
import type { NextPrompt } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { GUESS_RECORD_NAME, SUGGESTION_CHARS, SUGGEST_TOOL_NAME } from './tool-contract.ts'

/** Shape a logged tool-call argument string or a record payload is read as. */
interface GuessPayload {
  readonly message?: unknown
}

// Both writers can supply a fluent but premature second instruction. Reject the
// whole draft rather than trimming off a trailing constraint like "don't push".
function combinesStages(line: string): boolean {
  const clauses = line.split(/[,，;；。!！]|然后|接着|再(?=跑|用|执行|验证|提交|修|改)|并(?:且)?(?=运行|执行|验证|修复|提交)|\b(?:and|then)\b/iu)
  const stages = new Set<string>()
  for (const clause of clauses) {
    const action = clause.trim().replace(/^(?:请|现在|先|再|只|please\s+)+/iu, '')
    if (/^(?:不|别|勿|无需|禁止|暂不|保持|保留|do not\b|don't\b|without\b|no\b)/iu.test(action)) continue
    if (/^(?:分析|给出方案|排查|analyze\b|investigate\b)/iu.test(action)) stages.add('analysis')
    if (/^(?:(?:按|根据)[^，。]{0,18}?)?(?:修改|改动|改成|改一下|改\s|修复|修正|实施|实现|编辑|更新代码|fix\b|edit\b|implement\b|patch\b)/iu.test(action)) stages.add('edit')
    if (/^(?:(?:重新|仅)?(?:跑|运行|执行)(?:一下)?[^，。]*(?:测|验证|验收|检查|test|check|build|vitest|pytest)|复验|验证|验收|verify\b|retest\b|run\b.*\b(?:tests?|check|build|vitest|pytest)\b)/iu.test(action)) stages.add('verify')
    if (/^(?:提交|推送|发布|部署|合并到|(?:git\s+)?(?:commit|push|deploy|publish|merge)\b)/iu.test(action)) stages.add('publish')
  }
  return stages.size > 1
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
  if (line === undefined || combinesStages(line)) return undefined
  const capped = Array.from(line).slice(0, SUGGESTION_CHARS).join('')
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
  return guessFromPayload(data)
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

/**
 * Follow the two guess writers and the boundary that expires a guess. Reading
 * window.entries flattens the history, so ordinary stream deltas never touch it.
 * @param source - one binding's ordered event window.
 * @param publish - composer registry writer for this Session.
 * @returns release for this binding's subscription.
 */
export function followGuess(source: SessionEventSource, publish: (guess: NextPrompt | undefined) => void): () => void {
  let active = true
  const sync = (initial = false) => {
    if (!active) return
    const window = source.getSnapshot()
    const change = window.change
    if (!initial) {
      if (change.kind === 'settle-assistant') return
      if (change.kind === 'append') {
        const relevant = change.entries.findLast(entry => entry.type === 'event' && (
          entry.event.type === 'turn/start'
          || (entry.event.type === 'tool/call' && entry.event.data.name === SUGGEST_TOOL_NAME)
          || recordOf(entry.event)?.type === GUESS_RECORD_NAME
        ))
        if (!relevant) return
        if (relevant.event.type === 'turn/start') {
          publish(undefined)
          return
        }
      }
    }
    publish(guessFromEntries(window.entries))
  }
  const off = source.subscribe(sync)
  sync(true)
  return () => {
    active = false
    off()
  }
}
