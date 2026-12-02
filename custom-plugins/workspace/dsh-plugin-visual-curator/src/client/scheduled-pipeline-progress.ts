/** One profile-wide projection request serves every visible S/A pipeline row and detail. */
import { scheduledPipelineProgressSchema } from '../shared/scheduled-pipeline.ts'
import { activeScheduledTaskIds } from './scheduled-activity.ts'
import type { ClientTransport } from './store.ts'
import type { z } from 'zod'

/** Read failures retain the last confirmed progress rather than claiming completion. */
export interface ScheduledPipelineProgressState { value: z.infer<typeof scheduledPipelineProgressSchema> | null; failed: boolean }

/** @param invoke Authenticated projection read. @param idlePollIntervalMs Current workspace idle interval, when loaded. @returns Observable pipeline progress and explicit refresh/disposal commands. */
export function createScheduledPipelineProgress(invoke: ClientTransport['invoke'], idlePollIntervalMs?: () => number | undefined) {
  let state: ScheduledPipelineProgressState = { value: null, failed: false }, request: AbortController | undefined, timer: ReturnType<typeof setTimeout> | undefined
  let retryDelayMs = 2000
  const page = typeof document === 'undefined' ? undefined : document
  const listeners = new Set<() => void>()
  const publish = (next: ScheduledPipelineProgressState) => { state = next; for (const listener of listeners) listener() }
  const stop = () => { request?.abort(); request = undefined; clearTimeout(timer); timer = undefined }
  const schedule = (delayMs: number) => {
    if (!listeners.size || page?.hidden) return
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
      if (!current.signal.aborted) {
        const { pollIntervalMs } = value
        schedule(activeScheduledTaskIds(value, null).size ? pollIntervalMs : Math.max(pollIntervalMs, value.idlePollIntervalMs ?? idlePollIntervalMs?.() ?? Math.max(pollIntervalMs * 15, 30_000)))
      }
    } catch {
      if (current.signal.aborted) return
      publish({ value: state.value, failed: true })
      const delay = retryDelayMs
      retryDelayMs = Math.min(30_000, Math.max(2000, retryDelayMs * 2))
      if (!current.signal.aborted) schedule(delay)
    }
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
