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
import { TITLE_LANGUAGES, titleDirective, type TitleLanguage } from './shared.ts'
import z from '@deepseek-ai/schemastery'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { ContextFormed } from '@deepseek-ai/dsh-llm/types'
import type { PreStepDecision } from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-session-projection'
import type {} from '@deepseek-ai/dsh-system-prompt'
import {
  cadenceProjection, MAX_QUIET_REMINDERS, PROGRESS_SECTION, progressDue,
  QUIET_SECTION, quietWindowOpen, RETRY_SECTION, retryDue, silenceDue, SOFT_CHECK_SECTION, softCheckDue,
} from './cadence.ts'

declare module '@deepseek-ai/dsh-llm/types' {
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
    'For three or more distinct milestones, use todo_write when available with concise, human-readable milestone titles. Keep one item active, and whenever a milestone finishes, piggyback a todo_write call alongside your next tool call to mark it completed and advance the next item rather than leaving the checklist stale. Leave blocked items open. Do not repeat the checklist or announce each status change in chat.',
    '',
    '# Sharing progress updates',
    '',
    'Keep mid-turn commentary sparse, natural, and high-signal. Let a batch of related operations finish silently inside the same sub-task. Between explicit checkpoints, skip time-based updates. Use tool descriptions for intermediate findings, partial measurements and retries within the same experiment. Compare the results together once they change the decision. Reserve standalone mid-turn commentary for genuine macro-phase milestones (a major discovery, strategy shift, or completed major stage after substantial work) or blockers: share one natural sentence in the user’s language without fixed prefixes like "阶段进展 —", "总结：" or "Update:", and never repeat what the collapsed step heading already says.',
    'When a protocol exposes separate `commentary` and `final_answer` phases, send opening notes and mid-turn updates in `commentary` and reserve `final_answer` exclusively for the completed turn closeout. Never ask user-facing questions or preview the closing summary inside mid-turn commentary.',
    'At a major phase boundary or progress checkpoint, share at most one short sentence (roughly 25–55 Chinese characters or 12–24 English words) stating the verified result, blocker or change of approach in the user’s language. At a required checkpoint with no new finding, identify the actual wait or unresolved question. Never append upcoming-command previews ("next I will..." / "下一步……"), routine transitions, still-working filler or updates that repeat the final answer. Never delay the final answer.',
  ].join('\n')
}

/** Final replies stay concise even when the user switches off opening notes. */
const FINAL_ANSWER = [
  '# Final answer',
  '',
  'Apply these defaults only to the final reply. Use the user’s language and honor the requested format, depth and required evidence. Make the answer understandable on its own.',
  'For a simple result, use 1–3 direct sentences. For a substantial report, start with one short level-two Markdown heading that states the outcome and any unresolved issue, not a generic “Summary”. Follow with a brief explanation of what changed for the user. Keep the report readable at a glance: usually two or three short paragraphs, not a section per file or task.',
  'For comparable measurements, use one compact Markdown table instead of a dense paragraph. Prefer metric | before | after, with units and only the few rows that change the conclusion. Emphasize the decisive values in the last column. Keep regressions visible. Explain the implication in prose without repeating the numbers. Skip the table when there is no meaningful comparison.',
  'State the decisive check and any limitation briefly. End with one specific recommendation only when it changes what the user should do next. Omit routine commands, file inventories, progress recaps and repeated conclusions. Link to an existing report for optional detail. Keep the answer directly visible: no collapsible panels, HTML details or disclosure controls.',
  'Use **bold** sparingly for the key result or action. Reserve inline code for literal identifiers, paths and commands; never combine **bold** with inline code.',
  '- **Separate verified from unverified**: distinguish observed failures from likely causes. A test you only read or could not start is unverified, never a failed test.',
  '- **Match claims to evidence**: state exactly what ran, the decisive outcome and any material limitation. A completed command may exit nonzero. Retries are not separate defects. Avoid claiming success for untested work.',
].join('\n')

function commentaryGuidance(detail: CommentaryDetail): string {
  return `${OPENING[detail]}\n\n${responsiveness()}`
}

/**
 * Compose the shipped guidance for one opening tier.
 * @param detail - how much the opening note says.
 * @returns the tier's opening rule, the shared Responsiveness block, and the closing summary.
 */
export function composeGuidance(detail: CommentaryDetail): string {
  return `${commentaryGuidance(detail)}\n\n${FINAL_ANSWER}`
}

/**
 * The reminder injected for a step inside the quiet window. It restates the
 * rule where the model reads it last, and names the exchange the rule buys:
 * silent tool calls now, one note once several results are in.
 */
const QUIET_REMINDER = '仅本次请求有效。同一子阶段内继续调用工具时保持静默，省略单条命令预告与过程复述。当完成一个实质子阶段并得出明确发现、遇到需要用户决定的阻塞或原方案必须改变时，用一句自然简短的话同步给用户（不要加“阶段进展 —”等固定前缀）。任务已完成时直接给出最终答复。'

const RESUME_REMINDER = '从中断处继续时，若仍需调用工具，先用一句话说明上次确认的结果和当前恢复位置。不要重复开场或复述任务。可直接完成时给最终答复。'

const SOFT_CHECK_REMINDER = '仅本次请求有效（非强制）。同一问题的多轮修改、构建和复测只更新工具短标题，不逐轮汇报。仅当已有可交付成果、关键结论改变方案或遇到阻塞时，用一句话说明结果和影响，不预告下一条命令。任务已完成时直接给出最终答复。'

const PROGRESS_REMINDER = '本步需要向用户汇报。继续工作时，在工具调用前先输出一句用户可见的自然正文，概括一个已验证的结果和剩余问题（不要加固定前缀）。如果尚未取得新结果，说明具体在等待什么或哪一项验证尚未完成。仅有工具调用或内部思考不算汇报。完成时直接给最终答复。'
const RETRY_REMINDER = '上次提醒后仍未收到进度正文。若还要调用工具，请先在正文向用户说明目前确认了什么、还需验证什么。只写一句，不复述命令，不编造结论。任务完成则直接回答。'

const LANGUAGE_NAMES: Record<TitleLanguage, string> = {
  en: 'English', zh: 'Simplified Chinese', ja: 'Japanese', es: 'Spanish',
  fr: 'French', de: 'German', ru: 'Russian', pt: 'Portuguese',
}

// The RPC plugin owns the retry discriminator and its transport-specific metadata.
function isContinuation(source: { kind: string }): boolean {
  return source.kind === 'retry'
}

function stepTitleGuidance(language: TitleLanguage): string {
  return [
    titleDirective(language),
    `Write short verb-noun titles in ${LANGUAGE_NAMES[language]} for new work steps, regardless of the conversation language.`,
    'Name the action, target and purpose in `todo_write` items, tool `description` fields and any step headings. Allow a longer title when it clarifies the change. Distinguish investigation, edits and verification; use a consistent description for repeated work on the same target. These appear as collapsed secondary headings without emitting chat prose.',
    'Before calling a tool, check the title language of its description, including pwsh and bash. Translate the action even when the command, filenames or previous titles are in English.',
    'Keep commands, paths and identifiers exact. This language choice applies only to step titles, not to replies, progress messages or approval requests.',
  ].join(' ')
}

/** Settings for step titles, opening notes and progress updates. */
export interface Config {
  /**
   * Whether opening notes and progress reminders reach Agents. Marked volatile so Settings can flip
   * it without a restart; the entry re-applies and the registration follows.
   */
  enabled: Volatile<boolean>
  /** Use the configured periodic checkpoints instead of adaptive reminders. */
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
  /** Language for new step titles: en (default), zh, ja, es, fr, de, ru or pt. */
  titleLanguage: Volatile<TitleLanguage>
}

/** Runtime validation for {@link Config}; every field keeps a live reference. */
export const Config = z.object({
  titleLanguage: z.union(TITLE_LANGUAGES).default('en').volatile(),
  enabled: z.boolean().default(true).volatile(),
  periodicCheckpoints: z.boolean().default(false).volatile(),
  quietSteps: z.number().step(1).min(1).default(8).volatile(),
  minResults: z.number().step(1).min(1).default(15).volatile(),
  minSeconds: z.number().step(1).min(1).default(180).volatile(),
  longWaitSeconds: z.number().step(1).min(1).default(300).volatile(),
  detail: z.union(['concise', 'standard', 'detailed'] as const).default('standard').volatile(),
})

/**
 * Register independent guidance for commentary, final answers and step titles.
 *
 * Only commentary reads the opening switch at assembly time. The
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
    text: () => config.enabled.get() ? commentaryGuidance(config.detail.get()) : '',
  }))

  ctx.effect(() => ctx.systemPrompt.context({
    name: 'final-answer-guidance',
    order: ctx.systemPrompt.getContextOrder('COMMENTARY_GUIDANCE'),
    interpolate: false,
    required: true,
    text: FINAL_ANSWER,
  }))

  ctx.effect(() => ctx.systemPrompt.context({
    name: 'step-title-language',
    order: ctx.systemPrompt.getContextOrder('COMMENTARY_GUIDANCE'),
    interpolate: false,
    required: true,
    text: () => stepTitleGuidance(config.titleLanguage.get()),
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
    const resume = step === 1 && decision.messages.some(message => isContinuation(message.source))
    const due = checkpoints ? progressDue(state, turn, limits) : silenceDue(state, turn)
    const retry = retryDue(state, turn, step)
    const softCheck = !checkpoints && softCheckDue(state, turn)
    const quiet = state.lastProseStep === step - 1
      && state.quietRemindersSent < MAX_QUIET_REMINDERS
      && quietWindowOpen(state, turn, step, limits)
    if (!resume && !due && !retry && !softCheck && !quiet) return decision
    const evidence = `自上次汇报或本轮开始以来，已收到 ${state.results} 条工具结果，其中编辑或写入成功 ${state.changes} 次，工具报告错误 ${state.failures} 次。`
    const text = resume ? RESUME_REMINDER : due || retry
      ? evidence + (retry ? RETRY_REMINDER : PROGRESS_REMINDER) + '说明对用户目标的影响，不要复述统计。'
      : softCheck ? SOFT_CHECK_REMINDER : QUIET_REMINDER
    const section = resume ? 'progress-resume' : due ? PROGRESS_SECTION : retry ? RETRY_SECTION : softCheck ? SOFT_CHECK_SECTION : QUIET_SECTION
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
