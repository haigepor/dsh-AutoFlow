/** Client-side registry letting plugins report actively running background tasks bound to ScheduleIds. */
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'

/** Reversible registration seam for plugin-owned automation execution state. */
export interface ScheduleActivityRegistry {
  /**
   * Register an observable set of currently active ScheduleIds.
   * @param source - Observable whose snapshot lists every ScheduleId with active background work.
   * @returns Disposer that removes the source and notifies subscribers.
   */
  register(source: HostObservable<ReadonlySet<string>>): () => void
}

const EMPTY_SET: ReadonlySet<string> = new Set()

function setsEqual(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  if (a === b) return true
  if (a.size !== b.size) return false
  for (const item of a) if (!b.has(item)) return false
  return true
}

/**
 * Create one combined observable over all registered plugin activity sources.
 * Sources are subscribed lazily only while at least one UI surface observes the merged set.
 * @returns The public registry plus its merged observable and disposal handle.
 */
export function createScheduleActivityRegistry(): {
  readonly registry: ScheduleActivityRegistry
  readonly observable: HostObservable<ReadonlySet<string>>
  dispose(): void
} {
  const sources = new Set<HostObservable<ReadonlySet<string>>>()
  const subscriptions = new Map<HostObservable<ReadonlySet<string>>, () => void>()
  const listeners = new Set<() => void>()
  let snapshot: ReadonlySet<string> = EMPTY_SET

  const recompute = (): void => {
    const merged = new Set<string>()
    for (const source of sources) {
      for (const id of source.getSnapshot()) merged.add(id)
    }
    const next: ReadonlySet<string> = merged.size === 0 ? EMPTY_SET : merged
    if (setsEqual(snapshot, next)) return
    snapshot = next
    for (const listener of listeners) listener()
  }

  const attach = (source: HostObservable<ReadonlySet<string>>): void => {
    if (subscriptions.has(source)) return
    subscriptions.set(source, source.subscribe(recompute))
  }

  const detachAll = (): void => {
    for (const dispose of subscriptions.values()) dispose()
    subscriptions.clear()
  }

  const registry: ScheduleActivityRegistry = {
    register(source) {
      sources.add(source)
      if (listeners.size > 0) attach(source)
      recompute()
      return () => {
        sources.delete(source)
        const dispose = subscriptions.get(source)
        if (dispose !== undefined) {
          subscriptions.delete(source)
          dispose()
        }
        recompute()
      }
    },
  }

  const observable: HostObservable<ReadonlySet<string>> = {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener)
      if (listeners.size === 1) {
        for (const source of sources) attach(source)
        recompute()
      }
      return () => {
        listeners.delete(listener)
        if (listeners.size === 0) detachAll()
      }
    },
  }

  return {
    registry,
    observable,
    dispose() {
      detachAll()
      sources.clear()
      listeners.clear()
      snapshot = EMPTY_SET
    },
  }
}
