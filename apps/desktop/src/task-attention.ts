/** Single native notification sender for the product window. */
import { app, nativeImage, Notification, type BrowserWindow, type NativeImage } from 'electron'
import type { TaskAttention } from '@deepseek-ai/dsh-client-ui-settings-general/types'
import { encodeBadgePng } from './task-badge.ts'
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
  if ('sound' in value && value.sound !== undefined && !isTaskSoundPreset(value.sound)) return false
  if (!('banner' in value)) return true
  const b = value.banner
  return !!b && typeof b === 'object' && 'title' in b && text(b.title) && 'body' in b && text(b.body)
    && 'id' in b && text(b.id) && target.test(b.id) && 'test' in b && typeof b.test === 'boolean'
    && (!('silent' in b) || b.silent === undefined || typeof b.silent === 'boolean')
}

function escapeXml(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}

/** Handle Windows cold activations only after the client has subscribed and restored its records. */
export class TaskAttentionController {
  private pending: string | undefined
  private ready: BrowserWindow | undefined
  private readonly icons = new Map<string, NativeImage>()
  private readonly notifications = new Set<Notification>()
  private last: TaskAttention | undefined

  /**
   * @param focus - restore the primary window using the normal startup and update checks.
   * @param soundPlayer - main-process synthesized audio player for background chimes.
   */
  constructor(
    private readonly focus: () => void,
    private readonly soundPlayer: Pick<TaskSoundPlayer, 'play'> = new TaskSoundPlayer(),
  ) {}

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
    window.webContents.on('did-start-loading', () => {
      this.ready = undefined
      this.last = undefined
      if (process.platform === 'win32' && !window.isDestroyed()) window.setOverlayIcon(null, '')
    })
    window.on('show', () => { if (this.last) this.overlay(window, this.last) })
  }

  private overlay(window: BrowserWindow, state: TaskAttention): void {
    if (process.platform !== 'win32') return
    if (state.count === 0 || state.badge === 'off') {
      window.setOverlayIcon(null, '')
      return
    }
    const number = state.count > 99 ? '99+' : String(state.count)
    const label = state.badge === 'dot' ? '' : number
    let image = this.icons.get(label)
    if (!image) {
      image = nativeImage.createFromBuffer(encodeBadgePng(label, 16), { scaleFactor: 1 })
      image.addRepresentation({ scaleFactor: 1.5, buffer: encodeBadgePng(label, 24) })
      image.addRepresentation({ scaleFactor: 2, buffer: encodeBadgePng(label, 32) })
      image.addRepresentation({ scaleFactor: 3, buffer: encodeBadgePng(label, 48) })
      this.icons.set(label, image)
    }
    window.setOverlayIcon(image, state.description)
  }

  /**
   * @param window - authorized primary window.
   * @param tray - Windows tray when available.
   * @param state - untrusted IPC input.
   * @returns false if banner delivery is unavailable.
   */
  present(window: BrowserWindow, tray: DesktopTray | undefined, state: unknown): boolean {
    if (!valid(state)) throw new Error('Invalid task attention state')
    this.ready = window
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
    if (!Notification.isSupported()) return false
    const { id, title, body, silent } = banner
    const muteNativeAudio = silent === true || state.sound !== undefined
    const toastXml = '<toast launch="dsh-task:' + id + '"><visual><binding template="ToastGeneric"><text>'
      + escapeXml(title) + '</text><text>' + escapeXml(body) + '</text></binding></visual>'
      + (muteNativeAudio ? '<audio silent="true"/>' : '') + '</toast>'
    const notification = new Notification({
      title,
      body,
      ...(muteNativeAudio ? { silent: true } : {}),
      ...(process.platform === 'win32' ? { toastXml } : {}),
    })
    this.notifications.add(notification)
    const release = (): void => { this.notifications.delete(notification) }
    notification.once('close', release)
    notification.once('failed', (_event, error) => { release(); console.warn('Task notification failed', error) })
    if (process.platform !== 'win32') notification.once('click', () => { release(); this.open(id) })
    notification.show()
    return true
  }
}
