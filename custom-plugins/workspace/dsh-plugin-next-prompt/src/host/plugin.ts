/** Offer one user-voice suggestion through the model tool or a turn-scoped auxiliary request. */
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { GenerateOptions, Message, TextBlockPhase } from '@deepseek-ai/dsh-llm'
import { extractTextContent } from '@deepseek-ai/dsh-llm/message'
import type { Session } from '@deepseek-ai/dsh-session'
import { appendPluginRecord } from '@deepseek-ai/dsh-session-store'
import { defineTool, ToolArgsError } from '@deepseek-ai/dsh-tools'

import { clipHeadTail, composeTail, isSyntheticUserMessage, requestText, SUGGEST_TOOL_NAME, TurnActivity } from './context.ts'

export { SUGGEST_TOOL_NAME, summarizeLatestTurnActivity, tailOf } from './context.ts'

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
  /** Minimum visible reply length for speculation; zero waits for idle. */
  readonly prewarmMinChars: number
}

export const Config: z<Config> = z.object({
  provider: z.string().default(''),
  model: z.string().default(''),
  maxOutputTokens: z.number().step(1).min(16).default(512),
  timeoutMs: z.number().step(1).min(1).default(15_000),
  prewarmMinChars: z.number().step(1).min(0).default(32),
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

/** One in-memory attempt, never a Session record until the owning turn settles. */
interface Prediction {
  readonly prefix: string
  readonly controller: AbortController
  readonly result: Promise<string | undefined>
}

class Turn {
  readonly activity = new TurnActivity()
  readonly requests: string[] = []
  attempt: { id: string; text: string; phase: TextBlockPhase | undefined } | undefined
  prediction: Prediction | undefined
  signal: AbortSignal | undefined
  warmed = false
  phase: 'running' | 'completed' | 'publishing' = 'running'
  finalText = ''

  constructor(readonly number: number) {}

  invalidate(): void {
    this.attempt = undefined
    this.prediction?.controller.abort()
    this.prediction = undefined
  }
}

/** Unmarked providers can emit progress notes before a tool call. */
function readyToWarm(text: string, phase: TextBlockPhase | undefined, minimum: number): boolean {
  if (text.length < minimum) return false
  if (!phase && /^(?:我(?:先|会|将|正在)|接下来我|让我|I(?:'ll| will| am going to)|Let me)/iu.test(text)) return false
  return text.length >= 2 * minimum || /[。！？\n]|[.!?](?:\s|$)/u.test(text)
}

/** A later outcome, correction or question can change what the user should ask next. */
function consistent(prefix: string, finalText: string): boolean {
  if (!finalText.startsWith(prefix)) return false
  if (prefix === finalText) return true
  const changes = /[?？]|失败|报错|未通过|已通过|通过了|(?:测试|构建|验证|检查|编译|全部|均)通过|阻塞|未完成|未验证|已验证|已修复|待确认|下一步|但是|不过|\b(?:failed|passed|blocked|unverified|instead|however|next steps?)\b/giu
  for (const match of finalText.matchAll(changes)) {
    if (match.index + match[0].length > prefix.length) return false
  }
  return true
}

/** @param ctx - plugin owner. @param config - model route and per-request limits. */
export function apply(ctx: Context, config: Config): void {
  const maxOutputTokens = positive('maxOutputTokens', config.maxOutputTokens)
  const timeoutMs = positive('timeoutMs', config.timeoutMs)
  const maxInputChars = positive('maxInputChars', config.maxInputChars)
  const turns = new Map<Session, Turn>()
  const pending = new Set<Promise<unknown>>()

  function discard(session: Session): void {
    const turn = turns.get(session)
    turns.delete(session)
    turn?.invalidate()
  }

  async function predict(options: GenerateOptions, controller: AbortController): Promise<string | undefined> {
    const timer = setTimeout(() => { controller.abort() }, timeoutMs)
    try {
      let text = ''
      let fallbackText = ''
      for await (const chunk of ctx.llm.stream(options)) {
        if (options.signal?.aborted) return
        if (chunk.type === 'text-delta') text += chunk.text
        else if (chunk.type === 'block-end' && chunk.block.type === 'text') fallbackText += chunk.block.text
        else if (chunk.type === 'finish' && chunk.reason.kind !== 'stop') return
      }
      return guessFromAnswer(text.trim() !== '' ? text : fallbackText)
    } catch (error) {
      if (!options.signal?.aborted) ctx.logger.warn('Next-prompt completion failed: %s', error instanceof Error ? error.name : 'unknown')
      return undefined
    } finally {
      clearTimeout(timer)
    }
  }

  function start(agent: Agent, turn: Turn, prefix: string): Prediction | undefined {
    const route = resolveRoute(config, agent.model.current())
    if (!route) return
    const session = agent.session
    const tail = composeTail(session.deriveMessages(), maxInputChars, turn.activity.summary(), turn.requests, prefix || turn.finalText)
    if (!tail) return
    const controller = new AbortController()
    const result = predict({
      ...route,
      purpose: 'next-prompt',
      system: prefix ? SYSTEM_PROMPT + '\nThe last reply is still streaming. Suggest only a follow-up supported by the visible outcome; never assume pending work succeeded.' : SYSTEM_PROMPT,
      messages: [{ role: 'user', content: [{ type: 'text', text: tail }] }],
      temperature: 0.2,
      maxTokens: maxOutputTokens,
      sessionId: session.id,
      signal: turn.signal ? AbortSignal.any([controller.signal, turn.signal]) : controller.signal,
    }, controller)
    pending.add(result)
    void result.finally(() => { pending.delete(result) })
    return { prefix, controller, result }
  }

  async function publish(agent: Agent, turn: Turn): Promise<void> {
    const session = agent.session
    try {
      const job = turn.prediction ?? start(agent, turn, '')
      if (!job) return
      turn.prediction = job
      const message = await job.result
      if (!message || turn.signal?.aborted || job.controller.signal.aborted || turns.get(session) !== turn || agent.status !== 'idle') return
      appendPluginRecord(session, GUESS_RECORD, { message })
    } catch (error) {
      ctx.logger.warn('Next-prompt publication failed: %s', error instanceof Error ? error.name : 'unknown')
    } finally {
      if (turns.get(session) === turn) turns.delete(session)
    }
  }

  ctx.effect(() => async () => {
    for (const session of turns.keys()) discard(session)
    await Promise.allSettled(pending)
  }, 'next-prompt: cancel and drain predictions')

  ctx.on('session/event', (session, event) => {
    if (event.type === 'turn/start') {
      discard(session)
      if (session.header.parentSession === undefined) turns.set(session, new Turn(event.data.turn))
      return
    }
    const turn = turns.get(session)
    if (!turn) return
    switch (event.type) {
      case 'user/message': {
        const text = requestText(event.data, maxInputChars)
        if (!text) return
        turn.invalidate()
        turn.requests.splice(1)
        turn.requests.push(text)
        break
      }
      case 'tool/call':
        if (event.data.name === SUGGEST_TOOL_NAME) return discard(session)
        turn.invalidate()
        turn.activity.call(event.data.callId, event.data.name, event.data.arguments)
        break
      case 'tool/result':
        turn.invalidate()
        turn.activity.result(event.data.message.toolCallId, event.data.message.isError === true)
        break
      case 'model/selection':
      case 'assistant/attempt':
      case 'step/start':
        turn.finalText = ''
        turn.invalidate()
        break
      case 'assistant/message': {
        const blocks = event.data.message.content
        if (blocks.some(block => block.type === 'tool-call' && block.name === SUGGEST_TOOL_NAME)) return discard(session)
        if (event.data.interrupted || blocks.some(block => block.type === 'tool-call')) {
          turn.invalidate()
          return
        }
        const text = extractTextContent(blocks.filter(block => block.type === 'text' && block.phase !== 'commentary'), { trim: true })
        if (turn.prediction && !consistent(turn.prediction.prefix, text)) turn.invalidate()
        turn.finalText = clipHeadTail(text, maxInputChars)
        break
      }
      case 'turn/end':
        if (event.data.turn !== turn.number || event.data.reason.kind !== 'completed' || !turn.finalText) return discard(session)
        turn.phase = 'completed'
        break
    }
  }, { global: true })

  ctx.on('agent/pre-step', ({ agent, signal }, next) => {
    const turn = turns.get(agent.session)
    if (turn) turn.signal = signal
    return next()
  }, { global: true })

  ctx.on('agent/assistant-stream', ({ agent, frame }) => {
    const turn = turns.get(agent.session)
    if (!turn || turn.phase !== 'running' || !config.prewarmMinChars || turn.signal?.aborted) return
    if (frame.type === 'start') {
      if (frame.turn !== turn.number) return
      turn.invalidate()
      if (!turn.warmed) turn.attempt = { id: frame.attemptId, text: '', phase: undefined }
      return
    }
    const attempt = turn.attempt
    if (!attempt || attempt.id !== frame.attemptId) return
    if (frame.type === 'end') {
      turn.attempt = undefined
      if (frame.outcome.kind !== 'committed' || frame.outcome.eventType !== 'assistant/message') turn.invalidate()
      return
    }
    const chunk = frame.chunk
    if (chunk.type === 'tool-call-delta' || (chunk.type === 'block-start' && chunk.blockType === 'tool-call')) {
      turn.invalidate()
      return
    }
    if (chunk.type === 'block-start' && chunk.blockType === 'text') {
      attempt.phase = chunk.phase
      attempt.text = ''
    }
    if (chunk.type !== 'text-delta' || attempt.phase === 'commentary' || turn.warmed) return
    // A single oversized block already contains its conclusion. Let idle keep both ends.
    if (attempt.text.length + chunk.text.length > maxInputChars) {
      turn.attempt = undefined
      return
    }
    attempt.text += chunk.text
    const prefix = attempt.text.trim()
    if (!readyToWarm(prefix, attempt.phase, config.prewarmMinChars)) return
    turn.warmed = true
    try {
      turn.prediction = start(agent, turn, prefix)
    } catch (error) {
      ctx.logger.warn('Next-prompt prewarm failed: %s', error instanceof Error ? error.name : 'unknown')
    }
  }, { global: true })

  ctx.on('agent/status', ({ agent, status }) => {
    const turn = turns.get(agent.session)
    if (turn?.phase !== 'completed') return
    if (status !== 'idle') return discard(agent.session)
    turn.phase = 'publishing'
    const work = publish(agent, turn)
    pending.add(work)
    void work.finally(() => { pending.delete(work) })
  }, { global: true })
  ctx.on('agent/inbox/inserted', ({ agent, message }) => {
    if (isSyntheticUserMessage(message)) return
    if (agent.status === 'idle') discard(agent.session)
    else turns.get(agent.session)?.invalidate()
  }, { global: true })
  ctx.on('agent/disposed', ({ agent }) => { discard(agent.session) }, { global: true })
  ctx.on('session/disposed', discard, { global: true })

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
}
