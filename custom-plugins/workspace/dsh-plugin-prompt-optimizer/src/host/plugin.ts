/**
 * Prompt optimizer Host plugin: exposes POST /prompt-optimizer/api/optimize to rewrite a
 * composer draft using the session's active LLM route while preserving language and intent.
 */

import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type { GenerateOptions, StreamChunk } from '@deepseek-ai/dsh-llm'

import type {} from '@deepseek-ai/dsh-llm/types'

declare module '@deepseek-ai/dsh-llm/types' {
  interface LlmRequestPurposeMap {
    /** Auxiliary rewrite turning a rough user draft into a clearer prompt. */
    'prompt-optimizer': true
  }
}

/** Cordis plugin identity. */
export const name = 'prompt-optimizer'

/** Required Host services: HTTP route registry, session lookup, and native owner admission. */
export const inject = ['webServer', 'sessions', 'connection', 'connection:authentication']

/** Host-side bounds and optional global model override. */
export interface Config {
  /** Optional provider override; empty follows the Session or Harness default route. */
  readonly provider: string
  /** Optional model override; empty follows the Session or Harness default route. */
  readonly model: string
  /** Output token cap for one rewrite. */
  readonly maxOutputTokens: number
  /** Request deadline in milliseconds. */
  readonly timeoutMs: number
  /** Maximum draft character count accepted for optimization. */
  readonly maxInputChars: number
}

/** Validated configuration schema. */
export const Config: z<Config> = z.object({
  provider: z.string().default(''),
  model: z.string().default(''),
  maxOutputTokens: z.number().step(1).min(64).default(2048),
  timeoutMs: z.number().step(1).min(1000).default(25_000),
  maxInputChars: z.number().step(1).min(200).default(8_000),
})

/** Resolved provider/model pair dispatched through `ctx.llm`. */
export interface ModelRoute {
  readonly provider: string
  readonly model: string
}

/** System instruction that rewrites rough drafts into crisp, context-aware, actionable prompts. */
export const SYSTEM_PROMPT = [
  'You are an expert prompt editor for a coding and engineering AI agent.',
  'Rewrite the draft inside <user_draft> so it is clear, specific, well-structured, and immediately actionable.',
  'Rules:',
  '- Keep the exact same language and tone as <user_draft> (Simplified Chinese stays Simplified Chinese; English stays English).',
  '- Scale length to the task: keep short, focused requests concise (1–3 direct sentences); structure multi-part or ambiguous drafts into clear goals, constraints, and expected verification. Never bloat a simple prompt into generic boilerplate or persona roleplay ("你是一名资深专家…").',
  '- When <conversation_context> is provided, use it ONLY to disambiguate references ("这个报错", "刚才那个文件", "图3这个插件") with exact file paths, symbols, or terms already present in context. Do not copy unrelated history into the rewritten prompt.',
  '- Preserve every concrete requirement, file path, symbol name, error message, URL, @reference, /command, and attachment/image reference verbatim.',
  '- Do not invent unrequested features or answer the prompt yourself.',
  '- Output ONLY the rewritten prompt text, with no markdown fence, no XML tags, no label, and no explanation.',
].join('\n')

/**
 * Strip accidental leading labels, XML wrappers, or outer code fences from a model rewrite response.
 * @param raw - full text streamed from the LLM.
 * @returns cleaned rewritten prompt, or empty string when blank.
 */
export function cleanOptimizedPrompt(raw: string): string {
  let text = raw.trim()
  const fenced = /^```(?:markdown|md|text|prompt)?\r?\n([\s\S]*?)\r?\n```$/u.exec(text)
  if (fenced?.[1] !== undefined) text = fenced[1].trim()
  const xmlWrapped = /^<(?:optimized_prompt|rewritten_prompt|user_draft|prompt)>\s*([\s\S]*?)\s*<\/(?:optimized_prompt|rewritten_prompt|user_draft|prompt)>$/iu.exec(text)
  if (xmlWrapped?.[1] !== undefined) text = xmlWrapped[1].trim()
  text = text.replace(/^(?:优化后的提示词|改写后的提示词|优化结果|optimized prompt|rewritten prompt)\s*[:：]\s*/iu, '').trim()
  return text
}

interface SessionMessageLike {
  readonly role?: unknown
  readonly content?: unknown
  readonly source?: { readonly kind?: unknown }
}

interface SessionLike {
  readonly header?: { readonly cwd?: unknown }
  deriveMessages?(): readonly SessionMessageLike[]
  snapshotEvents?(): readonly unknown[]
}

function extractBlocksText(content: unknown): string {
  if (typeof content === 'string') return content.trim()
  if (!Array.isArray(content)) return ''
  const parts: string[] = []
  for (const block of content) {
    if (typeof block !== 'object' || block === null) continue
    const rec = block as { type?: unknown; text?: unknown }
    if (rec.type === 'text' && typeof rec.text === 'string' && rec.text.trim() !== '') {
      parts.push(rec.text.trim())
    }
  }
  return parts.join('\n').trim()
}

function isSyntheticMessage(msg: SessionMessageLike): boolean {
  if (msg.role !== 'user') return false
  const kind = msg.source?.kind
  if (typeof kind === 'string' && kind !== 'user') return true
  const text = extractBlocksText(msg.content)
  return text.startsWith('<system-reminder>') && text.endsWith('</system-reminder>')
}

/**
 * Extract compact recent conversation context (cwd + recent real user/assistant turns)
 * so the optimizer can resolve deictic references without bloating the rewrite.
 * @param session - active session object, when available.
 * @param maxChars - character cap for the background snippet.
 * @returns compact context text, or empty string when no prior conversation exists.
 */
export function buildSessionContext(session: SessionLike | undefined, maxChars = 2_000): string {
  if (session === undefined) return ''
  const lines: string[] = []
  let used = 0
  const cwd = typeof session.header?.cwd === 'string' ? session.header.cwd.trim() : ''
  if (cwd !== '') {
    const cwdLine = `Workspace: ${cwd}`
    lines.push(cwdLine)
    used += cwdLine.length + 1
  }
  const messages = session.deriveMessages?.() ?? []
  const recent: string[] = []
  const dialogBudget = Math.max(0, maxChars - used)
  let dialogUsed = 0
  for (let i = messages.length - 1; i >= 0 && recent.length < 4; i -= 1) {
    const msg = messages[i]
    if (msg === undefined || (msg.role !== 'user' && msg.role !== 'assistant')) continue
    if (isSyntheticMessage(msg)) continue
    const text = extractBlocksText(msg.content)
    if (text === '') continue
    const slice = text.length > 520 ? `${text.slice(0, 260).trimEnd()}\n…\n${text.slice(-240).trimStart()}` : text
    const entry = `${msg.role}: ${slice}`
    if (dialogUsed + entry.length + 1 > dialogBudget && recent.length > 0) break
    recent.unshift(entry.slice(0, dialogBudget - dialogUsed))
    dialogUsed += entry.length + 1
  }
  if (recent.length > 0) lines.push(...recent)
  return lines.join('\n')
}

/**
 * Build the optimizer user message combining optional read-only conversation context with the draft.
 * @param draft - raw user composer draft.
 * @param sessionContext - optional recent conversation summary.
 * @returns structured user prompt sent to the optimizer LLM.
 */
export function buildOptimizerUserMessage(draft: string, sessionContext: string): string {
  if (sessionContext.trim() === '') {
    return `<user_draft>\n${draft}\n</user_draft>`
  }
  return [
    '<conversation_context>',
    sessionContext.trim(),
    '</conversation_context>',
    '',
    '<user_draft>',
    draft,
    '</user_draft>',
  ].join('\n')
}

/**
 * Pick the model route for one optimization request: explicit plugin override, then live session
 * agent route, then latest session request/header route, then harness default selection.
 * @param override - optional config override.
 * @param sessionRoute - live or logged route of the active session.
 * @param defaultRoute - harness default route.
 * @returns resolved route or undefined when no provider/model pair is configured.
 */
export function resolvePromptRoute(
  override: Pick<Config, 'provider' | 'model'>,
  sessionRoute: ModelRoute | undefined,
  defaultRoute: ModelRoute | undefined,
): ModelRoute | undefined {
  const provider = override.provider.trim()
  const model = override.model.trim()
  if (provider !== '' && model !== '') return { provider, model }
  if (sessionRoute !== undefined && sessionRoute.provider !== '' && sessionRoute.model !== '') return sessionRoute
  if (defaultRoute !== undefined && defaultRoute.provider !== '' && defaultRoute.model !== '') return defaultRoute
  return undefined
}

interface HostRouteRegistrar {
  register(route: {
    kind: 'exact'
    path: string
    handler: (req: IncomingMessage, res: ServerResponse) => Promise<void> | void
  }): () => void
}

interface HostConnection {
  admit(req: IncomingMessage): { peer: { principal: { kind: string } } } | Record<string, unknown>
}

interface HostSessions {
  get(id: string): SessionLike | undefined
}

interface HostAgents {
  get(id: string): { options?: { provider?: unknown; model?: unknown } } | undefined
}

interface HostDefaultModel {
  currentSelection(): unknown
}

interface HostLlm {
  stream(options: GenerateOptions): AsyncIterable<StreamChunk>
}

function readRouteRecord(value: unknown): ModelRoute | undefined {
  if (value === null || typeof value !== 'object') return undefined
  const record = value as Record<string, unknown>
  const provider = typeof record.provider === 'string' ? record.provider.trim() : ''
  const model = typeof record.model === 'string' ? record.model.trim() : ''
  if (provider === '' || model === '') return undefined
  return { provider, model }
}

function sessionModelRoute(ctx: Context, sessionId: string): ModelRoute | undefined {
  const agents = ctx.get('agents') as HostAgents | undefined
  const live = readRouteRecord(agents?.get(sessionId)?.options)
  if (live !== undefined) return live
  const sessions = ctx.get('sessions') as HostSessions | undefined
  const events = sessions?.get(sessionId)?.snapshotEvents?.()
  if (events === undefined) return undefined
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const event = events[i] as { type?: unknown; data?: unknown } | undefined
    if (event?.type !== 'request/header') continue
    const route = readRouteRecord(event.data)
    if (route !== undefined) return route
  }
  return undefined
}

function defaultModelRoute(ctx: Context): ModelRoute | undefined {
  const service = ctx.get('agentDefaultModel') as HostDefaultModel | undefined
  const selection = service?.currentSelection()
  if (selection === null || typeof selection !== 'object') return undefined
  const record = selection as Record<string, unknown>
  return readRouteRecord(record) ?? readRouteRecord(record.route)
}

function writeJson(res: ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(text),
  })
  res.end(text)
}

async function readJsonBody(req: IncomingMessage, maxBytes: number): Promise<unknown> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    const buf = typeof chunk === 'string' ? Buffer.from(chunk) : chunk as Buffer
    size += buf.length
    if (size > maxBytes) throw new Error('payload-too-large')
    chunks.push(buf)
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

/**
 * Mount the authenticated prompt-optimization HTTP route.
 * @param ctx - Host Cordis context.
 * @param config - validated plugin configuration.
 */
export function apply(ctx: Context, config: Config): void {
  const webServer = ctx.get('webServer') as HostRouteRegistrar | undefined
  const connection = ctx.get('connection') as HostConnection | undefined
  if (webServer === undefined || connection === undefined) return

  const isOwner = (req: IncomingMessage): boolean => {
    const admission = connection.admit(req)
    return 'peer' in admission && (admission as { peer?: { principal?: { kind?: string } } }).peer?.principal?.kind === 'owner'
  }

  ctx.effect(() => webServer.register({
    kind: 'exact',
    path: '/prompt-optimizer/api/optimize',
    handler: async (req, res) => {
      if (!isOwner(req)) {
        writeJson(res, 403, { ok: false, error: { code: 'forbidden', message: 'forbidden' } })
        return
      }
      if (req.method !== 'POST') {
        writeJson(res, 405, { ok: false, error: { code: 'method-not-allowed', message: 'POST required' } })
        return
      }
      let payload: unknown
      try {
        payload = await readJsonBody(req, Math.max(16_384, config.maxInputChars * 4))
      } catch (error) {
        const tooLarge = error instanceof Error && error.message === 'payload-too-large'
        writeJson(res, tooLarge ? 413 : 400, {
          ok: false,
          error: { code: tooLarge ? 'too-large' : 'bad-request', message: tooLarge ? 'Prompt is too long' : 'Invalid JSON body' },
        })
        return
      }
      const record = (payload !== null && typeof payload === 'object' ? payload : {}) as {
        sessionId?: unknown
        prompt?: unknown
      }
      const prompt = typeof record.prompt === 'string' ? record.prompt.trim() : ''
      const sessionId = typeof record.sessionId === 'string' ? record.sessionId : ''
      if (prompt === '') {
        writeJson(res, 400, { ok: false, error: { code: 'empty-prompt', message: 'Prompt cannot be empty' } })
        return
      }
      if (prompt.length > config.maxInputChars) {
        writeJson(res, 400, { ok: false, error: { code: 'prompt-too-long', message: `Prompt exceeds ${String(config.maxInputChars)} characters` } })
        return
      }
      const llm = ctx.get('llm') as HostLlm | undefined
      if (llm === undefined) {
        writeJson(res, 503, { ok: false, error: { code: 'llm-unavailable', message: 'LLM service is unavailable' } })
        return
      }
      const route = resolvePromptRoute(
        config,
        sessionId === '' ? undefined : sessionModelRoute(ctx, sessionId),
        defaultModelRoute(ctx),
      )
      if (route === undefined) {
        writeJson(res, 503, { ok: false, error: { code: 'no-model', message: 'No model is configured for optimization' } })
        return
      }

      const sessions = ctx.get('sessions') as HostSessions | undefined
      const session = sessionId === '' ? undefined : sessions?.get(sessionId)
      const sessionContext = buildSessionContext(session)
      const userMessage = buildOptimizerUserMessage(prompt, sessionContext)

      const controller = new AbortController()
      const timer = setTimeout(() => { controller.abort() }, config.timeoutMs)
      try {
        let output = ''
        let fallbackOutput = ''
        let streamError: string | undefined
        for await (const chunk of llm.stream({
          provider: route.provider,
          model: route.model,
          purpose: 'prompt-optimizer',
          system: SYSTEM_PROMPT,
          messages: [{ role: 'user', content: [{ type: 'text', text: userMessage }] }],
          temperature: 0.25,
          maxTokens: config.maxOutputTokens,
          signal: controller.signal,
        })) {
          if (chunk.type === 'text-delta') output += chunk.text
          else if (chunk.type === 'block-end' && chunk.block.type === 'text') fallbackOutput += chunk.block.text
          else if (chunk.type === 'finish' && chunk.reason.kind === 'error') {
            streamError = chunk.reason.failure.message
          }
        }
        const optimized = cleanOptimizedPrompt(output.trim() !== '' ? output : fallbackOutput)
        if (optimized === '') {
          writeJson(res, 502, {
            ok: false,
            error: {
              code: streamError !== undefined ? 'optimize-failed' : 'empty-response',
              message: streamError ?? 'Model returned an empty rewrite',
            },
          })
          return
        }
        writeJson(res, 200, {
          ok: true,
          value: { optimized, provider: route.provider, model: route.model },
        })
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        writeJson(res, 502, { ok: false, error: { code: 'optimize-failed', message } })
      } finally {
        clearTimeout(timer)
      }
    },
  }), 'dsh-plugin-prompt-optimizer: route')
}
