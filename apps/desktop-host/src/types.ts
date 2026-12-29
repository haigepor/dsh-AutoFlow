/**
 * Types Electron Main compiles against for the exchanges it runs with this Host process. The shared-texture control
 * messages are the first: they are the only traffic the child-process channel carries for textures, because frames,
 * their delivery replies, and their settlements travel on the hop addon's native connection. Neither side trusts the
 * other: each validates every message it receives at runtime, so this module only keeps one declaration of a message
 * set. It is not a plugin API: plugins use `ctx.sharedTexture` from `@deepseek-ai/dsh-shared-texture`.
 */
import type { SharedTextureCapabilities } from '@deepseek-ai/dsh-shared-texture'

/** Host control request; Main validates every field before Electron or native work. */
export type SharedTextureHostRequest =
  | { op: 'capabilities' }
  | {
    /** Main replies with the LUID text of Chromium's compositor adapter or null; see `SharedTextureService.adapterLuid`. */
    op: 'adapter-luid'
    /** Deadline in milliseconds for exporting the compositor texture whose adapter Main reads. */
    timeoutMs: number
  }

/** Main's capabilities: what the `sharedTexture` service reports, plus what the Host needs to reach Main. */
export interface SharedTextureMainCapabilities extends SharedTextureCapabilities {
  /** Electron main process. */
  pid: number
  /** Hop addon the Desktop Host loads; present on macOS and Windows whenever textures are supported. */
  hop?: { addon: string }
  /**
   * Ingress endpoint the hop connects to; it accepts the requesting Host process only and lives as long as that
   * process. Present on macOS and Windows whenever textures are supported.
   */
  ingress?: { endpoint: string }
}

/** Host → Main message on the Desktop Host child-process channel; `requestId` is a positive safe integer unique per Host. */
export interface SharedTextureHostMessage {
  type: 'shared-texture'
  requestId: number
  request: SharedTextureHostRequest
}

/** Main → Host reply correlated by `requestId`; exactly one of `value` and `error` is present. */
export interface SharedTextureMainReply {
  type: 'shared-texture'
  requestId: number
  value?: unknown
  error?: string
}

/** Host → Main control request targeting the built-in Desktop Sidebar Browser webview. */
export type DesktopBrowserHostRequest =
  | { op: 'status'; sessionId?: string | undefined }
  | { op: 'open'; sessionId?: string | undefined; url: string; newTab?: boolean | undefined; timeoutMs?: number | undefined }
  | { op: 'snapshot'; sessionId?: string | undefined; interactiveOnly?: boolean | undefined; maxChars?: number | undefined; includeIframes?: boolean | undefined }
  | {
    op: 'click'
    sessionId?: string | undefined
    ref?: string | undefined
    selector?: string | undefined
    x?: number | undefined
    y?: number | undefined
    button?: 'left' | 'right' | 'middle' | undefined
    doubleClick?: boolean | undefined
  }
  | { op: 'hover'; sessionId?: string | undefined; ref?: string | undefined; selector?: string | undefined; x?: number | undefined; y?: number | undefined }
  | { op: 'fill'; sessionId?: string | undefined; ref?: string | undefined; selector?: string | undefined; value: string; clear?: boolean | undefined; submit?: boolean | undefined }
  | { op: 'select'; sessionId?: string | undefined; ref?: string | undefined; selector?: string | undefined; value?: string | undefined; label?: string | undefined }
  | {
    op: 'drag'
    sessionId?: string | undefined
    fromRef?: string | undefined
    fromSelector?: string | undefined
    fromX?: number | undefined
    fromY?: number | undefined
    toRef?: string | undefined
    toSelector?: string | undefined
    toX?: number | undefined
    toY?: number | undefined
    steps?: number | undefined
  }
  | { op: 'press'; sessionId?: string | undefined; key: string }
  | { op: 'scroll'; sessionId?: string | undefined; direction?: 'up' | 'down' | 'top' | 'bottom' | undefined; amount?: number | undefined; ref?: string | undefined }
  | {
    op: 'wait'
    sessionId?: string | undefined
    ref?: string | undefined
    selector?: string | undefined
    text?: string | undefined
    urlContains?: string | undefined
    networkIdleMs?: number | undefined
    ms?: number | undefined
    timeoutMs?: number | undefined
  }
  | { op: 'tabs'; sessionId?: string | undefined; action?: 'list' | 'select' | 'close' | undefined; lease?: string | undefined }
  | { op: 'console'; sessionId?: string | undefined; level?: 'all' | 'error' | 'warning' | undefined; includeNetwork?: boolean | undefined; clear?: boolean | undefined; limit?: number | undefined }
  | { op: 'navigate'; sessionId?: string | undefined; action: 'back' | 'forward' | 'reload' }
  | { op: 'eval'; sessionId?: string | undefined; expression: string }
  | { op: 'screenshot'; sessionId?: string | undefined; fullPage?: boolean | undefined; annotateRefs?: boolean | undefined }
  | { op: 'phase'; sessionId?: string | undefined; phase: 'thinking' | 'paused' | 'idle' }

/** Host → Main envelope on the Desktop Host child-process channel for Sidebar Browser control. */
export interface DesktopBrowserHostMessage {
  type: 'desktop-browser'
  requestId: number
  /** Cancellation withdraws a queued request by its original id; it is not a browser tool. */
  request: DesktopBrowserHostRequest | { op: 'cancel' }
}

/** Main → Host reply for Sidebar Browser control; exactly one of `value` and `error` is present. */
export interface DesktopBrowserMainReply {
  type: 'desktop-browser'
  requestId: number
  value?: unknown
  error?: string
}
