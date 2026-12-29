/** Lease-scoped browser operations and one main-process event subscription per window. */
import { ipcRenderer } from 'electron'
import type {
  DesktopBrowserAgentActionEvent,
  DesktopBrowserAgentFocusRequest,
  DesktopBrowserAgentOpenRequest,
  DesktopBrowserBridge,
  DesktopBrowserLeaseId,
} from '@deepseek-ai/dsh-client-ui-sidebar-browser/types'
import { DESKTOP_IPC } from './ipc.ts'

/** @returns browser operations that expose neither IPC nor Electron objects. */
export function createDesktopBrowserBridge(): DesktopBrowserBridge {
  const listeners = new Map<DesktopBrowserLeaseId, Set<(url: string) => void>>()
  const actionListeners = new Map<DesktopBrowserLeaseId, Set<(event: DesktopBrowserAgentActionEvent) => void>>()
  const agentOpenListeners = new Set<(request: DesktopBrowserAgentOpenRequest) => void>()
  const agentFocusListeners = new Set<(request: DesktopBrowserAgentFocusRequest) => void>()
  ipcRenderer.on(DESKTOP_IPC.browserOpenRequested, (_event, request: unknown) => {
    if (typeof request !== 'object' || request === null || !('lease' in request) || !('url' in request)
      || typeof request.lease !== 'string' || typeof request.url !== 'string') return
    const callbacks = listeners.get(request.lease as DesktopBrowserLeaseId)
    if (callbacks === undefined) return
    for (const callback of [...callbacks]) {
      try { callback(request.url) }
      catch (error) { console.error('Desktop browser link handler failed', error) }
    }
  })
  ipcRenderer.on(DESKTOP_IPC.browserAgentOpen, (_event, request: unknown) => {
    if (typeof request !== 'object' || request === null || !('url' in request) || typeof request.url !== 'string') return
    const payload: DesktopBrowserAgentOpenRequest = {
      url: request.url,
      ...'sessionId' in request && typeof request.sessionId === 'string' ? { sessionId: request.sessionId } : {},
      ...'newTab' in request && typeof request.newTab === 'boolean' ? { newTab: request.newTab } : {},
    }
    for (const callback of [...agentOpenListeners]) {
      try { callback(payload) }
      catch (error) { console.error('Desktop browser agent-open handler failed', error) }
    }
  })
  ipcRenderer.on(DESKTOP_IPC.browserAgentFocus, (_event, request: unknown) => {
    if (typeof request !== 'object' || request === null || !('lease' in request) || typeof request.lease !== 'string') return
    const payload: DesktopBrowserAgentFocusRequest = {
      lease: request.lease as DesktopBrowserLeaseId,
      ...'sessionId' in request && typeof request.sessionId === 'string' ? { sessionId: request.sessionId } : {},
    }
    for (const callback of [...agentFocusListeners]) {
      try { callback(payload) }
      catch (error) { console.error('Desktop browser agent-focus handler failed', error) }
    }
  })
  ipcRenderer.on(DESKTOP_IPC.browserAgentAction, (_event, raw: unknown) => {
    if (typeof raw !== 'object' || raw === null || !('lease' in raw) || typeof raw.lease !== 'string'
      || !('sequence' in raw) || typeof raw.sequence !== 'number'
      || !('kind' in raw) || typeof raw.kind !== 'string'
      || !('startedAt' in raw) || typeof raw.startedAt !== 'number') return
    const event = raw as DesktopBrowserAgentActionEvent
    const callbacks = actionListeners.get(event.lease)
    if (callbacks === undefined) return
    for (const callback of [...callbacks]) {
      try { callback(event) }
      catch (error) { console.error('Desktop browser agent-action handler failed', error) }
    }
  })
  return {
    acquire: (workspace, sessionId) => ipcRenderer.invoke(DESKTOP_IPC.browserAcquire, workspace, sessionId) as ReturnType<DesktopBrowserBridge['acquire']>,
    release: lease => ipcRenderer.invoke(DESKTOP_IPC.browserRelease, lease) as Promise<void>,
    onOpenRequested(lease, listener) {
      let callbacks = listeners.get(lease)
      if (callbacks === undefined) { callbacks = new Set(); listeners.set(lease, callbacks) }
      callbacks.add(listener)
      return () => {
        callbacks.delete(listener)
        if (callbacks.size === 0 && listeners.get(lease) === callbacks) listeners.delete(lease)
      }
    },
    onAgentOpen(listener) {
      agentOpenListeners.add(listener)
      return () => { agentOpenListeners.delete(listener) }
    },
    onAgentFocus(listener) {
      agentFocusListeners.add(listener)
      return () => { agentFocusListeners.delete(listener) }
    },
    onAgentAction(lease, listener) {
      let callbacks = actionListeners.get(lease)
      if (callbacks === undefined) { callbacks = new Set(); actionListeners.set(lease, callbacks) }
      callbacks.add(listener)
      return () => {
        callbacks.delete(listener)
        if (callbacks.size === 0 && actionListeners.get(lease) === callbacks) actionListeners.delete(lease)
      }
    },
    setAgentTakeover: (lease, active) => ipcRenderer.invoke(DESKTOP_IPC.browserAgentTakeover, lease, active) as Promise<boolean>,
  }
}
