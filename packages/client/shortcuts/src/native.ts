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

/**
 * Browser-aligned whole-window zoom stops (50%–300%), with gentle 10% steps
 * around 100% (`80% ↔ 90% ↔ 100% ↔ 110% ↔ 125%`) instead of Chromium's coarse
 * `1.2^n` `zoomLevel` jumps (`83% ↔ 100% ↔ 120% ↔ 144%`).
 */
export const DESKTOP_ZOOM_FACTORS = [
  0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3,
] as const

/** Lower bound of {@link DESKTOP_ZOOM_FACTORS} (50%). */
export const DESKTOP_ZOOM_MIN = DESKTOP_ZOOM_FACTORS[0]

/** Upper bound of {@link DESKTOP_ZOOM_FACTORS} (300%). */
export const DESKTOP_ZOOM_MAX = DESKTOP_ZOOM_FACTORS[DESKTOP_ZOOM_FACTORS.length - 1] ?? 3

/** Tolerance so Chromium zoom-factor float drift neither stalls nor skips a stop. */
const ZOOM_EPSILON = 0.005

/**
 * Compute the next clamped whole-window zoom factor from a discrete direction.
 * @param current - current Chromium zoom factor (`1` = 100%).
 * @param delta - `-1` zooms out, `0` resets to `1`, `1` zooms in.
 * @returns the next stop from {@link DESKTOP_ZOOM_FACTORS}.
 */
export function stepDesktopZoomFactor(current: number, delta: -1 | 0 | 1): number {
  if (delta === 0 || !Number.isFinite(current) || current <= 0) return 1
  if (delta > 0) return DESKTOP_ZOOM_FACTORS.find(stop => stop > current + ZOOM_EPSILON) ?? DESKTOP_ZOOM_MAX
  for (let index = DESKTOP_ZOOM_FACTORS.length - 1; index >= 0; index -= 1) {
    const stop = DESKTOP_ZOOM_FACTORS[index]
    if (stop !== undefined && stop < current - ZOOM_EPSILON) return stop
  }
  return DESKTOP_ZOOM_MIN
}

/** Snapshot of the Desktop product window's zoom state. */
export interface DesktopZoomState {
  /** Current Chromium zoom factor (`1` = 100%). */
  readonly factor: number
  /** Minimum reachable zoom factor. */
  readonly min: number
  /** Maximum reachable zoom factor. */
  readonly max: number
}

/** Whole-window zoom controls exposed alongside keyboard input on the Desktop top frame. */
export interface DesktopZoomApi {
  /** Read the current window zoom state. */
  get(): Promise<DesktopZoomState>
  /**
   * Apply one discrete zoom step (`-1` out, `0` reset, `1` in) and return the new state.
   * @param delta - step direction.
   */
  step(delta: -1 | 0 | 1): Promise<DesktopZoomState>
  /**
   * Subscribe to zoom changes triggered by keyboard shortcuts or zoom controls.
   * @param listener - callback receiving each updated zoom state.
   * @returns listener disposer.
   */
  subscribe(listener: (state: DesktopZoomState) => void): () => void
}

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
  /** Whole-window zoom controls exposed by the Desktop preload bridge. */
  readonly zoom?: DesktopZoomApi
}
