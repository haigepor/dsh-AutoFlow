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
import type { DesktopBrowserAgentOpenRequest } from '@deepseek-ai/dsh-client-ui-sidebar-browser/types'
import type { ActiveBrowserGuest, DesktopBrowserGuests } from './browser-guests.ts'
import type { DesktopHostChannel, DesktopHostChild } from './host-process.ts'

const DESKTOP_BROWSER_MESSAGE = 'desktop-browser' satisfies DesktopBrowserHostMessage['type']
const DEFAULT_OPEN_TIMEOUT_MS = 15_000
const DEFAULT_SNAPSHOT_MAX_CHARS = 12_000
const DEFAULT_EVAL_MAX_CHARS = 12_000
const ATTACH_WAIT_MS = 8_000

const optionalSessionId = z.string().min(1).max(256).optional()
const clampedTimeoutMs = z.number().int().min(500).max(60_000).optional()
const clampedSnapshotChars = z.number().int().min(500).max(40_000).optional()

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
  }),
  z.object({
    op: z.literal('click'),
    sessionId: optionalSessionId,
    ref: z.string().min(1).max(64).optional(),
    selector: z.string().min(1).max(1024).optional(),
    doubleClick: z.boolean().optional(),
  }).refine(value => value.ref !== undefined || value.selector !== undefined, {
    message: 'click requires either ref or selector',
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

async function withDebugger<T>(guest: WebContents, run: (send: CdpSend) => Promise<T>): Promise<T> {
  if (guest.isDestroyed()) throw new Error('The Sidebar Browser tab was closed')
  if (!guest.debugger.isAttached()) guest.debugger.attach('1.3')
  const send: CdpSend = <R = Record<string, unknown>>(method: string, params?: Record<string, unknown>) =>
    guest.debugger.sendCommand(method, params) as Promise<R>
  return run(send)
}

async function evalJson<T>(send: CdpSend, expression: string): Promise<T> {
  const response = await send<CdpEvalResult>('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true,
    userGesture: true,
    timeout: 10_000,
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

function buildSnapshotExpression(interactiveOnly: boolean, maxChars: number): string {
  return `(() => {
    const refs = new Map();
    let seq = 0;
    const MAX_REFS = 180;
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
    const isVisible = (el) => {
      if (!(el instanceof Element)) return false;
      if (el.getAttribute('aria-hidden') === 'true') return false;
      const style = window.getComputedStyle(el);
      if (!style || style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return false;
      const rect = el.getBoundingClientRect();
      return rect.width > 0.5 && rect.height > 0.5;
    };
    const labelFor = (el) => {
      const aria = el.getAttribute('aria-label');
      if (aria) return clean(aria);
      const labelledBy = el.getAttribute('aria-labelledby');
      if (labelledBy) {
        const parts = labelledBy.split(/\\s+/).map(id => document.getElementById(id)?.textContent || '').filter(Boolean);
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
    const isInteractive = (el) => {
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
    const lines = [];
    const walk = (root) => {
      if (!root || seq >= MAX_REFS) return;
      const children = root.children || [];
      for (let i = 0; i < children.length && seq < MAX_REFS; i++) {
        const el = children[i];
        const tag = el.tagName;
        if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NOSCRIPT' || tag === 'TEMPLATE') continue;
        if (isVisible(el)) {
          const interactive = isInteractive(el);
          const heading = !${JSON.stringify(interactiveOnly)} && HEADING_TAGS.has(tag);
          if (interactive) {
            const ref = '@e' + (++seq);
            refs.set(ref, el);
            const role = (el.getAttribute('role') || (tag === 'A' ? 'link' : tag === 'INPUT' ? ('input:' + (el.getAttribute('type') || 'text')) : tag.toLowerCase())).toLowerCase();
            const name = labelFor(el);
            const attrs = [];
            if ('value' in el && typeof el.value === 'string' && el.value.length > 0 && tag !== 'BUTTON' && el.getAttribute('type') !== 'password') {
              attrs.push('value=' + JSON.stringify(clean(el.value, 60)));
            }
            if ('checked' in el && typeof el.checked === 'boolean' && (el.getAttribute('type') === 'checkbox' || el.getAttribute('type') === 'radio')) {
              attrs.push(el.checked ? 'checked' : 'unchecked');
            }
            if (el.disabled || el.getAttribute('aria-disabled') === 'true') attrs.push('disabled');
            if (el.getAttribute('aria-expanded') === 'true') attrs.push('expanded');
            if (el.getAttribute('aria-selected') === 'true') attrs.push('selected');
            if (tag === 'A' && el.getAttribute('href')) attrs.push('href=' + JSON.stringify(clean(el.getAttribute('href'), 90)));
            const suffix = attrs.length > 0 ? ' [' + attrs.join(', ') + ']' : '';
            lines.push(ref + ' ' + role + (name ? ' ' + JSON.stringify(name) : '') + suffix);
          } else if (heading) {
            const text = clean(el.innerText || el.textContent || '', 120);
            if (text) lines.push('# ' + tag.toLowerCase() + ' ' + JSON.stringify(text));
          }
        }
        if (el.shadowRoot) walk(el.shadowRoot);
        walk(el);
      }
    };
    if (document.body) walk(document.body);
    globalThis.__dshAgentBrowserRefs = refs;
    let bodySummary = '';
    if (!${JSON.stringify(interactiveOnly)} && document.body) {
      bodySummary = clean(document.body.innerText || '', 1400);
    }
    const header = [
      'URL: ' + window.location.href,
      'Title: ' + (document.title || '(untitled)'),
      'Viewport: ' + window.innerWidth + 'x' + window.innerHeight + ' | ScrollY: ' + Math.round(window.scrollY) + '/' + Math.max(0, Math.round((document.documentElement?.scrollHeight || 0) - window.innerHeight)),
      'Interactive refs: ' + seq,
    ].join('\\n');
    const sections = [header];
    if (lines.length > 0) sections.push('Elements:\\n' + lines.join('\\n'));
    if (bodySummary) sections.push('Visible text excerpt:\\n' + bodySummary);
    let snapshot = sections.join('\\n\\n');
    const limit = ${String(maxChars)};
    const truncated = snapshot.length > limit;
    if (truncated) snapshot = snapshot.slice(0, limit) + '\\n... [truncated]';
    return {
      url: window.location.href,
      title: document.title || '',
      refCount: seq,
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
  readonly tag?: string
  readonly label?: string
  readonly isEditable?: boolean
}

function buildResolveTargetExpression(ref?: string, selector?: string): string {
  return `(async () => {
    const refInput = ${JSON.stringify(ref ?? null)};
    const selectorInput = ${JSON.stringify(selector ?? null)};
    let el = null;
    if (refInput) {
      const normalized = refInput.startsWith('@') ? refInput : '@' + refInput;
      const map = globalThis.__dshAgentBrowserRefs;
      el = map instanceof Map ? map.get(normalized) || null : null;
      if (!el) return { found: false, reason: 'Element ref ' + normalized + ' not found; call browser_snapshot to refresh refs.' };
    } else if (selectorInput) {
      try { el = document.querySelector(selectorInput); } catch (e) { return { found: false, reason: 'Invalid selector: ' + String(e) }; }
      if (!el) return { found: false, reason: 'No element matched selector: ' + selectorInput };
    }
    if (!el || !el.isConnected) return { found: false, reason: 'Target element is detached from the DOM; call browser_snapshot again.' };
    if (typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
    }
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      return { found: false, reason: 'Target element is not visible in the viewport (0x0 bounding box).' };
    }
    const x = Math.max(1, Math.min(window.innerWidth - 1, rect.left + rect.width / 2));
    const y = Math.max(1, Math.min(window.innerHeight - 1, rect.top + rect.height / 2));
    const tag = el.tagName ? el.tagName.toLowerCase() : 'element';
    const label = (el.getAttribute?.('aria-label') || el.getAttribute?.('placeholder') || el.innerText || el.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 80);
    const isEditable = tag === 'input' || tag === 'textarea' || Boolean(el.isContentEditable);
    return { found: true, x, y, tag, label, isEditable };
  })()`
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

async function dispatchMouseClick(send: CdpSend, x: number, y: number, doubleClick: boolean): Promise<void> {
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none', clickCount: 0 })
  const clicks = doubleClick ? 2 : 1
  for (let count = 1; count <= clicks; count++) {
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: count })
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: count })
  }
}

function requireActiveGuest(guests: DesktopBrowserGuests, sessionId?: string): ActiveBrowserGuest {
  const active = guests.activeGuest(sessionId)
  if (active === undefined) {
    throw new Error('No built-in Sidebar Browser tab is open yet. Call browser_open(url) first to open one.')
  }
  return active
}

/**
 * Execute one validated Sidebar Browser request against the live Electron Sidebar Browser guests.
 * @param request - Validated request from Desktop Host.
 * @param guests - Active Sidebar Browser guest registry.
 * @param requestOpen - Triggers the Desktop renderer to open a Sidebar Browser tab for a session.
 * @returns JSON-serializable operation result.
 */
export async function executeDesktopBrowserRequest(
  request: DesktopBrowserHostRequest,
  guests: DesktopBrowserGuests,
  requestOpen: (openRequest: DesktopBrowserAgentOpenRequest) => boolean,
): Promise<unknown> {
  switch (request.op) {
    case 'status': {
      const list = guests.listGuests(request.sessionId)
      return {
        open: list.length > 0,
        tabs: list.map(item => ({
          lease: item.lease,
          ...item.sessionId === undefined ? {} : { sessionId: item.sessionId },
          url: item.guest.getURL(),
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
        // Give the renderer's initial loadPending() a brief tick, or navigate directly if still blank.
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
        const settled = waitForNavigationSettle(active.guest, timeoutMs)
        await active.guest.loadURL(targetUrl).catch((error: unknown) => {
          if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ERR_ABORTED') return
          throw error
        })
        await settled
      }
      if (active.guest.isDestroyed()) throw new Error('Sidebar Browser tab closed during navigation')
      return {
        url: active.guest.getURL(),
        title: active.guest.getTitle(),
        loading: active.guest.isLoading(),
      }
    }
    case 'snapshot': {
      const { guest } = requireActiveGuest(guests, request.sessionId)
      return withDebugger(guest, send =>
        evalJson(send, buildSnapshotExpression(request.interactiveOnly === true, request.maxChars ?? DEFAULT_SNAPSHOT_MAX_CHARS)))
    }
    case 'click': {
      const { guest } = requireActiveGuest(guests, request.sessionId)
      return withDebugger(guest, async (send) => {
        const target = await evalJson<ResolvedTarget>(send, buildResolveTargetExpression(request.ref, request.selector))
        if (!target.found || target.x === undefined || target.y === undefined) {
          throw new Error(target.reason ?? 'Target element could not be resolved')
        }
        await dispatchMouseClick(send, target.x, target.y, request.doubleClick === true)
        await delay(180)
        return {
          clicked: request.ref ?? request.selector ?? target.tag ?? 'element',
          tag: target.tag ?? '',
          label: target.label ?? '',
          url: guest.isDestroyed() ? '' : guest.getURL(),
          title: guest.isDestroyed() ? '' : guest.getTitle(),
        }
      })
    }
    case 'fill': {
      const { guest } = requireActiveGuest(guests, request.sessionId)
      return withDebugger(guest, async (send) => {
        const target = await evalJson<ResolvedTarget>(send, buildResolveTargetExpression(request.ref, request.selector))
        if (!target.found || target.x === undefined || target.y === undefined) {
          throw new Error(target.reason ?? 'Target element could not be resolved')
        }
        await dispatchMouseClick(send, target.x, target.y, false)
        if (request.clear !== false) {
          await evalJson(send, `(() => {
            const refInput = ${JSON.stringify(request.ref ?? null)};
            const selectorInput = ${JSON.stringify(request.selector ?? null)};
            let el = null;
            if (refInput) {
              const normalized = refInput.startsWith('@') ? refInput : '@' + refInput;
              el = globalThis.__dshAgentBrowserRefs instanceof Map ? globalThis.__dshAgentBrowserRefs.get(normalized) || null : null;
            } else if (selectorInput) {
              el = document.querySelector(selectorInput);
            }
            if (!el) return false;
            if (typeof el.focus === 'function') el.focus();
            if ('select' in el && typeof el.select === 'function') {
              el.select();
            } else if (el.isContentEditable) {
              const range = document.createRange();
              range.selectNodeContents(el);
              const sel = window.getSelection();
              sel?.removeAllRanges();
              sel?.addRange(range);
            }
            return true;
          })()`)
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
          url: guest.isDestroyed() ? '' : guest.getURL(),
        }
      })
    }
    case 'press': {
      const { guest } = requireActiveGuest(guests, request.sessionId)
      return withDebugger(guest, async (send) => {
        await dispatchKey(send, request.key)
        await delay(120)
        return {
          key: request.key,
          url: guest.isDestroyed() ? '' : guest.getURL(),
          title: guest.isDestroyed() ? '' : guest.getTitle(),
        }
      })
    }
    case 'scroll': {
      const { guest } = requireActiveGuest(guests, request.sessionId)
      return withDebugger(guest, async (send) => {
        const result = await evalJson<{ x: number; y: number; maxY: number }>(send, `(() => {
          const refInput = ${JSON.stringify(request.ref ?? null)};
          if (refInput) {
            const normalized = refInput.startsWith('@') ? refInput : '@' + refInput;
            const el = globalThis.__dshAgentBrowserRefs instanceof Map ? globalThis.__dshAgentBrowserRefs.get(normalized) : null;
            if (!el) throw new Error('Element ref ' + normalized + ' not found; call browser_snapshot first.');
            el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
          } else {
            const dir = ${JSON.stringify(request.direction ?? 'down')};
            const amount = ${String(request.amount ?? 600)};
            if (dir === 'top') window.scrollTo(0, 0);
            else if (dir === 'bottom') window.scrollTo(0, document.documentElement?.scrollHeight || document.body?.scrollHeight || 0);
            else if (dir === 'up') window.scrollBy(0, -amount);
            else window.scrollBy(0, amount);
          }
          const maxY = Math.max(0, Math.round((document.documentElement?.scrollHeight || 0) - window.innerHeight));
          return { x: Math.round(window.scrollX), y: Math.round(window.scrollY), maxY };
        })()`)
        return result
      })
    }
    case 'navigate': {
      const { guest } = requireActiveGuest(guests, request.sessionId)
      const settled = waitForNavigationSettle(guest, DEFAULT_OPEN_TIMEOUT_MS)
      if (request.action === 'back') {
        if (!guest.navigationHistory.canGoBack()) throw new Error('Sidebar Browser cannot go back')
        guest.navigationHistory.goBack()
      } else if (request.action === 'forward') {
        if (!guest.navigationHistory.canGoForward()) throw new Error('Sidebar Browser cannot go forward')
        guest.navigationHistory.goForward()
      } else {
        guest.reload()
      }
      await settled
      return {
        action: request.action,
        url: guest.isDestroyed() ? '' : guest.getURL(),
        title: guest.isDestroyed() ? '' : guest.getTitle(),
      }
    }
    case 'eval': {
      const { guest } = requireActiveGuest(guests, request.sessionId)
      return withDebugger(guest, async (send) => {
        const raw = await evalJson<unknown>(send, request.expression)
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
          url: guest.isDestroyed() ? '' : guest.getURL(),
        }
      })
    }
    case 'screenshot': {
      const { guest } = requireActiveGuest(guests, request.sessionId)
      return withDebugger(guest, async (send) => {
        const captured = await send<{ data?: string }>('Page.captureScreenshot', {
          format: 'jpeg',
          quality: 75,
          ...request.fullPage === true ? { captureBeyondViewport: true } : {},
        })
        if (typeof captured.data !== 'string' || captured.data.length === 0) {
          throw new Error('Sidebar Browser screenshot returned empty image data')
        }
        return {
          url: guest.isDestroyed() ? '' : guest.getURL(),
          title: guest.isDestroyed() ? '' : guest.getTitle(),
          mediaType: 'image/jpeg',
          data: captured.data,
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
 * @returns A `DesktopHostChannel` that claims `desktop-browser` messages and replies by `requestId`.
 */
export function createDesktopBrowserChannel(
  guests: DesktopBrowserGuests,
  requestOpen: (openRequest: DesktopBrowserAgentOpenRequest) => boolean,
): DesktopHostChannel {
  return {
    attach(child: DesktopHostChild, host) {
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
        void (async () => {
          let reply: DesktopBrowserMainReply
          try {
            if (host.stopping()) throw new Error('Desktop Sidebar Browser is unavailable while Host is stopping')
            const validated = parseDesktopBrowserHostRequest(request)
            const value = await executeDesktopBrowserRequest(validated, guests, requestOpen)
            reply = { type: DESKTOP_BROWSER_MESSAGE, requestId, value }
          } catch (error) {
            reply = {
              type: DESKTOP_BROWSER_MESSAGE,
              requestId,
              error: error instanceof Error ? error.message : String(error),
            }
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
