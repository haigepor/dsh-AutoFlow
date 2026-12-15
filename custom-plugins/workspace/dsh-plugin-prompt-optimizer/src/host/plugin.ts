/**
 * Prompt optimizer Host plugin: exposes POST /prompt-optimizer/api/optimize to rewrite a
 * composer draft using the session's active LLM route while preserving language and intent.
 */

import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type { GenerateOptions, StreamChunk } from '@deepseek-ai/dsh-llm'

declare module '@deepseek-ai/dsh-llm' {
  interface LlmRequestPurposeMap {
    /** Auxiliary rewrite turning a rough user draft into a clearer prompt. */
    'prompt-optimizer': true
  }
}

/** Cordis plugin identity. */
export const name = 'prompt-optimizer'

/** Required Host services: HTTP route registry, session lookup, and native owner admission. */
export const inject = ['webServer', 'sessions', 'connection', 'connection.authentication']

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
  maxOutputTokens: z.number().step(1).min(64).default(1024),
  timeoutMs: z.number().step(1).min(1000).default(25_000),
  maxInputChars: z.number().step(1).min(200).default(8_000),
})

/** Resolved provider/model pair dispatched through `ctx.llm`. */
export interface ModelRoute {
  readonly provider: string
  readonly model: string
}

/** System instruction that rewrites rough drafts into clear, actionable prompts without changing intent. */
export const SYSTEM_PROMPT = [
  'You are an expert prompt editor for a coding and productivity AI assistant.',
  'Rewrite the user draft so it is clearer, better structured, specific, and immediately actionable.',
  'Rules:',
  '- Keep the exact same language as the user draft (e.g. Simplified Chinese stays Simplified Chinese; English stays English).',
  '- Preserve every concrete requirement, file path, symbol name, URL, quote, and constraint.',
  '- Do not invent unrequested features or answer the prompt yourself.',
  '- Return ONLY the rewritten prompt text, with no markdown fence, no label, and no explanation.',
].join('\n')

/**
 * Strip accidental leading labels or outer code fences from a model rewrite response.
 * @param raw - full text streamed from the LLM.
 * @returns cleaned rewritten prompt, or empty string when blank.
 */
export function cleanOptimizedPrompt(raw: string): string {
  let text = raw.trim()
  const fenced = /^```(?:markdown|md|text|prompt)?\r?\n([\s\S]*?)\r?\n```$/u.exec(text)
  if (fenced?.[1] !== undefined) text = fenced[1].trim()
  text = text.replace(/^(?:优化后的提示词|改写后的提示词|优化结果|optimized prompt|rewritten prompt)\s*[:：]\s*/iu, '').trim()
  return text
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
  get(id: string): { snapshotEvents?(): readonly unknown[] } | undefined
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

      const controller = new AbortController()
      const timer = setTimeout(() => { controller.abort() }, config.timeoutMs)
      try {
        let output = ''
        for await (const chunk of llm.stream({
          provider: route.provider,
          model: route.model,
          purpose: 'prompt-optimizer',
          system: SYSTEM_PROMPT,
          messages: [{ role: 'user', content: [{ type: 'text', text: prompt }] }],
          maxTokens: config.maxOutputTokens,
          signal: controller.signal,
        })) {
          if (chunk.type === 'text-delta') output += chunk.text
        }
        const optimized = cleanOptimizedPrompt(output)
        if (optimized === '') {
          writeJson(res, 502, { ok: false, error: { code: 'empty-response', message: 'Model returned an empty rewrite' } })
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
