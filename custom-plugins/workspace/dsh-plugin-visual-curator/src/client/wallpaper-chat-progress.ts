/** Observe saved preparation progress once per open batch conversation. */
import { wallpaperPreparationChatViewSchema, type WallpaperPreparationChatView } from '../shared/wallpaper.ts'
import type { ClientTransport } from './transport.ts'

type Progress = { view?: WallpaperPreparationChatView; unavailable?: true }
const loading: Progress = {}

/** @param transport Authenticated workspace reads. @param pollInterval Existing workflow refresh cadence.
 * @returns A shared reader for the visible image disclosures.
 */
export function createWallpaperChatProgress(transport: ClientTransport, pollInterval: () => number) {
  function observe(runId: string, conversationId: string) {
    let current = loading
    let timer: ReturnType<typeof setTimeout> | undefined
    const request = new AbortController()
    const listeners = new Set<() => void>()
    async function read() {
      try {
        const result = await transport.invoke('wallpaper-read', { view: 'preparation-chat', runId, conversationId }, request.signal)
        if (request.signal.aborted) return
        const view = wallpaperPreparationChatViewSchema.nullable().parse(result)
        current = view ? { view } : { unavailable: true }
        if (view && view.status !== 'cancelled'
          && (view.status !== 'completed' || view.items.some(item => !item.previewId))) timer = setTimeout(read, pollInterval())
      } catch (error) {
        if (request.signal.aborted) return
        current = { ...current, unavailable: true }
        timer = setTimeout(read, pollInterval())
      }
      for (const listener of listeners) listener()
    }
    void read()
    return {
      get: () => current,
      add: (listener: () => void) => listeners.add(listener),
      remove(listener: () => void) { listeners.delete(listener); return listeners.size === 0 },
      stop() { clearTimeout(timer); request.abort() },
    }
  }
  const active = new Map<string, ReturnType<typeof observe>>()
  const key = (runId: string, sessionId: string) => JSON.stringify([runId, sessionId])
  return {
    get(runId: string, sessionId: string) { return active.get(key(runId, sessionId))?.get() ?? loading },
    subscribe(runId: string, sessionId: string, listener: () => void) {
      const id = key(runId, sessionId)
      const reader = active.get(id) ?? observe(runId, sessionId)
      active.set(id, reader)
      reader.add(listener)
      return () => {
        if (!reader.remove(listener)) return
        reader.stop()
        if (active.get(id) === reader) active.delete(id)
      }
    },
    clear() {
      for (const reader of active.values()) reader.stop()
      active.clear()
    },
  }
}
