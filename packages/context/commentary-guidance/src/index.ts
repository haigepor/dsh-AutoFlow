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

/** How much the opening note says; chosen in Settings. */
export type CommentaryDetail = 'concise' | 'standard' | 'detailed'

/** Every tier, in the order Settings offers them. */
export const COMMENTARY_DETAILS: readonly CommentaryDetail[] = ['concise', 'standard', 'detailed']

/**
 * The opening rule per tier. All three keep the same rhythm — speak once before
 * the first tool call, then only at a phase boundary — and differ in how much
 * the opening note carries before work starts.
 */
const OPENING: Record<CommentaryDetail, string> = {
  concise: '收到用户的新消息、提问或追问时，在发起第一次工具调用之前先输出一句简短可见的文字回应（已知的先答，要查或要做的先说清接下来做什么），再调用工具；之后只在阶段变化时补一句——计划变了、结果推翻了做法、遇到阻碍，或长任务需要一行进度；连续同类命令不再逐条播报，能并行的命令放进同一步一次说清；工具结果之后只说它对计划的影响，不重述已经打印出来的内容；最终回复仍收束为结论与必要依据；不阻塞当前工作的消息，答完继续推进，不要直接停下。',
  standard: '收到用户的新消息、提问或追问时，先用一两句话开场：已经知道什么、接下来要查或要做什么、这一步做完能判断出什么，然后才调用工具。多步执行期间只在阶段变化时补一句——计划变了、结果推翻了做法、遇到阻碍，或长任务需要一行进度——并说清这一步改变了什么判断。连续同类命令不再逐条播报，能并行的调用放进同一步一次说清；工具结果之后只说它对计划的影响，不复述已经打印出来的内容。最终回复仍收束为结论与必要依据；不阻塞当前工作的消息，答完继续推进，不要直接停下。',
  detailed: '收到用户的新消息、提问或追问时，先用一小段话交代这轮的做法：目标是什么、打算怎么查或怎么做、做到什么程度算完成，步骤多时用两三条要点列出，然后再调用工具。多步执行期间在每个阶段边界补一句，说清三件事：这一步得到了什么、它让计划发生了什么变化、下一步做什么；遇到阻碍时说明卡在哪里、准备换哪条路。连续同类命令不再逐条播报，能并行的调用放进同一步一次说清；工具结果之后只说它对计划的影响，不复述已经打印出来的内容。阶段说明保持紧凑，长任务每完成一个子目标更新一次进度。最终回复仍收束为结论与必要依据；不阻塞当前工作的消息，答完继续推进，不要直接停下。',
}

/** The length rule the shared block states for each tier. */
const LENGTH_RULE: Record<CommentaryDetail, string> = {
  concise: '- **Keep it short and light**: one or two sentences, 8-12 words for a progress line; a small touch of personality belongs here, never in the substance.',
  standard: '- **Keep it short and useful**: one or two sentences that name what was found and what it changes; a small touch of personality belongs here, never in the substance.',
  detailed: '- **Stay compact but complete**: a short paragraph, or two or three bullets; every line adds a fact, a decision, or a next action.',
}

/** Rules only the richer tiers carry. */
const EXTRA_RULES: Record<CommentaryDetail, readonly string[]> = {
  concise: [],
  standard: [
    '- **Name what the step decides**: say which question this step settles, so the note carries a fact instead of motion.',
  ],
  detailed: [
    '- **Open with the approach**: state the goal, the method, and the finish line; list two or three steps when the turn has that many.',
    '- **Close each phase with the decision**: what the result settles, what it rules out, and what runs next.',
    '- **Update on subgoals**: in a long run, one line per completed subgoal, including the ones that turned out unnecessary.',
  ],
}

/**
 * The detailed elaboration: one note per phase rather than per command, the
 * batching that lets one note cover several calls, what a note says after a
 * result, and the progress cadence for long work.
 * @param detail - the selected tier, which sets the length rule.
 * @returns the shared Responsiveness block.
 */
function responsiveness(detail: CommentaryDetail): string {
  return [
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
    LENGTH_RULE[detail],
    ...EXTRA_RULES[detail],
    '',
    '**Examples (phase boundaries, not every command):**',
    '',
    '- "Found the entry point; next I will trace where the config is read."',
    '- "That route rejects the request without a token, so I am switching to the login flow."',
    '- "Both builds are downloaded; comparing their protocols next."',
    '',
    '# Work plan',
    '',
    'When a turn needs more than a couple of steps, state the plan before starting, ordered by what blocks the result:',
    '',
    '- **P0** — the result cannot be delivered without it.',
    '- **P1** — required for a correct result, but the work can proceed without it.',
    '- **P2** — optional polish, taken only when P0 and P1 are done.',
    '',
    'Write the plan as a plain Markdown list, one line per item, with the priority as the first token (`P0-1`, `P1-2`). No tables, badges, or custom markup — the transcript renders ordinary Markdown only.',
    '',
    'Keep the list to three to six items and reuse the same IDs when reporting progress, so a reader can tell what is done without re-reading the transcript. Revise the list when a result changes the plan, and say which item moved.',
    '',
    '# Sharing progress updates',
    '',
    'Long work gets a progress line about every minute of wall time, or when a subgoal closes — not after each tool call. A progress line is one short sentence: what is done, what is next, and what still blocks it. Name the P0/P1/P2 item it belongs to when the turn has a plan.',
    '',
    'Before a large chunk of work that will take a while (writing a large file, running a long command), say once what it is for. Do not start it silently.',
  ].join('\n')
}

/**
 * The closing summary, distilled from two standards: result first with its
 * evidence, the decisions that governed it with their accepted cost, changes
 * by path, verification separated from what was deliberately skipped, gaps
 * marked as ours or pre-existing, and every claim stated at the strength the
 * evidence supports.
 */
const FINAL_ANSWER = [
  '# Final answer',
  '',
  'Lead with the result, then the reasoning a reader needs to accept it. Do not narrate the order the work happened; the transcript already shows what ran.',
  '',
  '- **State the outcome**: what is now true, and the strongest evidence for it.',
  '- **Record the decisions**: for each choice a reader would question, what was chosen, why, and the limitation it accepts. Skip choices nobody would dispute.',
  '- **List what changed**: `path:line` first, then one clause of purpose. Keep this a bullet list, not an aligned code block.',
  '- **Separate verified from unverified**: what ran with its decisive result, what was deliberately skipped and why, and what remains unproven.',
  '- **Name what is unfinished**: your own gaps and pre-existing problems, marked as which, each with the smallest next action.',
  '- **Match claims to evidence**: "passes this check" is not "correct"; state the scope a result covers.',
  '',
  'Neutral, direct wording: no celebration, no "bottom line" or "key takeaway" framing, no advice to the reader.',
].join('\n')

/**
 * Compose the shipped guidance for one opening tier.
 * @param detail - how much the opening note says.
 * @returns the tier's opening rule, the shared Responsiveness block, and the closing summary.
 */
export function composeGuidance(detail: CommentaryDetail): string {
  return `${OPENING[detail]}\n\n${responsiveness(detail)}\n\n${FINAL_ANSWER}`
}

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
  /** How much the opening note says; `standard` is the shipped default. */
  detail: Volatile<CommentaryDetail>
}

/** Runtime validation for {@link Config}; every field keeps a live reference. */
export const Config = z.object({
  enabled: z.boolean().default(true).volatile(),
  quietSteps: z.number().step(1).min(1).default(2).volatile(),
  detail: z.union(['concise', 'standard', 'detailed'] as const).default('standard').volatile(),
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
    text: () => config.enabled.get() ? composeGuidance(config.detail.get() ?? 'standard') : '',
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
