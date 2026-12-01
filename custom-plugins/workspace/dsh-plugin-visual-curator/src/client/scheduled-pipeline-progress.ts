/** One profile-wide projection request serves every visible S/A pipeline row and detail. */
import { scheduledPipelineProgressSchema } from '../shared/scheduled-pipeline.ts'
import type { ClientTransport } from './store.ts'
import type { z } from 'zod'

/** Read failures retain the last confirmed progress rather than claiming completion. */
export interface ScheduledPipelineProgressState { value: z.infer<typeof scheduledPipelineProgressSchema> | null; failed: boolean }

/** @param invoke Authenticated projection read. @returns Observable pipeline progress and explicit refresh/disposal commands. */
export function createScheduledPipelineProgress(invoke: ClientTransport['invoke']) {
  let state: ScheduledPipelineProgressState = { value: null, failed: false }, request: AbortController | undefined, timer: ReturnType<typeof setTimeout> | undefined
  let retryDelayMs = 2000
  const listeners = new Set<() => void>()
  const publish = (next: ScheduledPipelineProgressState) => { state = next; for (const listener of listeners) listener() }
  const stop = () => { request?.abort(); request = undefined; clearTimeout(timer); timer = undefined }
  const schedule = (delayMs: number) => {
    if (!listeners.size) return
    timer = setTimeout(() => { void refresh() }, delayMs)
  }
  const refresh = async () => {
    stop()
    const current = new AbortController(); request = current
    try {
      const value = scheduledPipelineProgressSchema.parse(await invoke('scheduled-pipeline-progress', {}, current.signal))
      if (current.signal.aborted) return
      retryDelayMs = value.pollIntervalMs
      publish({ value, failed: false })
      schedule(value.pollIntervalMs)
    } catch {
      if (current.signal.aborted) return
      publish({ value: state.value, failed: true })
      const delay = retryDelayMs
      retryDelayMs = Math.min(30_000, Math.max(2000, retryDelayMs * 2))
      schedule(delay)
    }
  }
  return {
    getSnapshot: () => state,
    subscribe(listener: () => void) { listeners.add(listener); if (listeners.size === 1) void refresh(); return () => { listeners.delete(listener); if (!listeners.size) stop() } },
    refresh,
    dispose() { stop(); listeners.clear() },
  }
}
