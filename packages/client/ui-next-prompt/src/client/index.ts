/**
 * Publishes each opened Session's next-message guess into the composer's
 * registry, read straight off the session window the model wrote.
 *
 * The guess is never stored twice: the `suggest_next_prompt` call is the log
 * of record, and this producer only republishes what the window already says,
 * so a reload, a rewind, or a session switch lands on the same answer.
 */

import type { Context } from '@deepseek-ai/cordis'
import type { SessionEventSource } from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { followGuess } from './guess.ts'

export const name = 'ui-next-prompt'
export const inject = ['conversation', 'sessions']

/**
 * Follow every opened Session's window and publish its guess.
 * @param ctx - plugin context carrying the conversation and session services.
 */
export function apply(ctx: Context): void {
  const subscriptions = new Map<SessionId, { source: SessionEventSource; stop: () => void }>()

  const sync = (): void => {
    const ids = new Set(ctx.sessions.list.getSnapshot().ids)
    for (const [id, subscription] of subscriptions) {
      if (ids.has(id) && ctx.sessions.binding(id)?.eventSource === subscription.source) continue
      subscription.stop()
      subscriptions.delete(id)
      if (!ids.has(id)) ctx.conversation.nextPrompt.forget(id)
    }
    for (const id of ids) {
      if (subscriptions.has(id)) continue
      const source = ctx.sessions.binding(id)?.eventSource
      if (!source) continue
      const stop = followGuess(source, guess => ctx.conversation.nextPrompt.set(id, guess))
      subscriptions.set(id, { source, stop })
    }
  }

  ctx.effect(() => {
    const off = ctx.sessions.list.subscribe(sync)
    sync()
    return () => {
      off()
      for (const { stop } of subscriptions.values()) stop()
      subscriptions.clear()
    }
  }, 'ui-next-prompt: opened sessions')
}
