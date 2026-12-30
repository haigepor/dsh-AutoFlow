import { runInNewContext } from 'node:vm'
import { describe, expect, it, vi } from 'vitest'
import type { WebContents } from 'electron'
import type { DesktopBrowserAgentActionEvent, DesktopBrowserLeaseId } from '@deepseek-ai/dsh-client-ui-sidebar-browser/types'
import {
  createDesktopBrowserChannel,
  createDesktopBrowserTakeoverGate,
  executeDesktopBrowserRequest,
  parseDesktopBrowserHostRequest,
  redactSensitiveText,
  redactSensitiveUrl,
} from '../src/browser-control.ts'
import type { DesktopBrowserGuests } from '../src/browser-guests.ts'
import type { DesktopHostChild } from '../src/host-process.ts'

function createFakeGuest(overrides: {
  url?: string
  title?: string
  sendCommand?: (method: string, params?: Record<string, unknown>) => Promise<unknown>
} = {}): WebContents {
  let attached = false
  let currentUrl = overrides.url ?? 'https://example.com/'
  const sendCommand = overrides.sendCommand ?? (async () => ({}))
  const debuggerListeners: Array<(_event: unknown, method: string, params: Record<string, unknown>) => void> = []
  const guest = {
    isDestroyed: () => false,
    isLoading: () => false,
    focus: vi.fn(),
    getURL: () => currentUrl,
    getTitle: () => overrides.title ?? 'Example',
    loadURL: vi.fn(async (url: string) => { currentUrl = url }),
    reload: vi.fn(),
    once: vi.fn((event: string, listener: () => void) => {
      if (event === 'did-stop-loading') queueMicrotask(listener)
    }),
    on: vi.fn(),
    off: vi.fn(),
    navigationHistory: {
      canGoBack: () => true,
      canGoForward: () => false,
      goBack: vi.fn(),
      goForward: vi.fn(),
    },
    debugger: {
      isAttached: () => attached,
      attach: vi.fn(() => { attached = true }),
      detach: vi.fn(() => { attached = false }),
      on: vi.fn((_event: string, listener: (_event: unknown, method: string, params: Record<string, unknown>) => void) => {
        debuggerListeners.push(listener)
      }),
      sendCommand: vi.fn(sendCommand),
      emitMessage(method: string, params: Record<string, unknown>) {
        for (const listener of debuggerListeners) listener({}, method, params)
      },
    },
  }
  return guest as never
}

function createFakeGuests(guest?: WebContents): DesktopBrowserGuests {
  const active = guest === undefined
    ? undefined
    : { lease: 'lease-1' as DesktopBrowserLeaseId, sessionId: 'sess-1', guest }
  return {
    activeGuest: vi.fn(() => active),
    getGuest: vi.fn((lease: DesktopBrowserLeaseId) => active?.lease === lease ? active : undefined),
    listGuests: vi.fn(() => active === undefined ? [] : [active]),
    selectGuest: vi.fn((lease: DesktopBrowserLeaseId) => active?.lease === lease ? active : undefined),
    closeGuest: vi.fn(async (lease: DesktopBrowserLeaseId) => active?.lease === lease),
    consumeNotices: vi.fn(() => []),
    waitForGuest: vi.fn(async () => {
      if (active === undefined) throw new Error('timed out')
      return active
    }),
    isAllowedUrl: vi.fn((url: string) => url.startsWith('http://') || url.startsWith('https://')),
  } as never
}

describe('parseDesktopBrowserHostRequest', () => {
  it('accepts valid control requests across operations', () => {
    expect(parseDesktopBrowserHostRequest({ op: 'status' })).toEqual({ op: 'status' })
    expect(parseDesktopBrowserHostRequest({ op: 'open', url: 'https://example.com', newTab: false })).toEqual({
      op: 'open', url: 'https://example.com', newTab: false,
    })
    expect(parseDesktopBrowserHostRequest({ op: 'click', ref: '@e1' })).toEqual({ op: 'click', ref: '@e1' })
    expect(parseDesktopBrowserHostRequest({ op: 'click', x: 100, y: 200, button: 'right' })).toEqual({
      op: 'click', x: 100, y: 200, button: 'right',
    })
    expect(parseDesktopBrowserHostRequest({ op: 'hover', ref: '@e2' })).toEqual({ op: 'hover', ref: '@e2' })
    expect(parseDesktopBrowserHostRequest({ op: 'select', ref: '@e3', label: 'Option A' })).toEqual({
      op: 'select', ref: '@e3', label: 'Option A',
    })
    expect(parseDesktopBrowserHostRequest({ op: 'drag', fromX: 10, fromY: 10, toX: 100, toY: 50 })).toEqual({
      op: 'drag', fromX: 10, fromY: 10, toX: 100, toY: 50,
    })
    expect(parseDesktopBrowserHostRequest({ op: 'wait', text: 'Done', timeoutMs: 3000 })).toEqual({
      op: 'wait', text: 'Done', timeoutMs: 3000,
    })
    expect(parseDesktopBrowserHostRequest({ op: 'tabs', action: 'select', lease: 'lease-1' })).toEqual({
      op: 'tabs', action: 'select', lease: 'lease-1',
    })
    expect(parseDesktopBrowserHostRequest({ op: 'console', level: 'error', clear: true })).toEqual({
      op: 'console', level: 'error', clear: true,
    })
    expect(parseDesktopBrowserHostRequest({ op: 'screenshot', annotateRefs: true })).toEqual({
      op: 'screenshot', annotateRefs: true,
    })
    expect(parseDesktopBrowserHostRequest({ op: 'fill', selector: '#q', value: 'hello', submit: true })).toEqual({
      op: 'fill', selector: '#q', value: 'hello', submit: true,
    })
  })

  it('rejects click/fill/hover/select/drag without required targets and unknown ops', () => {
    expect(() => parseDesktopBrowserHostRequest({ op: 'click' })).toThrow()
    expect(() => parseDesktopBrowserHostRequest({ op: 'click', x: 10 })).toThrow()
    expect(() => parseDesktopBrowserHostRequest({ op: 'hover' })).toThrow()
    expect(() => parseDesktopBrowserHostRequest({ op: 'fill', value: 'hi' })).toThrow()
    expect(() => parseDesktopBrowserHostRequest({ op: 'select', ref: '@e1' })).toThrow()
    expect(() => parseDesktopBrowserHostRequest({ op: 'drag', fromX: 10, fromY: 10 })).toThrow()
    expect(() => parseDesktopBrowserHostRequest({ op: 'unknown' })).toThrow()
  })
})

describe('executeDesktopBrowserRequest', () => {
  it('blocks disallowed URLs on open', async () => {
    const guests = createFakeGuests()
    vi.mocked(guests.isAllowedUrl).mockReturnValue(false)
    await expect(
      executeDesktopBrowserRequest({ op: 'open', url: 'http://127.0.0.1:4321' }, guests, () => true),
    ).rejects.toThrow(/security policy/i)
  })

  it('attaches debugger and runs snapshot, click, and screenshot against active guest', async () => {
    const commands: string[] = []
    const guest = createFakeGuest({
      sendCommand: async (method) => {
        commands.push(method)
        if (method === 'Runtime.evaluate') {
          return {
            result: {
              value: {
                url: 'https://example.com/',
                title: 'Example',
                refCount: 1,
                truncated: false,
                snapshot: 'URL: https://example.com/\n@e1 button "Submit"',
                found: true,
                x: 40,
                y: 20,
                tag: 'button',
                label: 'Submit',
              },
            },
          }
        }
        if (method === 'Page.captureScreenshot') {
          return { data: Buffer.from('fake-jpeg').toString('base64') }
        }
        return {}
      },
    })
    const guests = createFakeGuests(guest)

    const snap = await executeDesktopBrowserRequest({ op: 'snapshot' }, guests, () => true) as { refCount: number }
    expect(snap.refCount).toBe(1)

    const clicked = await executeDesktopBrowserRequest({ op: 'click', ref: '@e1' }, guests, () => true) as { clicked: string }
    expect(clicked.clicked).toBe('@e1')
    expect(commands).toContain('Input.dispatchMouseEvent')

    const shot = await executeDesktopBrowserRequest({ op: 'screenshot' }, guests, () => true) as { mediaType: string; data: string }
    expect(shot.mediaType).toBe('image/jpeg')
    expect(shot.data.length).toBeGreaterThan(0)
  })

  it('clicks a scrolled target even when the guest does not schedule animation frames', async () => {
    const events: Array<Record<string, unknown>> = []
    let top = 800
    const element = {
      isConnected: true, tagName: 'BUTTON', textContent: 'Details',
      scrollIntoView: () => { top = 90 },
      getBoundingClientRect: () => ({ left: 10, top, width: 100, height: 20 }),
    }
    const guest = createFakeGuest({
      sendCommand: async (method, params) => {
        if (method === 'Input.dispatchMouseEvent' && params) events.push(params)
        if (method !== 'Runtime.evaluate') return {}
        const value: unknown = await runInNewContext(String(params?.expression), {
          document: { querySelector: () => element },
          window: { innerWidth: 640, innerHeight: 480 },
        })
        return { result: { value } }
      },
    })
    await executeDesktopBrowserRequest({ op: 'click', selector: 'button' }, createFakeGuests(guest), () => true)
    expect(events).toContainEqual(expect.objectContaining({ type: 'mousePressed', x: 60, y: 100 }))
  })

  it('emits visual cursor telemetry for click/drag and supports console, tabs, select, wait, and SoM screenshot', async () => {
    const actions: DesktopBrowserAgentActionEvent[] = []
    const evals: string[] = []
    const mouseEvents: Array<Record<string, unknown>> = []
    const guest = createFakeGuest({
      sendCommand: async (method, params) => {
        if (method === 'Input.dispatchMouseEvent' && params !== undefined) mouseEvents.push(params)
        if (method === 'Runtime.evaluate') {
          const expr = String(params?.expression ?? '')
          evals.push(expr)
          if (expr.includes('__dshSomOverlayCleanup') && expr.includes('attachShadow')) return { result: { value: 3 } }
          if (expr.includes('tagName !== \'SELECT\'')) return { result: { value: { ok: true, value: 'zh', label: '中文' } } }
          if (expr.includes('scrollIntoView')) {
            return {
              result: {
                value: {
                  found: true,
                  x: 150,
                  y: 90,
                  rect: { x: 100, y: 70, width: 100, height: 40 },
                  viewport: { width: 800, height: 600 },
                  tag: 'button',
                  label: 'Sign in',
                },
              },
            }
          }
          if (expr.startsWith('({ width:')) return { result: { value: { width: 800, height: 600 } } }
          if (expr.includes('instanceof Map')) return { result: { value: true } }
          return { result: { value: true } }
        }
        if (method === 'Page.captureScreenshot') {
          return { data: Buffer.from('som-jpeg').toString('base64') }
        }
        return {}
      },
    })
    const guests = createFakeGuests(guest)

    await executeDesktopBrowserRequest({ op: 'click', ref: '@e1' }, guests, () => true, (event) => { actions.push(event) })
    expect(actions[0]).toMatchObject({
      lease: 'lease-1',
      kind: 'click',
      x: 150,
      y: 90,
      label: 'Sign in',
      rect: { x: 100, y: 70, width: 100, height: 40 },
    })

    await executeDesktopBrowserRequest({ op: 'drag', fromX: 20, fromY: 30, toX: 220, toY: 30, steps: 4 }, guests, () => true, (event) => { actions.push(event) })
    expect(actions.at(-1)).toMatchObject({ kind: 'drag', x: 20, y: 30, toX: 220, toY: 30 })
    expect(mouseEvents.some(ev => ev.type === 'mousePressed' && ev.x === 20)).toBe(true)
    expect(mouseEvents.some(ev => ev.type === 'mouseReleased' && ev.x === 220)).toBe(true)

    const selected = await executeDesktopBrowserRequest({ op: 'select', ref: '@e2', label: '中文' }, guests, () => true) as { value: string; label: string }
    expect(selected).toMatchObject({ value: 'zh', label: '中文' })

    // Emit CDP console + HTTP 500 diagnostics and verify browser_console filtering & clear
    const debuggerWithEmit = guest.debugger as typeof guest.debugger & {
      emitMessage(method: string, params: Record<string, unknown>): void
    }
    debuggerWithEmit.emitMessage('Runtime.consoleAPICalled', { type: 'error', args: [{ value: 'TypeError: x is undefined' }] })
    debuggerWithEmit.emitMessage('Network.responseReceived', { response: { status: 500, statusText: 'Internal Server Error', url: 'https://example.com/api' } })
    const diag = await executeDesktopBrowserRequest({ op: 'console', level: 'error', clear: true }, guests, () => true) as { count: number; entries: Array<{ text: string }> }
    expect(diag.count).toBe(2)
    expect(diag.entries[0]?.text).toContain('TypeError')
    const afterClear = await executeDesktopBrowserRequest({ op: 'console' }, guests, () => true) as { count: number }
    expect(afterClear.count).toBe(0)

    const tabs = await executeDesktopBrowserRequest({ op: 'tabs', action: 'select', lease: 'lease-1' }, guests, () => true) as { action: string }
    expect(tabs.action).toBe('select')

    const waited = await executeDesktopBrowserRequest({ op: 'wait', urlContains: 'example.com', timeoutMs: 1000 }, guests, () => true) as { satisfied: boolean }
    expect(waited.satisfied).toBe(true)

    const somShot = await executeDesktopBrowserRequest({ op: 'screenshot', annotateRefs: true }, guests, () => true) as { annotatedRefs: number }
    expect(somShot.annotatedRefs).toBe(3)
    expect(evals.some(code => code.includes('__dshSomOverlayCleanup()'))).toBe(true)

    await executeDesktopBrowserRequest({ op: 'phase', phase: 'thinking' }, guests, () => true, (event) => { actions.push(event) })
    expect(actions.at(-1)).toMatchObject({ kind: 'thinking', x: 220, y: 30 })
    await executeDesktopBrowserRequest({ op: 'phase', phase: 'paused' }, guests, () => true, (event) => { actions.push(event) })
    expect(actions.at(-1)).toMatchObject({ kind: 'paused' })
    await executeDesktopBrowserRequest({ op: 'phase', phase: 'idle' }, guests, () => true, (event) => { actions.push(event) })
    expect(actions.at(-1)).toMatchObject({ kind: 'idle' })
  })

  it('redacts sensitive URLs and console secrets, pauses on human takeover, focuses selected tabs, and reports popup notices', async () => {
    expect(redactSensitiveUrl('https://example.com/cb?code=abc123&token=secret&page=2')).toBe(
      'https://example.com/cb?code=%5BREDACTED%5D&token=%5BREDACTED%5D&page=2',
    )
    expect(redactSensitiveText('Authorization: Bearer eyJhbGciOiJIUzI1NiJ9 and sk-1234567890abcdef')).toBe(
      'Authorization: Bearer [REDACTED] and [REDACTED]',
    )

    const actions: DesktopBrowserAgentActionEvent[] = []
    const focused: string[] = []
    const keyEvents: Array<Record<string, unknown>> = []
    const guest = createFakeGuest({
      url: 'https://example.com/app?access_token=topsecret',
      sendCommand: async (method, params) => {
        if (method === 'Input.dispatchKeyEvent' && params !== undefined) keyEvents.push(params)
        if (method === 'Runtime.evaluate') {
          return {
            result: {
              value: {
                found: true,
                x: 80,
                y: 60,
                rect: { x: 40, y: 40, width: 80, height: 40 },
                viewport: { width: 800, height: 600 },
                tag: 'a',
                label: 'Docs',
              },
            },
          }
        }
        return {}
      },
    })
    const guests = createFakeGuests(guest)
    vi.mocked(guests.consumeNotices).mockReturnValueOnce([
      { kind: 'new-tab', timestamp: Date.now(), url: 'https://docs.example.com/?token=xyz' },
    ])
    const gate = createDesktopBrowserTakeoverGate(guests, (event) => { actions.push(event) })
    const hooks = {
      onAgentAction: (event: DesktopBrowserAgentActionEvent) => { actions.push(event) },
      onAgentFocus: (req: { lease: string }) => { focused.push(req.lease) },
      takeoverGate: gate,
    }

    // Engage takeover: queued click must pause until user hands back control.
    expect(gate.setTakeover('lease-1' as DesktopBrowserLeaseId, true)).toBe(true)
    expect(actions.at(-1)?.kind).toBe('takeover')
    let clickDone = false
    const pendingClick = executeDesktopBrowserRequest({ op: 'click', ref: '@e1' }, guests, () => true, hooks)
      .then((res) => { clickDone = true; return res })
    await new Promise(resolve => setTimeout(resolve, 30))
    expect(clickDone).toBe(false)

    // Hand back control: queued click resumes, focuses tab, redacts URL, and reports the new-tab notice.
    expect(gate.setTakeover('lease-1' as DesktopBrowserLeaseId, false)).toBe(true)
    const clickRes = await pendingClick as { url: string; notices?: string[] }
    expect(clickDone).toBe(true)
    expect(focused).toContain('lease-1')
    expect(clickRes.url).toContain('%5BREDACTED%5D')
    expect(clickRes.notices?.[0]).toContain('Opened a new Sidebar Browser tab')
    expect(clickRes.notices?.[0]).toContain('%5BREDACTED%5D')

    // Fill uses select-all chord before Backspace for rich-text editors.
    await executeDesktopBrowserRequest({ op: 'fill', ref: '@e1', value: 'hello' }, guests, () => true, hooks)
    expect(keyEvents.some(ev => ev.type === 'rawKeyDown' && ev.key === 'a' && Number(ev.modifiers) > 0)).toBe(true)
    expect(keyEvents.some(ev => ev.type === 'rawKeyDown' && ev.key === 'Backspace')).toBe(true)

    // First right-click focuses guest and dispatches exact right-button bitmask (buttons: 2 -> 0).
    const rightMouseEvents: Array<Record<string, unknown>> = []
    const rightGuest = createFakeGuest({
      sendCommand: async (method, params) => {
        if (method === 'Input.dispatchMouseEvent' && params !== undefined) rightMouseEvents.push(params)
        if (method === 'Runtime.evaluate') {
          return { result: { value: { found: true, x: 50, y: 50, viewport: { width: 800, height: 600 }, tag: 'button', label: 'Menu' } } }
        }
        return {}
      },
    })
    const rightGuests = createFakeGuests(rightGuest)
    await executeDesktopBrowserRequest({ op: 'click', ref: '@e1', button: 'right' }, rightGuests, () => true)
    expect(rightGuest.focus).toHaveBeenCalled()
    expect(rightMouseEvents.some(ev => ev.type === 'mousePressed' && ev.button === 'right' && ev.buttons === 2)).toBe(true)
    expect(rightMouseEvents.some(ev => ev.type === 'mouseReleased' && ev.button === 'right' && ev.buttons === 0)).toBe(true)
  })

  it('expands device metrics with explicit clip on fullPage screenshot, restores scroll/metrics, and enables replMode on eval', async () => {
    const calls: Array<{ method: string; params?: Record<string, unknown> }> = []
    const guest = createFakeGuest({
      sendCommand: async (method, params) => {
        calls.push({ method, ...params === undefined ? {} : { params } })
        if (method === 'Page.getLayoutMetrics') {
          return { cssContentSize: { width: 900, height: 1858 } }
        }
        if (method === 'Runtime.evaluate') {
          const expr = String(params?.expression ?? '')
          if (expr.includes('scrollHeight')) {
            return { result: { value: { x: 0, y: 1012, vw: 900, vh: 700, w: 900, h: 1858 } } }
          }
          return { result: { value: 42 } }
        }
        if (method === 'Page.captureScreenshot') {
          return { data: Buffer.from('fullpage-jpeg').toString('base64') }
        }
        return {}
      },
    })
    const guests = createFakeGuests(guest)

    const shot = await executeDesktopBrowserRequest({ op: 'screenshot', fullPage: true }, guests, () => true) as { mediaType: string }
    expect(shot.mediaType).toBe('image/jpeg')
    const overrideCall = calls.find(c => c.method === 'Emulation.setDeviceMetricsOverride')
    expect(overrideCall?.params).toMatchObject({ width: 900, height: 1858, deviceScaleFactor: 1, mobile: false })
    const captureCall = calls.find(c => c.method === 'Page.captureScreenshot')
    expect(captureCall?.params).toMatchObject({
      fromSurface: true,
      captureBeyondViewport: true,
      clip: { x: 0, y: 0, width: 900, height: 1858, scale: 1 },
    })
    expect(calls.some(c => c.method === 'Emulation.clearDeviceMetricsOverride')).toBe(true)
    expect(calls.some(c => c.method === 'Runtime.evaluate' && String(c.params?.expression ?? '').includes('top: 1012'))).toBe(true)

    const evaluated = await executeDesktopBrowserRequest({ op: 'eval', expression: 'await Promise.resolve(42)' }, guests, () => true) as { result: string }
    expect(evaluated.result).toBe('42')
    const evalCall = calls.findLast(c => c.method === 'Runtime.evaluate')
    expect(evalCall?.params?.replMode).toBe(true)
  })
})

describe('createDesktopBrowserChannel', () => {
  it.each(['select', 'close'] as const)('does not %s a tab outside the requesting session', async (action) => {
    const guests = createFakeGuests(createFakeGuest())
    vi.mocked(guests.listGuests).mockReturnValue([])
    await expect(executeDesktopBrowserRequest({
      op: 'tabs', action, lease: 'lease-1', sessionId: 'other',
    }, guests, () => true)).rejects.toThrow(/not found in this session/)
    expect(guests.listGuests).toHaveBeenCalledWith('other')
    expect(guests.selectGuest).not.toHaveBeenCalled()
    expect(guests.closeGuest).not.toHaveBeenCalled()
  })

  it('does not replay an abandoned request when the user hands back control', async () => {
    const guest = createFakeGuest()
    const guests = createFakeGuests(guest)
    const takeoverGate = createDesktopBrowserTakeoverGate(guests)
    const lease = 'lease-1' as DesktopBrowserLeaseId
    takeoverGate.setTakeover(lease, true)
    const send = vi.fn(() => true)
    const onMessage = createDesktopBrowserChannel(guests, () => true, { takeoverGate }).attach(
      { connected: true, send, kill: vi.fn() }, { stopping: () => false, fail: vi.fn() },
    )
    onMessage({ type: 'desktop-browser', requestId: 1, request: { op: 'navigate', action: 'reload' } })
    onMessage({ type: 'desktop-browser', requestId: 1, request: { op: 'cancel' } })
    expect(takeoverGate.setTakeover(lease, false)).toBe(true)
    await vi.waitFor(() => expect(send).toHaveBeenCalledWith(
      expect.objectContaining({ requestId: 1, error: expect.stringMatching(/cancelled/) }), expect.any(Function),
    ))
    expect(guest.reload).not.toHaveBeenCalled()
  })

  it('discards a queued action when a turn ends during manual takeover', async () => {
    const guest = createFakeGuest()
    const guests = createFakeGuests(guest)
    const takeoverGate = createDesktopBrowserTakeoverGate(guests)
    takeoverGate.setTakeover('lease-1' as DesktopBrowserLeaseId, true)
    const pending = executeDesktopBrowserRequest({ op: 'navigate', action: 'reload' }, guests, () => true, { takeoverGate })
    const cancelled = expect(pending).rejects.toThrow(/cancelled/)
    await executeDesktopBrowserRequest({ op: 'phase', phase: 'idle', sessionId: 'sess-1' }, guests, () => true, { takeoverGate })
    await cancelled
    expect(guest.reload).not.toHaveBeenCalled()
  })

  it('claims desktop-browser messages, ignores others, and returns correlated replies', async () => {
    const guests = createFakeGuests(createFakeGuest())
    const channel = createDesktopBrowserChannel(guests, () => true)
    const sent: unknown[] = []
    const child: DesktopHostChild = {
      pid: 1234,
      connected: true,
      send: vi.fn((message: unknown, cb?: (err: Error | null) => void) => {
        sent.push(message)
        cb?.(null)
      }),
      kill: vi.fn(),
    } as never
    const host = { stopping: () => false, fail: vi.fn() }
    const onMessage = channel.attach(child, host)

    expect(onMessage({ type: 'shared-texture', requestId: 1, request: { op: 'capabilities' } })).toBe(false)
    expect(onMessage({ type: 'desktop-browser', requestId: 7, request: { op: 'status' } })).toBe(true)

    await vi.waitFor(() => { expect(sent).toHaveLength(1) })
    expect(sent[0]).toMatchObject({
      type: 'desktop-browser',
      requestId: 7,
      value: { open: true },
    })
  })

  it('terminates child when envelope is malformed', () => {
    const channel = createDesktopBrowserChannel(createFakeGuests(), () => true)
    const child: DesktopHostChild = { pid: 1, connected: true, send: vi.fn(), kill: vi.fn() } as never
    const host = { stopping: () => false, fail: vi.fn() }
    const onMessage = channel.attach(child, host)

    expect(onMessage({ type: 'desktop-browser', requestId: -1 })).toBe(true)
    expect(host.fail).toHaveBeenCalledOnce()
    expect(child.kill).toHaveBeenCalledWith('SIGTERM')
  })
})
