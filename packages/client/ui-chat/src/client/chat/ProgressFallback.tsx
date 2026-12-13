/** One ephemeral status for unanswered checkpoints or a tool that outlasts the turn clock threshold. */
import { hasAssistantReplyContent } from '../contract/assistant-content.ts'
import { hasFailedToolResult, isRunningTool, type ChatNode } from '../contract/chat-nodes.ts'
import type { ChatFlowSlotProps } from '../contract/slots.ts'
import { progressRequest } from '../conversation-nodes/progress-request.ts'
import { activity } from '../conversation-nodes/process-activity.ts'
import { commandStatus } from '../conversation-nodes/process-recap.ts'
import css from './ChatView.module.css'

interface ProgressProps extends Pick<ChatFlowSlotProps, 'entries' | 'useChat' | 't'> {
  readonly turn: number
  readonly startTime: number
  readonly now: number
}

/**
 * Summarize only observed operations since the last response outside a process group.
 * @param props - active turn, rendered entries and the existing running clock.
 * @returns a system label, never an assistant message or a saved transcript entry.
 */
export function ProgressFallback({ turn, startTime, now, entries, useChat, t }: ProgressProps) {
  const nodes = useChat(snapshot => snapshot.nodes)
  const keys = useChat(snapshot => snapshot.locations.getTurn(turn))
  let since = startTime
  let anchor: string | undefined
  for (let index = entries.length - 1; index >= 0; index--) {
    const entry = entries[index]
    if (entry?.kind !== 'node' || entry.groupPart === 'reasoning') continue
    const node = nodes.get(entry.key) as ChatNode | undefined
    if (node?.kind === 'user') break
    if (node?.kind !== 'assistant-step') continue
    if (node.data.turn !== turn) break
    if (!hasAssistantReplyContent(node.data.blocks)) continue
    if (node.data.status === 'running') return null
    anchor = entry.key
    since = node.data.time
    break
  }

  let requestedAgain = false
  let results = 0
  let failures = 0
  let changes = 0
  let running: string | undefined
  let lastSuccess: string | undefined
  for (let index = keys.length - 1; index >= 0; index--) {
    const key = keys[index]
    if (key === undefined || key === anchor) break
    const node = nodes.get(key) as ChatNode | undefined
    if (node?.kind === 'context') requestedAgain ||= progressRequest(node.data.source) === 'progress-retry'
    if (node?.kind !== 'tool-call') continue
    const tool = node.data.root
    if (isRunningTool(tool)) {
      const kind = activity(tool.name)
      if (kind === 'questions') return null
      running ??= tool.phase === 'preparing' ? t(`message.stepProcess.prepare.${kind}`) : t(`message.stepProcess.${kind}`)
      continue
    }
    results++
    const status = commandStatus(tool)
    if (hasFailedToolResult(tool) || (status !== undefined && status.exitCode !== 0)) failures++
    else if (tool.name === 'apply_patch' || tool.name === 'edit' || tool.name === 'write') changes++
    else lastSuccess ??= t(`message.stepProcess.done.${activity(tool.name)}`)
  }
  if (!requestedAgain && now - since < 240_000) return null
  if (!results && !running) return null
  const parts = [t('chat.progress.system')]
  if (results) parts.push(t('chat.progress.results', { count: results }))
  if (changes) parts.push(t('chat.progress.changes', { count: changes }))
  if (failures) parts.push(t('chat.progress.failed', { count: failures }))
  if (!changes && lastSuccess) parts.push(lastSuccess)
  if (running) parts.push(running)
  return <span className={css.progressFallback} data-progress-fallback>{parts.join(' · ')}</span>
}
