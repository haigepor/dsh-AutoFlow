/** A single non-activating Windows card with no preload or access to the application session. */
import { join } from 'node:path'
import { app, BrowserWindow, nativeImage, screen } from 'electron'
import { taskCardOpen, taskCardTokens } from './task-card-theme.ts'
import type { TaskAttention } from '@deepseek-ai/dsh-client-ui-settings-general/types'

/** Local product identity; renderer-provided URLs are never used for card artwork. */
export interface TaskCardBrand {
  readonly name: string
  readonly iconPath: string
}

type Banner = NonNullable<TaskAttention['banner']>
function cardTheme(banner: Banner): Record<string, string> {
  const theme: Record<string, string> = {}
  if (!('theme' in banner) || !banner.theme || typeof banner.theme !== 'object') return theme
  for (const key of taskCardTokens) {
    const value: unknown = Reflect.get(banner.theme, key)
    if (typeof value === 'string' && value && value.length <= 2048) theme[key] = value
  }
  return theme
}

/** Keep each request clickable until dismissal, reading, replacement or window teardown. */
export class TaskCards {
  private current?: { window: BrowserWindow; banner: Banner } | undefined
  private queue: Banner[] = []

  private icon?: string

  /**
   * @param open - restore the main window and route its notice id.
   * @param brand - product name and trusted application icon path.
   */
  constructor(private readonly open: (id: string) => void, private readonly brand: TaskCardBrand) {}

  /** @param ids - still-unread targets, or none on a renderer reset. */
  retain(ids: readonly string[]): void {
    this.queue = this.queue.filter(item => ids.includes(item.id))
    if (this.current && !this.current.banner.test && !ids.includes(this.current.banner.id)) this.current.window.destroy()
  }

  /** Release all pending UI for the product window. */
  clear(): void {
    this.queue = []
    this.current?.window.destroy()
  }

  /** @param banner - localized content and click destination. @returns whether the card was shown or queued. */
  async show(banner: Banner): Promise<boolean> {
    if (banner.test) this.clear()
    if (this.current) {
      this.queue.push(banner)
      return true
    }
    const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea
    const width = Math.min(382, area.width - 16)
    const height = 114
    const window = new BrowserWindow({
      x: area.x + area.width - width - 8, y: area.y + area.height - height - 8, width, height,
      show: false, frame: false, transparent: true, resizable: false, focusable: false,
      alwaysOnTop: true, skipTaskbar: true, hasShadow: false,
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, partition: 'task-card' },
    })
    this.current = { window, banner }
    let timer: ReturnType<typeof setTimeout> | undefined
    window.once('closed', () => {
      clearTimeout(timer)
      this.current = undefined
      const next = this.queue.shift()
      if (next) void this.show(next).catch((error: unknown) => { console.warn('Task card unavailable', error) })
    })
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    window.webContents.on('will-navigate', (event, url) => {
      event.preventDefault()
      if (url === taskCardOpen) this.open(banner.id)
      if (!window.isDestroyed()) window.destroy()
    })
    try {
      this.icon ??= nativeImage.createFromPath(this.brand.iconPath).resize({ width: 48 }).toDataURL()
      await window.loadFile(join(app.getAppPath(), 'renderer', 'task-card.html'), {
        query: {
          product: this.brand.name, icon: this.icon, source: banner.title, message: banner.body,
          action: banner.action, close: banner.close, ...cardTheme(banner),
        },
      })
      if (window.isDestroyed()) return true
      window.showInactive()
      timer = setTimeout(() => { window.destroy() }, 10_000)
      return window.isVisible()
    } catch (error) {
      if (window.isDestroyed()) return true
      window.destroy()
      console.warn('Task card failed', error)
      return false
    }
  }
}
