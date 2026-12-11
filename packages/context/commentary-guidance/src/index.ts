/**
 * Turn-commentary guidance for every Agent in the deployment.
 *
 * Two mechanisms keep one written note from turning into one note per command.
 * The paragraph rides a runtime context so every preset and every child Agent
 * keeps it; a `complete: true` persona would otherwise replace the whole section
 * list. On top of that, a step that just wrote prose opens a quiet window: the
 * next requests carry a reminder to call tools silently, so several results
 * accumulate before the model speaks again.
 *
 * @module @deepseek-ai/dsh-commentary-guidance
 */

import type { Context, Volatile } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { ContextFormed } from '@deepseek-ai/dsh-llm'
import type { PreStepDecision } from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-session-projection'
import type {} from '@deepseek-ai/dsh-system-prompt'
import { cadenceProjection, quietWindowOpen } from './cadence.ts'

declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    'commentary-guidance': { kind: 'commentary-guidance' } & ContextFormed
  }
}

/** Stable Loader identity. */
export const name = 'commentary-guidance'

/** Prompt registry and the Session projection store the quiet window reads. */
export const inject = ['systemPrompt', 'sessionProjections']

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
  '',
  '# Final answer',
  '',
  'Close the turn with a scannable summary, not a recap of the process. The transcript already shows what ran.',
  '',
  '- **Lead with the outcome**: one line saying what now works, and the strongest evidence for it.',
  '- **List what changed**: one bullet per file or module, the path first, then one clause of purpose. Keep file lists as bullets, not as an aligned code block.',
  '- **Show verification**: the command and its decisive result, one line each. Do not paste whole logs.',
  '- **Name what is unfinished**: a numbered list, each item marked as your own gap or a pre-existing one.',
  '- **Offer next steps**: at most three, each one action. Never close by asking whether to proceed.',
  '- **Bound the structure**: six sections at most, five lines each. Skip a section that has nothing real in it.',
].join('\n')

/** The shipped guidance: the compact rule followed by the detailed elaboration. */
const COMMENTARY_GUIDANCE = `${TURN_COMMENTARY}\n\n${RESPONSIVENESS}`

/**
 * The reminder injected for a step inside the quiet window. It restates the
 * rule where the model reads it last, and names the exchange the rule buys:
 * silent tool calls now, one note once several results are in.
 */
const QUIET_REMINDER = 'You wrote a note in the previous step. Keep this step silent: call the tools you need and let their results accumulate. Speak again when several results are in and the plan changes — not after each command.'

/** Stable section name carried by the reminder's source record. */
const QUIET_SECTION = 'quiet-window'

/** Settings-backed switches for the shipped paragraph and its quiet window. */
export interface Config {
  /**
   * Whether the guidance reaches Agents. Marked volatile so Settings can flip
   * it without a restart; the entry re-applies and the registration follows.
   */
  enabled: Volatile<boolean>
  /**
   * How many steps after a written note stay silent. `2` keeps at most one note
   * in every three steps of a run.
   */
  quietSteps: Volatile<number>
}

/** Runtime validation for {@link Config}; both fields keep live references. */
export const Config = z.object({
  enabled: z.boolean().default(true).volatile(),
  quietSteps: z.number().step(1).min(1).default(2).volatile(),
})

/**
 * Register the guidance context and the quiet-window reminder.
 *
 * The context is an effect, and its text reads the volatile switch at assembly
 * time: turning the switch off withdraws the paragraph without remounting. The
 * pre-step listener answers from the Session log, so a resumed turn reaches the
 * same decision as a live one.
 * @param ctx - context carrying the prompt registry and the projection store.
 * @param config - resolved row configuration; every field is a live reference.
 */
export async function apply(ctx: Context, config: Config): Promise<void> {
  ctx.effect(() => ctx.systemPrompt.context({
    name: 'commentary-guidance',
    order: ctx.systemPrompt.getContextOrder('COMMENTARY_GUIDANCE'),
    interpolate: false,
    required: true,
    text: () => config.enabled.get() ? COMMENTARY_GUIDANCE : '',
  }))

  const cadence = await ctx.sessionProjections.register(cadenceProjection)

  ctx.on('agent/pre-step', async (
    { agent, turn, step, signal },
    next,
  ): Promise<PreStepDecision> => {
    const decision = await next()
    if (!config.enabled.get() || decision.kind === 'reject' || signal.aborted) return decision
    if (!quietWindowOpen(cadence.stateOf(agent.session), turn, step, config.quietSteps.get())) return decision
    return {
      ...decision,
      messages: [
        ...decision.messages,
        createUserMessage({
          content: [{ type: 'text', text: `<system-reminder>\n${QUIET_REMINDER}\n</system-reminder>` }],
          source: { kind: name, form: 'snapshot', sections: [{ name: QUIET_SECTION, text: QUIET_REMINDER }] },
        }),
      ],
    }
  }, { prepend: true })
}
