import { describe, expect, it, vi } from 'vitest'
import type { WebContents } from 'electron'
import type { DesktopBrowserLeaseId } from '@deepseek-ai/dsh-client-ui-sidebar-browser/types'
import {
  createDesktopBrowserChannel,
  executeDesktopBrowserRequest,
  parseDesktopBrowserHostRequest,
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
  const guest = {
    isDestroyed: () => false,
    isLoading: () => false,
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
      sendCommand: vi.fn(sendCommand),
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
    listGuests: vi.fn(() => active === undefined ? [] : [active]),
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
    expect(parseDesktopBrowserHostRequest({ op: 'fill', selector: '#q', value: 'hello', submit: true })).toEqual({
      op: 'fill', selector: '#q', value: 'hello', submit: true,
    })
  })

  it('rejects click/fill without ref or selector and unknown ops', () => {
    expect(() => parseDesktopBrowserHostRequest({ op: 'click' })).toThrow()
    expect(() => parseDesktopBrowserHostRequest({ op: 'fill', value: 'hi' })).toThrow()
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
})

describe('createDesktopBrowserChannel', () => {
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
