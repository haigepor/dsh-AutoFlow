/** Shared visibility and presence state for the Conversation right-side task/plan rail. */
import { useSyncExternalStore } from 'react'
import type { SessionId } from '@deepseek-ai/dsh-session/types'

const STORAGE_KEY = 'dsh:conversation-task-rail-hidden'

function readStoredHidden(): boolean {
  try {
    return typeof window !== 'undefined' && window.localStorage.getItem(STORAGE_KEY) === '1'
  } catch (_error) {
    // Storage access may be restricted in sandboxed/private browser contexts.
    return false
  }
}

let railHidden = readStoredHidden()
const presentBySession = new Map<string, boolean>()
const listeners = new Set<() => void>()

function emit(): void {
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/** Toggle whether right-side task and plan cards are hidden across Conversations. */
export function toggleTaskRailHidden(): void {
  railHidden = !railHidden
  try {
    if (typeof window !== 'undefined') window.localStorage.setItem(STORAGE_KEY, railHidden ? '1' : '0')
  } catch (_error) {
    // Persist best-effort; in-memory toggle remains authoritative for this window.
  }
  emit()
}

/** Publish whether the given Session currently mounts any task or plan card in the rail.
 * @param sessionId - Owning Session identity.
 * @param present - Whether at least one visible card is mounted in the overlay stack.
 */
export function setTaskRailPresent(sessionId: SessionId | undefined, present: boolean): void {
  if (sessionId === undefined) return
  const key = String(sessionId)
  if (presentBySession.get(key) === present) return
  if (present) presentBySession.set(key, true)
  else presentBySession.delete(key)
  emit()
}

/** Read the shared visibility preference.
 * @returns Whether the user hid right-side task and plan cards.
 */
export function useTaskRailHidden(): boolean {
  return useSyncExternalStore(subscribe, () => railHidden, () => false)
}

/** Observe cards mounted by the active Session.
 * @param sessionId - Active Session identity.
 * @returns Whether this Session mounts any task or plan card.
 */
export function useTaskRailPresent(sessionId: SessionId | undefined): boolean {
  const key = sessionId === undefined ? '' : String(sessionId)
  return useSyncExternalStore(
    subscribe,
    () => (key !== '' && presentBySession.get(key) === true),
    () => false,
  )
}
