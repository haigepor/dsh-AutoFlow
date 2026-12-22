/** Delivery rules shared by the Host event feed and the client inbox. */
import type { TaskResult } from './types.ts'

type Notice = Pick<TaskResult, 'outcome' | 'failed' | 'pending'> & { source: TaskResult['source'] | 'interaction' }

const levels = {
  attention: { scenario: 'attention', card: true, priority: 3 },
  error: { scenario: 'error', card: true, priority: 2 },
  update: { scenario: 'update', card: false, priority: 1 },
  completed: { scenario: 'completed', card: false, priority: 0 },
} as const

const outcomes = {
  completed: levels.completed,
  partial: levels.update,
  pending: levels.attention,
  blocked: levels.error,
  error: levels.error,
  'max-tokens': levels.error,
  'budget-exhausted': levels.error,
  'source-exhausted': levels.error,
} satisfies Record<TaskResult['outcome'], typeof levels[keyof typeof levels]>

/** Classify only published results and pending user requests; internal plugin work belongs to its parent. */
export const taskPolicy = {
  isInternal(preset: unknown, trigger?: string): boolean {
    return (typeof preset === 'string' && /^(visual-curator-|afp-batch|afp-worker)/.test(preset))
      || (trigger !== undefined && /^(visual-curator-|afp-)/.test(trigger))
  },
  isRequest(kind: string): boolean {
    return kind === 'approval' || kind === 'question' || kind === 'plan-review'
  },
  turnOutcome(reason: string) {
    if (reason === 'completed' || reason === 'blocked' || reason === 'error' || reason === 'max-tokens') return reason
    return undefined
  },
  classify(item: Notice) {
    if (item.source === 'interaction' || item.pending) return levels.attention
    if (item.failed) return levels.error
    return outcomes[item.outcome]
  },
}
