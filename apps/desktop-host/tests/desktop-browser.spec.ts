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
      'browser_fill',
      'browser_press',
      'browser_scroll',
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

  it('rejects in-flight requests on disconnect', async () => {
    const mock = createMockTransport(() => new Promise(() => {}))
    const client = new DesktopBrowserClient(mock.transport)
    const pending = client.request({ op: 'status' }, 10_000)
    mock.disconnect()
    await expect(pending).rejects.toThrow(/disconnected/i)
  })
})
