/** Trusted product-window input exchanged with Electron's top-frame preload. */
import type { ShortcutRevision } from './persistence.ts'
import type { ShortcutCommandId } from './binding.ts'

/** Fixed product-window zoom bindings shared by native dispatch and the shortcut reference. */
export const DESKTOP_ZOOM_SHORTCUTS = [
  { direction: 'in', delta: 1, bindings: [
    { code: 'Equal', modifiers: ['primary'] }, { code: 'Equal', modifiers: ['primary', 'shift'] },
    { code: 'NumpadAdd', modifiers: ['primary'] },
  ] },
  { direction: 'out', delta: -1, bindings: [
    { code: 'Minus', modifiers: ['primary'] }, { code: 'NumpadSubtract', modifiers: ['primary'] },
  ] },
  { direction: 'reset', delta: 0, bindings: [
    { code: 'Digit0', modifiers: ['primary'] }, { code: 'Numpad0', modifiers: ['primary'] },
  ] },
] as const

/** Native input carries the accepted configuration identity; frame names identify the focused iframe or browser guest embedding element. */
export type DesktopShortcutInput = {
  readonly revision: ShortcutRevision
} & ({ readonly kind: 'menu'; readonly commandId: ShortcutCommandId }
  | { readonly kind: 'keyboard' | 'iframe' | 'webview'
    readonly frameName: string
    readonly code: string
    readonly secondCode?: string
    readonly control: boolean
    readonly alt: boolean
    readonly shift: boolean
    readonly meta: boolean
    readonly repeat: boolean })

/** Window-scoped capabilities exposed only to the product main frame. */
export interface DesktopKeyboardApi {
  /** Subscribe to verified native input. @param listener - current document consumer. @returns listener disposer. */
  subscribe(listener: (input: DesktopShortcutInput) => void): () => void
  /**
   * Close the owning window if its configuration is still current.
   * @param revision - accepted configuration identity.
   * @returns IPC completion.
   */
  closeWindow(revision: ShortcutRevision): Promise<void>
}
