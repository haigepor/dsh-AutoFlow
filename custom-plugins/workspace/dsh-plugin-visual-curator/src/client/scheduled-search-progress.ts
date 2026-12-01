/** One profile-wide projection request serves every visible automation row and detail. */
import { scheduledSearchProgressSchema } from '../shared/scheduled-search.ts'
import type { ClientTransport } from './store.ts'
import type { z } from 'zod'

/** Read failures retain the last confirmed progress rather than claiming completion. */
export interface ScheduledSearchProgressState { value: z.infer<typeof scheduledSearchProgressSchema> | null; failed: boolean }
/** @param invoke Authenticated projection read. @returns Observable progress and explicit refresh/disposal commands. */
export function createScheduledSearchProgress(invoke: ClientTransport['invoke']) {
  let state: ScheduledSearchProgressState = { value: null, failed: false }, request: AbortController | undefined, timer: ReturnType<typeof setTimeout> | undefined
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
      if (listeners.size) timer = setTimeout(() => { void refresh() }, value.pollIntervalMs)
    } catch { if (!current.signal.aborted) publish({ value: state.value, failed: true }) }
  }
  return {
    getSnapshot: () => state,
    subscribe(listener: () => void) { listeners.add(listener); if (listeners.size === 1) void refresh(); return () => { listeners.delete(listener); if (!listeners.size) stop() } },
    refresh,
    dispose() { stop(); listeners.clear() },
  }
}
