/** Browser entry: the movable recall action for sent user messages. */
import type { Context } from '@deepseek-ai/cordis'
import { mountRewind } from './mount.ts'

export { inject } from './mount.ts'
export type {} from './locales.ts'
export type {} from './mount.ts'

/**
 * Mount the sent-message recall action for this plugin lifetime.
 * @param ctx - Client root context.
 */
export async function apply(ctx: Context): Promise<void> {
  await mountRewind(ctx)
}
