/** Windows system tray: the always-present way back to a hidden window and the explicit quit entry. */

import { Menu, nativeImage, Tray } from 'electron'
import { taskBadge } from './task-badge.ts'
import type { DesktopLocale } from './locale.ts'

/** Main-process actions the tray triggers; both run the same paths as the window and application menu. */
export interface DesktopTrayOptions {
  /** Multi-size ICO rendered by `scripts/render-tray-icon.ts`; Windows picks the bitmap for the display scale. */
  readonly iconPath: string
  readonly locale: () => DesktopLocale
  /** Show and focus the primary window. */
  readonly open: () => void
  /** Restore the application and open its task inbox. */
  readonly notifications?: () => void
  /** Request quit through the same confirmation as every other quit entry. */
  readonly quit: () => void
}

/** Tray icon present for the whole run, not only while the window is hidden. */
export class DesktopTray {
  private tray: Tray | undefined
  private description = ''
  private center = ''

  /** @param options - Icon path, locale reader, and the open and quit actions. */
  constructor(private readonly options: DesktopTrayOptions) {
    const tray = new Tray(nativeImage.createFromPath(options.iconPath))
    this.tray = tray
    tray.on('click', () => { options.open() })
    this.relabel()
  }

  /**
   * @param description - localized unread total, empty when badges are off or cleared.
   * @param center - notification center menu label.
   */
  setAttention(description: string, center: string): void {
    if (!this.tray || (description === this.description && center === this.center)) return
    if (Boolean(description) !== Boolean(this.description)) {
      const icon = nativeImage.createFromPath(this.options.iconPath)
      const size = { width: 16, height: 16 }
      this.tray.setImage(description
        ? nativeImage.createFromBitmap(taskBadge('', icon.resize(size).toBitmap()), size)
        : icon)
    }
    this.description = description
    this.center = center
    this.relabel()
  }

  /** Rebuild the tooltip and context menu in the current locale. */
  relabel(): void {
    const tray = this.tray
    if (tray === undefined) return
    const { messages } = this.options.locale()
    tray.setToolTip([messages.aboutProduct, this.description].filter(Boolean).join(' · '))
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: messages.openApplication, click: () => { this.options.open() } },
      ...(this.center && this.options.notifications ? [{ label: this.center, click: this.options.notifications }] : []),
      { type: 'separator' },
      { label: messages.quitApplication, click: () => { this.options.quit() } },
    ]))
  }

  /** Remove the icon; called once the quit is confirmed so no dead icon outlives the process. */
  dispose(): void {
    const tray = this.tray
    this.tray = undefined
    tray?.destroy()
  }
}
