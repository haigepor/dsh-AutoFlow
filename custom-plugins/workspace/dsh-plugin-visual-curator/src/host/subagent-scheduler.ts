/** Global priority-aware concurrency governor, 429 rate-limit adaptive backoff, and session token ledger for subagent calls. */

/** Scheduling priority levels; higher-value downstream stages preempt earlier stages. */
export type SubagentPriority = 'crop' | 'screening' | 'analysis' | 'planning'

const PRIORITY_RANK: Record<SubagentPriority, number> = {
  crop: 0,
  screening: 1,
  analysis: 2,
  planning: 3,
}

/** Aggregated token and call telemetry for one or more native sessions. */
export interface SubagentTokenUsage {
  readonly inputTokens: number
  readonly outputTokens: number
  readonly cacheHitTokens: number
  readonly totalTokens: number
  readonly calls: number
}

/** Global subagent semaphore, rate-limit circuit governor, and token ledger. */
export interface SubagentScheduler {
  /**
   * Acquire an execution slot respecting global concurrency, priority order, and any active 429 backoff window.
   * @param options Scheduling priority, optional session scope identifier, and cancellation signal.
   * @returns Releaser callback that must be invoked once the request completes.
   */
  acquire(options: { priority: SubagentPriority; scopeId?: string | undefined; signal?: AbortSignal | undefined }): Promise<() => void>
  /**
   * Halve effective concurrency (minimum 1) and enter exponential backoff after a 429 / rate-limit failure.
   * @param retryAfterMs Optional explicit provider Retry-After delay in milliseconds.
   */
  reportRateLimit(retryAfterMs?: number): void
  /** Gradually restore effective concurrency toward the configured cap after consecutive healthy requests. */
  reportSuccess(): void
  /**
   * Accumulate observed token usage for a session scope.
   * @param scopeId Session identifier associated with the model call.
   * @param usage Token counts reported by the LLM response.
   */
  recordUsage(scopeId: string, usage: { inputTokens?: number | undefined; outputTokens?: number | undefined; cacheHitTokens?: number | undefined; totalTokens?: number | undefined }): void
  /**
   * Sum recorded token usage across one or more unique session identifiers.
   * @param scopeIds Target session identifiers.
   * @returns Combined usage summary, or undefined when no calls have been recorded.
   */
  usageForScopes(scopeIds: readonly string[]): SubagentTokenUsage | undefined
  /** Return a snapshot of active slots, queued waiters, current effective cap, and backoff deadline. */
  stats(): { active: number; queued: number; effectiveLimit: number; backoffUntil: number }
  /** Cancel pending backoff timers and reject waiting requests during Host shutdown. */
  dispose(): void
}

interface Waiter {
  readonly priorityRank: number
  readonly seq: number
  readonly signal: AbortSignal | undefined
  onAbort?: (() => void) | undefined
  resolve(release: () => void): void
  reject(error: unknown): void
}

/**
 * Create a global priority scheduler bounding parallel native model/subagent calls across all active pipelines.
 * @param options Lazy limit and backoff configuration getters read on each scheduling cycle.
 * @returns Stateful SubagentScheduler instance.
 */
export function createSubagentScheduler(options: {
  maxConcurrent(): number
  baseBackoffMs(): number
  maxBackoffMs(): number
}): SubagentScheduler {
  const clampMax = () => Math.max(1, Math.floor(options.maxConcurrent()))
  let effectiveLimit: number | undefined
  const currentLimit = () => Math.min(effectiveLimit ??= clampMax(), clampMax())
  let active = 0
  let seq = 0
  let consecutiveRateLimits = 0
  let consecutiveSuccesses = 0
  let backoffUntil = 0
  let backoffTimer: ReturnType<typeof setTimeout> | undefined
  let disposed = false
  const waiters: Waiter[] = []
  const usageByScope = new Map<string, { inputTokens: number; outputTokens: number; cacheHitTokens: number; totalTokens: number; calls: number }>()

  const cleanupWaiter = (waiter: Waiter) => {
    if (waiter.signal && waiter.onAbort) waiter.signal.removeEventListener('abort', waiter.onAbort)
    waiter.onAbort = undefined
  }

  const takeSlot = (): (() => void) => {
    active += 1
    let released = false
    return () => {
      if (released) return
      released = true
      active = Math.max(0, active - 1)
      pump()
    }
  }

  const schedulePumpAfterBackoff = () => {
    if (disposed) return
    const remaining = backoffUntil - Date.now()
    if (remaining <= 0) {
      backoffUntil = 0
      pump()
      return
    }
    if (backoffTimer !== undefined) return
    backoffTimer = setTimeout(() => {
      backoffTimer = undefined
      backoffUntil = 0
      pump()
    }, remaining)
  }

  const pump = () => {
    if (disposed) return
    const limit = currentLimit()
    while (waiters.length > 0 && active < limit) {
      if (backoffUntil > Date.now()) {
        schedulePumpAfterBackoff()
        return
      }
      const next = waiters.shift()!
      cleanupWaiter(next)
      if (next.signal?.aborted) {
        next.reject(next.signal.reason)
        continue
      }
      next.resolve(takeSlot())
    }
  }

  return {
    acquire({ priority, signal }) {
      if (disposed) return Promise.reject(new Error('Subagent scheduler disposed.'))
      if (signal?.aborted) return Promise.reject(signal.reason)
      const limit = currentLimit()
      if (waiters.length === 0 && active < limit && backoffUntil <= Date.now()) {
        return Promise.resolve(takeSlot())
      }
      return new Promise<() => void>((resolve, reject) => {
        const waiter: Waiter = {
          priorityRank: PRIORITY_RANK[priority],
          seq: seq++,
          signal,
          resolve,
          reject,
        }
        if (signal) {
          const onAbort = () => {
            const index = waiters.indexOf(waiter)
            if (index >= 0) waiters.splice(index, 1)
            cleanupWaiter(waiter)
            reject(signal.reason)
          }
          waiter.onAbort = onAbort
          signal.addEventListener('abort', onAbort, { once: true })
        }
        // Maintain stable priority order: smaller rank (higher priority) first, then FIFO sequence.
        let insertAt = waiters.length
        for (let i = 0; i < waiters.length; i++) {
          const current = waiters[i]!
          if (waiter.priorityRank < current.priorityRank) {
            insertAt = i
            break
          }
        }
        waiters.splice(insertAt, 0, waiter)
        if (backoffUntil > Date.now()) schedulePumpAfterBackoff()
        else pump()
      })
    },

    reportRateLimit(retryAfterMs) {
      if (disposed) return
      consecutiveSuccesses = 0
      consecutiveRateLimits += 1
      effectiveLimit = Math.max(1, Math.floor(currentLimit() / 2))
      const base = Math.max(100, options.baseBackoffMs())
      const cap = Math.max(base, options.maxBackoffMs())
      const exp = base * Math.pow(2, Math.max(0, consecutiveRateLimits - 1))
      const delay = Math.min(cap, Math.max(0, retryAfterMs ?? exp))
      const nextUntil = Date.now() + delay
      if (nextUntil > backoffUntil) {
        backoffUntil = nextUntil
        if (backoffTimer !== undefined) {
          clearTimeout(backoffTimer)
          backoffTimer = undefined
        }
      }
      schedulePumpAfterBackoff()
    },

    reportSuccess() {
      if (disposed) return
      consecutiveRateLimits = 0
      consecutiveSuccesses += 1
      const max = clampMax()
      const current = currentLimit()
      if (current < max && consecutiveSuccesses >= 4) {
        consecutiveSuccesses = 0
        effectiveLimit = Math.min(max, current + 1)
        pump()
      }
    },

    recordUsage(scopeId, usage) {
      if (!scopeId) return
      const inputTokens = Math.max(0, Math.round(usage.inputTokens ?? 0))
      const outputTokens = Math.max(0, Math.round(usage.outputTokens ?? 0))
      const cacheHitTokens = Math.max(0, Math.round(usage.cacheHitTokens ?? 0))
      const totalTokens = Math.max(inputTokens + outputTokens, Math.round(usage.totalTokens ?? inputTokens + outputTokens))
      const existing = usageByScope.get(scopeId)
      if (existing) {
        existing.inputTokens += inputTokens
        existing.outputTokens += outputTokens
        existing.cacheHitTokens += cacheHitTokens
        existing.totalTokens += totalTokens
        existing.calls += 1
      } else {
        usageByScope.set(scopeId, { inputTokens, outputTokens, cacheHitTokens, totalTokens, calls: 1 })
      }
    },

    usageForScopes(scopeIds) {
      const unique = [...new Set(scopeIds.filter(Boolean))]
      let inputTokens = 0
      let outputTokens = 0
      let cacheHitTokens = 0
      let totalTokens = 0
      let calls = 0
      for (const id of unique) {
        const entry = usageByScope.get(id)
        if (!entry) continue
        inputTokens += entry.inputTokens
        outputTokens += entry.outputTokens
        cacheHitTokens += entry.cacheHitTokens
        totalTokens += entry.totalTokens
        calls += entry.calls
      }
      return calls > 0 ? { inputTokens, outputTokens, cacheHitTokens, totalTokens, calls } : undefined
    },

    stats() {
      return {
        active,
        queued: waiters.length,
        effectiveLimit: currentLimit(),
        backoffUntil,
      }
    },

    dispose() {
      if (disposed) return
      disposed = true
      if (backoffTimer !== undefined) {
        clearTimeout(backoffTimer)
        backoffTimer = undefined
      }
      const err = new Error('Subagent scheduler disposed.')
      while (waiters.length > 0) {
        const next = waiters.shift()!
        cleanupWaiter(next)
        next.reject(err)
      }
    },
  }
}
