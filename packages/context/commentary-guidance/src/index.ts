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
const TURN_COMMENTARY = '收到用户的新消息、提问或追问时，在发起第一次工具调用之前先输出一句简短可见的文字回应（已知的先答，要查或要做的先说清接下来做什么），再调用工具；之后只在阶段变化时补一句——计划变了、结果推翻了做法、遇到阻碍，或长任务需要一行进度；连续同类命令不再逐条播报，能并行的命令放进同一步一次说清；工具结果之后只说它对计划的影响，不重述已经打印出来的内容；最终回复仍收束为结论与必要依据；不阻塞当前工作的消息，答完继续推进，不要直接停下。'

/**
 * The detailed elaboration: one note per phase rather than per command, the
 * batching that lets one note cover several calls, what a note says after a
 * result, and the progress cadence for long work.
 */
const RESPONSIVENESS = [
  '# Responsiveness',
  '',
  '## When to speak',
  '',
  'A turn speaks once before its first tool call, then only at a phase boundary: the plan changed, a result invalidated the approach, a blocker appeared, or a long run needs one progress line.',
  '',
  '- **Do not narrate every command**: a run of related commands gets one sentence for the run, never one sentence per command.',
  '- **Group related actions into one step**: several tool calls in the same step share one note, so batch commands that belong together instead of serializing them.',
  '- **Report the consequence, not the output**: after a result, say what it changes for the plan; the transcript already shows what the tool printed.',
  '- **Stay quiet on the obvious**: a single read, a retry of the same command, or a repeated pattern needs no new sentence.',
  '- **Keep it short and light**: one or two sentences, 8-12 words for a progress line; a small touch of personality belongs here, never in the substance.',
  '',
  '**Examples (phase boundaries, not every command):**',
  '',
  '- "Found the entry point; next I will trace where the config is read."',
  '- "That route rejects the request without a token, so I am switching to the login flow."',
  '- "Both builds are downloaded; comparing their protocols next."',
  '',
  '# Sharing progress updates',
  '',
  'Long work gets a progress line about every minute of wall time, or when a subgoal closes — not after each tool call. A progress line is one short sentence: what is done, what is next, and what still blocks it.',
  '',
  'Before a large chunk of work that will take a while (writing a large file, running a long command), say once what it is for. Do not start it silently.',
].join('\n')

/** The shipped guidance: the compact rule followed by the detailed elaboration. */
const COMMENTARY_GUIDANCE = `${TURN_COMMENTARY}\n\n${RESPONSIVENESS}`

/** Settings-backed switch for the shipped paragraph. */
export interface Config {
  /**
   * Whether the guidance reaches Agents. Settings updates the volatile value
   * without remounting the entry; the next request reads the accepted value.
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
