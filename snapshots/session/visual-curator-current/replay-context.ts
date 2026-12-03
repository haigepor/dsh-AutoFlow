/** Remove the workspace path from a scenario that only verifies plugin registration. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-system-prompt'

export const name = 'visual-curator-replay-context'
export const inject = ['systemPrompt', 'workingDirectory']

/** @param ctx Profile composing the replay prompt. */
export function apply(ctx: Context): void {
  ctx.on('system-prompt/assemble', async (_assembly, _context, next) => {
    const presentation = await next()
    return { ...presentation, contexts: presentation.contexts.filter(context => context.name !== 'working-directory:current') }
  }, { prepend: true })
}
