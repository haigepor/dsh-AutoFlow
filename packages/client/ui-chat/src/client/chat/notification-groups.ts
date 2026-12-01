/** Shared display compaction for native timeline rows and process-group members. */
import type { RenderEntry } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { ChatNode } from '../contract/chat-nodes.ts'
import type { ChatNodeOwnerProps } from '../contract/slots.ts'
import type { ChatNodeStore } from '../contract/snapshot.ts'
import { canGroupContextNotification, executionRequestKind } from './turn-trigger.ts'

type InputNotifications = NonNullable<ChatNodeOwnerProps['inputNotifications']>

/**
 * Compact nearby eligible inputs across empty completed-turn bookkeeping; original Nodes stay unchanged.
 * @param entries - ordered native rows; every other row or group separates the input runs.
 * @param readNode - current source Node for one native key.
 * @returns details on each representative key and an empty list for its repeated rows.
 */
export function inputNotificationGroups(entries: readonly RenderEntry[], readNode: ChatNodeStore['get']): ReadonlyMap<InputNotifications[number]['key'], InputNotifications> {
  const groups = new Map<InputNotifications[number]['key'], InputNotifications>()
  let family: string | undefined
  let run: InputNotifications[number][] = []
  const flush = (): void => {
    const first = run[0]
    if (first !== undefined && run.length > 1) {
      groups.set(first.key, run)
      for (const notice of run.slice(1)) groups.set(notice.key, [])
    }
    run = []
  }
  for (const entry of entries) {
    const node = (entry.kind === 'node' ? readNode(entry.key) : undefined) as ChatNode | undefined
    if (node?.kind === 'assistant-step' && node.data.status === 'settled' && node.data.blocks.length === 0) continue
    if (node?.kind === 'turn-tail' && node.data.closing === null) continue
    if (node?.kind === 'turn-process' && node.data.toolCallCount === 0 && node.data.messageCount === 0 && node.data.subagentCount === 0
      && (node.location.kind === 'turn' || node.location.kind === 'step') && node.location.turn.end?.data.reason.kind === 'completed') continue
    const request = node?.kind === 'turn-trigger' ? executionRequestKind(node.data) : undefined
    const minute = node?.kind === 'turn-trigger' || node?.kind === 'context' ? Math.floor(node.data.time / 60_000) : undefined
    const next = request !== undefined ? `request:${minute}` : node?.kind === 'context' && canGroupContextNotification(node.data) ? `context:${minute}` : undefined
    if (next !== family || next === undefined) flush()
    family = next
    if ((node?.kind === 'turn-trigger' || node?.kind === 'context') && next !== undefined) run.push({ key: node.key, data: node.data })
  }
  flush()
  return groups
}
