/**
 * Turn-commentary guidance for every Agent in the deployment.
 *
 * Two mechanisms keep one written note from turning into one note per command.
 * The paragraph rides a runtime context so every preset and every child Agent
 * keeps it; a `complete: true` persona would otherwise replace the whole section
 * list. On top of that, a step that just wrote prose opens a quiet window: the
 * next request carries a reminder to call tools silently, so several results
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
import {
  cadenceProjection, MAX_QUIET_REMINDERS, PROGRESS_SECTION, progressDue,
  QUIET_SECTION, quietWindowOpen, RETRY_SECTION, retryDue,
} from './cadence.ts'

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
  concise: '收到用户的新消息、提问或追问时，在发起第一次工具调用之前先输出一句简短可见的文字回应，直接说明目标和首个切入点。',
  standard: '收到用户的新消息、提问或追问时，先用一两句话开场，说明目标和准备怎么验证，再调用工具。',
  detailed: '收到用户的新消息、提问或追问时，先用一小段话交代这轮的做法，说明目标、关键步骤和验收方式，再调用工具。',
}

/** All detail levels use the same Codex-aligned criteria for sparse phase updates. */
function responsiveness(): string {
  return [
    '# Responsiveness',
    '',
    '## When to speak',
    '',
    'Only a real user request starts an opening note. Tool results, background notifications and system reminders are not new requests. Answer a direct follow-up promptly, then resume unfinished work.',
    '',
    '- **Do not narrate every command**. While working, default to tool calls alone. Batch independent reads, searches, edits, retries and checks silently.',
    '- Interrupt immediately for a blocker that needs user action or a material change to the agreed plan. State the impact and the decision needed.',
    '',
    '# Work plan',
    '',
    'For three or more distinct milestones, use todo_write when available. Keep one item active, and whenever a milestone finishes, piggyback a todo_write call alongside your next tool call to mark it completed and advance the next item rather than leaving the checklist stale. Leave blocked items open. Do not repeat the checklist or announce each status change in chat.',
    '',
    '# Sharing progress updates',
    '',
    'Keep mid-turn commentary sparse and high-signal. Let a batch of related operations finish before reporting. Time alone never warrants a message. Stay quiet during routine work until a major phase boundary. Follow only the reminder in the current request. A checkpoint overrides earlier silence instructions.',
    'When a protocol exposes separate `commentary` and `final_answer` phases, send opening notes and mid-turn updates in `commentary` and reserve `final_answer` exclusively for the completed turn closeout. Never ask user-facing questions or preview the closing summary inside mid-turn commentary.',
    'At a major phase boundary or progress checkpoint, share at most one short sentence (roughly 40–60 Chinese characters or 15–25 English words, never a multi-sentence recap) stating only the key verified finding or blocker in the user’s language before continuing. Never append upcoming-command previews ("next I will..." / "下一步……"), routine transitions, still-working filler or updates that repeat the final answer. Never delay the final answer.',
  ].join('\n')
}

/** Codex-aligned self-contained final answer: scale structure to the work and lead with the outcome. */
const FINAL_ANSWER = [
  '# Final answer',
  '',
  'Answer in the user’s language and follow any requested format. Completed work details and intermediate commentary collapse automatically, so make the final answer completely self-contained. Start with the outcome in one direct sentence. Use **bold** sparingly for the decisive result or blocker. Avoid a chronological recap.',
  'Scale length and structure to the task: for small edits or simple answers, reply in 1–3 direct sentences with the outcome, decisive check and any needed file reference, without headings or inventories. For substantial changes or deep analysis, lead with the conclusion and highest-impact findings, then use 2–4 short descriptive headings with flat single-level bullets grouped by user-visible effect rather than a per-file changelog.',
  'Prefer plain language over inline code and reference file paths or symbol names instead of pasting large code blocks. Keep progress updates out of the final answer. For comparisons or repeated metrics, prefer a small table to a paragraph of numbers. Reserve inline code for literal identifiers and commands. Skip a heading that only says “Conclusion”.',
  '- **Separate verified from unverified**: distinguish observed failures from likely causes. A test you only read or could not start is unverified, never a failed test.',
  '- **Match claims to evidence**: state exactly what ran, the decisive outcome and any material limitation. A completed command may exit nonzero. Retries are not separate defects. Avoid claiming success for untested work.',
].join('\n')

/**
 * Compose the shipped guidance for one opening tier.
 * @param detail - how much the opening note says.
 * @returns the tier's opening rule, the shared Responsiveness block, and the closing summary.
 */
export function composeGuidance(detail: CommentaryDetail): string {
  return `${OPENING[detail]}\n\n${responsiveness()}\n\n${FINAL_ANSWER}`
}

/**
 * The reminder injected for a step inside the quiet window. It restates the
 * rule where the model reads it last, and names the exchange the rule buys:
 * silent tool calls now, one note once several results are in.
 */
const QUIET_REMINDER = '仅本次请求有效。继续执行时直接调用工具，省略进度文字、结果复述和下一步预告。遇到需要用户决定的阻塞、原方案必须改变或用户直接提问时，立即简短说明。任务已完成时直接给出最终答复。'

const PROGRESS_REMINDER = '本步需要向用户汇报。继续工作时，在工具调用前先输出一句用户可见的正文，概括一个已验证的结果和剩余问题。仅有工具调用或内部思考不算汇报。完成时直接给最终答复。'
const RETRY_REMINDER = '上次提醒后仍未收到进度正文。若还要调用工具，请先在正文向用户说明目前确认了什么、还需验证什么。只写一句，不复述命令，不编造结论。任务完成则直接回答。'

/** Settings-backed switches for the shipped paragraph and its quiet window. */
export interface Config {
  /**
   * Whether the guidance reaches Agents. Marked volatile so Settings can flip
   * it without a restart; the entry re-applies and the registration follows.
   */
  enabled: Volatile<boolean>
  /** Whether periodic progress checkpoints actively prompt the model to emit mid-turn updates. */
  periodicCheckpoints: Volatile<boolean>
  /**
   * Minimum routine work steps before requesting a progress note. A model may still
   * ask for input or finish the turn.
   */
  quietSteps: Volatile<number>
  /** Minimum number of completed tool results between routine updates. */
  minResults: Volatile<number>
  /** Minimum elapsed seconds for routine updates. */
  minSeconds: Volatile<number>
  /** Allow slow operations to report a useful result despite a low call count. */
  longWaitSeconds: Volatile<number>
  /** How much the opening note says; `standard` is the shipped default. */
  detail: Volatile<CommentaryDetail>
}

/** Runtime validation for {@link Config}; every field keeps a live reference. */
export const Config = z.object({
  enabled: z.boolean().default(true).volatile(),
  periodicCheckpoints: z.boolean().default(false).volatile(),
  quietSteps: z.number().step(1).min(1).default(8).volatile(),
  minResults: z.number().step(1).min(1).default(20).volatile(),
  minSeconds: z.number().step(1).min(1).default(300).volatile(),
  longWaitSeconds: z.number().step(1).min(1).default(480).volatile(),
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
    text: () => config.enabled.get() ? composeGuidance(config.detail.get()) : '',
  }))

  const cadence = await ctx.sessionProjections.register(cadenceProjection)

  ctx.on('agent/pre-step', async (
    { agent, turn, step, signal },
    next,
  ): Promise<PreStepDecision> => {
    const decision = await next()
    if (!config.enabled.get() || decision.kind === 'reject' || signal.aborted) return decision
    if (decision.messages.some(message => message.source.kind === 'user')) return decision
    const state = cadence.stateOf(agent.session)
    const longWaitSeconds = config.longWaitSeconds.get()
    const limits = {
      quietSteps: config.quietSteps.get(),
      minResults: config.minResults.get(),
      minSeconds: config.minSeconds.get(),
      longWaitSeconds,
    }
    const checkpoints = config.periodicCheckpoints.get()
    const due = checkpoints && progressDue(state, turn, limits)
    const retry = checkpoints && retryDue(state, turn, step)
    const quiet = state.lastProseStep === step - 1
      && state.quietRemindersSent < MAX_QUIET_REMINDERS
      && quietWindowOpen(state, turn, step, limits)
    if (!due && !retry && !quiet) return decision
    const evidence = '自上次汇报或本轮开始以来，已收到 ' + state.results
      + ' 条工具结果，其中编辑或写入成功 ' + state.changes + ' 次，工具报告错误 ' + state.failures + ' 次。'
    const text = due || retry
      ? evidence + (retry ? RETRY_REMINDER : PROGRESS_REMINDER) + '说明对用户目标的影响，不要复述统计。'
      : QUIET_REMINDER
    const section = due ? PROGRESS_SECTION : retry ? RETRY_SECTION : QUIET_SECTION
    return {
      ...decision,
      messages: [
        ...decision.messages,
        createUserMessage({
          content: [{ type: 'text', text: `<system-reminder>\n${text}\n</system-reminder>` }],
          source: { kind: name, form: 'snapshot', sections: [{ name: section, text }] },
        }),
      ],
    }
  }, { prepend: true })
}
