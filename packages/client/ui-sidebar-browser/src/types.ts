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
}
