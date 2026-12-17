import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import type { BrowserWindow, WebContents } from 'electron'
import { expect, it, vi } from 'vitest'
import { TaskAttentionController } from '../src/task-attention.ts'
import { DESKTOP_IPC } from '../src/ipc.ts'

const native = vi.hoisted(() => ({ show: vi.fn(), activate: vi.fn(), setId: vi.fn() }))
vi.mock('electron', () => ({
  app: { setAppUserModelId: native.setId },
  nativeImage: { createFromBitmap: (bitmap: Buffer) => bitmap },
  Notification: class extends EventEmitter {
    static handleActivation = native.activate
    static isSupported() { return true }
    constructor(readonly options: object) { super() }
    show() { native.show(this.options) }
  },
}))

it.runIf(process.platform === 'win32')('updates overlays without a banner and restores a pending notification click once', () => {
  const overlay = vi.fn(), send = vi.fn(), focus = vi.fn(), play = vi.fn()
  const window = Object.assign({} as BrowserWindow, {
    isDestroyed: () => false, isFocused: () => false, isVisible: () => true, isMinimized: () => false, setOverlayIcon: overlay,
    webContents: Object.assign({} as WebContents, { send }),
  })
  const controller = new TaskAttentionController(focus, { play })
  controller.initialize({ dshDesktopAppId: 'test.app' })
  expect(native.setId).toHaveBeenCalledWith('test.app')
  const activate = native.activate.mock.calls[0]![0] as (args: { arguments: string }) => void
  const id = randomUUID()
  activate({ arguments: 'dsh-task:' + id })
  expect(send).not.toHaveBeenCalled()
  const state = { count: 12, badge: 'number', description: '12 unread', center: 'Tasks' }
  controller.present(window, undefined, state)
  expect(native.show).not.toHaveBeenCalled()
  expect(play).not.toHaveBeenCalled()
  expect(overlay).toHaveBeenLastCalledWith(expect.any(Buffer), '12 unread')
  expect(send).toHaveBeenCalledWith(DESKTOP_IPC.taskOpen, id)
  controller.present(window, undefined, { ...state, count: 0 })
  expect(overlay).toHaveBeenLastCalledWith(null, '')
  controller.present(window, undefined, { ...state, sound: 'glass', banner: { id, title: 'Example', body: 'A & B', test: false } })
  expect(play).toHaveBeenCalledWith('glass', false)
  expect(native.show).toHaveBeenCalledWith(expect.objectContaining({
    silent: true,
    toastXml: expect.stringMatching(/A &amp; B.*<audio silent="true"\/>/),
  }))
  expect(send).toHaveBeenCalledTimes(1)
  expect(() => controller.present(window, undefined, { ...state, count: -1 })).toThrow()
  expect(() => controller.present(window, undefined, { ...state, sound: '../evil' })).toThrow()
})
