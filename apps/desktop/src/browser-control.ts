/**
 * Main-process CDP controller and child-process IPC channel for the built-in Sidebar Browser.
 * Attaches `webContents.debugger` only to isolated Sidebar Browser `<webview>` guests and never
 * opens a global remote debugging port.
 */
import type { WebContents } from 'electron'
import { z } from 'zod'
import type {
  DesktopBrowserHostMessage,
  DesktopBrowserHostRequest,
  DesktopBrowserMainReply,
} from '@deepseek-ai/dsh-desktop-host/types'
import type {
  DesktopBrowserAgentActionEvent,
  DesktopBrowserAgentActionKind,
  DesktopBrowserAgentFocusRequest,
  DesktopBrowserAgentOpenRequest,
  DesktopBrowserLeaseId,
  DesktopBrowserViewportRect,
} from '@deepseek-ai/dsh-client-ui-sidebar-browser/types'
import type { ActiveBrowserGuest, DesktopBrowserGuests } from './browser-guests.ts'
import type { DesktopHostChannel, DesktopHostChild } from './host-process.ts'

const DESKTOP_BROWSER_MESSAGE = 'desktop-browser' satisfies DesktopBrowserHostMessage['type']
const DEFAULT_OPEN_TIMEOUT_MS = 15_000
const DEFAULT_SNAPSHOT_MAX_CHARS = 14_000
const DEFAULT_EVAL_MAX_CHARS = 12_000
const DEFAULT_WAIT_TIMEOUT_MS = 10_000
const ATTACH_WAIT_MS = 8_000
const AGENT_IDLE_SETTLE_MS = 45_000
const MAX_DIAGNOSTIC_ENTRIES = 120

const optionalSessionId = z.string().min(1).max(256).optional()
const clampedTimeoutMs = z.number().int().min(500).max(60_000).optional()
const clampedSnapshotChars = z.number().int().min(500).max(40_000).optional()
const coordinate = z.number().finite().min(0).max(20_000)

const hostRequestSchema = z.discriminatedUnion('op', [
  z.object({ op: z.literal('status'), sessionId: optionalSessionId }),
  z.object({
    op: z.literal('open'),
    sessionId: optionalSessionId,
    url: z.string().min(1).max(8192),
    newTab: z.boolean().optional(),
    timeoutMs: clampedTimeoutMs,
  }),
  z.object({
    op: z.literal('snapshot'),
    sessionId: optionalSessionId,
    interactiveOnly: z.boolean().optional(),
    maxChars: clampedSnapshotChars,
    includeIframes: z.boolean().optional(),
  }),
  z.object({
    op: z.literal('click'),
    sessionId: optionalSessionId,
    ref: z.string().min(1).max(64).optional(),
    selector: z.string().min(1).max(1024).optional(),
    x: coordinate.optional(),
    y: coordinate.optional(),
    button: z.enum(['left', 'right', 'middle']).optional(),
    doubleClick: z.boolean().optional(),
  }).refine(value => value.ref !== undefined || value.selector !== undefined || (value.x !== undefined && value.y !== undefined), {
    message: 'click requires ref, selector, or both x and y coordinates',
  }),
  z.object({
    op: z.literal('hover'),
    sessionId: optionalSessionId,
    ref: z.string().min(1).max(64).optional(),
    selector: z.string().min(1).max(1024).optional(),
    x: coordinate.optional(),
    y: coordinate.optional(),
  }).refine(value => value.ref !== undefined || value.selector !== undefined || (value.x !== undefined && value.y !== undefined), {
    message: 'hover requires ref, selector, or both x and y coordinates',
  }),
  z.object({
    op: z.literal('fill'),
    sessionId: optionalSessionId,
    ref: z.string().min(1).max(64).optional(),
    selector: z.string().min(1).max(1024).optional(),
    value: z.string().max(50_000),
    clear: z.boolean().optional(),
    submit: z.boolean().optional(),
  }).refine(value => value.ref !== undefined || value.selector !== undefined, {
    message: 'fill requires either ref or selector',
  }),
  z.object({
    op: z.literal('select'),
    sessionId: optionalSessionId,
    ref: z.string().min(1).max(64).optional(),
    selector: z.string().min(1).max(1024).optional(),
    value: z.string().max(2000).optional(),
    label: z.string().max(2000).optional(),
  }).refine(
    value => (value.ref !== undefined || value.selector !== undefined) && (value.value !== undefined || value.label !== undefined),
    { message: 'select requires (ref or selector) and (value or label)' },
  ),
  z.object({
    op: z.literal('drag'),
    sessionId: optionalSessionId,
    fromRef: z.string().min(1).max(64).optional(),
    fromSelector: z.string().min(1).max(1024).optional(),
    fromX: coordinate.optional(),
    fromY: coordinate.optional(),
    toRef: z.string().min(1).max(64).optional(),
    toSelector: z.string().min(1).max(1024).optional(),
    toX: coordinate.optional(),
    toY: coordinate.optional(),
    steps: z.number().int().min(2).max(40).optional(),
  }).refine(
    value => (value.fromRef !== undefined || value.fromSelector !== undefined || (value.fromX !== undefined && value.fromY !== undefined))
      && (value.toRef !== undefined || value.toSelector !== undefined || (value.toX !== undefined && value.toY !== undefined)),
    { message: 'drag requires both source and destination (ref, selector, or x/y coordinates)' },
  ),
  z.object({
    op: z.literal('press'),
    sessionId: optionalSessionId,
    key: z.string().min(1).max(64),
  }),
  z.object({
    op: z.literal('scroll'),
    sessionId: optionalSessionId,
    direction: z.enum(['up', 'down', 'top', 'bottom']).optional(),
    amount: z.number().int().min(50).max(5000).optional(),
    ref: z.string().min(1).max(64).optional(),
  }),
  z.object({
    op: z.literal('wait'),
    sessionId: optionalSessionId,
    ref: z.string().min(1).max(64).optional(),
    selector: z.string().min(1).max(1024).optional(),
    text: z.string().min(1).max(500).optional(),
    urlContains: z.string().min(1).max(1024).optional(),
    networkIdleMs: z.number().int().min(100).max(15_000).optional(),
    ms: z.number().int().min(50).max(30_000).optional(),
    timeoutMs: z.number().int().min(200).max(30_000).optional(),
  }),
  z.object({
    op: z.literal('tabs'),
    sessionId: optionalSessionId,
    action: z.enum(['list', 'select', 'close']).optional(),
    lease: z.string().min(1).max(256).optional(),
  }),
  z.object({
    op: z.literal('console'),
    sessionId: optionalSessionId,
    level: z.enum(['all', 'error', 'warning']).optional(),
    includeNetwork: z.boolean().optional(),
    clear: z.boolean().optional(),
    limit: z.number().int().min(1).max(200).optional(),
  }),
  z.object({
    op: z.literal('navigate'),
    sessionId: optionalSessionId,
    action: z.enum(['back', 'forward', 'reload']),
  }),
  z.object({
    op: z.literal('eval'),
    sessionId: optionalSessionId,
    expression: z.string().min(1).max(20_000),
  }),
  z.object({
    op: z.literal('screenshot'),
    sessionId: optionalSessionId,
    fullPage: z.boolean().optional(),
    annotateRefs: z.boolean().optional(),
  }),
  z.object({
    op: z.literal('phase'),
    sessionId: optionalSessionId,
    phase: z.enum(['thinking', 'paused', 'idle']),
  }),
])

/**
 * Parse and validate an untrusted Sidebar Browser control request received from Desktop Host.
 * @param value - Untrusted request payload.
 * @returns Validated browser control request; throws a ZodError on invalid payloads.
 */
export function parseDesktopBrowserHostRequest(value: unknown): DesktopBrowserHostRequest {
  return hostRequestSchema.parse(value)
}

interface CdpEvalResult {
  readonly result?: { readonly type?: string; readonly value?: unknown; readonly description?: string }
  readonly exceptionDetails?: {
    readonly text?: string
    readonly exception?: { readonly description?: string; readonly value?: unknown }
  }
}

type CdpSend = <R = Record<string, unknown>>(method: string, params?: Record<string, unknown>) => Promise<R>

/** Callback forwarding lease-scoped visual cursor & action telemetry to the Desktop renderer. */
export type DesktopBrowserActionEmitter = (event: DesktopBrowserAgentActionEvent) => void

/** Callback asking the Desktop renderer to reveal/focus an existing Sidebar Browser tab by lease. */
export type DesktopBrowserFocusEmitter = (request: DesktopBrowserAgentFocusRequest) => void

/** Per-lease cooperative pause gate toggled by the user's Take Over / Hand Back control. */
export interface DesktopBrowserTakeoverGate {
  /** Engage or release human takeover for a live lease. */
  setTakeover(lease: DesktopBrowserLeaseId, active: boolean): boolean
  /** Only an explicit hand-back resumes queued operations. */
  waitIfPaused(lease: DesktopBrowserLeaseId, signal?: AbortSignal): Promise<void>
  /** Discard queued actions when the turn ends or the tab closes. */
  release(lease: DesktopBrowserLeaseId): void
  /** Report whether human takeover is currently engaged for a lease. */
  isPaused(lease: DesktopBrowserLeaseId): boolean
}

/**
 * Create a per-lease human takeover gate coordinating renderer buttons with queued CDP operations.
 * @param guests - Live Sidebar Browser guest registry.
 * @param onAgentAction - Optional visual telemetry emitter notified on takeover/resume.
 * @returns Lease-scoped takeover gate.
 */
export function createDesktopBrowserTakeoverGate(
  guests: DesktopBrowserGuests,
  onAgentAction?: DesktopBrowserActionEmitter,
): DesktopBrowserTakeoverGate {
  type Wake = (resume: boolean) => void
  const gates = new Map<DesktopBrowserLeaseId, { waiters: Set<Wake>; detach: () => void }>()
  const finish = (lease: DesktopBrowserLeaseId, resume: boolean): void => {
    const existing = gates.get(lease)
    if (existing === undefined) return
    gates.delete(lease)
    existing.detach()
    for (const wake of existing.waiters) wake(resume)
  }
  return {
    setTakeover(lease, active) {
      const target = guests.getGuest?.(lease) ?? guests.listGuests().find(item => item.lease === lease)
      if (!active) {
        const had = gates.has(lease)
        finish(lease, target !== undefined)
        if (target !== undefined && had) emitActionCue(target, onAgentAction, 'thinking')
        return had
      }
      if (target === undefined) return false
      if (!gates.has(lease)) {
        const onDestroyed = () => { finish(lease, false) }
        target.guest.once('destroyed', onDestroyed)
        gates.set(lease, { waiters: new Set(), detach: () => { target.guest.off('destroyed', onDestroyed) } })
      }
      emitActionCue(target, onAgentAction, 'takeover')
      return true
    },
    async waitIfPaused(lease, signal) {
      const gate = gates.get(lease)
      if (gate === undefined) return
      signal?.throwIfAborted()
      await new Promise<void>((resolve, reject) => {
        const cancel = () => { wake(false) }
        const wake = (resume: boolean) => {
          gate.waiters.delete(wake)
          signal?.removeEventListener('abort', cancel)
          if (resume) resolve()
          else reject(new Error('Queued browser action cancelled'))
        }
        gate.waiters.add(wake)
        signal?.addEventListener('abort', cancel, { once: true })
      })
    },
    release: (lease) => { finish(lease, false) },
    isPaused: lease => gates.has(lease),
  }
}

const SENSITIVE_QUERY_KEYS = new Set([
  'token', 'access_token', 'refresh_token', 'id_token', 'api_key', 'apikey', 'key', 'secret', 'password', 'passwd', 'pwd',
  'auth', 'authorization', 'session', 'session_id', 'jwt', 'signature', 'sig', 'code', 'credential',
])
const SENSITIVE_QUERY_VALUES = new RegExp(`([?&](?:${[...SENSITIVE_QUERY_KEYS].join('|')})=)[^&#\\s'"]+`, 'gi')

/**
 * Redact credential-like query parameter values from a URL before returning it to the model.
 * @param raw - Raw URL string.
 * @returns URL string with sensitive query values replaced by `[REDACTED]`.
 */
export function redactSensitiveUrl(raw: string): string {
  if (!raw.includes('?') && !raw.includes('#')) return raw
  try {
    const parsed = new URL(raw)
    let changed = false
    for (const key of [...parsed.searchParams.keys()]) {
      if (SENSITIVE_QUERY_KEYS.has(key.toLowerCase())) {
        parsed.searchParams.set(key, '[REDACTED]')
        changed = true
      }
    }
    return changed ? parsed.toString() : raw
  } catch (_urlError) {
    return raw.replace(/([?&](?:token|access_token|api_key|apikey|secret|password|passwd|pwd|auth|jwt|sig|code)=)[^&#\s]+/gi, '$1[REDACTED]')
  }
}

/**
 * Redact bearer tokens, API keys, and sensitive query parameters from console/diagnostic strings.
 * @param raw - Raw diagnostic message text.
 * @returns Sanitized text safe to surface to the model.
 */
export function redactSensitiveText(raw: string): string {
  return raw
    .replace(/\b(Bearer|Basic)\s+[a-z0-9._~+/=-]{8,}/gi, '$1 [REDACTED]')
    .replace(/\b(sk-[A-Za-z0-9_-]{12,}|gh[pousr]_[A-Za-z0-9]{16,}|AIza[0-9A-Za-z_-]{20,})\b/g, '[REDACTED]')
    .replace(SENSITIVE_QUERY_VALUES, '$1[REDACTED]')
}

function formatHostLabel(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl)
    return parsed.port ? `${parsed.hostname}:${parsed.port}` : parsed.hostname
  } catch (_urlError) {
    return rawUrl.slice(0, 40)
  }
}

interface GuestVisualState {
  sequence: number
  lastX?: number | undefined
  lastY?: number | undefined
  lastViewport?: { readonly width: number; readonly height: number } | undefined
  idleTimer?: ReturnType<typeof setTimeout> | undefined
}

interface DiagnosticEntry {
  readonly timestamp: number
  readonly source: 'console' | 'exception' | 'network'
  readonly level: 'error' | 'warning' | 'info'
  readonly text: string
  readonly url?: string
}

interface GuestDiagnostics {
  readonly entries: DiagnosticEntry[]
  readonly inFlight: Set<string>
  lastNetworkActivityAt: number
  bound: boolean
}

const visualStates = new WeakMap<WebContents, GuestVisualState>()
const diagnosticsByGuest = new WeakMap<WebContents, GuestDiagnostics>()

function getVisualState(guest: WebContents): GuestVisualState {
  let state = visualStates.get(guest)
  if (state === undefined) {
    state = { sequence: 0 }
    visualStates.set(guest, state)
    if (typeof guest.once === 'function') {
      guest.once('destroyed', () => {
        if (state?.idleTimer !== undefined) clearTimeout(state.idleTimer)
        visualStates.delete(guest)
      })
    }
  }
  return state
}

function getDiagnostics(guest: WebContents): GuestDiagnostics {
  let diag = diagnosticsByGuest.get(guest)
  if (diag === undefined) {
    diag = { entries: [], inFlight: new Set<string>(), lastNetworkActivityAt: Date.now(), bound: false }
    diagnosticsByGuest.set(guest, diag)
    if (typeof guest.once === 'function') {
      guest.once('destroyed', () => { diagnosticsByGuest.delete(guest) })
    }
  }
  return diag
}

function pushDiagnostic(diag: GuestDiagnostics, entry: DiagnosticEntry): void {
  diag.entries.push(entry)
  if (diag.entries.length > MAX_DIAGNOSTIC_ENTRIES) {
    diag.entries.splice(0, diag.entries.length - MAX_DIAGNOSTIC_ENTRIES)
  }
}

function formatRemoteArg(arg: unknown): string {
  if (typeof arg !== 'object' || arg === null) return String(arg)
  const record = arg as { readonly value?: unknown; readonly description?: string; readonly type?: string }
  if (typeof record.value === 'string') return record.value
  if (record.value !== undefined) return JSON.stringify(record.value)
  if (typeof record.description === 'string') return record.description
  return record.type ?? ''
}

function ensureDiagnosticsBound(guest: WebContents): GuestDiagnostics {
  const diag = getDiagnostics(guest)
  if (diag.bound) return diag
  diag.bound = true
  if (typeof guest.debugger.on === 'function') {
    guest.debugger.on('message', (_event, method, rawParams) => {
      const params = (typeof rawParams === 'object' && rawParams !== null ? rawParams : {}) as Record<string, unknown>
      if (method === 'Runtime.consoleAPICalled') {
        const type = typeof params.type === 'string' ? params.type : 'log'
        const level: DiagnosticEntry['level'] = type === 'error' || type === 'assert'
          ? 'error'
          : type === 'warning' || type === 'warn' ? 'warning' : 'info'
        const args = Array.isArray(params.args) ? params.args.map(formatRemoteArg).filter(Boolean).join(' ') : ''
        if (args.length > 0) {
          pushDiagnostic(diag, { timestamp: Date.now(), source: 'console', level, text: redactSensitiveText(args.slice(0, 600)) })
        }
      } else if (method === 'Runtime.exceptionThrown') {
        const details = params.exceptionDetails as {
          readonly text?: string
          readonly url?: string
          readonly exception?: { readonly description?: string }
        } | undefined
        const text = details?.exception?.description ?? details?.text ?? 'Uncaught exception'
        pushDiagnostic(diag, {
          timestamp: Date.now(),
          source: 'exception',
          level: 'error',
          text: redactSensitiveText(text.slice(0, 600)),
          ...typeof details?.url === 'string' ? { url: redactSensitiveUrl(details.url) } : {},
        })
      } else if (method === 'Network.requestWillBeSent') {
        const reqId = typeof params.requestId === 'string' ? params.requestId : undefined
        if (reqId !== undefined) diag.inFlight.add(reqId)
        diag.lastNetworkActivityAt = Date.now()
      } else if (method === 'Network.loadingFinished') {
        const reqId = typeof params.requestId === 'string' ? params.requestId : undefined
        if (reqId !== undefined) diag.inFlight.delete(reqId)
        diag.lastNetworkActivityAt = Date.now()
      } else if (method === 'Network.loadingFailed') {
        const reqId = typeof params.requestId === 'string' ? params.requestId : undefined
        if (reqId !== undefined) diag.inFlight.delete(reqId)
        diag.lastNetworkActivityAt = Date.now()
        const errorText = typeof params.errorText === 'string' ? params.errorText : 'Network request failed'
        const canceled = params.canceled === true
        if (!canceled) {
          pushDiagnostic(diag, { timestamp: Date.now(), source: 'network', level: 'error', text: errorText.slice(0, 400) })
        }
      } else if (method === 'Network.responseReceived') {
        const response = params.response as { readonly status?: number; readonly url?: string; readonly statusText?: string } | undefined
        if (response !== undefined && typeof response.status === 'number' && response.status >= 400) {
          const statusText = typeof response.statusText === 'string' && response.statusText.length > 0 ? ` ${response.statusText}` : ''
          pushDiagnostic(diag, {
            timestamp: Date.now(),
            source: 'network',
            level: response.status >= 500 ? 'error' : 'warning',
            text: `HTTP ${String(response.status)}${statusText}`,
            ...typeof response.url === 'string' ? { url: redactSensitiveUrl(response.url.slice(0, 300)) } : {},
          })
        }
      }
    })
  }
  return diag
}

function computeTravelMs(fromX: number, fromY: number, toX: number, toY: number): number {
  const dist = Math.hypot(toX - fromX, toY - fromY)
  return Math.round(Math.min(340, Math.max(140, 125 + dist * 0.32)))
}

function emitActionCue(
  active: ActiveBrowserGuest,
  emit: DesktopBrowserActionEmitter | undefined,
  kind: DesktopBrowserAgentActionKind,
  details: {
    readonly x?: number
    readonly y?: number
    readonly toX?: number
    readonly toY?: number
    readonly dragMs?: number
    readonly rect?: DesktopBrowserViewportRect
    readonly viewport?: { readonly width: number; readonly height: number }
    readonly label?: string
    readonly direction?: 'up' | 'down' | 'top' | 'bottom'
  } = {},
): number {
  if (emit === undefined) return 0
  const state = getVisualState(active.guest)
  if (state.idleTimer !== undefined) {
    clearTimeout(state.idleTimer)
    state.idleTimer = undefined
  }
  const sequence = ++state.sequence
  let fromX: number | undefined
  let fromY: number | undefined
  let travelMs = 0
  let x = details.x
  let y = details.y
  let viewport = details.viewport
  if (x !== undefined && y !== undefined) {
    fromX = state.lastX ?? Math.max(24, Math.round((viewport?.width ?? x * 2) * 0.5))
    fromY = state.lastY ?? Math.max(24, Math.round((viewport?.height ?? y * 2) * 0.2))
    travelMs = computeTravelMs(fromX, fromY, x, y)
    state.lastX = details.toX ?? x
    state.lastY = details.toY ?? y
    if (viewport !== undefined) state.lastViewport = viewport
  } else if (kind !== 'idle' && state.lastX !== undefined && state.lastY !== undefined) {
    x = state.lastX
    y = state.lastY
    fromX = state.lastX
    fromY = state.lastY
    viewport = state.lastViewport
  }
  const event: DesktopBrowserAgentActionEvent = {
    lease: active.lease,
    sequence,
    kind,
    startedAt: Date.now(),
    ...fromX === undefined ? {} : { fromX },
    ...fromY === undefined ? {} : { fromY },
    ...x === undefined ? {} : { x },
    ...y === undefined ? {} : { y },
    ...details.toX === undefined ? {} : { toX: details.toX },
    ...details.toY === undefined ? {} : { toY: details.toY },
    ...travelMs > 0 ? { travelMs } : {},
    ...details.dragMs === undefined ? {} : { dragMs: details.dragMs },
    ...details.rect === undefined ? {} : { rect: details.rect },
    ...viewport === undefined ? {} : { viewport },
    ...details.label === undefined || details.label.length === 0 ? {} : { label: details.label.slice(0, 80) },
    ...details.direction === undefined ? {} : { direction: details.direction },
  }
  emit(event)
  if (kind !== 'idle' && kind !== 'paused' && kind !== 'takeover') {
    state.idleTimer = setTimeout(() => {
      state.idleTimer = undefined
      if (active.guest.isDestroyed()) return
      emit({ lease: active.lease, sequence: ++state.sequence, kind: 'idle', startedAt: Date.now() })
    }, AGENT_IDLE_SETTLE_MS)
    state.idleTimer.unref()
  }
  return travelMs
}

async function withDebugger<T>(guest: WebContents, run: (send: CdpSend) => Promise<T>): Promise<T> {
  if (guest.isDestroyed()) throw new Error('The Sidebar Browser tab was closed')
  const wasAttached = guest.debugger.isAttached()
  if (!wasAttached) guest.debugger.attach('1.3')
  const send: CdpSend = <R = Record<string, unknown>>(method: string, params?: Record<string, unknown>) =>
    guest.debugger.sendCommand(method, params) as Promise<R>
  const diag = getDiagnostics(guest)
  if (!diag.bound) {
    ensureDiagnosticsBound(guest)
    await Promise.all([
      send('Runtime.enable').catch(() => undefined),
      send('Network.enable').catch(() => undefined),
    ])
  }
  return run(send)
}

async function evalJson<T>(send: CdpSend, expression: string, replMode = false): Promise<T> {
  const response = await send<CdpEvalResult>('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true,
    userGesture: true,
    timeout: 10_000,
    ...replMode ? { replMode: true } : {},
  })
  if (response.exceptionDetails !== undefined) {
    const detail = response.exceptionDetails.exception?.description
      ?? (typeof response.exceptionDetails.exception?.value === 'string' ? response.exceptionDetails.exception.value : undefined)
      ?? response.exceptionDetails.text
      ?? 'JavaScript evaluation failed'
    throw new Error(detail)
  }
  return response.result?.value as T
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms)
    timer.unref()
  })
}

function waitForNavigationSettle(guest: WebContents, timeoutMs: number): Promise<void> {
  if (guest.isDestroyed()) return Promise.resolve()
  return new Promise((resolve) => {
    let settled = false
    const finish = (): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      guest.off('did-stop-loading', finish)
      guest.off('did-fail-load', onFail)
      guest.off('destroyed', finish)
      resolve()
    }
    const onFail = (_event: Electron.Event, errorCode: number, _desc: string, _url: string, isMainFrame: boolean): void => {
      if (isMainFrame && errorCode !== -3) finish()
    }
    const timer = setTimeout(finish, timeoutMs)
    timer.unref()
    guest.once('did-stop-loading', finish)
    guest.on('did-fail-load', onFail)
    guest.once('destroyed', finish)
  })
}

function normalizeUrlInput(raw: string): string {
  const trimmed = raw.trim()
  if (/^https?:\/\//i.test(trimmed)) return trimmed
  if (/^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:\/|$)/i.test(trimmed)) return `http://${trimmed}`
  return `https://${trimmed}`
}

function buildSnapshotExpression(interactiveOnly: boolean, maxChars: number, includeIframes: boolean): string {
  return `(() => {
    const REFS_KEY = Symbol.for('dsh.agentBrowserRefs');
    const MAX_REFS = 200;
    const INTERACTIVE_TAGS = new Set(['A', 'BUTTON', 'INPUT', 'TEXTAREA', 'SELECT', 'SUMMARY', 'OPTION']);
    const INTERACTIVE_ROLES = new Set([
      'button', 'link', 'textbox', 'searchbox', 'combobox', 'listbox', 'option',
      'checkbox', 'radio', 'switch', 'tab', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'slider',
    ]);
    const HEADING_TAGS = new Set(['H1', 'H2', 'H3', 'H4', 'H5', 'H6']);
    const clean = (value, limit = 100) => {
      if (typeof value !== 'string') return '';
      const compact = value.replace(/\\s+/g, ' ').trim();
      return compact.length > limit ? compact.slice(0, limit - 1) + '…' : compact;
    };
    const vw = window.innerWidth || 0;
    const vh = window.innerHeight || 0;
    const isVisible = (el, win) => {
      if (!(el instanceof win.Element)) return false;
      if (el.getAttribute('aria-hidden') === 'true') return false;
      const style = win.getComputedStyle(el);
      if (!style || style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return false;
      const rect = el.getBoundingClientRect();
      return rect.width > 0.5 && rect.height > 0.5;
    };
    const labelFor = (el, doc) => {
      const aria = el.getAttribute('aria-label');
      if (aria) return clean(aria);
      const labelledBy = el.getAttribute('aria-labelledby');
      if (labelledBy) {
        const parts = labelledBy.split(/\\s+/).map(id => doc.getElementById(id)?.textContent || '').filter(Boolean);
        if (parts.length > 0) return clean(parts.join(' '));
      }
      if ('labels' in el && el.labels && el.labels.length > 0) {
        const text = Array.from(el.labels).map(l => l.textContent || '').join(' ');
        if (text.trim()) return clean(text);
      }
      const placeholder = el.getAttribute('placeholder');
      if (placeholder) return clean(placeholder);
      const title = el.getAttribute('title');
      if (title) return clean(title);
      const alt = el.getAttribute('alt');
      if (alt) return clean(alt);
      return clean(el.innerText || el.textContent || '');
    };
    const isExplicitInteractive = (el) => {
      if (INTERACTIVE_TAGS.has(el.tagName)) {
        if (el.tagName === 'INPUT' && (el.getAttribute('type') || '').toLowerCase() === 'hidden') return false;
        return true;
      }
      const role = (el.getAttribute('role') || '').toLowerCase();
      if (INTERACTIVE_ROLES.has(role)) return true;
      if (el.isContentEditable) return true;
      if (el.hasAttribute('onclick')) return true;
      const tabIndex = el.getAttribute('tabindex');
      if (tabIndex !== null && tabIndex !== '-1') return true;
      return false;
    };
    const isPointerClickable = (el, win, rect) => {
      if (el.tagName === 'BODY' || el.tagName === 'HTML' || el.tagName === 'MAIN' || el.tagName === 'SECTION') return false;
      if (rect.width > vw * 0.92 && rect.height > vh * 0.75) return false;
      const style = win.getComputedStyle(el);
      if (!style || style.cursor !== 'pointer') return false;
      const parent = el.parentElement;
      if (parent && win.getComputedStyle(parent)?.cursor === 'pointer' && isExplicitInteractive(parent)) return false;
      if (el.querySelector && el.querySelector('a,button,input,textarea,select,[role="button"],[role="link"]')) return false;
      const text = clean(el.innerText || el.textContent || el.getAttribute('aria-label') || '', 60);
      return text.length > 0 || el.tagName === 'SVG' || el.tagName === 'IMG' || el.tagName === 'SPAN';
    };
    const isOccluded = (el, doc, rect) => {
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      if (cx < 0 || cy < 0 || cx > doc.documentElement.clientWidth || cy > doc.documentElement.clientHeight) return false;
      let top = doc.elementFromPoint(cx, cy);
      let hops = 0;
      while (top && top !== el && top.shadowRoot && typeof top.shadowRoot.elementFromPoint === 'function' && hops < 8) {
        const deeper = top.shadowRoot.elementFromPoint(cx, cy);
        if (!deeper || deeper === top) break;
        top = deeper;
        hops++;
      }
      if (!top) return false;
      return top !== el && !el.contains(top) && !top.contains(el);
    };
    const SENSITIVE_FIELD = /pass|pwd|secret|token|otp|pin|cvv|cvc|ssn|card|credit|auth/i;
    const isSensitiveInput = (el) => {
      const type = (el.getAttribute('type') || '').toLowerCase();
      if (type === 'password') return true;
      const hint = [el.getAttribute('name'), el.getAttribute('id'), el.getAttribute('autocomplete'), el.getAttribute('placeholder')].filter(Boolean).join(' ');
      return SENSITIVE_FIELD.test(hint);
    };
    const redactUrl = (raw) => {
      if (typeof raw !== 'string' || !raw.includes('?')) return raw;
      return raw.replace(/([?&](?:token|access_token|refresh_token|id_token|api_key|apikey|key|secret|password|passwd|pwd|auth|session|jwt|sig|code)=)[^&#\\s]+/gi, '$1[REDACTED]');
    };
    const inViewportItems = [];
    const offscreenItems = [];
    const headings = [];
    const seen = new WeakSet();
    const collect = (root, doc, win, offX, offY, inIframe, depth) => {
      if (!root || depth > 4 || (inViewportItems.length + offscreenItems.length) >= MAX_REFS * 2) return;
      const children = root.children || [];
      for (let i = 0; i < children.length; i++) {
        const el = children[i];
        if (seen.has(el)) continue;
        seen.add(el);
        const tag = el.tagName;
        if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NOSCRIPT' || tag === 'TEMPLATE') continue;
        if (${JSON.stringify(includeIframes)} && (tag === 'IFRAME' || tag === 'FRAME')) {
          try {
            const cDoc = el.contentDocument;
            const cWin = el.contentWindow;
            if (cDoc && cWin && cDoc.body && isVisible(el, win)) {
              const r = el.getBoundingClientRect();
              collect(cDoc.body, cDoc, cWin, offX + r.left, offY + r.top, true, depth + 1);
            }
          } catch {}
          continue;
        }
        if (isVisible(el, win)) {
          const rect = el.getBoundingClientRect();
          const explicit = isExplicitInteractive(el);
          const interactive = explicit || isPointerClickable(el, win, rect);
          const heading = !${JSON.stringify(interactiveOnly)} && HEADING_TAGS.has(tag);
          if (interactive) {
            const topLeft = offX + rect.left;
            const topTop = offY + rect.top;
            const inVp = topLeft + rect.width > 0 && topTop + rect.height > 0 && topLeft < vw && topTop < vh;
            const occluded = inVp && isOccluded(el, doc, rect);
            const role = (el.getAttribute('role') || (tag === 'A' ? 'link' : tag === 'INPUT' ? ('input:' + (el.getAttribute('type') || 'text')) : explicit ? tag.toLowerCase() : 'clickable')).toLowerCase();
            const name = labelFor(el, doc);
            const attrs = [];
            if ('value' in el && typeof el.value === 'string' && el.value.length > 0 && tag !== 'BUTTON' && !isSensitiveInput(el)) {
              attrs.push('value=' + JSON.stringify(clean(el.value, 60)));
            }
            if ('checked' in el && typeof el.checked === 'boolean' && (el.getAttribute('type') === 'checkbox' || el.getAttribute('type') === 'radio')) {
              attrs.push(el.checked ? 'checked' : 'unchecked');
            }
            if (tag === 'SELECT' && el.selectedOptions && el.selectedOptions.length > 0) {
              attrs.push('selected=' + JSON.stringify(clean(el.selectedOptions[0].textContent || el.value || '', 40)));
            }
            if (el.disabled || el.getAttribute('aria-disabled') === 'true') attrs.push('disabled');
            if (el.getAttribute('aria-expanded') === 'true') attrs.push('expanded');
            if (el.getAttribute('aria-selected') === 'true') attrs.push('selected');
            if (tag === 'A' && el.getAttribute('href')) attrs.push('href=' + JSON.stringify(clean(redactUrl(el.getAttribute('href')), 90)));
            if (inIframe) attrs.push('iframe');
            if (!inVp) attrs.push('offscreen');
            else if (occluded) attrs.push('occluded');
            const entry = { el, offX, offY, role, name, attrs, inVp, occluded };
            if (inVp && !occluded) inViewportItems.push(entry);
            else offscreenItems.push(entry);
          } else if (heading) {
            const text = clean(el.innerText || el.textContent || '', 120);
            if (text && headings.length < 30) headings.push('# ' + tag.toLowerCase() + ' ' + JSON.stringify(text));
          }
        }
        if (el.shadowRoot) collect(el.shadowRoot, doc, win, offX, offY, inIframe, depth);
        collect(el, doc, win, offX, offY, inIframe, depth);
      }
    };
    if (document.body) collect(document.body, document, window, 0, 0, false, 0);
    const ordered = [...inViewportItems, ...offscreenItems].slice(0, MAX_REFS);
    const refs = new Map();
    const lines = [];
    for (let i = 0; i < ordered.length; i++) {
      const item = ordered[i];
      const ref = '@e' + (i + 1);
      refs.set(ref, { el: item.el, offX: item.offX, offY: item.offY });
      const suffix = item.attrs.length > 0 ? ' [' + item.attrs.join(', ') + ']' : '';
      lines.push(ref + ' ' + item.role + (item.name ? ' ' + JSON.stringify(item.name) : '') + suffix);
    }
    globalThis[REFS_KEY] = refs;
    globalThis.__dshAgentBrowserRefs = refs;
    let bodySummary = '';
    if (!${JSON.stringify(interactiveOnly)} && document.body) {
      bodySummary = clean(document.body.innerText || '', 1400);
    }
    const safeUrl = redactUrl(window.location.href);
    const header = [
      'URL: ' + safeUrl,
      'Title: ' + (document.title || '(untitled)'),
      'Viewport: ' + vw + 'x' + vh + ' | ScrollY: ' + Math.round(window.scrollY) + '/' + Math.max(0, Math.round((document.documentElement?.scrollHeight || 0) - vh)),
      'Interactive refs: ' + ordered.length + ' (' + Math.min(inViewportItems.length, ordered.length) + ' in viewport)',
    ].join('\\n');
    const sections = [header];
    if (headings.length > 0) sections.push('Headings:\\n' + headings.join('\\n'));
    if (lines.length > 0) sections.push('Elements:\\n' + lines.join('\\n'));
    if (bodySummary) sections.push('Visible text excerpt:\\n' + bodySummary);
    let snapshot = sections.join('\\n\\n');
    const limit = ${String(maxChars)};
    const truncated = snapshot.length > limit;
    if (truncated) snapshot = snapshot.slice(0, limit) + '\\n... [truncated]';
    return {
      url: safeUrl,
      title: document.title || '',
      refCount: ordered.length,
      inViewportCount: Math.min(inViewportItems.length, ordered.length),
      truncated,
      snapshot,
    };
  })()`
}

interface ResolvedTarget {
  readonly found: boolean
  readonly reason?: string
  readonly x?: number
  readonly y?: number
  readonly rect?: DesktopBrowserViewportRect
  readonly viewport?: { readonly width: number; readonly height: number }
  readonly tag?: string
  readonly label?: string
  readonly isEditable?: boolean
}

function buildResolveTargetExpression(ref?: string, selector?: string): string {
  // The guest can be occluded. An immediate scroll followed by a layout read
  // resolves the new coordinates even when Chromium suspends animation frames.
  return `(() => {
    const REFS_KEY = Symbol.for('dsh.agentBrowserRefs');
    const refInput = ${JSON.stringify(ref ?? null)};
    const selectorInput = ${JSON.stringify(selector ?? null)};
    let el = null;
    let offX = 0;
    let offY = 0;
    if (refInput) {
      const normalized = refInput.startsWith('@') ? refInput : '@' + refInput;
      const map = globalThis[REFS_KEY] || globalThis.__dshAgentBrowserRefs;
      const stored = map instanceof Map ? map.get(normalized) : null;
      if (stored && typeof stored === 'object' && 'el' in stored) {
        el = stored.el;
        offX = Number(stored.offX || 0);
        offY = Number(stored.offY || 0);
      } else {
        el = stored || null;
      }
      if (!el) return { found: false, reason: 'Element ref ' + normalized + ' not found; call browser_snapshot to refresh refs.' };
    } else if (selectorInput) {
      const queryDeep = (root, sel, depth) => {
        if (!root || depth > 5) return null;
        try {
          const hit = root.querySelector(sel);
          if (hit) return hit;
        } catch (e) { throw e; }
        const all = root.querySelectorAll ? root.querySelectorAll('*') : [];
        for (let i = 0; i < all.length; i++) {
          if (all[i].shadowRoot) {
            const nested = queryDeep(all[i].shadowRoot, sel, depth + 1);
            if (nested) return nested;
          }
        }
        return null;
      };
      try { el = queryDeep(document, selectorInput, 0); } catch (e) { return { found: false, reason: 'Invalid selector: ' + String(e) }; }
      if (!el) return { found: false, reason: 'No element matched selector: ' + selectorInput };
    }
    if (!el || !el.isConnected) return { found: false, reason: 'Target element is detached from the DOM; call browser_snapshot again.' };
    if (typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
    }
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      return { found: false, reason: 'Target element is not visible in the viewport (0x0 bounding box).' };
    }
    // Recompute cumulative iframe offset live in case scrolling shifted enclosing frames.
    if (el.ownerDocument && el.ownerDocument !== document) {
      let curWin = el.ownerDocument.defaultView;
      offX = 0; offY = 0;
      while (curWin && curWin !== window && curWin.frameElement) {
        const fr = curWin.frameElement.getBoundingClientRect();
        offX += fr.left; offY += fr.top;
        curWin = curWin.parent;
      }
    }
    const left = offX + rect.left;
    const top = offY + rect.top;
    const vw = window.innerWidth || 1;
    const vh = window.innerHeight || 1;
    const x = Math.max(1, Math.min(vw - 1, left + rect.width / 2));
    const y = Math.max(1, Math.min(vh - 1, top + rect.height / 2));
    const tag = el.tagName ? el.tagName.toLowerCase() : 'element';
    const extractLabel = (node) => {
      const doc = node.ownerDocument || document;
      const aria = node.getAttribute?.('aria-label');
      if (aria && aria.trim()) return aria;
      const labelledBy = node.getAttribute?.('aria-labelledby');
      if (labelledBy) {
        const text = labelledBy.split(/\\s+/).map(id => doc.getElementById(id)?.textContent || '').filter(Boolean).join(' ');
        if (text.trim()) return text;
      }
      if ('labels' in node && node.labels && node.labels.length > 0) {
        const text = Array.from(node.labels).map(l => l.textContent || '').join(' ');
        if (text.trim()) return text;
      }
      const placeholder = node.getAttribute?.('placeholder');
      if (placeholder && placeholder.trim()) return placeholder;
      const title = node.getAttribute?.('title');
      if (title && title.trim()) return title;
      const alt = node.getAttribute?.('alt');
      if (alt && alt.trim()) return alt;
      if (tag === 'input' && (node.type === 'submit' || node.type === 'button') && typeof node.value === 'string' && node.value.trim()) {
        return node.value;
      }
      return node.innerText || node.textContent || '';
    };
    const label = extractLabel(el).replace(/\\s+/g, ' ').trim().slice(0, 60);
    const isEditable = tag === 'input' || tag === 'textarea' || Boolean(el.isContentEditable);
    return {
      found: true,
      x,
      y,
      rect: { x: Math.round(left), y: Math.round(top), width: Math.round(rect.width), height: Math.round(rect.height) },
      viewport: { width: Math.round(vw), height: Math.round(vh) },
      tag,
      label,
      isEditable,
    };
  })()`
}

async function resolveTargetOrPoint(
  send: CdpSend,
  locator: { readonly ref?: string; readonly selector?: string; readonly x?: number; readonly y?: number },
): Promise<ResolvedTarget> {
  if (locator.ref !== undefined || locator.selector !== undefined) {
    const target = await evalJson<ResolvedTarget>(send, buildResolveTargetExpression(locator.ref, locator.selector))
    if (!target.found || target.x === undefined || target.y === undefined) {
      throw new Error(target.reason ?? 'Target element could not be resolved')
    }
    return target
  }
  const viewport = await evalJson<{ width: number; height: number }>(
    send,
    '({ width: Math.max(1, Math.round(window.innerWidth || 1)), height: Math.max(1, Math.round(window.innerHeight || 1)) })',
  )
  const x = Math.max(1, Math.min(viewport.width - 1, locator.x ?? 1))
  const y = Math.max(1, Math.min(viewport.height - 1, locator.y ?? 1))
  return { found: true, x, y, viewport, tag: 'point', label: `${String(Math.round(x))}, ${String(Math.round(y))}` }
}

function buildSomOverlayInstallExpression(): string {
  return `(() => {
    const REFS_KEY = Symbol.for('dsh.agentBrowserRefs');
    const SOM_KEY = '__dshSomOverlayCleanup';
    if (typeof globalThis[SOM_KEY] === 'function') { try { globalThis[SOM_KEY](); } catch {} }
    const map = globalThis[REFS_KEY] || globalThis.__dshAgentBrowserRefs;
    if (!(map instanceof Map) || map.size === 0) return 0;
    const host = document.createElement('div');
    const shadow = host.attachShadow({ mode: 'closed' });
    const style = document.createElement('style');
    style.textContent = ':host{all:initial!important;position:fixed!important;inset:0!important;pointer-events:none!important;z-index:2147483647!important;display:block!important;}.box{position:fixed;box-sizing:border-box;border:1.5px solid rgba(40,85,161,0.92);background:rgba(57,114,203,0.08);border-radius:3px;}.tag{position:fixed;padding:1px 4px;border-radius:3px;background:#2855a1;color:#fff;font:600 10px/1.25 ui-monospace,monospace;letter-spacing:0.01em;box-shadow:0 1px 3px rgba(0,0,0,0.35);}';
    shadow.appendChild(style);
    const vw = window.innerWidth || 0;
    const vh = window.innerHeight || 0;
    let painted = 0;
    for (const [ref, stored] of map.entries()) {
      const el = stored && typeof stored === 'object' && 'el' in stored ? stored.el : stored;
      if (!el || !el.isConnected) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 1 || rect.height <= 1) continue;
      const offX = stored && typeof stored === 'object' && 'offX' in stored ? Number(stored.offX || 0) : 0;
      const offY = stored && typeof stored === 'object' && 'offY' in stored ? Number(stored.offY || 0) : 0;
      const left = offX + rect.left;
      const top = offY + rect.top;
      if (left + rect.width <= 0 || top + rect.height <= 0 || left >= vw || top >= vh) continue;
      const box = document.createElement('div');
      box.className = 'box';
      box.style.left = left + 'px';
      box.style.top = top + 'px';
      box.style.width = rect.width + 'px';
      box.style.height = rect.height + 'px';
      const tag = document.createElement('div');
      tag.className = 'tag';
      tag.textContent = ref;
      tag.style.left = Math.max(0, Math.min(vw - 36, left)) + 'px';
      tag.style.top = Math.max(0, top - 15) + 'px';
      shadow.append(box, tag);
      painted++;
    }
    document.documentElement.appendChild(host);
    globalThis[SOM_KEY] = () => { host.remove(); delete globalThis[SOM_KEY]; };
    return painted;
  })()`
}

function buildSomOverlayTeardownExpression(): string {
  return '(() => { if (typeof globalThis.__dshSomOverlayCleanup === "function") { try { globalThis.__dshSomOverlayCleanup(); } catch {} } })()'
}

interface KeyDescriptor {
  readonly key: string
  readonly code: string
  readonly windowsVirtualKeyCode: number
  readonly text?: string
  readonly modifiers: number
}

const NAMED_KEYS: Record<string, { code: string; vk: number; text?: string }> = {
  Enter: { code: 'Enter', vk: 13, text: '\r' },
  Tab: { code: 'Tab', vk: 9 },
  Escape: { code: 'Escape', vk: 27 },
  Backspace: { code: 'Backspace', vk: 8 },
  Delete: { code: 'Delete', vk: 46 },
  Space: { code: 'Space', vk: 32, text: ' ' },
  ' ': { code: 'Space', vk: 32, text: ' ' },
  ArrowUp: { code: 'ArrowUp', vk: 38 },
  ArrowDown: { code: 'ArrowDown', vk: 40 },
  ArrowLeft: { code: 'ArrowLeft', vk: 37 },
  ArrowRight: { code: 'ArrowRight', vk: 39 },
  Home: { code: 'Home', vk: 36 },
  End: { code: 'End', vk: 35 },
  PageUp: { code: 'PageUp', vk: 33 },
  PageDown: { code: 'PageDown', vk: 34 },
}

function describeKey(spec: string): KeyDescriptor {
  const parts = spec.split('+').map(part => part.trim()).filter(Boolean)
  let modifiers = 0
  const keyPart = parts.pop() ?? spec
  for (const mod of parts) {
    const lower = mod.toLowerCase()
    if (lower === 'alt' || lower === 'option') modifiers |= 1
    else if (lower === 'control' || lower === 'ctrl') modifiers |= 2
    else if (lower === 'meta' || lower === 'cmd' || lower === 'command') modifiers |= 4
    else if (lower === 'shift') modifiers |= 8
  }
  const named = NAMED_KEYS[keyPart]
  if (named !== undefined) {
    return {
      key: keyPart === 'Space' ? ' ' : keyPart,
      code: named.code,
      windowsVirtualKeyCode: named.vk,
      ...named.text === undefined ? {} : { text: named.text },
      modifiers,
    }
  }
  const single = keyPart.length === 1 ? keyPart : keyPart.slice(0, 1)
  const upper = single.toUpperCase()
  const vk = upper.charCodeAt(0)
  return {
    key: keyPart,
    code: /^[A-Z]$/.test(upper) ? `Key${upper}` : /^[0-9]$/.test(upper) ? `Digit${upper}` : keyPart,
    windowsVirtualKeyCode: Number.isFinite(vk) ? vk : 0,
    ...modifiers === 0 && keyPart.length === 1 ? { text: keyPart } : {},
    modifiers,
  }
}

async function dispatchKey(send: CdpSend, spec: string): Promise<void> {
  const desc = describeKey(spec)
  await send('Input.dispatchKeyEvent', {
    type: 'rawKeyDown',
    key: desc.key,
    code: desc.code,
    windowsVirtualKeyCode: desc.windowsVirtualKeyCode,
    nativeVirtualKeyCode: desc.windowsVirtualKeyCode,
    modifiers: desc.modifiers,
    ...desc.text === undefined ? {} : { text: desc.text, unmodifiedText: desc.text },
  })
  if (desc.text !== undefined && desc.modifiers === 0) {
    await send('Input.dispatchKeyEvent', {
      type: 'char',
      key: desc.key,
      code: desc.code,
      windowsVirtualKeyCode: desc.windowsVirtualKeyCode,
      text: desc.text,
      unmodifiedText: desc.text,
      modifiers: desc.modifiers,
    })
  }
  await send('Input.dispatchKeyEvent', {
    type: 'keyUp',
    key: desc.key,
    code: desc.code,
    windowsVirtualKeyCode: desc.windowsVirtualKeyCode,
    nativeVirtualKeyCode: desc.windowsVirtualKeyCode,
    modifiers: desc.modifiers,
  })
}

async function dispatchMouseClick(
  send: CdpSend,
  x: number,
  y: number,
  doubleClick: boolean,
  button: 'left' | 'right' | 'middle' = 'left',
  guest?: WebContents,
): Promise<void> {
  // Focusing the guest before the first right-click prevents Windows Chromium from swallowing contextmenu on focus acquisition.
  if (guest !== undefined && !guest.isDestroyed() && typeof guest.focus === 'function') {
    guest.focus()
  }
  const buttons = button === 'left' ? 1 : button === 'right' ? 2 : 4
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none', buttons: 0, clickCount: 0 })
  const clicks = doubleClick ? 2 : 1
  for (let count = 1; count <= clicks; count++) {
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button, buttons, clickCount: count })
    if (button === 'right') await delay(20)
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button, buttons: 0, clickCount: count })
  }
}

function requireActiveGuest(guests: DesktopBrowserGuests, sessionId?: string): ActiveBrowserGuest {
  const active = guests.activeGuest(sessionId)
  if (active === undefined) {
    throw new Error('No built-in Sidebar Browser tab is open yet. Call browser_open(url) first to open one.')
  }
  return active
}

export interface DesktopBrowserExecutionHooks {
  readonly onAgentAction?: DesktopBrowserActionEmitter
  readonly onAgentFocus?: DesktopBrowserFocusEmitter
  readonly takeoverGate?: DesktopBrowserTakeoverGate
}

function formatGuestNotice(notice: { readonly kind: 'new-tab' | 'download-blocked'; readonly url?: string; readonly filename?: string }): string {
  if (notice.kind === 'new-tab') {
    const safeUrl = notice.url === undefined ? '' : ` (${redactSensitiveUrl(notice.url)})`
    return `Opened a new Sidebar Browser tab${safeUrl}. Call browser_tabs to inspect or switch to it.`
  }
  const name = notice.filename ? ` "${notice.filename}"` : ''
  return `Blocked file download${name} under Sidebar Browser security policy.`
}

function focusGuest(active: ActiveBrowserGuest, onAgentFocus?: DesktopBrowserFocusEmitter): void {
  if (onAgentFocus === undefined) return
  onAgentFocus({
    lease: active.lease,
    ...active.sessionId === undefined ? {} : { sessionId: active.sessionId },
  })
}

/**
 * Execute one validated Sidebar Browser request against the live Electron Sidebar Browser guests.
 * @param request - Validated request from Desktop Host.
 * @param guests - Active Sidebar Browser guest registry.
 * @param requestOpen - Triggers the Desktop renderer to open a Sidebar Browser tab for a session.
 * @param hooksOrAction - Optional visual telemetry emitter or full execution hooks (focus & takeover gate).
 * @param signal - Withdraws the request while it is queued for manual hand-back.
 * @returns JSON-serializable operation result.
 */
export async function executeDesktopBrowserRequest(
  request: DesktopBrowserHostRequest,
  guests: DesktopBrowserGuests,
  requestOpen: (openRequest: DesktopBrowserAgentOpenRequest) => boolean,
  hooksOrAction?: DesktopBrowserActionEmitter | DesktopBrowserExecutionHooks,
  signal?: AbortSignal,
): Promise<unknown> {
  const hooks: DesktopBrowserExecutionHooks = typeof hooksOrAction === 'function'
    ? { onAgentAction: hooksOrAction }
    : (hooksOrAction ?? {})
  const onAgentAction = hooks.onAgentAction
  const onAgentFocus = hooks.onAgentFocus
  const takeoverGate = hooks.takeoverGate
  const awaitReady = async (active: ActiveBrowserGuest): Promise<void> => {
    if (takeoverGate !== undefined) await takeoverGate.waitIfPaused(active.lease, signal)
    signal?.throwIfAborted()
    if (active.guest.isDestroyed()) throw new Error('The Sidebar Browser tab was closed')
  }
  switch (request.op) {
    case 'status': {
      const list = guests.listGuests(request.sessionId)
      const active = guests.activeGuest(request.sessionId)
      return {
        open: list.length > 0,
        tabs: list.map(item => ({
          lease: item.lease,
          ...item.sessionId === undefined ? {} : { sessionId: item.sessionId },
          active: active?.lease === item.lease,
          url: redactSensitiveUrl(item.guest.getURL()),
          title: item.guest.getTitle(),
          loading: item.guest.isLoading(),
        })),
      }
    }
    case 'tabs': {
      const action = request.action ?? 'list'
      const list = guests.listGuests(request.sessionId)
      if (action !== 'list' && request.lease !== undefined && !list.some(tab => tab.lease === request.lease)) {
        throw new Error('Sidebar Browser tab not found in this session')
      }
      if (action === 'select') {
        if (request.lease === undefined) throw new Error('tabs select requires lease')
        const selected = guests.selectGuest(request.lease as DesktopBrowserLeaseId)
        if (selected === undefined) throw new Error(`Sidebar Browser tab not found: ${request.lease}`)
        focusGuest(selected, onAgentFocus)
        emitActionCue(selected, onAgentAction, 'navigate', { label: selected.guest.getTitle() || formatHostLabel(selected.guest.getURL()) })
        return {
          action: 'select',
          selected: {
            lease: selected.lease,
            url: redactSensitiveUrl(selected.guest.getURL()),
            title: selected.guest.getTitle(),
          },
        }
      }
      if (action === 'close') {
        if (request.lease === undefined) throw new Error('tabs close requires lease')
        takeoverGate?.release(request.lease as DesktopBrowserLeaseId)
        const closed = await guests.closeGuest(request.lease as DesktopBrowserLeaseId)
        if (!closed) throw new Error(`Sidebar Browser tab not found: ${request.lease}`)
        return { action: 'close', closed: request.lease }
      }
      const active = guests.activeGuest(request.sessionId)
      return {
        action: 'list',
        tabs: list.map(item => ({
          lease: item.lease,
          ...item.sessionId === undefined ? {} : { sessionId: item.sessionId },
          active: active?.lease === item.lease,
          url: redactSensitiveUrl(item.guest.getURL()),
          title: item.guest.getTitle(),
          loading: item.guest.isLoading(),
        })),
      }
    }
    case 'open': {
      const targetUrl = normalizeUrlInput(request.url)
      if (!guests.isAllowedUrl(targetUrl)) {
        throw new Error(`Navigation blocked by Sidebar Browser security policy: ${targetUrl}`)
      }
      const timeoutMs = request.timeoutMs ?? DEFAULT_OPEN_TIMEOUT_MS
      const hostLabel = formatHostLabel(targetUrl)
      let active = request.newTab === true ? undefined : guests.activeGuest(request.sessionId)
      if (active === undefined) {
        const waiter = guests.waitForGuest(request.sessionId, ATTACH_WAIT_MS)
        const dispatched = requestOpen({
          ...request.sessionId === undefined ? {} : { sessionId: request.sessionId },
          url: targetUrl,
          ...request.newTab === undefined ? {} : { newTab: request.newTab },
        })
        if (!dispatched) {
          void waiter.catch(() => undefined)
          throw new Error('Desktop application window is not ready to open a Sidebar Browser tab')
        }
        active = await waiter
        emitActionCue(active, onAgentAction, 'loading', { label: hostLabel })
        await delay(150)
        if (!active.guest.isDestroyed() && active.guest.getURL().startsWith('about:blank')) {
          const settled = waitForNavigationSettle(active.guest, timeoutMs)
          await active.guest.loadURL(targetUrl).catch((error: unknown) => {
            if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ERR_ABORTED') return
            throw error
          })
          await settled
        } else if (!active.guest.isDestroyed() && active.guest.isLoading()) {
          await waitForNavigationSettle(active.guest, timeoutMs)
        }
      } else {
        await awaitReady(active)
        focusGuest(active, onAgentFocus)
        emitActionCue(active, onAgentAction, 'loading', { label: hostLabel })
        const settled = waitForNavigationSettle(active.guest, timeoutMs)
        await active.guest.loadURL(targetUrl).catch((error: unknown) => {
          if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ERR_ABORTED') return
          throw error
        })
        await settled
      }
      if (active.guest.isDestroyed()) throw new Error('Sidebar Browser tab closed during navigation')
      return {
        url: redactSensitiveUrl(active.guest.getURL()),
        title: active.guest.getTitle(),
        loading: active.guest.isLoading(),
      }
    }
    case 'snapshot': {
      const active = requireActiveGuest(guests, request.sessionId)
      await awaitReady(active)
      emitActionCue(active, onAgentAction, 'snapshot', { label: active.guest.getTitle() || formatHostLabel(active.guest.getURL()) })
      return withDebugger(active.guest, send =>
        evalJson(send, buildSnapshotExpression(
          request.interactiveOnly === true,
          request.maxChars ?? DEFAULT_SNAPSHOT_MAX_CHARS,
          request.includeIframes !== false,
        )))
    }
    case 'click': {
      const active = requireActiveGuest(guests, request.sessionId)
      await awaitReady(active)
      focusGuest(active, onAgentFocus)
      return withDebugger(active.guest, async (send) => {
        const target = await resolveTargetOrPoint(send, {
          ...request.ref === undefined ? {} : { ref: request.ref },
          ...request.selector === undefined ? {} : { selector: request.selector },
          ...request.x === undefined ? {} : { x: request.x },
          ...request.y === undefined ? {} : { y: request.y },
        })
        const x = target.x ?? 1
        const y = target.y ?? 1
        const travelMs = emitActionCue(active, onAgentAction, request.doubleClick === true ? 'double-click' : 'click', {
          x,
          y,
          ...target.rect === undefined ? {} : { rect: target.rect },
          ...target.viewport === undefined ? {} : { viewport: target.viewport },
          ...target.label === undefined ? {} : { label: target.label },
        })
        if (travelMs > 0) await delay(Math.min(travelMs, 240))
        const clickedAt = Date.now()
        await dispatchMouseClick(send, x, y, request.doubleClick === true, request.button ?? 'left', active.guest)
        await delay(160)
        const rawNotices = guests.consumeNotices?.(active.lease, clickedAt) ?? []
        const notices = rawNotices.map(formatGuestNotice)
        if (notices.length > 0) {
          const diag = getDiagnostics(active.guest)
          for (const note of notices) {
            pushDiagnostic(diag, { timestamp: Date.now(), source: 'console', level: 'warning', text: note })
          }
        }
        return {
          clicked: request.ref ?? request.selector ?? `(${String(Math.round(x))}, ${String(Math.round(y))})`,
          tag: target.tag ?? '',
          label: target.label ?? '',
          url: active.guest.isDestroyed() ? '' : redactSensitiveUrl(active.guest.getURL()),
          title: active.guest.isDestroyed() ? '' : active.guest.getTitle(),
          ...notices.length > 0 ? { notices } : {},
        }
      })
    }
    case 'hover': {
      const active = requireActiveGuest(guests, request.sessionId)
      await awaitReady(active)
      focusGuest(active, onAgentFocus)
      return withDebugger(active.guest, async (send) => {
        const target = await resolveTargetOrPoint(send, {
          ...request.ref === undefined ? {} : { ref: request.ref },
          ...request.selector === undefined ? {} : { selector: request.selector },
          ...request.x === undefined ? {} : { x: request.x },
          ...request.y === undefined ? {} : { y: request.y },
        })
        const x = target.x ?? 1
        const y = target.y ?? 1
        const travelMs = emitActionCue(active, onAgentAction, 'hover', {
          x,
          y,
          ...target.rect === undefined ? {} : { rect: target.rect },
          ...target.viewport === undefined ? {} : { viewport: target.viewport },
          ...target.label === undefined ? {} : { label: target.label },
        })
        if (travelMs > 0) await delay(Math.min(travelMs, 220))
        await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none', clickCount: 0 })
        await delay(140)
        return {
          hovered: request.ref ?? request.selector ?? `(${String(Math.round(x))}, ${String(Math.round(y))})`,
          tag: target.tag ?? '',
          label: target.label ?? '',
          url: active.guest.isDestroyed() ? '' : redactSensitiveUrl(active.guest.getURL()),
        }
      })
    }
    case 'fill': {
      const active = requireActiveGuest(guests, request.sessionId)
      await awaitReady(active)
      focusGuest(active, onAgentFocus)
      return withDebugger(active.guest, async (send) => {
        const target = await resolveTargetOrPoint(send, {
          ...request.ref === undefined ? {} : { ref: request.ref },
          ...request.selector === undefined ? {} : { selector: request.selector },
        })
        const x = target.x ?? 1
        const y = target.y ?? 1
        const travelMs = emitActionCue(active, onAgentAction, 'fill', {
          x,
          y,
          ...target.rect === undefined ? {} : { rect: target.rect },
          ...target.viewport === undefined ? {} : { viewport: target.viewport },
          ...target.label === undefined ? {} : { label: target.label },
        })
        if (travelMs > 0) await delay(Math.min(travelMs, 220))
        await dispatchMouseClick(send, x, y, false, 'left', active.guest)
        if (request.clear !== false) {
          await evalJson(send, `(() => {
            const REFS_KEY = Symbol.for('dsh.agentBrowserRefs');
            const refInput = ${JSON.stringify(request.ref ?? null)};
            const selectorInput = ${JSON.stringify(request.selector ?? null)};
            const queryDeep = (root, sel, depth) => {
              if (!root || depth > 5) return null;
              const hit = root.querySelector(sel);
              if (hit) return hit;
              const all = root.querySelectorAll ? root.querySelectorAll('*') : [];
              for (let i = 0; i < all.length; i++) {
                if (all[i].shadowRoot) {
                  const nested = queryDeep(all[i].shadowRoot, sel, depth + 1);
                  if (nested) return nested;
                }
              }
              return null;
            };
            let el = null;
            if (refInput) {
              const normalized = refInput.startsWith('@') ? refInput : '@' + refInput;
              const map = globalThis[REFS_KEY] || globalThis.__dshAgentBrowserRefs;
              const stored = map instanceof Map ? map.get(normalized) : null;
              el = stored && typeof stored === 'object' && 'el' in stored ? stored.el : (stored || null);
            } else if (selectorInput) {
              el = queryDeep(document, selectorInput, 0);
            }
            if (!el) return false;
            if (typeof el.focus === 'function') el.focus();
            if ('select' in el && typeof el.select === 'function') {
              el.select();
            } else if (el.isContentEditable) {
              const doc = el.ownerDocument || document;
              const range = doc.createRange();
              range.selectNodeContents(el);
              const sel = doc.defaultView?.getSelection?.();
              sel?.removeAllRanges();
              sel?.addRange(range);
            }
            return true;
          })()`)
          await dispatchKey(send, process.platform === 'darwin' ? 'Meta+a' : 'Control+a')
          await dispatchKey(send, 'Backspace')
        }
        if (request.value.length > 0) {
          await send('Input.insertText', { text: request.value })
        }
        if (request.submit === true) {
          await dispatchKey(send, 'Enter')
          await delay(200)
        }
        return {
          filled: request.ref ?? request.selector ?? target.tag ?? 'element',
          length: request.value.length,
          submitted: request.submit === true,
          url: active.guest.isDestroyed() ? '' : redactSensitiveUrl(active.guest.getURL()),
        }
      })
    }
    case 'select': {
      const active = requireActiveGuest(guests, request.sessionId)
      await awaitReady(active)
      focusGuest(active, onAgentFocus)
      return withDebugger(active.guest, async (send) => {
        const target = await resolveTargetOrPoint(send, {
          ...request.ref === undefined ? {} : { ref: request.ref },
          ...request.selector === undefined ? {} : { selector: request.selector },
        })
        const x = target.x ?? 1
        const y = target.y ?? 1
        const travelMs = emitActionCue(active, onAgentAction, 'fill', {
          x,
          y,
          ...target.rect === undefined ? {} : { rect: target.rect },
          ...target.viewport === undefined ? {} : { viewport: target.viewport },
          label: request.label ?? request.value ?? target.label ?? 'select',
        })
        if (travelMs > 0) await delay(Math.min(travelMs, 200))
        const result = await evalJson<{ ok: boolean; reason?: string; value?: string; label?: string }>(send, `(() => {
          const REFS_KEY = Symbol.for('dsh.agentBrowserRefs');
          const refInput = ${JSON.stringify(request.ref ?? null)};
          const selectorInput = ${JSON.stringify(request.selector ?? null)};
          const wantValue = ${JSON.stringify(request.value ?? null)};
          const wantLabel = ${JSON.stringify(request.label ?? null)};
          const queryDeep = (root, sel, depth) => {
            if (!root || depth > 5) return null;
            const hit = root.querySelector(sel);
            if (hit) return hit;
            const all = root.querySelectorAll ? root.querySelectorAll('*') : [];
            for (let i = 0; i < all.length; i++) {
              if (all[i].shadowRoot) {
                const nested = queryDeep(all[i].shadowRoot, sel, depth + 1);
                if (nested) return nested;
              }
            }
            return null;
          };
          let el = null;
          if (refInput) {
            const normalized = refInput.startsWith('@') ? refInput : '@' + refInput;
            const map = globalThis[REFS_KEY] || globalThis.__dshAgentBrowserRefs;
            const stored = map instanceof Map ? map.get(normalized) : null;
            el = stored && typeof stored === 'object' && 'el' in stored ? stored.el : (stored || null);
          } else if (selectorInput) {
            el = queryDeep(document, selectorInput, 0);
          }
          if (!el || el.tagName !== 'SELECT') return { ok: false, reason: 'Target element is not a <select> control' };
          const options = Array.from(el.options || []);
          const match = options.find((opt) => {
            if (wantValue !== null && opt.value === wantValue) return true;
            if (wantLabel !== null && (opt.textContent || '').trim().toLowerCase() === wantLabel.trim().toLowerCase()) return true;
            return false;
          }) || (wantLabel !== null ? options.find(opt => (opt.textContent || '').toLowerCase().includes(wantLabel.trim().toLowerCase())) : undefined);
          if (!match) return { ok: false, reason: 'No matching option found in <select>' };
          el.value = match.value;
          match.selected = true;
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
          return { ok: true, value: match.value, label: (match.textContent || '').trim() };
        })()`)
        if (!result.ok) throw new Error(result.reason ?? 'Could not select option')
        return {
          selected: request.ref ?? request.selector ?? 'select',
          value: result.value ?? '',
          label: result.label ?? '',
          url: active.guest.isDestroyed() ? '' : redactSensitiveUrl(active.guest.getURL()),
        }
      })
    }
    case 'drag': {
      const active = requireActiveGuest(guests, request.sessionId)
      await awaitReady(active)
      focusGuest(active, onAgentFocus)
      return withDebugger(active.guest, async (send) => {
        const from = await resolveTargetOrPoint(send, {
          ...request.fromRef === undefined ? {} : { ref: request.fromRef },
          ...request.fromSelector === undefined ? {} : { selector: request.fromSelector },
          ...request.fromX === undefined ? {} : { x: request.fromX },
          ...request.fromY === undefined ? {} : { y: request.fromY },
        })
        const to = await resolveTargetOrPoint(send, {
          ...request.toRef === undefined ? {} : { ref: request.toRef },
          ...request.toSelector === undefined ? {} : { selector: request.toSelector },
          ...request.toX === undefined ? {} : { x: request.toX },
          ...request.toY === undefined ? {} : { y: request.toY },
        })
        const sx = from.x ?? 1
        const sy = from.y ?? 1
        const ex = to.x ?? 1
        const ey = to.y ?? 1
        const steps = request.steps ?? 12
        const dragMs = Math.round(Math.min(520, Math.max(220, Math.hypot(ex - sx, ey - sy) * 0.7)))
        const travelMs = emitActionCue(active, onAgentAction, 'drag', {
          x: sx,
          y: sy,
          toX: ex,
          toY: ey,
          dragMs,
          ...from.rect === undefined ? {} : { rect: from.rect },
          ...from.viewport === undefined ? {} : { viewport: from.viewport },
          label: from.label || to.label || 'drag',
        })
        if (travelMs > 0) await delay(Math.min(travelMs, 220))
        await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: sx, y: sy, button: 'none', clickCount: 0 })
        await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: sx, y: sy, button: 'left', clickCount: 1 })
        const stepDelay = onAgentAction === undefined ? 0 : Math.max(8, Math.round(dragMs / steps))
        for (let i = 1; i <= steps; i++) {
          const ratio = i / steps
          const nx = sx + (ex - sx) * ratio
          const ny = sy + (ey - sy) * ratio
          await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: nx, y: ny, button: 'left', buttons: 1, clickCount: 0 })
          if (stepDelay > 0) await delay(stepDelay)
        }
        await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: ex, y: ey, button: 'left', clickCount: 1 })
        return {
          from: { x: Math.round(sx), y: Math.round(sy) },
          to: { x: Math.round(ex), y: Math.round(ey) },
          url: active.guest.isDestroyed() ? '' : redactSensitiveUrl(active.guest.getURL()),
        }
      })
    }
    case 'press': {
      const active = requireActiveGuest(guests, request.sessionId)
      await awaitReady(active)
      focusGuest(active, onAgentFocus)
      emitActionCue(active, onAgentAction, 'press', { label: request.key })
      return withDebugger(active.guest, async (send) => {
        await dispatchKey(send, request.key)
        await delay(120)
        return {
          key: request.key,
          url: active.guest.isDestroyed() ? '' : redactSensitiveUrl(active.guest.getURL()),
          title: active.guest.isDestroyed() ? '' : active.guest.getTitle(),
        }
      })
    }
    case 'scroll': {
      const active = requireActiveGuest(guests, request.sessionId)
      await awaitReady(active)
      focusGuest(active, onAgentFocus)
      const direction = request.direction ?? 'down'
      emitActionCue(active, onAgentAction, 'scroll', {
        direction,
        ...request.ref === undefined ? {} : { label: request.ref },
      })
      return withDebugger(active.guest, async (send) => {
        const result = await evalJson<{ x: number; y: number; maxY: number }>(send, `(async () => {
          const REFS_KEY = Symbol.for('dsh.agentBrowserRefs');
          const refInput = ${JSON.stringify(request.ref ?? null)};
          const startX = window.scrollX;
          const startY = window.scrollY;
          const maxYNow = () => Math.max(0, Math.round((document.documentElement?.scrollHeight || document.body?.scrollHeight || 0) - window.innerHeight));
          const initialMaxY = maxYNow();
          let expectMove = true;
          if (refInput) {
            const normalized = refInput.startsWith('@') ? refInput : '@' + refInput;
            const map = globalThis[REFS_KEY] || globalThis.__dshAgentBrowserRefs;
            const stored = map instanceof Map ? map.get(normalized) : null;
            const el = stored && typeof stored === 'object' && 'el' in stored ? stored.el : stored;
            if (!el) throw new Error('Element ref ' + normalized + ' not found; call browser_snapshot first.');
            el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'smooth' });
          } else {
            const dir = ${JSON.stringify(direction)};
            const amount = ${String(request.amount ?? 600)};
            if (dir === 'top') {
              expectMove = startY > 0.5;
              window.scrollTo({ top: 0, behavior: 'smooth' });
            } else if (dir === 'bottom') {
              expectMove = startY < initialMaxY - 0.5;
              window.scrollTo({ top: document.documentElement?.scrollHeight || document.body?.scrollHeight || 0, behavior: 'smooth' });
            } else if (dir === 'up') {
              expectMove = startY > 0.5;
              window.scrollBy({ top: -amount, behavior: 'smooth' });
            } else {
              expectMove = startY < initialMaxY - 0.5;
              window.scrollBy({ top: amount, behavior: 'smooth' });
            }
          }
          if (expectMove) {
            await new Promise((resolve) => {
              let done = false;
              const finish = () => {
                if (done) return;
                done = true;
                window.removeEventListener('scrollend', onScrollEnd);
                resolve(undefined);
              };
              const onScrollEnd = () => finish();
              window.addEventListener('scrollend', onScrollEnd, { once: true });
              const startedAt = performance.now();
              const maxWaitMs = 700;
              let moved = false;
              let lastX = startX;
              let lastY = startY;
              let stableFrames = 0;
              const step = () => {
                if (done) return;
                const curX = window.scrollX;
                const curY = window.scrollY;
                if (Math.abs(curX - startX) >= 0.5 || Math.abs(curY - startY) >= 0.5) moved = true;
                if (Math.abs(curX - lastX) < 0.5 && Math.abs(curY - lastY) < 0.5) {
                  stableFrames++;
                } else {
                  stableFrames = 0;
                  lastX = curX;
                  lastY = curY;
                }
                const elapsed = performance.now() - startedAt;
                if (elapsed >= maxWaitMs || (moved && stableFrames >= 3) || (!moved && elapsed >= 200 && stableFrames >= 3)) {
                  finish();
                  return;
                }
                requestAnimationFrame(step);
              };
              requestAnimationFrame(step);
            });
          }
          const maxY = maxYNow();
          return { x: Math.round(window.scrollX), y: Math.round(window.scrollY), maxY };
        })()`)
        return result
      })
    }
    case 'wait': {
      const active = requireActiveGuest(guests, request.sessionId)
      await awaitReady(active)
      const waitLabel = request.text ?? request.selector ?? request.ref ?? request.urlContains
        ?? (request.networkIdleMs !== undefined ? 'network idle' : `${String(request.ms ?? 500)}ms`)
      emitActionCue(active, onAgentAction, 'wait', { label: waitLabel })
      const started = Date.now()
      const hasCondition = request.ref !== undefined || request.selector !== undefined
        || request.text !== undefined || request.urlContains !== undefined || request.networkIdleMs !== undefined
      if (!hasCondition) {
        const ms = request.ms ?? 500
        await delay(ms)
        return { satisfied: true, elapsedMs: Date.now() - started, url: active.guest.isDestroyed() ? '' : redactSensitiveUrl(active.guest.getURL()) }
      }
      const timeoutMs = request.timeoutMs ?? DEFAULT_WAIT_TIMEOUT_MS
      return withDebugger(active.guest, async (send) => {
        const diag = getDiagnostics(active.guest)
        const deadline = started + timeoutMs
        while (Date.now() <= deadline) {
          if (active.guest.isDestroyed()) throw new Error('Sidebar Browser tab closed while waiting')
          let matched = true
          if (request.urlContains !== undefined && !active.guest.getURL().includes(request.urlContains)) {
            matched = false
          }
          if (matched && request.networkIdleMs !== undefined) {
            if (diag.inFlight.size > 0 || (Date.now() - diag.lastNetworkActivityAt) < request.networkIdleMs) {
              matched = false
            }
          }
          if (matched && (request.ref !== undefined || request.selector !== undefined || request.text !== undefined)) {
            const domMatch = await evalJson<boolean>(send, `(() => {
              const REFS_KEY = Symbol.for('dsh.agentBrowserRefs');
              const refInput = ${JSON.stringify(request.ref ?? null)};
              const selectorInput = ${JSON.stringify(request.selector ?? null)};
              const textInput = ${JSON.stringify(request.text ?? null)};
              const queryDeep = (root, sel, depth) => {
                if (!root || depth > 5) return null;
                const hit = root.querySelector(sel);
                if (hit) return hit;
                const all = root.querySelectorAll ? root.querySelectorAll('*') : [];
                for (let i = 0; i < all.length; i++) {
                  if (all[i].shadowRoot) {
                    const nested = queryDeep(all[i].shadowRoot, sel, depth + 1);
                    if (nested) return nested;
                  }
                }
                return null;
              };
              if (refInput) {
                const normalized = refInput.startsWith('@') ? refInput : '@' + refInput;
                const map = globalThis[REFS_KEY] || globalThis.__dshAgentBrowserRefs;
                const stored = map instanceof Map ? map.get(normalized) : null;
                const el = stored && typeof stored === 'object' && 'el' in stored ? stored.el : stored;
                if (!el || !el.isConnected) return false;
              }
              if (selectorInput) {
                let el = null;
                try { el = queryDeep(document, selectorInput, 0); } catch { return false; }
                if (!el) return false;
                const r = el.getBoundingClientRect();
                if (r.width <= 0 || r.height <= 0) return false;
              }
              if (textInput) {
                const body = document.body?.innerText || '';
                if (!body.includes(textInput)) return false;
              }
              return true;
            })()`)
            if (!domMatch) matched = false
          }
          if (matched) {
            return {
              satisfied: true,
              elapsedMs: Date.now() - started,
              url: redactSensitiveUrl(active.guest.getURL()),
              title: active.guest.getTitle(),
            }
          }
          await delay(120)
        }
        throw new Error(`Timed out after ${String(timeoutMs)}ms waiting for ${waitLabel}`)
      })
    }
    case 'console': {
      const active = requireActiveGuest(guests, request.sessionId)
      return withDebugger(active.guest, async () => {
        const diag = getDiagnostics(active.guest)
        const level = request.level ?? 'all'
        const includeNetwork = request.includeNetwork !== false
        const limit = request.limit ?? 50
        const filtered = diag.entries.filter((entry) => {
          if (!includeNetwork && entry.source === 'network') return false
          if (level === 'error') return entry.level === 'error'
          if (level === 'warning') return entry.level === 'error' || entry.level === 'warning'
          return true
        })
        const slice = filtered.slice(-limit)
        if (request.clear === true) diag.entries.length = 0
        return {
          count: slice.length,
          totalBuffered: diag.entries.length,
          entries: slice,
          url: active.guest.isDestroyed() ? '' : redactSensitiveUrl(active.guest.getURL()),
        }
      })
    }
    case 'navigate': {
      const active = requireActiveGuest(guests, request.sessionId)
      await awaitReady(active)
      focusGuest(active, onAgentFocus)
      emitActionCue(active, onAgentAction, 'loading', { label: request.action })
      const settled = waitForNavigationSettle(active.guest, DEFAULT_OPEN_TIMEOUT_MS)
      if (request.action === 'back') {
        if (!active.guest.navigationHistory.canGoBack()) throw new Error('Sidebar Browser cannot go back')
        active.guest.navigationHistory.goBack()
      } else if (request.action === 'forward') {
        if (!active.guest.navigationHistory.canGoForward()) throw new Error('Sidebar Browser cannot go forward')
        active.guest.navigationHistory.goForward()
      } else {
        active.guest.reload()
      }
      await settled
      return {
        action: request.action,
        url: active.guest.isDestroyed() ? '' : redactSensitiveUrl(active.guest.getURL()),
        title: active.guest.isDestroyed() ? '' : active.guest.getTitle(),
      }
    }
    case 'eval': {
      const active = requireActiveGuest(guests, request.sessionId)
      await awaitReady(active)
      return withDebugger(active.guest, async (send) => {
        const raw = await evalJson<unknown>(send, request.expression, true)
        let text: string
        if (raw === undefined) text = 'undefined'
        else if (typeof raw === 'string') text = raw
        else {
          try { text = JSON.stringify(raw, null, 2) } catch (_stringifyError) { text = String(raw) }
        }
        const truncated = text.length > DEFAULT_EVAL_MAX_CHARS
        return {
          result: truncated ? `${text.slice(0, DEFAULT_EVAL_MAX_CHARS)}\n... [truncated]` : text,
          truncated,
          url: active.guest.isDestroyed() ? '' : redactSensitiveUrl(active.guest.getURL()),
        }
      })
    }
    case 'phase': {
      if (request.phase === 'idle') {
        const tabs = guests.listGuests(request.sessionId)
        for (const tab of tabs) {
          takeoverGate?.release(tab.lease)
          emitActionCue(tab, onAgentAction, 'idle')
        }
        return { applied: tabs.length > 0, phase: request.phase }
      }
      const active = guests.activeGuest(request.sessionId)
      if (active === undefined) return { applied: false }
      if (takeoverGate?.isPaused(active.lease) === true) {
        // Keep the user's manual takeover surface undisturbed while takeover is engaged.
        return { applied: false, takeover: true }
      }
      emitActionCue(active, onAgentAction, request.phase)
      return { applied: true, phase: request.phase }
    }
    case 'screenshot': {
      const active = requireActiveGuest(guests, request.sessionId)
      await awaitReady(active)
      return withDebugger(active.guest, async (send) => {
        let annotated = 0
        let expandedMetrics = false
        let savedScroll: { readonly x: number; readonly y: number } | undefined
        let clip: {
          readonly x: number
          readonly y: number
          readonly width: number
          readonly height: number
          readonly scale: number
        } | undefined
        try {
          if (request.fullPage === true) {
            const pageBox = await evalJson<{ x: number; y: number; vw: number; vh: number; w: number; h: number }>(
              send,
              '({ x: Math.round(window.scrollX || 0), y: Math.round(window.scrollY || 0), vw: Math.max(1, Math.round(window.innerWidth || 1)), vh: Math.max(1, Math.round(window.innerHeight || 1)), w: Math.max(1, Math.round(Math.max(document.documentElement?.scrollWidth || 0, document.body?.scrollWidth || 0, window.innerWidth || 1))), h: Math.max(1, Math.round(Math.max(document.documentElement?.scrollHeight || 0, document.body?.scrollHeight || 0, window.innerHeight || 1))) })',
            ).catch(() => undefined)
            const layoutMetrics = await send<{
              readonly cssContentSize?: { readonly width?: number; readonly height?: number }
              readonly contentSize?: { readonly width?: number; readonly height?: number }
            }>('Page.getLayoutMetrics').catch(() => undefined)
            const contentW = Math.max(1, Math.min(4096, Math.ceil(
              layoutMetrics?.cssContentSize?.width ?? layoutMetrics?.contentSize?.width ?? pageBox?.w ?? 1024,
            )))
            const contentH = Math.max(1, Math.min(12_000, Math.ceil(
              layoutMetrics?.cssContentSize?.height ?? layoutMetrics?.contentSize?.height ?? pageBox?.h ?? 768,
            )))
            if (pageBox !== undefined && (pageBox.x > 0 || pageBox.y > 0)) {
              savedScroll = { x: pageBox.x, y: pageBox.y }
              await evalJson(send, 'window.scrollTo({ left: 0, top: 0, behavior: "instant" })').catch(() => undefined)
            }
            // Temporarily expand the Electron webview guest's compositor viewport to full document size so
            // captureBeyondViewport does not tile/repeat the smaller viewport texture or stall at bottom scroll.
            if (pageBox === undefined || contentH > pageBox.vh || contentW > pageBox.vw) {
              await send('Emulation.setDeviceMetricsOverride', {
                width: contentW,
                height: contentH,
                deviceScaleFactor: 1,
                mobile: false,
              }).then(() => { expandedMetrics = true }).catch(() => undefined)
              if (expandedMetrics) {
                await evalJson(send, 'new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))').catch(() => undefined)
              }
            }
            clip = { x: 0, y: 0, width: contentW, height: contentH, scale: 1 }
          }
          if (request.annotateRefs === true) {
            const hasRefs = await evalJson<boolean>(
              send,
              '((globalThis[Symbol.for("dsh.agentBrowserRefs")] || globalThis.__dshAgentBrowserRefs) instanceof Map && (globalThis[Symbol.for("dsh.agentBrowserRefs")] || globalThis.__dshAgentBrowserRefs).size > 0)',
            )
            if (!hasRefs) {
              await evalJson(send, buildSnapshotExpression(true, DEFAULT_SNAPSHOT_MAX_CHARS, true))
            }
            annotated = await evalJson<number>(send, buildSomOverlayInstallExpression())
          }
          const captured = await send<{ data?: string }>('Page.captureScreenshot', {
            format: 'jpeg',
            quality: 75,
            fromSurface: true,
            ...clip === undefined ? {} : { clip, captureBeyondViewport: true },
          })
          if (typeof captured.data !== 'string' || captured.data.length === 0) {
            throw new Error('Sidebar Browser screenshot returned empty image data')
          }
          return {
            url: active.guest.isDestroyed() ? '' : redactSensitiveUrl(active.guest.getURL()),
            title: active.guest.isDestroyed() ? '' : active.guest.getTitle(),
            mediaType: 'image/jpeg',
            data: captured.data,
            ...request.annotateRefs === true ? { annotatedRefs: annotated } : {},
          }
        } finally {
          if (request.annotateRefs === true) {
            await evalJson(send, buildSomOverlayTeardownExpression()).catch(() => undefined)
          }
          if (expandedMetrics) {
            await send('Emulation.clearDeviceMetricsOverride').catch(() => undefined)
          }
          if (savedScroll !== undefined) {
            await evalJson(
              send,
              `window.scrollTo({ left: ${String(savedScroll.x)}, top: ${String(savedScroll.y)}, behavior: "instant" })`,
            ).catch(() => undefined)
          }
        }
      })
    }
  }
}

/**
 * Route `desktop-browser` control messages from each Desktop Host child process to the live
 * Sidebar Browser controller in Electron Main.
 * @param guests - Active Sidebar Browser guest registry.
 * @param requestOpen - Triggers the Desktop renderer to open a Sidebar Browser tab.
 * @param hooksOrAction - Optional visual telemetry emitter or full execution hooks (focus & takeover gate).
 * @returns A `DesktopHostChannel` that claims `desktop-browser` messages and replies by `requestId`.
 */
export function createDesktopBrowserChannel(
  guests: DesktopBrowserGuests,
  requestOpen: (openRequest: DesktopBrowserAgentOpenRequest) => boolean,
  hooksOrAction?: DesktopBrowserActionEmitter | DesktopBrowserExecutionHooks,
): DesktopHostChannel {
  return {
    attach(child: DesktopHostChild, host) {
      const pending = new Map<number, AbortController>()
      return (message) => {
        if (typeof message !== 'object' || message === null || !('type' in message) || message.type !== DESKTOP_BROWSER_MESSAGE) {
          return false
        }
        if (!('requestId' in message) || typeof message.requestId !== 'number' || !Number.isSafeInteger(message.requestId)
          || message.requestId < 1 || !('request' in message)) {
          host.fail(new Error('dsh desktop host sent invalid desktop-browser control'))
          child.kill('SIGTERM')
          return true
        }
        const { requestId, request } = message
        if (typeof request === 'object' && request !== null && 'op' in request && request.op === 'cancel') {
          pending.get(requestId)?.abort()
          return true
        }
        void (async () => {
          let reply: DesktopBrowserMainReply
          try {
            if (host.stopping()) throw new Error('Desktop Sidebar Browser is unavailable while Host is stopping')
            const validated = parseDesktopBrowserHostRequest(request)
            const controller = new AbortController()
            pending.set(requestId, controller)
            const value = await executeDesktopBrowserRequest(validated, guests, requestOpen, hooksOrAction, controller.signal)
            reply = { type: DESKTOP_BROWSER_MESSAGE, requestId, value }
          } catch (error) {
            reply = {
              type: DESKTOP_BROWSER_MESSAGE,
              requestId,
              error: error instanceof Error ? error.message : String(error),
            }
          } finally {
            pending.delete(requestId)
          }
          if (child.connected) child.send(reply, (error) => { if (error !== null) host.fail(error) })
        })().catch((error: unknown) => {
          host.fail(error instanceof Error ? error : new Error(String(error)))
        })
        return true
      }
    },
  }
}
