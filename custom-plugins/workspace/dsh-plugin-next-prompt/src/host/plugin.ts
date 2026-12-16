/**
 * Next-message guesses, both writers of them.
 *
 * A finished turn can state its own guess: `suggest_next_prompt` lets the model
 * name the message its reader is most likely to send next, inside the
 * conversation it already has. When the model does not call it, an idle turn
 * pays one small completion over the tail of that conversation instead, using
 * the model the session already selected.
 *
 * Either way the answer lands in the session log — the tool call as an ordinary
 * tool call, the completion as an ignorable plugin record — and the composer
 * reads both from the same window. Nothing here draws, drafts, or sends.
 */

import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { type GenerateOptions, type Message } from '@deepseek-ai/dsh-llm'
import { extractTextContent } from '@deepseek-ai/dsh-llm/message'
import type { SessionId } from '@deepseek-ai/dsh-session'
import { appendPluginRecord } from '@deepseek-ai/dsh-session-store'
import { defineTool, ToolArgsError } from '@deepseek-ai/dsh-tools'

/** Model-facing tool carrying one turn's guess at the user's next message. */
export const SUGGEST_TOOL_NAME = 'suggest_next_prompt'

/** Record type this bundle owns; the composer's reader validates its payload itself. */
export const GUESS_RECORD = 'plugin:next-prompt/guess'

/** Longest guess the composer's single row shows. */
export const GUESS_CHARS = 300

/** Payload of one committed guess record. */
export interface GuessRecord {
  /** One line, in the user's own language. */
  readonly message: string
}

declare module '@deepseek-ai/dsh-session/types' {
  interface PluginRecordMap {
    /**
     * The next-message guess one idle turn appends for the composer to read.
     * Display data only: it never enters the model-visible surface, and a reader
     * that loses it loses one composer row rather than any log meaning.
     */
    'plugin:next-prompt/guess': GuessRecord
  }
}

declare module '@deepseek-ai/dsh-llm' {
  interface LlmRequestPurposeMap {
    /** One auxiliary completion that names the user's likely next message. */
    'next-prompt': true
  }
}

export const name = 'next-prompt'

/** The tool and the auxiliary completion are independent rows of this bundle. */
export const inject = ['tools', 'llm']

/** Size, deadline, read budget, and the optional global model override. */
export interface Config {
  /** Provider of the global override; empty follows the Session's own route. */
  readonly provider: string
  /** Model of the global override; empty follows the Session's own model. */
  readonly model: string
  /** Output cap for one guess. */
  readonly maxOutputTokens: number
  /** Deadline for one guess, in milliseconds. */
  readonly timeoutMs: number
  /** Characters of conversation tail the completion may read. */
  readonly maxInputChars: number
}

export const Config: z<Config> = z.object({
  provider: z.string().default(''),
  model: z.string().default(''),
  maxOutputTokens: z.number().step(1).min(16).default(512),
  timeoutMs: z.number().step(1).min(1).default(15_000),
  maxInputChars: z.number().step(1).min(200).default(6_000),
})

/** What the completion is asked, aligned with user-voice prompt suggestion best practices. */
export const SYSTEM_PROMPT = [
  'You predict the exact next message the user is most likely to type into the chat input box.',
  '',
  'Core rules:',
  '- Write strictly in the USER voice (first-person command, choice, or follow-up question), never in the assistant voice.',
  '- Match the user’s exact language, tone, and typical brevity (usually one crisp line of 6–35 Chinese characters or 3–14 English words).',
  '- Ground the suggestion in the actual latest turn outcome and pending work:',
  '  1. If the assistant proposed a plan, analysis, or options -> predict the user approving the recommended option or asking about the key risk.',
  '  2. If code/files were modified without verification -> predict asking to run the relevant tests, typecheck, or build.',
  '  3. If changes passed verification -> predict checking edge cases, committing/summarizing, or moving to the next pending item.',
  '  4. If a command/tool failed or hit a blocker -> predict the concrete debugging or fallback direction.',
  '  5. If the assistant asked a clarifying question -> predict the user’s most likely direct answer.',
  '- Never output generic filler ("好的", "谢谢", "收到", "继续", "ok", "thanks") or assistant-style offers ("需要我帮你…吗？", "Would you like me to...").',
  '- Output ONLY one plain line with no quotes, no bullet, no label, no markdown fence, and no explanation.',
  '- If the conversation has reached a clean stop with no high-confidence next action, output NONE.',
].join('\n')

const LOW_SIGNAL_FILLER = /^(?:好的|好|行|嗯|谢谢|多谢|感谢|收到|明白|明白了|了解|了解了|知道了|没问题|可以|太好了|辛苦了|ok|okay|k|thanks|thank you|thx|got it|sounds good|great|nice|cool|sure|yep|yes|lgtm)[!！。.~～]*$/iu

const ASSISTANT_VOICE_PATTERNS: readonly RegExp[] = [
  /^(?:需要我|要我|请问还需要|你想让我|是否需要我|我可以帮你|我还可以|如果你愿意)/u,
  /^(?:would you like me to|do you want me to|shall i|should i|let me know if|feel free to|i can also|happy to help)/iu,
]

/**
 * Read one submitted guess.
 * @param message - untrusted single-line candidate.
 * @returns the line to publish.
 * @throws ToolArgsError when the text is empty, multi-line, or too long.
 */
export function assertGuess(message: string): string {
  const text = message.trim()
  if (text === '') throw new ToolArgsError(['message must be one non-empty line'])
  if (text.includes('\n')) throw new ToolArgsError(['message must be a single line'])
  if ([...text].length > GUESS_CHARS) {
    throw new ToolArgsError([`message must be at most ${GUESS_CHARS} characters`])
  }
  return text
}

/**
 * Read one completion as a guess, stripping accidental wrappers and rejecting low-signal or assistant-voice outputs.
 * @param text - the model's whole answer.
 * @returns the first meaningful line, at most {@link GUESS_CHARS} characters, or undefined.
 */
export function guessFromAnswer(text: string): string | undefined {
  const line = text.split('\n').map(part => part.trim()).find(part => part !== '' && !part.startsWith('```'))
  if (line === undefined) return undefined
  // Strip common labels, list bullets, and one outer pair of quotes.
  let guess = line
    .replace(/^(?:[-*•]\s+|\d+[.)]\s+)/u, '')
    .replace(/^(?:next message|next prompt|下一条消息|下一句提示|下一句|下一条|suggestion|用户|user|建议)\s*[:：]\s*/iu, '')
    .trim()
  const quoted = /^(["'`“‘「『])(.*)(["'`”’」』])$/u.exec(guess)
  if (quoted !== null) guess = quoted[2]?.trim() ?? ''
  if (guess === '' || /^none\.?$/iu.test(guess)) return undefined
  if (LOW_SIGNAL_FILLER.test(guess)) return undefined
  if (ASSISTANT_VOICE_PATTERNS.some(pattern => pattern.test(guess))) return undefined
  return [...guess].slice(0, GUESS_CHARS).join('')
}

/** Whether a derived message is an internal system/context injection rather than real user input. */
function isSyntheticUserMessage(message: Message): boolean {
  if (message.role !== 'user') return false
  const source = (message as { source?: { kind?: unknown } }).source
  if (source !== undefined && typeof source.kind === 'string' && source.kind !== 'user') return true
  const raw = extractTextContent(message.content, { trim: true })
  return raw.startsWith('<system-reminder>') && raw.endsWith('</system-reminder>')
}

/** Keep both the opening conclusion and the closing next-steps/questions when a message exceeds its slice budget. */
function clipHeadTail(text: string, budget: number): string {
  if (text.length <= budget) return text
  if (budget <= 40) return text.slice(0, budget)
  const marker = '\n…\n'
  const usable = budget - marker.length
  const headLen = Math.floor(usable * 0.42)
  const tailLen = usable - headLen
  return `${text.slice(0, headLen).trimEnd()}${marker}${text.slice(text.length - tailLen).trimStart()}`
}

function parseJsonObject(raw: string): Record<string, unknown> | undefined {
  try {
    const parsed: unknown = JSON.parse(raw)
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : undefined
  } catch {
    return undefined
  }
}

/**
 * Extract compact structured signals from the latest turn's tool activity:
 * edited files, executed commands, failed tool count, and pending todos.
 * @param messages - the session's derived messages, oldest first.
 * @returns concise activity header, or empty string when no tool activity occurred in the latest turn.
 */
export function summarizeLatestTurnActivity(messages: readonly Message[]): string {
  let start = 0
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const msg = messages[i]
    if (msg !== undefined && msg.role === 'user' && !isSyntheticUserMessage(msg)) {
      start = i + 1
      break
    }
  }
  const mutatedFiles: string[] = []
  const commands: string[] = []
  const pendingTodos: string[] = []
  let toolCount = 0
  let failedTools = 0

  for (let i = start; i < messages.length; i -= -1) {
    const msg = messages[i]
    if (msg === undefined) continue
    if (msg.role === 'assistant') {
      for (const block of msg.content) {
        if (block.type !== 'tool-call' || block.name === SUGGEST_TOOL_NAME) continue
        toolCount += 1
        const args = parseJsonObject(block.arguments)
        if (args === undefined) continue
        if (block.name === 'edit' || block.name === 'write' || block.name === 'apply_patch') {
          const path = typeof args['path'] === 'string'
            ? args['path']
            : typeof args['file_path'] === 'string'
              ? args['file_path']
              : typeof args['Path'] === 'string'
                ? args['Path']
                : undefined
          if (path !== undefined && path.trim() !== '' && !mutatedFiles.includes(path.trim()) && mutatedFiles.length < 6) {
            mutatedFiles.push(path.trim())
          }
        } else if (block.name === 'bash' || block.name === 'pwsh' || block.name === 'shell') {
          const cmd = typeof args['command'] === 'string' ? args['command'].replace(/\s+/g, ' ').trim() : undefined
          if (cmd !== undefined && cmd !== '' && commands.length < 4) {
            commands.push(cmd.length > 72 ? `${cmd.slice(0, 71)}…` : cmd)
          }
        } else if (block.name === 'todo_write' && Array.isArray(args['todos'])) {
          pendingTodos.length = 0
          for (const item of args['todos']) {
            if (typeof item !== 'object' || item === null) continue
            const rec = item as Record<string, unknown>
            if (rec['status'] !== 'completed' && typeof rec['content'] === 'string' && rec['content'].trim() !== '') {
              if (pendingTodos.length < 3) pendingTodos.push(rec['content'].trim())
            }
          }
        }
      }
    } else if (msg.role === 'tool' && (msg as { isError?: unknown }).isError === true) {
      failedTools += 1
    }
  }

  if (toolCount === 0 && pendingTodos.length === 0) return ''
  const lines: string[] = ['[Latest turn activity]']
  if (mutatedFiles.length > 0) lines.push(`Modified files: ${mutatedFiles.join(', ')}`)
  if (commands.length > 0) lines.push(`Commands run: ${commands.join(' | ')}`)
  if (failedTools > 0) lines.push(`Tool errors: ${String(failedTools)}`)
  if (pendingTodos.length > 0) lines.push(`Unfinished todos: ${pendingTodos.join('; ')}`)
  if (lines.length === 1) lines.push(`Tools executed: ${String(toolCount)}`)
  return lines.join('\n')
}

/**
 * Build the conversation tail one guess may read, filtering synthetic system injections
 * and noisy raw tool payloads while preserving recent real user/assistant turns and
 * a compact summary of the latest turn's tool activity.
 * @param messages - the session's derived messages, oldest first.
 * @param maxChars - character budget for the tail.
 * @returns the joined tail, newest messages last, or an empty string when nothing is readable.
 */
export function tailOf(messages: readonly Message[], maxChars: number): string {
  const activity = summarizeLatestTurnActivity(messages)
  const activityBudget = activity !== '' && maxChars > 400
    ? Math.min(activity.length, Math.floor(maxChars * 0.25))
    : 0
  const activityBlock = activityBudget > 0 ? activity.slice(0, activityBudget) : ''
  const dialogBudget = activityBlock === '' ? maxChars : maxChars - activityBlock.length - 2

  const parts: string[] = []
  let used = 0
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message === undefined) continue
    if (message.role !== 'user' && message.role !== 'assistant') continue
    if (isSyntheticUserMessage(message)) continue
    const text = extractTextContent(message.content, { trim: true })
    if (text === '') continue
    const separator = parts.length === 0 ? 0 : 1
    const perMessageCap = parts.length === 0
      ? dialogBudget
      : Math.min(dialogBudget - used - separator, Math.max(400, Math.floor(dialogBudget * 0.45)))
    if (perMessageCap <= 0) break
    const prefix = `${message.role}: `
    let line = `${prefix}${text}`
    if (used + separator + line.length > dialogBudget) {
      if (parts.length > 0) {
        const remaining = dialogBudget - used - separator - prefix.length
        if (remaining < 80) break
        line = `${prefix}${clipHeadTail(text, remaining)}`
      } else {
        line = `${prefix}${clipHeadTail(text, Math.max(0, dialogBudget - prefix.length))}`
      }
    }
    parts.unshift(line)
    used += separator + line.length
    if (parts.length >= 8) break
  }
  if (parts.length === 0) return ''
  return activityBlock === '' ? parts.join('\n') : `${activityBlock}\n\n${parts.join('\n')}`
}

/**
 * Whether any assistant message in the latest turn already used the in-turn tool route.
 * @param messages - the session's derived messages, oldest first.
 * @returns true when this turn carried the tool call, so no auxiliary call is needed.
 */
export function alreadySuggested(messages: readonly Message[]): boolean {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message === undefined) continue
    if (message.role === 'user' && !isSyntheticUserMessage(message)) return false
    if (message.role !== 'assistant') continue
    if (message.content.some(block => block.type === 'tool-call' && block.name === SUGGEST_TOOL_NAME)) return true
  }
  return false
}

/**
 * Resolve the route one guess runs on: the deployment's global override when it
 * names both halves, else the Session's own model, so an unconfigured install
 * guesses on the route the conversation already uses.
 * @param override - this deployment's global override fields, either possibly empty.
 * @param selection - the Session's current model selection, when it has one.
 * @returns the provider and model to call, or undefined when neither side names both.
 */
export function resolveRoute(
  override: Pick<Config, 'provider' | 'model'>,
  selection: Readonly<{ provider: string; model: string }> | undefined,
): { provider: string; model: string } | undefined {
  const provider = override.provider.trim() === '' ? selection?.provider : override.provider.trim()
  const model = override.model.trim() === '' ? selection?.model : override.model.trim()
  if (provider === undefined || provider === '' || model === undefined || model === '') return undefined
  return { provider, model }
}

/** Validate one positive execution bound. */
function positive(name: keyof Config, value: number): number {
  if (!Number.isInteger(value) || value <= 0) throw new Error(`next-prompt: ${name} must be a positive integer`)
  return value
}

/**
 * Register the in-turn tool and the idle-turn completion.
 * @param ctx - plugin context carrying the tool registry and the LLM service.
 * @param config - size, deadline, and read budget of one guess.
 */
/** Whether the session's latest turn ended abnormally (aborted/error), where suggesting a routine follow-up is unhelpful. */
function latestTurnFailed(session: Agent['session']): boolean {
  const events = (session as { snapshotEvents?: () => readonly unknown[] }).snapshotEvents?.()
  if (events === undefined) return false
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const ev = events[i] as { type?: unknown; data?: { reason?: { kind?: unknown } } } | undefined
    if (ev?.type === 'turn/end') {
      const kind = ev.data?.reason?.kind
      return kind === 'aborted' || kind === 'error' || kind === 'interrupted'
    }
    if (ev?.type === 'turn/start') return false
  }
  return false
}

export function apply(ctx: Context, config: Config): void {
  const maxOutputTokens = positive('maxOutputTokens', config.maxOutputTokens)
  const timeoutMs = positive('timeoutMs', config.timeoutMs)
  const maxInputChars = positive('maxInputChars', config.maxInputChars)
  const inFlight = new Set<SessionId>()

  const generate = async (agent: Agent): Promise<void> => {
    const session = agent.session
    // A subagent turn is not the user's conversation, and a second pass over the
    // same session would only overwrite the first answer.
    if (session.header.parentSession !== undefined || inFlight.has(session.id)) return
    if (latestTurnFailed(session)) return
    const messages = session.deriveMessages()
    if (alreadySuggested(messages)) return
    const tail = tailOf(messages, maxInputChars)
    if (tail === '') return
    const route = resolveRoute(config, agent.model.current())
    if (route === undefined) return
    inFlight.add(session.id)
    const controller = new AbortController()
    const timer = setTimeout(() => { controller.abort() }, timeoutMs)
    try {
      const options: GenerateOptions = {
        provider: route.provider,
        model: route.model,
        purpose: 'next-prompt',
        system: SYSTEM_PROMPT,
        messages: [{ role: 'user', content: [{ type: 'text', text: tail }] }],
        temperature: 0.2,
        maxTokens: maxOutputTokens,
        sessionId: session.id,
        signal: controller.signal,
      }
      let text = ''
      let fallbackText = ''
      for await (const chunk of ctx.llm.stream(options)) {
        if (chunk.type === 'text-delta') text += chunk.text
        else if (chunk.type === 'block-end' && chunk.block.type === 'text') fallbackText += chunk.block.text
      }
      const message = guessFromAnswer(text.trim() !== '' ? text : fallbackText)
      if (message !== undefined) appendPluginRecord(session, GUESS_RECORD, { message })
    } catch {
      // One failed auxiliary call leaves the composer exactly as it was.
    } finally {
      clearTimeout(timer)
      inFlight.delete(session.id)
    }
  }

  ctx.tools.register(defineTool({
    name: SUGGEST_TOOL_NAME,
    description:
      'Offer the single most likely next message the user will type into the empty composer. ' +
      'Call right before your final reply only when there is a concrete, high-signal follow-up ' +
      '(e.g. approving your plan, running tests, fixing a reported issue, or moving to the next item). ' +
      'Write strictly in the user’s voice and language, concise (typically 6–35 Chinese characters or 3–14 English words), ' +
      'never assistant-voice questions or generic filler ("好的"/"继续"/"ok"). Skip when the task is cleanly done, and never call from a subagent.',
    parameters: {
      message: {
        type: 'string',
        required: true,
        description: `One line, at most ${GUESS_CHARS} characters: the user's likely next message, with no quotes or label.`,
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: { message: { type: 'string', required: true } },
      },
      render: (_args, value) => [{
        type: 'text',
        text: `Noted as the next message to offer: ${value.message}`,
      }],
    },
    execute(args) {
      return Promise.resolve({ message: assertGuess(args.message) })
    },
    presentCall: args => ({
      card: 'generic',
      title: 'Suggest next message',
      kind: 'other',
      rawInput: args.message,
    }),
  }))

  ctx.on('agent/status', ({ agent }) => {
    if (agent.status !== 'idle') return
    void generate(agent)
  }, { global: true })
}
