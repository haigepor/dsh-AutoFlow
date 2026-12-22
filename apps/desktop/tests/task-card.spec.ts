import { expect, it, vi } from 'vitest'
import { TaskCards } from '../src/task-card.ts'

const windows = await vi.hoisted(async () => {
  const { EventEmitter } = await import('node:events')
  class Card extends EventEmitter {
    readonly webContents = Object.assign(new EventEmitter(), { setWindowOpenHandler: vi.fn() })
    readonly showInactive = vi.fn()
    readonly loadFile = vi.fn(async (_path: string, _options: object) => {})
    readonly isVisible = () => true
    readonly isDestroyed = () => this.destroy.mock.calls.length > 0
    readonly destroy = vi.fn(() => { this.emit('closed') })
    constructor(readonly options: object) { super(); cards.push(this) }
  }
  const cards: Card[] = []
  return { Card, cards }
})

vi.mock('electron', () => ({
  app: { getAppPath: () => 'desktop' },
  BrowserWindow: windows.Card,
  nativeImage: { createFromPath: () => ({ resize: () => ({ toDataURL: () => 'data:image/png;base64,AA==' }) }) },
  screen: {
    getCursorScreenPoint: () => ({ x: -20, y: 100 }),
    getDisplayNearestPoint: () => ({ workArea: { x: -1280, y: 0, width: 1280, height: 720 } }),
  },
}))

it('queues only unread cards on the active display and opens the clicked result in an isolated local renderer', async () => {
  const open = vi.fn()
  const owner = new TaskCards(open, { name: 'DeepSeek Harness', iconPath: 'icon.png' })
  const first = {
    id: 'one', title: '<img>', body: 'A & B', action: 'Open session', close: 'Close', test: false,
    theme: { '--dsw-alias-label-primary': 'navy', product: 'untrusted' },
  }
  try {
    expect(await owner.show(first)).toBe(true)
    const card = windows.cards[0]!
    expect(card.options).toMatchObject({ x: -390, y: 598, focusable: false, skipTaskbar: true, alwaysOnTop: true })
    expect(card.showInactive).toHaveBeenCalledOnce()
    expect(card.options).toMatchObject({ webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } })
    expect(card.loadFile.mock.calls[0]?.[0]).toMatch(/task-card\.html$/)
    expect(card.loadFile.mock.calls[0]?.[1]).toMatchObject({
      query: {
        product: 'DeepSeek Harness', action: 'Open session', source: '<img>', message: 'A & B',
        '--dsw-alias-label-primary': 'navy',
      },
    })
    await owner.show({ ...first, id: 'two' })
    await owner.show({ ...first, id: 'three' })
    owner.retain(['one', 'three'])
    expect(windows.cards).toHaveLength(1)
    const event = { preventDefault: vi.fn() }
    card.webContents.emit('will-navigate', event, 'https://task.invalid/close')
    expect(open).not.toHaveBeenCalled()
    expect(windows.cards).toHaveLength(2)
    windows.cards[1]!.webContents.emit('will-navigate', event, 'https://task.invalid/open')
    expect(event.preventDefault).toHaveBeenCalledTimes(2)
    expect(open).toHaveBeenCalledWith('three')
  } finally { owner.clear() }
})
