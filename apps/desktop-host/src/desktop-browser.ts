/**
 * Desktop Host bridge and model-facing tools for controlling the built-in Electron Sidebar Browser.
 * Sends validated `desktop-browser` control requests over the child-process IPC channel to Electron Main,
 * which drives only isolated Sidebar Browser `<webview>` guests via `webContents.debugger`.
 */
import type { Context } from '@deepseek-ai/cordis'
import type { AgentPauseId } from '@deepseek-ai/dsh-agent'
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
        const withdraw = (reason: string): void => {
          if (!this.pending.delete(requestId)) return
          reject(new Error(reason))
          if (this.transport.connected) {
            this.transport.send({ type: 'desktop-browser', requestId, request: { op: 'cancel' } }, (error) => {
              if (error !== null) this.dispose()
            })
          }
        }
        timer = setTimeout(() => { withdraw('Desktop Sidebar Browser request timed out') }, timeoutMs)
        timer.unref()
        if (signal !== undefined) {
          onAbort = () => { withdraw('Browser action aborted') }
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
 * @param onSessionActive - Optional callback invoked whenever a live session calls a Sidebar Browser tool.
 * @returns Tool definitions ready for `ctx.tools.register()`.
 */
export function createDesktopBrowserTools(
  client: DesktopBrowserClient,
  saveImage?: (input: SaveImageAttachment) => Promise<ImageAttachmentRef>,
  onSessionActive?: (sessionId: string) => void,
): ToolDefinition[] {
  const trackSession = (sessionId: string | undefined): void => {
    if (sessionId !== undefined) onSessionActive?.(sessionId)
  }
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
      trackSession(sessionId)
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
    description: 'Read a compact interactive snapshot of the active built-in Desktop Sidebar Browser page (including same-origin iframes, open Shadow DOM, occlusion/viewport status, and implicit clickable controls) with @e1, @e2, ... element references. Always call this before browser_click, browser_fill, browser_hover, or browser_select.',
    host: 'independent',
    timeoutMs: 120_000,
    parameters: {
      interactiveOnly: { type: 'boolean', description: 'When true, omit headings and body text excerpt and return only interactive @eN elements.' },
      maxChars: { type: 'integer', description: 'Maximum characters to return (500-40000, default 14000).' },
      includeIframes: { type: 'boolean', description: 'When false, skip recursing into same-origin iframes (defaults to true).' },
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
      trackSession(sessionId)
      const reply = asRecord(await client.request({
        op: 'snapshot',
        ...sessionId === undefined ? {} : { sessionId },
        ...args.interactiveOnly === undefined ? {} : { interactiveOnly: args.interactiveOnly },
        ...args.maxChars === undefined ? {} : { maxChars: args.maxChars },
        ...args.includeIframes === undefined ? {} : { includeIframes: args.includeIframes },
      }, 120_000, exec.signal), 'snapshot')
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
    description: 'Click an element in the built-in Desktop Sidebar Browser using a @eN ref from browser_snapshot, a CSS selector, or viewport coordinates (x, y) for canvas/custom widgets. Shows visual pointer feedback and dispatches trusted Chromium mouse events.',
    host: 'independent',
    timeoutMs: 120_000,
    parameters: {
      ref: { type: 'string', description: 'Element ref from browser_snapshot, e.g. "@e3".' },
      selector: { type: 'string', description: 'CSS selector fallback when ref is not provided.' },
      x: { type: 'number', description: 'Optional viewport CSS X coordinate fallback (must be paired with y).' },
      y: { type: 'number', description: 'Optional viewport CSS Y coordinate fallback (must be paired with x).' },
      button: { type: 'string', enum: ['left', 'right', 'middle'], description: 'Mouse button (defaults to "left").' },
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
          notices: { type: 'array', items: { type: 'string' } },
        },
      },
      render: (_args, value) => {
        const noticeLines = value.notices !== undefined && value.notices.length > 0
          ? `\n${value.notices.map(note => `Note: ${note}`).join('\n')}`
          : ''
        return textBlocks(
          `Clicked ${value.clicked}${value.label ? ` (${value.label})` : ''}.\nURL: ${value.url}\nTitle: ${value.title}${noticeLines}`,
        )
      },
    },
    async execute(args, exec) {
      if (args.ref === undefined && args.selector === undefined && (args.x === undefined || args.y === undefined)) {
        throw new Error('browser_click requires ref (e.g. "@e1"), selector, or both x and y coordinates')
      }
      const sessionId = exec.agent?.session.id
      trackSession(sessionId)
      const button = args.button as 'left' | 'right' | 'middle' | undefined
      const reply = asRecord(await client.request({
        op: 'click',
        ...sessionId === undefined ? {} : { sessionId },
        ...args.ref === undefined ? {} : { ref: args.ref },
        ...args.selector === undefined ? {} : { selector: args.selector },
        ...args.x === undefined ? {} : { x: args.x },
        ...args.y === undefined ? {} : { y: args.y },
        ...button === undefined ? {} : { button },
        ...args.doubleClick === undefined ? {} : { doubleClick: args.doubleClick },
      }, 120_000, exec.signal), 'click')
      const notices = Array.isArray(reply.notices) ? reply.notices.filter((item): item is string => typeof item === 'string') : []
      return {
        clicked: asString(reply.clicked, args.ref ?? args.selector ?? ''),
        tag: asString(reply.tag),
        label: asString(reply.label),
        url: asString(reply.url),
        title: asString(reply.title),
        ...notices.length > 0 ? { notices } : {},
      }
    },
  })

  const hoverTool = defineTool({
    name: 'browser_hover',
    description: 'Move the pointer over an element (@eN ref, CSS selector, or x/y coordinates) in the built-in Desktop Sidebar Browser to reveal hover menus, dropdowns, or tooltips.',
    host: 'independent',
    timeoutMs: 15_000,
    parameters: {
      ref: { type: 'string', description: 'Element ref from browser_snapshot, e.g. "@e3".' },
      selector: { type: 'string', description: 'CSS selector fallback when ref is not provided.' },
      x: { type: 'number', description: 'Optional viewport CSS X coordinate (paired with y).' },
      y: { type: 'number', description: 'Optional viewport CSS Y coordinate (paired with x).' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          hovered: { type: 'string', required: true },
          tag: { type: 'string', required: true },
          label: { type: 'string', required: true },
          url: { type: 'string', required: true },
        },
      },
      render: (_args, value) => textBlocks(`Hovered ${value.hovered}${value.label ? ` (${value.label})` : ''}.\nURL: ${value.url}`),
    },
    async execute(args, exec) {
      if (args.ref === undefined && args.selector === undefined && (args.x === undefined || args.y === undefined)) {
        throw new Error('browser_hover requires ref, selector, or both x and y coordinates')
      }
      const sessionId = exec.agent?.session.id
      trackSession(sessionId)
      const reply = asRecord(await client.request({
        op: 'hover',
        ...sessionId === undefined ? {} : { sessionId },
        ...args.ref === undefined ? {} : { ref: args.ref },
        ...args.selector === undefined ? {} : { selector: args.selector },
        ...args.x === undefined ? {} : { x: args.x },
        ...args.y === undefined ? {} : { y: args.y },
      }, 15_000, exec.signal), 'hover')
      return {
        hovered: asString(reply.hovered, args.ref ?? args.selector ?? ''),
        tag: asString(reply.tag),
        label: asString(reply.label),
        url: asString(reply.url),
      }
    },
  })

  const selectTool = defineTool({
    name: 'browser_select',
    description: 'Select an option in a native <select> element in the built-in Desktop Sidebar Browser by option value or visible label.',
    host: 'independent',
    timeoutMs: 15_000,
    parameters: {
      ref: { type: 'string', description: 'Element ref from browser_snapshot, e.g. "@e4".' },
      selector: { type: 'string', description: 'CSS selector fallback when ref is not provided.' },
      value: { type: 'string', description: 'Exact option value attribute to select.' },
      label: { type: 'string', description: 'Visible option label text to match.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          selected: { type: 'string', required: true },
          value: { type: 'string', required: true },
          label: { type: 'string', required: true },
          url: { type: 'string', required: true },
        },
      },
      render: (_args, value) => textBlocks(`Selected "${value.label || value.value}" on ${value.selected}.\nURL: ${value.url}`),
    },
    async execute(args, exec) {
      if ((args.ref === undefined && args.selector === undefined) || (args.value === undefined && args.label === undefined)) {
        throw new Error('browser_select requires (ref or selector) and (value or label)')
      }
      const sessionId = exec.agent?.session.id
      trackSession(sessionId)
      const reply = asRecord(await client.request({
        op: 'select',
        ...sessionId === undefined ? {} : { sessionId },
        ...args.ref === undefined ? {} : { ref: args.ref },
        ...args.selector === undefined ? {} : { selector: args.selector },
        ...args.value === undefined ? {} : { value: args.value },
        ...args.label === undefined ? {} : { label: args.label },
      }, 15_000, exec.signal), 'select')
      return {
        selected: asString(reply.selected, args.ref ?? args.selector ?? ''),
        value: asString(reply.value),
        label: asString(reply.label),
        url: asString(reply.url),
      }
    },
  })

  const dragTool = defineTool({
    name: 'browser_drag',
    description: 'Press and drag from a source element or coordinate to a destination element or coordinate in the built-in Desktop Sidebar Browser (useful for sliders, sortable lists, and canvases).',
    host: 'independent',
    timeoutMs: 25_000,
    parameters: {
      fromRef: { type: 'string', description: 'Source @eN ref.' },
      fromSelector: { type: 'string', description: 'Source CSS selector.' },
      fromX: { type: 'number', description: 'Source viewport X coordinate.' },
      fromY: { type: 'number', description: 'Source viewport Y coordinate.' },
      toRef: { type: 'string', description: 'Destination @eN ref.' },
      toSelector: { type: 'string', description: 'Destination CSS selector.' },
      toX: { type: 'number', description: 'Destination viewport X coordinate.' },
      toY: { type: 'number', description: 'Destination viewport Y coordinate.' },
      steps: { type: 'integer', description: 'Intermediate pointer move steps (2-40, default 12).' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          fromX: { type: 'integer', required: true },
          fromY: { type: 'integer', required: true },
          toX: { type: 'integer', required: true },
          toY: { type: 'integer', required: true },
          url: { type: 'string', required: true },
        },
      },
      render: (_args, value) => textBlocks(
        `Dragged from (${String(value.fromX)}, ${String(value.fromY)}) to (${String(value.toX)}, ${String(value.toY)}).\nURL: ${value.url}`,
      ),
    },
    async execute(args, exec) {
      const hasFrom = args.fromRef !== undefined || args.fromSelector !== undefined
        || (args.fromX !== undefined && args.fromY !== undefined)
      const hasTo = args.toRef !== undefined || args.toSelector !== undefined
        || (args.toX !== undefined && args.toY !== undefined)
      if (!hasFrom || !hasTo) {
        throw new Error('browser_drag requires both source and destination (ref, selector, or x/y coordinates)')
      }
      const sessionId = exec.agent?.session.id
      trackSession(sessionId)
      const reply = asRecord(await client.request({
        op: 'drag',
        ...sessionId === undefined ? {} : { sessionId },
        ...args.fromRef === undefined ? {} : { fromRef: args.fromRef },
        ...args.fromSelector === undefined ? {} : { fromSelector: args.fromSelector },
        ...args.fromX === undefined ? {} : { fromX: args.fromX },
        ...args.fromY === undefined ? {} : { fromY: args.fromY },
        ...args.toRef === undefined ? {} : { toRef: args.toRef },
        ...args.toSelector === undefined ? {} : { toSelector: args.toSelector },
        ...args.toX === undefined ? {} : { toX: args.toX },
        ...args.toY === undefined ? {} : { toY: args.toY },
        ...args.steps === undefined ? {} : { steps: args.steps },
      }, 25_000, exec.signal), 'drag')
      const from = asRecord(reply.from ?? {}, 'drag.from')
      const to = asRecord(reply.to ?? {}, 'drag.to')
      return {
        fromX: Math.trunc(asNumber(from.x)),
        fromY: Math.trunc(asNumber(from.y)),
        toX: Math.trunc(asNumber(to.x)),
        toY: Math.trunc(asNumber(to.y)),
        url: asString(reply.url),
      }
    },
  })

  const waitTool = defineTool({
    name: 'browser_wait',
    description: 'Wait until a condition is met in the built-in Desktop Sidebar Browser (visible selector, text appearing on page, URL substring, network idle, or fixed delay).',
    host: 'independent',
    timeoutMs: 35_000,
    parameters: {
      ref: { type: 'string', description: 'Wait until this @eN ref remains connected.' },
      selector: { type: 'string', description: 'Wait until a visible element matches this CSS selector.' },
      text: { type: 'string', description: 'Wait until this visible text appears in document.body.innerText.' },
      urlContains: { type: 'string', description: 'Wait until the active URL contains this substring.' },
      networkIdleMs: { type: 'integer', description: 'Wait until zero network requests remain in flight for this many ms (100-15000).' },
      ms: { type: 'integer', description: 'Fixed delay in milliseconds (50-30000) when no condition is given.' },
      timeoutMs: { type: 'integer', description: 'Maximum wait timeout in milliseconds (200-30000, default 10000).' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          satisfied: { type: 'boolean', required: true },
          elapsedMs: { type: 'integer', required: true },
          url: { type: 'string', required: true },
        },
      },
      render: (_args, value) => textBlocks(`Wait completed in ${String(value.elapsedMs)}ms.\nURL: ${value.url}`),
    },
    async execute(args, exec) {
      const sessionId = exec.agent?.session.id
      trackSession(sessionId)
      const timeout = Math.max(15_000, (args.timeoutMs ?? args.ms ?? 10_000) + 5_000)
      const reply = asRecord(await client.request({
        op: 'wait',
        ...sessionId === undefined ? {} : { sessionId },
        ...args.ref === undefined ? {} : { ref: args.ref },
        ...args.selector === undefined ? {} : { selector: args.selector },
        ...args.text === undefined ? {} : { text: args.text },
        ...args.urlContains === undefined ? {} : { urlContains: args.urlContains },
        ...args.networkIdleMs === undefined ? {} : { networkIdleMs: args.networkIdleMs },
        ...args.ms === undefined ? {} : { ms: args.ms },
        ...args.timeoutMs === undefined ? {} : { timeoutMs: args.timeoutMs },
      }, timeout, exec.signal), 'wait')
      return {
        satisfied: asBoolean(reply.satisfied, true),
        elapsedMs: Math.trunc(asNumber(reply.elapsedMs)),
        url: asString(reply.url),
      }
    },
  })

  const tabsTool = defineTool({
    name: 'browser_tabs',
    description: 'List open built-in Desktop Sidebar Browser tabs, select a tab by lease ID as the active target for subsequent tools, or close a tab.',
    host: 'independent',
    timeoutMs: 15_000,
    parameters: {
      action: { type: 'string', enum: ['list', 'select', 'close'], description: 'Tab operation (defaults to "list").' },
      lease: { type: 'string', description: 'Tab lease ID returned by browser_tabs(list); required for select or close.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          summary: { type: 'string', required: true },
          count: { type: 'integer', required: true },
        },
      },
      render: (_args, value) => textBlocks(value.summary),
    },
    async execute(args, exec) {
      const sessionId = exec.agent?.session.id
      trackSession(sessionId)
      const action = (args.action as 'list' | 'select' | 'close' | undefined) ?? 'list'
      const reply = asRecord(await client.request({
        op: 'tabs',
        ...sessionId === undefined ? {} : { sessionId },
        action,
        ...args.lease === undefined ? {} : { lease: args.lease },
      }, 15_000, exec.signal), 'tabs')
      if (action === 'select') {
        const sel = asRecord(reply.selected ?? {}, 'tabs.selected')
        return {
          summary: `Selected Sidebar Browser tab ${asString(sel.lease)}:\nURL: ${asString(sel.url)}\nTitle: ${asString(sel.title)}`,
          count: 1,
        }
      }
      if (action === 'close') {
        return { summary: `Closed Sidebar Browser tab ${asString(reply.closed, args.lease ?? '')}.`, count: 0 }
      }
      const tabs = Array.isArray(reply.tabs) ? reply.tabs : []
      if (tabs.length === 0) return { summary: 'No built-in Sidebar Browser tabs are currently open.', count: 0 }
      const lines = tabs.map((item, idx) => {
        const row = asRecord(item, 'tabs.item')
        const mark = asBoolean(row.active) ? '* ' : '  '
        return `${mark}[${String(idx + 1)}] lease=${asString(row.lease)} | ${asString(row.title) || '(untitled)'} | ${asString(row.url)}`
      })
      return { summary: `Open Sidebar Browser tabs (${String(tabs.length)}):\n${lines.join('\n')}`, count: tabs.length }
    },
  })

  const consoleTool = defineTool({
    name: 'browser_console',
    description: 'Read recent console messages, uncaught page exceptions, and failed HTTP/network requests captured from the active built-in Desktop Sidebar Browser tab.',
    host: 'independent',
    timeoutMs: 15_000,
    parameters: {
      level: { type: 'string', enum: ['all', 'error', 'warning'], description: 'Filter by severity (defaults to "all").' },
      includeNetwork: { type: 'boolean', description: 'Include HTTP >= 400 and failed network requests (defaults to true).' },
      clear: { type: 'boolean', description: 'Clear buffered entries after reading (defaults to false).' },
      limit: { type: 'integer', description: 'Maximum entries to return (1-200, default 50).' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          count: { type: 'integer', required: true },
          summary: { type: 'string', required: true },
          url: { type: 'string', required: true },
        },
      },
      render: (_args, value) => textBlocks(value.summary),
    },
    async execute(args, exec) {
      const sessionId = exec.agent?.session.id
      trackSession(sessionId)
      const level = args.level as 'all' | 'error' | 'warning' | undefined
      const reply = asRecord(await client.request({
        op: 'console',
        ...sessionId === undefined ? {} : { sessionId },
        ...level === undefined ? {} : { level },
        ...args.includeNetwork === undefined ? {} : { includeNetwork: args.includeNetwork },
        ...args.clear === undefined ? {} : { clear: args.clear },
        ...args.limit === undefined ? {} : { limit: args.limit },
      }, 15_000, exec.signal), 'console')
      const entries = Array.isArray(reply.entries) ? reply.entries : []
      const url = asString(reply.url)
      if (entries.length === 0) {
        return { count: 0, url, summary: `No buffered console or network diagnostics for ${url || 'active tab'}.` }
      }
      const lines = entries.map((item) => {
        const row = asRecord(item, 'console.entry')
        const loc = asString(row.url)
        return `[${asString(row.source)}/${asString(row.level)}] ${asString(row.text)}${loc ? ` (${loc})` : ''}`
      })
      return {
        count: entries.length,
        url,
        summary: `Diagnostics for ${url} (${String(entries.length)}):\n${lines.join('\n')}`,
      }
    },
  })

  const fillTool = defineTool({
    name: 'browser_fill',
    description: 'Focus and type text into an input, textarea, or contenteditable element in the built-in Desktop Sidebar Browser by @eN ref or CSS selector. Uses Chromium Input.insertText so Unicode/CJK and React/Vue controlled inputs work reliably.',
    host: 'independent',
    timeoutMs: 120_000,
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
      trackSession(sessionId)
      const reply = asRecord(await client.request({
        op: 'fill',
        ...sessionId === undefined ? {} : { sessionId },
        ...args.ref === undefined ? {} : { ref: args.ref },
        ...args.selector === undefined ? {} : { selector: args.selector },
        value: args.value,
        ...args.clear === undefined ? {} : { clear: args.clear },
        ...args.submit === undefined ? {} : { submit: args.submit },
      }, 120_000, exec.signal), 'fill')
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
      trackSession(sessionId)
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
      trackSession(sessionId)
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
      trackSession(sessionId)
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
      trackSession(sessionId)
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
    description: 'Capture a visual JPEG screenshot of the active built-in Desktop Sidebar Browser page for visual inspection. Optionally set annotateRefs=true to temporarily overlay @eN Set-of-Mark badges on interactive elements.',
    host: 'independent',
    timeoutMs: 25_000,
    parameters: {
      fullPage: { type: 'boolean', description: 'Capture beyond the current viewport (defaults to false).' },
      annotateRefs: { type: 'boolean', description: 'Temporarily draw @eN Set-of-Mark badges over visible interactive refs for visual grounding (defaults to false).' },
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
      trackSession(sessionId)
      const reply = asRecord(await client.request({
        op: 'screenshot',
        ...sessionId === undefined ? {} : { sessionId },
        ...args.fullPage === undefined ? {} : { fullPage: args.fullPage },
        ...args.annotateRefs === undefined ? {} : { annotateRefs: args.annotateRefs },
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
    hoverTool,
    fillTool,
    selectTool,
    dragTool,
    pressTool,
    scrollTool,
    waitTool,
    tabsTool,
    consoleTool,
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
  const activeSessions = new Set<string>()
  const pauses = new Map<string, Set<AgentPauseId>>()
  const sendPhase = (sessionId: string, phase: 'thinking' | 'paused' | 'idle'): void => {
    void client.request({ op: 'phase', sessionId, phase }, 5_000).catch(() => undefined)
  }
  const tools = createDesktopBrowserTools(client, saveImage, (sessionId) => {
    activeSessions.add(sessionId)
  })
  ctx.on('agent/assistant-stream', ({ agent, frame }) => {
    if (frame.type !== 'start') return
    if (!activeSessions.has(agent.id) || pauses.has(agent.id)) return
    sendPhase(agent.id, 'thinking')
  }, { global: true })
  ctx.on('agent/paused', ({ agent, id }) => {
    if (!activeSessions.has(agent.id)) return
    let set = pauses.get(agent.id)
    const wasPaused = set !== undefined
    if (set === undefined) {
      set = new Set()
      pauses.set(agent.id, set)
    }
    set.add(id)
    if (!wasPaused) sendPhase(agent.id, 'paused')
  }, { global: true })
  ctx.on('agent/resumed', ({ agent, id, cancelled }) => {
    const set = pauses.get(agent.id)
    if (set === undefined) return
    set.delete(id)
    if (set.size > 0) return
    pauses.delete(agent.id)
    if (cancelled !== true && activeSessions.has(agent.id)) {
      sendPhase(agent.id, 'thinking')
    }
  }, { global: true })
  const clearSession = (sessionId: string): void => {
    pauses.delete(sessionId)
    if (activeSessions.delete(sessionId)) sendPhase(sessionId, 'idle')
  }
  ctx.on('agent/status', ({ agent, status }) => {
    if (status === 'idle') clearSession(agent.id)
  }, { global: true })
  ctx.on('agent/disposed', ({ agent }) => { clearSession(agent.id) }, { global: true })
  ctx.effect(() => {
    const disposers = tools.map(tool => ctx.tools.register(tool))
    return () => {
      activeSessions.clear()
      pauses.clear()
      for (const dispose of disposers) dispose()
      client.dispose()
    }
  }, 'desktop-browser-tools')
}
