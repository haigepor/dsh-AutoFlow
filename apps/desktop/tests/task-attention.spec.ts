import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import type { BrowserWindow, WebContents } from 'electron'
import { expect, it, vi } from 'vitest'
import { TaskAttentionController } from '../src/task-attention.ts'
import { DESKTOP_IPC } from '../src/ipc.ts'

const showCard = vi.hoisted(() => vi.fn(async () => true))
vi.mock('../src/task-card.ts', () => ({ TaskCards: class { show = showCard; retain = vi.fn() } }))

const native = vi.hoisted(() => ({
  show: vi.fn(), activate: vi.fn(), setId: vi.fn(), addRep: vi.fn<(rep: { scaleFactor: number }) => void>(),
}))
vi.mock('electron', () => ({
  app: { setAppUserModelId: native.setId },
  nativeImage: {
    createEmpty: () => ({ addRepresentation: native.addRep }),
  },
  Notification: class extends EventEmitter {
    static handleActivation = native.activate
    static isSupported() { return true }
    constructor(readonly options: object) { super() }
    show() { native.show(this.options) }
  },
}))

it.runIf(process.platform === 'win32')('updates overlays without a banner and restores a pending notification click once', async () => {
  const overlay = vi.fn(), send = vi.fn(), focus = vi.fn(), play = vi.fn()
  const window = Object.assign({} as BrowserWindow, {
    isDestroyed: () => false, isFocused: (): boolean => false, isVisible: () => true, isMinimized: () => false, setOverlayIcon: overlay,
    webContents: Object.assign({} as WebContents, { send }),
  })
  const controller = new TaskAttentionController(focus, { name: 'App', iconPath: 'icon.png' }, { play })
  controller.initialize({ dshDesktopAppId: 'test.app' })
  expect(native.setId).toHaveBeenCalledWith('test.app')
  const activate = native.activate.mock.calls[0]![0] as (args: { arguments: string }) => void
  const id = randomUUID()
  activate({ arguments: 'dsh-task:' + id })
  expect(send).not.toHaveBeenCalled()
  const state = { cardIds: [id], count: 12, badge: 'number', description: '12 unread', center: 'Tasks' }
  const icons = Array<string>(4).fill('data:image/png;base64,iVBORw0KGgo=')
  await controller.present(window, undefined, state, icons)
  expect(native.show).not.toHaveBeenCalled()
  expect(play).not.toHaveBeenCalled()
  expect(overlay).toHaveBeenCalledOnce()
  expect(overlay.mock.calls.at(-1)?.[0]).toHaveProperty('addRepresentation')
  expect(overlay.mock.calls.at(-1)?.[1]).toBe('12 unread')
  expect(native.addRep.mock.calls.map(([rep]) => rep.scaleFactor)).toEqual([1, 1.5, 2, 3])
  expect(send).toHaveBeenCalledWith(DESKTOP_IPC.taskOpen, id)
  await controller.present(window, undefined, { ...state, count: 0 })
  expect(overlay).toHaveBeenLastCalledWith(null, '')
  const banner = { id, title: 'Example', body: 'A & B', action: 'View', close: 'Close', test: false }
  await controller.present(window, undefined, { ...state, sound: 'glass', banner }, icons)
  expect(play).toHaveBeenCalledWith('glass', false)
  expect(native.show).not.toHaveBeenCalled()
  expect(showCard).toHaveBeenCalledWith(banner)
  window.isFocused = () => true
  await controller.present(window, undefined, { ...state, banner }, icons)
  expect(showCard).toHaveBeenCalledOnce()
  await controller.present(window, undefined, { ...state, banner: { ...banner, test: true } }, icons)
  expect(showCard).toHaveBeenCalledTimes(2)
  expect(send).toHaveBeenCalledTimes(1)
  expect(() => controller.present(window, undefined, { ...state, count: -1 })).toThrow()
  expect(() => controller.present(window, undefined, { ...state, sound: '../evil' })).toThrow()
})
