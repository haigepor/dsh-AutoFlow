/**
 * Turn-commentary guidance for every Agent in the deployment.
 *
 * The paragraph rides a runtime context rather than a system-prompt section: an
 * effective `complete: true` persona — the red-team preset registers one —
 * replaces the whole section list, while runtime contexts survive it. Every
 * preset, and every child Agent under them, therefore keeps the guidance.
 *
 * @module @deepseek-ai/dsh-commentary-guidance
 */

import type { Context, Volatile } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-system-prompt'

/** Stable Loader identity. */
export const name = 'commentary-guidance'

/** Prompt registry shared by every composition that mounts this plugin. */
export const inject = ['systemPrompt']

/** Runtime-context name the guidance registers under. */
const CONTEXT_NAME = 'commentary-guidance'

/**
 * The compact rule: when a short visible reply is expected, how often to
 * interleave one during multi-step work, and that a final answer still carries
 * the conclusion and its evidence.
 */
const TURN_COMMENTARY = '收到用户的新消息、提问或追问时，在发起第一次工具调用之前先输出简短可见文字回应（已知的先答，需要查或做的用一句 commentary 说清接下来要做什么），再调用工具；多步执行期间只在关键步骤之间穿插简短 commentary（交代阶段结果或下一步），不必每次工具调用都写，最终回复仍收束为结论与必要依据；不阻塞当前工作的消息，答完继续推进，不要直接停下。'

/**
 * The detailed elaboration: what a preamble covers, how long it runs, how it
 * carries earlier context forward, its tone, the trivial-read exception, and the
 * progress-update cadence for long work.
 */
const RESPONSIVENESS = [
  '# Responsiveness',
  '',
  '## Preamble messages',
  '',
  'Before making tool calls, send a brief preamble to the user explaining what you\'re about to do. When sending preamble messages, follow these principles and examples:',
  '',
  '- **Logically group related actions**: if you\'re about to run several related commands, describe them together in one preamble rather than sending a separate note for each one.',
  '- **Keep it concise**: be no more than 1-2 sentences, focused on immediate, tangible next steps. (8–12 words for quick updates).',
  '- **Build on prior context**: if this is not your first tool call, use the preamble message to connect the dots with what\'s been done so far and create a sense of momentum and clarity for the user to understand your next actions.',
  '- **Keep your tone light, friendly and curious**: add small touches of personality in preambles feel collaborative and engaging.',
  '- **Exception**: Avoid adding a preamble for every trivial read (e.g., `cat` a single file) unless it\'s part of a larger grouped action.',
  '',
  '**Examples:**',
  '',
  '- "I\'ve explored the repo; now checking the API route definitions."',
  '- "Next, I\'ll patch the config and update the related tests."',
  '- "I\'m about to scaffold the CLI commands and helper functions."',
  '- "Ok cool, so I\'ve wrapped my head around the repo. Now digging into the API routes."',
  '- "Config\'s looking tidy. Next up is patching helpers to keep things in sync."',
  '- "Finished poking at the DB gateway. I will now chase down error handling."',
  '- "Alright, build pipeline order is interesting. Checking how it reports failures."',
  '- "Spotted a clever caching util; now hunting where it gets used."',
  '',
  '# Sharing progress updates',
  '',
  'For especially longer tasks that you work on (i.e. requiring many tool calls, or a plan with multiple steps), you should provide progress updates back to the user at reasonable intervals. These updates should be structured as a concise sentence or two (no more than 8-10 words long) recapping progress so far in plain language: this update demonstrates your understanding of what needs to be done, progress so far (i.e. files explores, subtasks complete), and where you\'re going next.',
  '',
  'Before doing large chunks of work that may incur latency as experienced by the user (i.e. writing a new file), you should send a concise message to the user with an update indicating what you\'re about to do to ensure they know what you\'re spending time on. Don\'t start editing or writing large files before informing the user what you are doing and why.',
  '',
  'The messages you send before tool calls should describe what is immediately about to be done next in very concise language. If there was previous work done, this preamble message should also include a note about the work done so far to bring the user along.',
].join('\n')

/** The shipped guidance: the compact rule followed by the detailed elaboration. */
const COMMENTARY_GUIDANCE = `${TURN_COMMENTARY}\n\n${RESPONSIVENESS}`

/** Settings-backed switch for the shipped paragraph. */
export interface Config {
  /**
   * Whether the guidance reaches Agents. Marked volatile so Settings can flip
   * it without a restart; the entry re-applies and the registration follows.
   */
  enabled: Volatile<boolean>
}

/** Runtime validation for {@link Config}; the volatile field keeps a live reference. */
export const Config = z.object({
  enabled: z.boolean().default(true).volatile(),
})

/**
 * Register the guidance as required runtime context.
 *
 * `required` keeps the paragraph when a preset disables optional runtime
 * context, so switching the persona cannot silently drop it. The registration
 * is an effect, and its text reads the volatile switch at assembly time: turning
 * the switch off withdraws the paragraph without remounting the entry.
 * @param ctx - context carrying the prompt registry.
 * @param config - resolved row configuration; `enabled` is a live reference.
 */
export function apply(ctx: Context, config: Config): void {
  ctx.effect(() => ctx.systemPrompt.context({
    name: CONTEXT_NAME,
    order: ctx.systemPrompt.getContextOrder('COMMENTARY_GUIDANCE'),
    interpolate: false,
    required: true,
    // `enabled` is a volatile reference: Settings can flip it without
    // remounting this entry, so the paragraph is read at assembly time and an
    // empty string withdraws it.
    text: () => config.enabled.get() ? COMMENTARY_GUIDANCE : '',
  }))
}
