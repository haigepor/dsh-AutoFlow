/** One profile-wide projection request serves every visible automation row and detail. */
import { scheduledSearchProgressSchema } from '../shared/scheduled-search.ts'
import { activeScheduledTaskIds } from './scheduled-activity.ts'
import type { ClientTransport } from './store.ts'
import type { z } from 'zod'

/** Read failures retain the last confirmed progress rather than claiming completion. */
export interface ScheduledSearchProgressState { value: z.infer<typeof scheduledSearchProgressSchema> | null; failed: boolean }
/** @param invoke Authenticated projection read. @param idlePollIntervalMs Current workspace idle interval, when loaded. @returns Observable progress and explicit refresh/disposal commands. */
export function createScheduledSearchProgress(invoke: ClientTransport['invoke'], idlePollIntervalMs?: () => number | undefined) {
  let state: ScheduledSearchProgressState = { value: null, failed: false }, request: AbortController | undefined, timer: ReturnType<typeof setTimeout> | undefined
  const page = typeof document === 'undefined' ? undefined : document
  const listeners = new Set<() => void>()
  const publish = (next: ScheduledSearchProgressState) => { state = next; for (const listener of listeners) listener() }
  const stop = () => { request?.abort(); request = undefined; clearTimeout(timer); timer = undefined }
  const refresh = async () => {
    stop()
    const current = new AbortController(); request = current
    try {
      const value = scheduledSearchProgressSchema.parse(await invoke('scheduled-search-progress', {}, current.signal))
      if (current.signal.aborted) return
      publish({ value, failed: false })
      if (!current.signal.aborted && listeners.size && !page?.hidden) {
        const { pollIntervalMs } = value
        const delay = activeScheduledTaskIds(null, value).size ? pollIntervalMs : Math.max(pollIntervalMs, value.idlePollIntervalMs ?? idlePollIntervalMs?.() ?? Math.max(pollIntervalMs * 15, 30_000))
        timer = setTimeout(() => { void refresh() }, delay)
      }
    } catch { if (!current.signal.aborted) publish({ value: state.value, failed: true }) }
  }
  const visibilityChanged = () => { if (page?.hidden) return stop(); if (listeners.size) void refresh() }
  const detach = () => { stop(); page?.removeEventListener('visibilitychange', visibilityChanged) }
  return {
    getSnapshot: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener)
      if (listeners.size === 1) { page?.addEventListener('visibilitychange', visibilityChanged); if (!page?.hidden) void refresh() }
      return () => { listeners.delete(listener); if (!listeners.size) detach() }
    },
    refresh,
    dispose() { detach(); listeners.clear() },
  }
}
