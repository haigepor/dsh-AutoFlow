/** Presentation of durable non-human messages claimed to begin a Turn. */
import type { ContextMessageNode } from '../contract/snapshot.ts'
import type { ChatKey } from '../locale.ts'

/** Existing primitive glyph selected for a Turn trigger's source family. */
export type TurnTriggerIcon = 'agent' | 'continue' | 'github' | 'goal' | 'job' | 'plugin' | 'request' | 'schedule' | 'subagent' | 'team' | 'webhook'

function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function field(source: Record<string, unknown>, key: string): string {
  return typeof source[key] === 'string' ? source[key] : ''
}

function hasFailure(source: Record<string, unknown>): boolean {
  const update = record(source['update'])
  return 'error' in source || 'error' in update || 'errorCode' in source || 'errorCode' in update
    || ('stopReason' in source && source['stopReason'] !== 'completed')
    || [field(source, 'status'), field(update, 'status')].some(status => status === 'error' || status === 'failed' || status === 'exhausted' || status === 'cancelled')
}

/**
 * Admit native Context rows for a shared disclosure without hiding failures or changing tool/relay presentation.
 * @param node - original injected input and its producer-projected form.
 * @returns whether this row may join consecutive Context details.
 */
export function canGroupContextNotification(node: ContextMessageNode): boolean {
  const source = record(node.source), kind = field(source, 'kind')
  return kind !== '' && !hasFailure(source) && node.producer.role !== 'recall' && node.form !== 'relay'
    && (kind !== 'subagent-settled' || source['stopReason'] === 'completed')
    && !node.content.some(block => block.type === 'tool-addition' || block.type === 'tool-removal')
}

/**
 * Identify generic execution notices eligible for adjacent display compaction.
 * @param node - original recorded input; explicit errors and retries remain independent.
 * @returns the recorded source family (empty for unlabeled requests), or undefined for other notifications.
 */
export function executionRequestKind(node: ContextMessageNode): string | undefined {
  const source = record(node.source)
  const kind = field(source, 'kind')
  if (kind === 'subagent-settled' && source['stopReason'] === 'completed' && !hasFailure(source)) return kind
  if (kind === 'retry' || hasFailure(source) || 'stopReason' in source) return undefined
  return turnTriggerDetails(node).title === 'message.trigger.request' ? kind : undefined
}

/** Missing or malformed historical reasons stay generic; unfamiliar reasons never imply success. */
function subagentTitle(reason: unknown): ChatKey {
  if (typeof reason !== 'string' || reason === '') return 'message.trigger.subagent'
  switch (reason) {
    case 'completed': return 'message.trigger.subagent.completed'
    case 'aborted': return 'message.trigger.subagent.aborted'
    case 'error': return 'message.trigger.subagent.error'
    case 'max-tokens': return 'message.trigger.subagent.maxTokens'
    case 'refusal': return 'message.trigger.subagent.refusal'
    // Backends may extend the recorded reason vocabulary.
    default: return 'message.trigger.subagent.unknown'
  }
}

/**
 * Describe a waking message using its recorded source.
 * @param node - durable context, including the original notification body.
 * @returns localized status, recorded sender identity, source-family icon, and continuation presentation.
 */
export function turnTriggerDetails(node: ContextMessageNode): {
  title: ChatKey
  icon: TurnTriggerIcon
  compact?: true
  senderSessionId?: string
} {
  const source = record(node.source)
  const kind = field(source, 'kind')
  let title: ChatKey = 'message.trigger.request'
  let icon: TurnTriggerIcon = 'request'
  switch (kind) {
    case 'retry':
      if (node.content.length === 0 || 'rpcId' in source) return { title: 'message.continuation.requested', icon: 'continue', compact: true }
      break
    case 'goal': {
      title = 'message.trigger.goal'
      icon = 'goal'
      break
    }
    case 'agent-message':
      title = 'message.trigger.agent'
      icon = 'agent'
      break
    case 'team-message':
      title = 'message.trigger.team'
      icon = 'team'
      break
    case 'subagent-settled':
      title = subagentTitle(source.stopReason)
      icon = 'subagent'
      break
    case 'webhook': {
      const github = field(source, 'provider') === 'github'
      title = github ? 'message.trigger.github' : 'message.trigger.webhook'
      icon = github ? 'github' : 'webhook'
      break
    }
    case 'schedule':
      title = 'message.trigger.schedule'
      icon = 'schedule'
      break
    case 'tool-jobs':
      title = 'message.trigger.job'
      icon = 'job'
      break
    case 'cordis-host-runner':
      title = 'message.trigger.plugin'
      icon = 'plugin'
      break
    default:
      // Custom sources remain visible without attributing unrecorded identity or success.
      break
  }
  const senderSessionId = kind === 'agent-message' || kind === 'subagent-settled' ? field(source, 'senderSessionId') : ''
  return { title, icon, ...(senderSessionId === '' ? {} : { senderSessionId }) }
}
