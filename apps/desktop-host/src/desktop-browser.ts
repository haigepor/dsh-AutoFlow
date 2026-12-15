/**
 * Desktop Host bridge and model-facing tools for controlling the built-in Electron Sidebar Browser.
 * Sends validated `desktop-browser` control requests over the child-process IPC channel to Electron Main,
 * which drives only isolated Sidebar Browser `<webview>` guests via `webContents.debugger`.
 */
import type { Context } from '@deepseek-ai/cordis'
import type { ImageAttachmentRef, SaveImageAttachment } from '@deepseek-ai/dsh-attachment'
import type { ContentBlock } from '@deepseek-ai/dsh-llm'
import { defineTool } from '@deepseek-ai/dsh-tools'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import type {
  DesktopBrowserHostMessage,
  DesktopBrowserHostRequest,
  DesktopBrowserMainReply,
} from './types.ts'

interface PendingRequest {
  resolve(value: unknown): void
  reject(error: Error): void
}

/** Injectable IPC transport used by {@link DesktopBrowserClient} (defaults to Node `process`). */
export interface DesktopBrowserTransport {
  readonly connected: boolean
  send(message: DesktopBrowserHostMessage, callback: (error: Error | null) => void): void
  onMessage(listener: (message: unknown) => void): () => void
  onDisconnect(listener: () => void): () => void
}

function defaultProcessTransport(): DesktopBrowserTransport {
  return {
    get connected() {
      return process.connected && process.send !== undefined
    },
    send(message, callback) {
      if (!process.connected || process.send === undefined) {
        callback(new Error('Desktop Sidebar Browser IPC channel is unavailable'))
        return
      }
      process.send(message, callback)
    },
    onMessage(listener) {
      process.on('message', listener)
      return () => { process.off('message', listener) }
    },
    onDisconnect(listener) {
      process.on('disconnect', listener)
      return () => { process.off('disconnect', listener) }
    },
  }
}

function parseReply(message: unknown): DesktopBrowserMainReply | 'other' | 'malformed' {
  if (typeof message !== 'object' || message === null || !('type' in message) || message.type !== 'desktop-browser') {
    return 'other'
  }
  if (!('requestId' in message) || typeof message.requestId !== 'number' || !Number.isSafeInteger(message.requestId)) {
    return 'malformed'
  }
  if ('error' in message && message.error !== undefined && typeof message.error !== 'string') {
    return 'malformed'
  }
  return message as DesktopBrowserMainReply
}

/**
 * Correlates Desktop Host browser commands with Electron Main replies over `stdio[3]` IPC.
 */
export class DesktopBrowserClient {
  private nextRequestId = 1
  private readonly pending = new Map<number, PendingRequest>()
  private closed = false
  private readonly offMessage: () => void
  private readonly offDisconnect: () => void

  /** @param transport - Child-process IPC transport; defaults to the live Node `process` channel. */
  constructor(private readonly transport: DesktopBrowserTransport = defaultProcessTransport()) {
    this.offMessage = transport.onMessage((message) => { this.receive(message) })
    this.offDisconnect = transport.onDisconnect(() => { this.dispose() })
  }

  /** Stop listening and reject any in-flight requests. */
  dispose(): void {
    if (this.closed) return
    this.closed = true
    this.offMessage()
    this.offDisconnect()
    for (const item of this.pending.values()) {
      item.reject(new Error('Desktop Sidebar Browser disconnected'))
    }
    this.pending.clear()
  }

  private receive(message: unknown): void {
    const parsed = parseReply(message)
    if (parsed === 'other') return
    if (parsed === 'malformed') {
      this.dispose()
      return
    }
    const pending = this.pending.get(parsed.requestId)
    if (pending === undefined) return
    if (parsed.error === undefined) pending.resolve(parsed.value)
    else pending.reject(new Error(parsed.error))
  }

  /**
   * Send one control request to Electron Main and await its correlated reply.
   * @param request - Browser operation payload.
   * @param timeoutMs - Maximum wait duration in milliseconds.
   * @param signal - Optional cooperative cancellation signal.
   * @returns Electron Main's reply payload.
   */
  async request(request: DesktopBrowserHostRequest, timeoutMs = 20_000, signal?: AbortSignal): Promise<unknown> {
    if (this.closed) throw new Error('Desktop Sidebar Browser disconnected')
    if (signal?.aborted) throw new Error('Browser action aborted')
    const requestId = this.nextRequestId++
    let timer: ReturnType<typeof setTimeout> | undefined
    let onAbort: (() => void) | undefined
    try {
      return await new Promise<unknown>((resolve, reject) => {
        if (!this.transport.connected) {
          reject(new Error('Desktop Sidebar Browser is only available inside the Electron desktop app'))
          return
        }
        this.pending.set(requestId, { resolve, reject })
        timer = setTimeout(() => { reject(new Error('Desktop Sidebar Browser request timed out')) }, timeoutMs)
        timer.unref()
        if (signal !== undefined) {
          onAbort = () => { reject(new Error('Browser action aborted')) }
          signal.addEventListener('abort', onAbort, { once: true })
        }
        const message: DesktopBrowserHostMessage = { type: 'desktop-browser', requestId, request }
        this.transport.send(message, (error) => { if (error !== null) reject(error) })
      })
    } finally {
      clearTimeout(timer)
      if (signal !== undefined && onAbort !== undefined) signal.removeEventListener('abort', onAbort)
      this.pending.delete(requestId)
    }
  }
}

function asRecord(value: unknown, label: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`Invalid Desktop Sidebar Browser reply for ${label}`)
  }
  return value as Record<string, unknown>
}

function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback
}

function asNumber(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function asBoolean(value: unknown, fallback = false): boolean {
  return typeof value === 'boolean' ? value : fallback
}

function textBlocks(text: string): ContentBlock[] {
  return [{ type: 'text', text }]
}

function parseImageAttachmentRef(value: unknown): ImageAttachmentRef | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  const record = value as Record<string, unknown>
  if (typeof record.attachmentId !== 'string' || typeof record.mediaType !== 'string'
    || typeof record.bytes !== 'number' || typeof record.width !== 'number' || typeof record.height !== 'number') {
    return undefined
  }
  if (record.mediaType !== 'image/png' && record.mediaType !== 'image/jpeg'
    && record.mediaType !== 'image/webp' && record.mediaType !== 'image/gif') {
    return undefined
  }
  return {
    attachmentId: record.attachmentId as ImageAttachmentRef['attachmentId'],
    mediaType: record.mediaType,
    bytes: record.bytes,
    width: record.width,
    height: record.height,
    ...typeof record.name === 'string' ? { name: record.name } : {},
  }
}

/**
 * Construct the model-facing built-in Sidebar Browser tool definitions backed by {@link DesktopBrowserClient}.
 * @param client - Active Desktop Browser IPC client.
 * @param saveImage - Optional attachment saver so `browser_screenshot` returns a vision-ready image block.
 * @returns Tool definitions ready for `ctx.tools.register()`.
 */
export function createDesktopBrowserTools(
  client: DesktopBrowserClient,
  saveImage?: (input: SaveImageAttachment) => Promise<ImageAttachmentRef>,
): ToolDefinition[] {
  const openTool = defineTool({
    name: 'browser_open',
    description: 'Open or navigate the built-in Desktop Sidebar Browser tab to an HTTP(S) URL. Automatically opens the right-sidebar Browser panel in the current session if no browser tab is open yet. Use browser_snapshot afterwards to inspect interactive @e1 element refs.',
    host: 'independent',
    timeoutMs: 30_000,
    parameters: {
      url: { type: 'string', required: true, description: 'Target HTTP(S) URL or localhost address (e.g. https://example.com or localhost:3000).' },
      newTab: { type: 'boolean', description: 'When true, open a fresh browser tab instead of navigating the active one.' },
      timeoutMs: { type: 'integer', description: 'Optional page load wait timeout in milliseconds (500-60000).' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          url: { type: 'string', required: true },
          title: { type: 'string', required: true },
          loading: { type: 'boolean', required: true },
        },
      },
      render: (_args, value) => textBlocks(
        `Opened built-in Sidebar Browser:\nURL: ${value.url}\nTitle: ${value.title || '(untitled)'}${value.loading ? '\nStatus: still loading' : ''}`,
      ),
    },
    async execute(args, exec) {
      const sessionId = exec.agent?.session.id
      const reply = asRecord(await client.request({
        op: 'open',
        ...sessionId === undefined ? {} : { sessionId },
        url: args.url,
        ...args.newTab === undefined ? {} : { newTab: args.newTab },
        ...args.timeoutMs === undefined ? {} : { timeoutMs: args.timeoutMs },
      }, Math.max(25_000, (args.timeoutMs ?? 15_000) + 10_000), exec.signal), 'open')
      return {
        url: asString(reply.url, args.url),
        title: asString(reply.title),
        loading: asBoolean(reply.loading),
      }
    },
  })

  const snapshotTool = defineTool({
    name: 'browser_snapshot',
    description: 'Read a compact interactive snapshot of the active built-in Desktop Sidebar Browser page with @e1, @e2, ... element references (buttons, links, inputs, headings, and visible text excerpt). Always call this before browser_click or browser_fill.',
    host: 'independent',
    timeoutMs: 20_000,
    parameters: {
      interactiveOnly: { type: 'boolean', description: 'When true, omit headings and body text excerpt and return only interactive @eN elements.' },
      maxChars: { type: 'integer', description: 'Maximum characters to return (500-40000, default 12000).' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          url: { type: 'string', required: true },
          title: { type: 'string', required: true },
          refCount: { type: 'integer', required: true },
          truncated: { type: 'boolean', required: true },
          snapshot: { type: 'string', required: true },
        },
      },
      render: (_args, value) => textBlocks(value.snapshot),
    },
    async execute(args, exec) {
      const sessionId = exec.agent?.session.id
      const reply = asRecord(await client.request({
        op: 'snapshot',
        ...sessionId === undefined ? {} : { sessionId },
        ...args.interactiveOnly === undefined ? {} : { interactiveOnly: args.interactiveOnly },
        ...args.maxChars === undefined ? {} : { maxChars: args.maxChars },
      }, 20_000, exec.signal), 'snapshot')
      return {
        url: asString(reply.url),
        title: asString(reply.title),
        refCount: Math.trunc(asNumber(reply.refCount)),
        truncated: asBoolean(reply.truncated),
        snapshot: asString(reply.snapshot),
      }
    },
  })

  const clickTool = defineTool({
    name: 'browser_click',
    description: 'Click an element in the built-in Desktop Sidebar Browser using a @eN ref from browser_snapshot or a CSS selector. Scrolls the element into view and dispatches trusted Chromium mouse events.',
    host: 'independent',
    timeoutMs: 20_000,
    parameters: {
      ref: { type: 'string', description: 'Element ref from browser_snapshot, e.g. "@e3".' },
      selector: { type: 'string', description: 'CSS selector fallback when ref is not provided.' },
      doubleClick: { type: 'boolean', description: 'When true, send a double click.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          clicked: { type: 'string', required: true },
          tag: { type: 'string', required: true },
          label: { type: 'string', required: true },
          url: { type: 'string', required: true },
          title: { type: 'string', required: true },
        },
      },
      render: (_args, value) => textBlocks(
        `Clicked ${value.clicked}${value.label ? ` (${value.label})` : ''}.\nURL: ${value.url}\nTitle: ${value.title}`,
      ),
    },
    async execute(args, exec) {
      if (args.ref === undefined && args.selector === undefined) {
        throw new Error('browser_click requires either ref (e.g. "@e1") or selector')
      }
      const sessionId = exec.agent?.session.id
      const reply = asRecord(await client.request({
        op: 'click',
        ...sessionId === undefined ? {} : { sessionId },
        ...args.ref === undefined ? {} : { ref: args.ref },
        ...args.selector === undefined ? {} : { selector: args.selector },
        ...args.doubleClick === undefined ? {} : { doubleClick: args.doubleClick },
      }, 20_000, exec.signal), 'click')
      return {
        clicked: asString(reply.clicked, args.ref ?? args.selector ?? ''),
        tag: asString(reply.tag),
        label: asString(reply.label),
        url: asString(reply.url),
        title: asString(reply.title),
      }
    },
  })

  const fillTool = defineTool({
    name: 'browser_fill',
    description: 'Focus and type text into an input, textarea, or contenteditable element in the built-in Desktop Sidebar Browser by @eN ref or CSS selector. Uses Chromium Input.insertText so Unicode/CJK and React/Vue controlled inputs work reliably.',
    host: 'independent',
    timeoutMs: 20_000,
    parameters: {
      ref: { type: 'string', description: 'Element ref from browser_snapshot, e.g. "@e2".' },
      selector: { type: 'string', description: 'CSS selector fallback when ref is not provided.' },
      value: { type: 'string', required: true, description: 'Text to type into the target field.' },
      clear: { type: 'boolean', description: 'Clear existing text before typing (defaults to true).' },
      submit: { type: 'boolean', description: 'Press Enter after typing (defaults to false).' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          filled: { type: 'string', required: true },
          length: { type: 'integer', required: true },
          submitted: { type: 'boolean', required: true },
          url: { type: 'string', required: true },
        },
      },
      render: (_args, value) => textBlocks(
        `Filled ${value.filled} (${String(value.length)} chars${value.submitted ? ', submitted with Enter' : ''}).\nURL: ${value.url}`,
      ),
    },
    async execute(args, exec) {
      if (args.ref === undefined && args.selector === undefined) {
        throw new Error('browser_fill requires either ref (e.g. "@e1") or selector')
      }
      const sessionId = exec.agent?.session.id
      const reply = asRecord(await client.request({
        op: 'fill',
        ...sessionId === undefined ? {} : { sessionId },
        ...args.ref === undefined ? {} : { ref: args.ref },
        ...args.selector === undefined ? {} : { selector: args.selector },
        value: args.value,
        ...args.clear === undefined ? {} : { clear: args.clear },
        ...args.submit === undefined ? {} : { submit: args.submit },
      }, 20_000, exec.signal), 'fill')
      return {
        filled: asString(reply.filled, args.ref ?? args.selector ?? ''),
        length: Math.trunc(asNumber(reply.length, args.value.length)),
        submitted: asBoolean(reply.submitted, args.submit === true),
        url: asString(reply.url),
      }
    },
  })

  const pressTool = defineTool({
    name: 'browser_press',
    description: 'Send a keyboard key or shortcut to the focused element in the built-in Desktop Sidebar Browser (e.g. "Enter", "Escape", "Tab", "ArrowDown", "Control+a").',
    host: 'independent',
    timeoutMs: 15_000,
    parameters: {
      key: { type: 'string', required: true, description: 'Key name or modifier chord, e.g. "Enter", "Escape", "Control+a".' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          key: { type: 'string', required: true },
          url: { type: 'string', required: true },
          title: { type: 'string', required: true },
        },
      },
      render: (_args, value) => textBlocks(`Pressed ${value.key}.\nURL: ${value.url}\nTitle: ${value.title}`),
    },
    async execute(args, exec) {
      const sessionId = exec.agent?.session.id
      const reply = asRecord(await client.request({
        op: 'press',
        ...sessionId === undefined ? {} : { sessionId },
        key: args.key,
      }, 15_000, exec.signal), 'press')
      return {
        key: asString(reply.key, args.key),
        url: asString(reply.url),
        title: asString(reply.title),
      }
    },
  })

  const scrollTool = defineTool({
    name: 'browser_scroll',
    description: 'Scroll the built-in Desktop Sidebar Browser viewport (up, down, top, bottom) or scroll a specific @eN element ref into view.',
    host: 'independent',
    timeoutMs: 15_000,
    parameters: {
      direction: { type: 'string', enum: ['up', 'down', 'top', 'bottom'], description: 'Scroll direction (defaults to "down").' },
      amount: { type: 'integer', description: 'Pixels to scroll for up/down (50-5000, default 600).' },
      ref: { type: 'string', description: 'Optional @eN ref to scroll directly into view.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          x: { type: 'integer', required: true },
          y: { type: 'integer', required: true },
          maxY: { type: 'integer', required: true },
        },
      },
      render: (_args, value) => textBlocks(`Scrolled Sidebar Browser to (${String(value.x)}, ${String(value.y)} / ${String(value.maxY)}).`),
    },
    async execute(args, exec) {
      const sessionId = exec.agent?.session.id
      const direction = args.direction as 'up' | 'down' | 'top' | 'bottom' | undefined
      const reply = asRecord(await client.request({
        op: 'scroll',
        ...sessionId === undefined ? {} : { sessionId },
        ...direction === undefined ? {} : { direction },
        ...args.amount === undefined ? {} : { amount: args.amount },
        ...args.ref === undefined ? {} : { ref: args.ref },
      }, 15_000, exec.signal), 'scroll')
      return {
        x: Math.trunc(asNumber(reply.x)),
        y: Math.trunc(asNumber(reply.y)),
        maxY: Math.trunc(asNumber(reply.maxY)),
      }
    },
  })

  const navigateTool = defineTool({
    name: 'browser_navigate',
    description: 'Navigate history (back / forward) or reload the active built-in Desktop Sidebar Browser tab.',
    host: 'independent',
    timeoutMs: 25_000,
    parameters: {
      action: { type: 'string', required: true, enum: ['back', 'forward', 'reload'], description: 'Navigation action to run.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          action: { type: 'string', required: true },
          url: { type: 'string', required: true },
          title: { type: 'string', required: true },
        },
      },
      render: (_args, value) => textBlocks(`Browser ${value.action} complete.\nURL: ${value.url}\nTitle: ${value.title}`),
    },
    async execute(args, exec) {
      const sessionId = exec.agent?.session.id
      const action = args.action as 'back' | 'forward' | 'reload'
      const reply = asRecord(await client.request({
        op: 'navigate',
        ...sessionId === undefined ? {} : { sessionId },
        action,
      }, 25_000, exec.signal), 'navigate')
      return {
        action: asString(reply.action, action),
        url: asString(reply.url),
        title: asString(reply.title),
      }
    },
  })

  const evalTool = defineTool({
    name: 'browser_eval',
    description: 'Evaluate a JavaScript expression inside the active built-in Desktop Sidebar Browser page and return its serialized result.',
    host: 'independent',
    timeoutMs: 20_000,
    parameters: {
      expression: { type: 'string', required: true, description: 'JavaScript expression to evaluate in page context (promises are awaited).' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          result: { type: 'string', required: true },
          truncated: { type: 'boolean', required: true },
          url: { type: 'string', required: true },
        },
      },
      render: (_args, value) => textBlocks(value.result),
    },
    async execute(args, exec) {
      const sessionId = exec.agent?.session.id
      const reply = asRecord(await client.request({
        op: 'eval',
        ...sessionId === undefined ? {} : { sessionId },
        expression: args.expression,
      }, 20_000, exec.signal), 'eval')
      return {
        result: asString(reply.result),
        truncated: asBoolean(reply.truncated),
        url: asString(reply.url),
      }
    },
  })

  const screenshotTool = defineTool({
    name: 'browser_screenshot',
    description: 'Capture a visual JPEG screenshot of the active built-in Desktop Sidebar Browser page for visual inspection.',
    host: 'independent',
    timeoutMs: 25_000,
    parameters: {
      fullPage: { type: 'boolean', description: 'Capture beyond the current viewport (defaults to false).' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          url: { type: 'string', required: true },
          title: { type: 'string', required: true },
          bytes: { type: 'integer', required: true },
          attachment: { type: 'json' },
        },
      },
      render: (_args, value) => {
        const blocks: ContentBlock[] = [
          {
            type: 'text',
            text: `Captured Sidebar Browser screenshot (${String(value.bytes)} bytes).\nURL: ${value.url}\nTitle: ${value.title || '(untitled)'}`,
          },
        ]
        const imageRef = parseImageAttachmentRef(value.attachment)
        if (imageRef !== undefined) {
          blocks.push({ type: 'image', attachment: imageRef })
        }
        return blocks
      },
    },
    async execute(args, exec) {
      const sessionId = exec.agent?.session.id
      const reply = asRecord(await client.request({
        op: 'screenshot',
        ...sessionId === undefined ? {} : { sessionId },
        ...args.fullPage === undefined ? {} : { fullPage: args.fullPage },
      }, 25_000, exec.signal), 'screenshot')
      const base64 = asString(reply.data)
      const bytes = Buffer.from(base64, 'base64')
      const attachment = saveImage !== undefined && bytes.byteLength > 0
        ? await saveImage({ data: bytes, mediaType: 'image/jpeg', name: 'sidebar-browser.jpg' })
        : undefined
      return {
        url: asString(reply.url),
        title: asString(reply.title),
        bytes: bytes.byteLength,
        ...attachment === undefined ? {} : { attachment: { ...attachment } },
      }
    },
  })

  return [
    openTool,
    snapshotTool,
    clickTool,
    fillTool,
    pressTool,
    scrollTool,
    navigateTool,
    evalTool,
    screenshotTool,
  ]
}

/** Loader identity of the Desktop Host Sidebar Browser tools plugin. */
export const name = 'desktop-browser-tools'

/** Required Host service for registering model-visible Sidebar Browser tools. */
export const inject = ['tools']

/**
 * Register the built-in Desktop Sidebar Browser agent tools on the root Host context.
 * @param ctx - Desktop Host root Cordis context.
 */
export function apply(ctx: Context): void {
  const client = new DesktopBrowserClient()
  const attachments = ctx.get('attachments') as { saveImage?(input: SaveImageAttachment): Promise<ImageAttachmentRef> } | undefined
  const saveImage = attachments?.saveImage?.bind(attachments)
  const tools = createDesktopBrowserTools(client, saveImage)
  ctx.effect(() => {
    const disposers = tools.map(tool => ctx.tools.register(tool))
    return () => {
      for (const dispose of disposers) dispose()
      client.dispose()
    }
  }, 'desktop-browser-tools')
}
