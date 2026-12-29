/** Type-only Electron bridge declarations shared by the desktop shell and browser provider. */
import type { Branded } from '@deepseek-ai/dsh-brand'

/** Main-issued identity of one guest reservation. */
export type DesktopBrowserLeaseId = Branded<'DesktopBrowserLeaseId'>

/** A guest's approved, process-local storage partition. */
export interface DesktopBrowserReservation {
  readonly lease: DesktopBrowserLeaseId
  readonly partition: string
}

/** Main-approved request to open an HTTP(S) page from an existing guest. */
export interface DesktopBrowserOpenRequest {
  readonly lease: DesktopBrowserLeaseId
  readonly url: string
}

/** Main-issued request asking the renderer to open or reveal a session's Sidebar Browser tab. */
export interface DesktopBrowserAgentOpenRequest {
  readonly sessionId?: string
  readonly url: string
  readonly newTab?: boolean
}

/** Main-issued request asking the renderer to focus an existing Sidebar Browser tab by lease. */
export interface DesktopBrowserAgentFocusRequest {
  readonly lease: DesktopBrowserLeaseId
  readonly sessionId?: string
}

/** Target element rectangle in guest viewport CSS pixels. */
export interface DesktopBrowserViewportRect {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

/** Visual action kind reported by Electron Main while the Agent operates a Sidebar Browser tab. */
export type DesktopBrowserAgentActionKind =
  | 'move'
  | 'click'
  | 'double-click'
  | 'fill'
  | 'hover'
  | 'drag'
  | 'scroll'
  | 'press'
  | 'navigate'
  | 'loading'
  | 'snapshot'
  | 'thinking'
  | 'wait'
  | 'paused'
  | 'takeover'
  | 'idle'

/** Lease-scoped visual telemetry emitted while the Agent operates a Sidebar Browser guest. */
export interface DesktopBrowserAgentActionEvent {
  readonly lease: DesktopBrowserLeaseId
  readonly sequence: number
  readonly kind: DesktopBrowserAgentActionKind
  readonly startedAt: number
  readonly fromX?: number
  readonly fromY?: number
  readonly x?: number
  readonly y?: number
  readonly toX?: number
  readonly toY?: number
  readonly travelMs?: number
  readonly dragMs?: number
  readonly rect?: DesktopBrowserViewportRect
  readonly viewport?: { readonly width: number; readonly height: number }
  readonly label?: string
  readonly direction?: 'up' | 'down' | 'top' | 'bottom'
}

/** Origin-scoped operations; no Electron objects or arbitrary IPC cross this interface. */
export interface DesktopBrowserBridge {
  /** @param workspace - resolved storage account.
   * @param sessionId - optional owning conversation session.
   * @returns one approved guest reservation.
   */
  acquire(workspace: string, sessionId?: string): Promise<DesktopBrowserReservation>
  /** @param lease - the caller's reservation. @returns after its guest has been destroyed. */
  release(lease: DesktopBrowserLeaseId): Promise<void>
  /** @param lease - originating guest. @param listener - approved URL consumer. @returns unsubscribe callback. */
  onOpenRequested(lease: DesktopBrowserLeaseId, listener: (url: string) => void): () => void
  /** Subscribe to agent-initiated requests to open a Sidebar Browser tab in the active session. */
  onAgentOpen?(listener: (request: DesktopBrowserAgentOpenRequest) => void): () => void
  /** Subscribe to agent-initiated requests to focus/reveal an existing tab matching a lease. */
  onAgentFocus?(listener: (request: DesktopBrowserAgentFocusRequest) => void): () => void
  /** Subscribe to lease-scoped visual telemetry emitted while the Agent operates this guest. */
  onAgentAction?(lease: DesktopBrowserLeaseId, listener: (event: DesktopBrowserAgentActionEvent) => void): () => void
  /** Toggle human takeover mode for a lease, pausing or resuming queued Agent browser actions. */
  setAgentTakeover?(lease: DesktopBrowserLeaseId, active: boolean): Promise<boolean>
}
