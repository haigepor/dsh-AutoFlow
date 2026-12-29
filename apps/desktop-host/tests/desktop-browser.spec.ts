import { describe, expect, it, vi } from 'vitest'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import type { ToolRunContext } from '@deepseek-ai/dsh-tools'
import {
  DesktopBrowserClient,
  createDesktopBrowserTools,
  type DesktopBrowserTransport,
} from '../src/desktop-browser.ts'
import type { DesktopBrowserHostMessage } from '../src/types.ts'

function createMockTransport(handler: (message: DesktopBrowserHostMessage) => unknown | Promise<unknown>) {
  let onMessage: ((message: unknown) => void) | undefined
  let onDisconnect: (() => void) | undefined
  const sent: DesktopBrowserHostMessage[] = []
  const transport: DesktopBrowserTransport = {
    connected: true,
    send(message, callback) {
      sent.push(message)
      callback(null)
      void Promise.resolve(handler(message)).then(
        (value) => { onMessage?.({ type: 'desktop-browser', requestId: message.requestId, value }) },
        (error: unknown) => {
          onMessage?.({
            type: 'desktop-browser',
            requestId: message.requestId,
            error: error instanceof Error ? error.message : String(error),
          })
        },
      )
    },
    onMessage(listener) {
      onMessage = listener
      return () => { if (onMessage === listener) onMessage = undefined }
    },
    onDisconnect(listener) {
      onDisconnect = listener
      return () => { if (onDisconnect === listener) onDisconnect = undefined }
    },
  }
  return {
    transport,
    sent,
    disconnect: () => { onDisconnect?.() },
  }
}

function fakeExec(sessionId?: string): ToolRunContext {
  return {
    signal: new AbortController().signal,
    agent: sessionId === undefined ? undefined : { session: { id: sessionId } },
  } as never
}

describe('DesktopBrowserClient and tools', () => {
  it('correlates IPC requests with sessionId and renders snapshot + screenshot outputs', async () => {
    const mock = createMockTransport((message) => {
      switch (message.request.op) {
        case 'open':
          return { url: message.request.url, title: 'Demo Page', loading: false }
        case 'snapshot':
          return {
            url: 'https://example.com',
            title: 'Demo Page',
            refCount: 2,
            truncated: false,
            snapshot: 'URL: https://example.com\n@e1 link "Docs"\n@e2 button "Sign in"',
          }
        case 'screenshot':
          return {
            url: 'https://example.com',
            title: 'Demo Page',
            mediaType: 'image/jpeg',
            data: Buffer.from([0xff, 0xd8, 0xff, 0xd9]).toString('base64'),
          }
        default:
          return {}
      }
    })

    const saveImage = vi.fn(async (): Promise<ImageAttachmentRef> => ({
      attachmentId: 'att-1' as ImageAttachmentRef['attachmentId'],
      mediaType: 'image/jpeg',
      bytes: 4,
      width: 100,
      height: 80,
      name: 'sidebar-browser.jpg',
    }))

    const client = new DesktopBrowserClient(mock.transport)
    const tools = createDesktopBrowserTools(client, saveImage)
    expect(tools.map(t => t.name)).toEqual([
      'browser_open',
      'browser_snapshot',
      'browser_click',
      'browser_hover',
      'browser_fill',
      'browser_select',
      'browser_drag',
      'browser_press',
      'browser_scroll',
      'browser_wait',
      'browser_tabs',
      'browser_console',
      'browser_navigate',
      'browser_eval',
      'browser_screenshot',
    ])

    const openTool = tools.find(t => t.name === 'browser_open')!
    const openVal = await openTool.execute({ url: 'https://example.com' }, fakeExec('sess-42'))
    expect(mock.sent[0]?.request).toEqual({ op: 'open', sessionId: 'sess-42', url: 'https://example.com' })
    expect(openTool.output.render({ url: 'https://example.com' }, openVal as never)[0]).toMatchObject({
      type: 'text',
      text: expect.stringContaining('Demo Page'),
    })

    const snapTool = tools.find(t => t.name === 'browser_snapshot')!
    const snapVal = await snapTool.execute({}, fakeExec('sess-42'))
    expect(snapTool.output.render({}, snapVal as never)).toEqual([
      { type: 'text', text: 'URL: https://example.com\n@e1 link "Docs"\n@e2 button "Sign in"' },
    ])

    const shotTool = tools.find(t => t.name === 'browser_screenshot')!
    const shotVal = await shotTool.execute({}, fakeExec('sess-42'))
    expect(saveImage).toHaveBeenCalledOnce()
    const blocks = shotTool.output.render({}, shotVal as never)
    expect(blocks).toHaveLength(2)
    expect(blocks[1]).toMatchObject({ type: 'image', attachment: { attachmentId: 'att-1' } })

    client.dispose()
  })

  it('withdraws a queued request when the tool is aborted or times out', async () => {
    const mock = createMockTransport(() => new Promise(() => {}))
    const client = new DesktopBrowserClient(mock.transport)
    const abort = new AbortController()
    try {
      const pending = client.request({ op: 'navigate', action: 'reload' }, 10_000, abort.signal)
      abort.abort()
      await expect(pending).rejects.toThrow(/aborted/)
      await expect(client.request({ op: 'navigate', action: 'reload' }, 1)).rejects.toThrow(/timed out/)
      expect(mock.sent.map(message => [message.requestId, message.request.op])).toEqual([
        [1, 'navigate'], [1, 'cancel'], [2, 'navigate'], [2, 'cancel'],
      ])
    } finally {
      client.dispose()
    }
  })

  it('rejects in-flight requests on disconnect', async () => {
    const mock = createMockTransport(() => new Promise(() => {}))
    const client = new DesktopBrowserClient(mock.transport)
    const pending = client.request({ op: 'status' }, 10_000)
    mock.disconnect()
    await expect(pending).rejects.toThrow(/disconnected/i)
  })

  it('routes Stage 2 tools (hover, select, drag, wait, tabs, console, coordinate click, SoM screenshot)', async () => {
    const mock = createMockTransport((message) => {
      switch (message.request.op) {
        case 'click':
          return { clicked: '(120, 80)', tag: 'point', label: '120, 80', url: 'https://example.com', title: 'Demo' }
        case 'hover':
          return { hovered: '@e2', tag: 'button', label: 'Menu', url: 'https://example.com' }
        case 'select':
          return { selected: '@e5', value: 'zh', label: '中文', url: 'https://example.com' }
        case 'drag':
          return { from: { x: 10, y: 20 }, to: { x: 200, y: 20 }, url: 'https://example.com' }
        case 'wait':
          return { satisfied: true, elapsedMs: 140, url: 'https://example.com' }
        case 'tabs':
          return {
            action: 'list',
            tabs: [{ lease: 'lease-1', active: true, title: 'Demo', url: 'https://example.com' }],
          }
        case 'console':
          return {
            count: 1,
            url: 'https://example.com',
            entries: [{ source: 'console', level: 'error', text: 'Boom!' }],
          }
        case 'screenshot':
          return {
            url: 'https://example.com',
            title: 'Demo',
            mediaType: 'image/jpeg',
            data: Buffer.from([0xff, 0xd8, 0xff, 0xd9]).toString('base64'),
          }
        default:
          return {}
      }
    })
    const client = new DesktopBrowserClient(mock.transport)
    const tools = createDesktopBrowserTools(client)
    const byName = new Map(tools.map(t => [t.name, t]))

    await byName.get('browser_click')!.execute({ x: 120, y: 80, button: 'right' }, fakeExec('s1'))
    await byName.get('browser_hover')!.execute({ ref: '@e2' }, fakeExec('s1'))
    await byName.get('browser_select')!.execute({ ref: '@e5', label: '中文' }, fakeExec('s1'))
    await byName.get('browser_drag')!.execute({ fromX: 10, fromY: 20, toX: 200, toY: 20 }, fakeExec('s1'))
    await byName.get('browser_wait')!.execute({ text: 'Loaded', timeoutMs: 2000 }, fakeExec('s1'))
    const tabsVal = await byName.get('browser_tabs')!.execute({ action: 'list' }, fakeExec('s1'))
    expect(byName.get('browser_tabs')!.output.render({ action: 'list' }, tabsVal as never)[0]).toMatchObject({
      type: 'text',
      text: expect.stringContaining('lease=lease-1'),
    })
    const consoleVal = await byName.get('browser_console')!.execute({ level: 'error' }, fakeExec('s1'))
    expect(byName.get('browser_console')!.output.render({ level: 'error' }, consoleVal as never)[0]).toMatchObject({
      type: 'text',
      text: expect.stringContaining('[console/error] Boom!'),
    })
    await byName.get('browser_screenshot')!.execute({ annotateRefs: true }, fakeExec('s1'))
    expect(mock.sent.at(-1)?.request).toEqual({ op: 'screenshot', sessionId: 's1', annotateRefs: true })

    client.dispose()
  })
})
