import { Context } from '@deepseek-ai/cordis'
import { createUnpublishedSession, MemorySessionDataService } from '@deepseek-ai/dsh-agent-loop-testkit'
import type { SessionEvent, SessionHeader, SessionId, SessionLogOffset } from '@deepseek-ai/dsh-session'
import { onTestFinished } from 'vitest'

/** Use the Host seed validator with one in-memory provider per test. */
export async function seededSession(
  id: SessionId, seed: readonly SessionEvent[], header?: SessionHeader, inheritedEventCount?: SessionLogOffset,
  ctx = new Context(),
) {
  onTestFinished(async () => { await ctx.fiber.dispose() })
  if (!ctx.get('sessionData')) await ctx.plugin(MemorySessionDataService)
  return createUnpublishedSession(ctx, { id, seed, ...(header && { header }),
    ...(inheritedEventCount === undefined ? {} : { inheritedEventCount }) })
}
