/** Single native notification sender for the product window. */
import { app, nativeImage, Notification, type BrowserWindow, type NativeImage } from 'electron'
import type { TaskAttention } from '@deepseek-ai/dsh-client-ui-settings-general/types'
import { badgeLabel, badgeScales } from './task-badge.ts'
import { TaskCards, type TaskCardBrand } from './task-card.ts'
import { isTaskSoundPreset, TaskSoundPlayer } from './task-sound.ts'
import { DESKTOP_IPC } from './ipc.ts'
import type { DesktopTray } from './tray.ts'

const target = /^(?:center|[a-f0-9-]{36})$/
function text(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 240 && !/[\u0000-\u001f]/.test(value)
}

function valid(value: unknown): value is TaskAttention {
  if (!value || typeof value !== 'object' || !('count' in value) || typeof value.count !== 'number'
    || !Number.isSafeInteger(value.count) || value.count < 0 || !('badge' in value)
    || (value.badge !== 'number' && value.badge !== 'off' && value.badge !== 'dot')
    || !('description' in value) || !text(value.description) || !('center' in value) || !text(value.center)) return false
  if (!('cardIds' in value) || !Array.isArray(value.cardIds) || value.cardIds.length > 200
    || !value.cardIds.every((id: unknown) => text(id) && target.test(id))) return false
  if ('sound' in value && value.sound !== undefined && !isTaskSoundPreset(value.sound)) return false
  if (!('banner' in value)) return true
  const b = value.banner
  return !!b && typeof b === 'object' && 'title' in b && text(b.title) && 'body' in b && text(b.body)
    && 'id' in b && text(b.id) && target.test(b.id) && 'test' in b && typeof b.test === 'boolean'
    && 'close' in b && text(b.close) && 'action' in b && text(b.action)
}

function overlayImage(icons: unknown): NativeImage {
  if (!Array.isArray(icons) || icons.length !== badgeScales.length) throw new Error('Missing task badge scales')
  const image = nativeImage.createEmpty()
  for (const [i, scaleFactor] of badgeScales.entries()) {
    const dataURL: unknown = icons[i]
    if (typeof dataURL !== 'string' || dataURL.length > 16_384 || !dataURL.startsWith('data:image/png;base64,')) {
      throw new Error('Invalid task badge PNG')
    }
    image.addRepresentation({ scaleFactor, dataURL })
  }
  return image
}

/** Handle Windows cold activations only after the client has subscribed and restored its records. */
export class TaskAttentionController {
  private pending: string | undefined
  private ready: BrowserWindow | undefined
  private readonly cards: TaskCards
  private image?: NativeImage | undefined
  private readonly notifications = new Set<Notification>()
  private last: TaskAttention | undefined

  /**
   * @param focus - restore the primary window using the normal startup and update checks.
   * @param brand - product identity shared with the About panel.
   * @param soundPlayer - main-process synthesized audio player for background chimes.
   */
  constructor(
    private readonly focus: () => void,
    brand: TaskCardBrand,
    private readonly soundPlayer: Pick<TaskSoundPlayer, 'play'> = new TaskSoundPlayer(),
  ) {
    this.cards = new TaskCards((id) => { this.open(id) }, brand)
  }

  /** @param manifest - desktop package metadata from the signed application. */
  initialize(manifest: unknown): void {
    if (process.platform !== 'win32') return
    if (manifest && typeof manifest === 'object' && 'dshDesktopAppId' in manifest && typeof manifest.dshDesktopAppId === 'string') {
      app.setAppUserModelId(manifest.dshDesktopAppId)
    }
    Notification.handleActivation((details) => {
      if (!details.arguments.startsWith('dsh-task:')) return
      const id = details.arguments.slice('dsh-task:'.length)
      if (target.test(id)) this.open(id)
    })
  }

  /** @param id - opaque notification identity or center. */
  open(id: string): void {
    this.pending = id
    this.focus()
    this.flush()
  }

  private flush(): void {
    if (!this.pending || !this.ready || this.ready.isDestroyed()) return
    this.ready.webContents.send(DESKTOP_IPC.taskOpen, this.pending)
    this.pending = undefined
  }

  /** @param window - the application window for this renderer lifetime. */
  attach(window: BrowserWindow): void {
    if (process.platform === 'win32' && !window.isDestroyed()) window.setOverlayIcon(null, '')
    window.on('focus', () => { this.cards.clear() })
    window.once('closed', () => { this.cards.clear() })
    window.webContents.on('did-start-loading', () => {
      this.cards.clear()
      this.image = undefined
      this.ready = undefined
      this.last = undefined
      if (process.platform === 'win32' && !window.isDestroyed()) window.setOverlayIcon(null, '')
    })
    window.on('show', () => { if (this.last) this.overlay(window, this.last) })
  }

  private overlay(window: BrowserWindow, state: TaskAttention): void {
    if (process.platform !== 'win32') return
    window.setOverlayIcon(this.image ?? null, this.image ? state.description : '')
  }

  /**
   * @param window - authorized primary window.
   * @param tray - Windows tray when available.
   * @param state - untrusted IPC input.
   * @param icons - preload-rendered PNGs for an enabled Windows overlay.
   * @returns false if banner delivery is unavailable.
   */
  present(window: BrowserWindow, tray: DesktopTray | undefined, state: unknown, icons?: unknown): boolean | Promise<boolean> {
    if (!valid(state)) throw new Error('Invalid task attention state')
    this.ready = window
    if (process.platform === 'win32') {
      this.cards.retain(state.cardIds)
      const label = badgeLabel(state)
      if (label === undefined) this.image = undefined
      else if (!this.image || !this.last || label !== badgeLabel(this.last)) this.image = overlayImage(icons)
    }
    this.last = state
    this.flush()
    this.overlay(window, state)
    tray?.setAttention(state.count && state.badge !== 'off' ? state.description : '', state.center)
    const banner = state.banner
    const isWindowFocused = window.isFocused() && window.isVisible() && !window.isMinimized()
    if (state.sound && (banner?.test || !isWindowFocused)) {
      this.soundPlayer.play(state.sound, banner?.test === true)
    }
    if (!banner || (!banner.test && isWindowFocused)) return true
    if (process.platform === 'win32') return this.cards.show(banner)
    if (!Notification.isSupported()) return false
    const { id, title, body } = banner
    const notification = new Notification({ title, body, silent: true })
    this.notifications.add(notification)
    const release = (): void => { this.notifications.delete(notification) }
    notification.once('close', release)
    notification.once('failed', (_event, error) => { release(); console.warn('Task notification failed', error) })
    notification.once('click', () => { release(); this.open(id) })
    notification.show()
    return true
  }
}
