/**
 * Publishes each opened Session's next-message guess into the composer's
 * registry, read straight off the session window the model wrote.
 *
 * The guess is never stored twice: the `suggest_next_prompt` call is the log
 * of record, and this producer only republishes what the window already says,
 * so a reload, a rewind, or a session switch lands on the same answer.
 */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { guessFromEntries } from './guess.ts'

export const name = 'ui-next-prompt'
export const inject = ['conversation', 'sessions']

/**
 * Follow every opened Session's window and publish its guess.
 * @param ctx - plugin context carrying the conversation and session services.
 */
export function apply(ctx: Context): void {
  const stops = new Map<SessionId, () => void>()

  const publish = (sessionId: SessionId): void => {
    const binding = ctx.sessions.binding(sessionId)
    if (binding === undefined) return
    ctx.conversation.nextPrompt.set(sessionId, guessFromEntries(binding.eventSource.getSnapshot().entries))
  }

  const sync = (): void => {
    for (const sessionId of ctx.sessions.list.getSnapshot().ids) {
      const stop = stops.get(sessionId)
      if (stop !== undefined) {
        publish(sessionId)
        continue
      }
      const binding = ctx.sessions.binding(sessionId)
      if (binding === undefined) continue
      // The window is the whole source: any change may carry a new call or a
      // turn that expires the old one, and the registry ignores a repeat.
      stops.set(sessionId, binding.eventSource.subscribe(() => { publish(sessionId) }))
      publish(sessionId)
    }
  }

  ctx.effect(() => {
    const off = ctx.sessions.list.subscribe(sync)
    sync()
    return () => {
      off()
      for (const stop of stops.values()) stop()
      stops.clear()
    }
  }, 'ui-next-prompt: opened sessions')
}
