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
  maxOutputTokens: z.number().step(1).min(16).default(96),
  timeoutMs: z.number().step(1).min(1).default(15_000),
  maxInputChars: z.number().step(1).min(200).default(4_000),
})

/** What the completion is asked, mirroring the tool's own instruction. */
export const SYSTEM_PROMPT = [
  'You name the message the user is most likely to send next in this conversation.',
  'Answer with one short line in the language the user writes in, exactly as they would type it.',
  'No quotes, no label, no explanation, no code block.',
  'If nothing likely comes next, answer NONE.',
].join('\n')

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
 * Read one completion as a guess.
 * @param text - the model's whole answer.
 * @returns the first meaningful line, at most {@link GUESS_CHARS} characters, or undefined.
 */
export function guessFromAnswer(text: string): string | undefined {
  const line = text.split('\n').map(part => part.trim()).find(part => part !== '' && !part.startsWith('```'))
  if (line === undefined) return undefined
  // A model may still label the line; strip the labels both languages use.
  let guess = line.replace(/^(?:next message|下一条消息|下一条|suggestion|用户|user|建议)\s*[:：]\s*/iu, '').trim()
  const quoted = /^(["'`“‘「『])(.*)(["'`”’」』])$/u.exec(guess)
  if (quoted !== null) guess = quoted[2]?.trim() ?? ''
  if (guess === '' || /^none\.?$/iu.test(guess)) return undefined
  return [...guess].slice(0, GUESS_CHARS).join('')
}

/**
 * Build the conversation tail one guess may read.
 * @param messages - the session's derived messages, oldest first.
 * @param maxChars - character budget for the tail.
 * @returns the joined tail, newest messages last, or an empty string when nothing is readable.
 */
export function tailOf(messages: readonly Message[], maxChars: number): string {
  const parts: string[] = []
  let used = 0
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message === undefined) continue
    const text = extractTextContent(message.content, { trim: true })
    if (text === '') continue
    const separator = parts.length === 0 ? 0 : 1
    let line = `${message.role}: ${text}`
    if (used + separator + line.length > maxChars) {
      if (parts.length > 0) break
      // The newest message alone exceeds the budget: send its head rather than nothing.
      line = line.slice(0, maxChars)
    }
    parts.unshift(line)
    used += separator + line.length
  }
  return parts.join('\n')
}

/**
 * Whether the last assistant message already used the in-turn route.
 * @param messages - the session's derived messages, oldest first.
 * @returns true when this turn carried the tool call, so no auxiliary call is needed.
 */
export function alreadySuggested(messages: readonly Message[]): boolean {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message === undefined || message.role !== 'assistant') continue
    return message.content.some(block => block.type === 'tool-call' && block.name === SUGGEST_TOOL_NAME)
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
        maxTokens: maxOutputTokens,
        sessionId: session.id,
        signal: controller.signal,
      }
      let text = ''
      for await (const chunk of ctx.llm.stream(options)) {
        if (chunk.type === 'text-delta') text += chunk.text
      }
      const message = guessFromAnswer(text)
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
      'Offer the message the user is most likely to send next. Call it in every turn, right before ' +
      'your final reply, with one short line in the language the user writes in, phrased as they ' +
      'would type it. It fills the empty composer and is never sent. Skip it when nothing likely ' +
      'comes next, and never call it from a subagent.',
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
