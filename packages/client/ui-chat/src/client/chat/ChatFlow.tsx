/** Ordered Chat rows, local echoes, and running status share the flow slot's parent. */
import { memo, useEffect, useMemo, useState, useSyncExternalStore, type ReactElement } from 'react'
import type { PendingSubmission } from '@deepseek-ai/dsh-api-session-controller/client'
import { assertNever } from '@deepseek-ai/dsh-util-values'
import type { ChatFlowSlotProps } from '../contract/slots.ts'
import { ChatNodeSeat } from './ChatNodeSeat.tsx'
import { ChatGroupSeat } from './ChatGroupSeat.tsx'
import { PendingSteeringBubble, PendingSubmissionBubble } from './MessageItem.tsx'
import { chatRenderKey } from './render-entry.ts'
import { RunningStatus } from './RunningStatus.tsx'
import { inputNotificationGroups } from './notification-groups.ts'

function subscribeIdle(): () => void {
  return () => {}
}

/** A local submission echo, or a Host-pending steering item without a local submission. */
type PendingInput = ChatFlowSlotProps['pendingInputs'][number]

/** Whether the echo is a local submission rather than a Host-pending steering item. */
function isLocalSubmission(item: PendingInput): item is PendingSubmission {
  return 'requestId' in item
}

/** Whether the echo is a local submission that opens a new Turn. */
function isTranscriptEcho(item: PendingInput): boolean {
  return isLocalSubmission(item) && item.placement === 'transcript'
}

// The browser keeps find, selection and anchors intact while skipping offscreen
// layout. A measured height avoids guessing the size of tables and wrapped text.
function observeHistory(): IntersectionObserver | undefined {
  if (typeof IntersectionObserver === 'undefined') return undefined
  return new IntersectionObserver((changes) => {
    for (const { target, isIntersecting, boundingClientRect } of changes) {
      if (!(target instanceof HTMLElement) || !target.hasAttribute('data-chat-history-row')) continue
      const height = boundingClientRect.height
      if (!isIntersecting && height > 0 && !target.hasAttribute('data-chat-motion')) {
        target.style.setProperty('--dsh-history-height', `${String(height)}px`)
        target.setAttribute('data-chat-offscreen', '')
      } else {
        target.removeAttribute('data-chat-offscreen')
        target.style.removeProperty('--dsh-history-height')
      }
    }
  })
}

// Native find needs the full searchable tree before it can dispatch beforematch.
function useDeferredHistory(large: boolean): boolean {
  const [searchable, setSearchable] = useState(false)
  useEffect(() => {
    if (!large || searchable) return
    const onFind = (event: KeyboardEvent) => {
      if (event.key === 'F3' || ((event.ctrlKey || event.metaKey) && ['f', 'g'].includes(event.key.toLowerCase()))) {
        setSearchable(true)
      }
    }
    window.addEventListener('keydown', onFind, true)
    return () => { window.removeEventListener('keydown', onFind, true) }
  }, [large, searchable])
  return large && !searchable
}

/** Render native keyed rows while compacting adjacent generic execution notices. */
export const ChatFlow = memo(function ChatFlow({
  entries, pendingInputs, lastInputTurn, deferCollapse,
  sessionId, useSession, useSessions, useChat, useChatNode, useChatNodeBottom,
  useChatNodeProcess, useChatGroup, useChatProcessStatus, usePresentation,
  useConnectionState, useProjection,
  useStore, actions, renderSlot, renderSlotChain, renderFactorySlot, t, useGroupAction, useGroupHeaderAction,
  cwd, openFile, inspectCall, inspectRequest, forkAt, loadImage, readOnly, expandProcess,
}: ChatFlowSlotProps) {
  const nodeStore = useChat(snapshot => snapshot.nodes)
  const longHistory = useChat(snapshot => snapshot.order.length > 48)
  const deferHistory = useDeferredHistory(longHistory)
  const history = useMemo(observeHistory, [])
  useEffect(() => () => { history?.disconnect() }, [history])
  const running = useSession(snapshot => snapshot.running)
  const timing = useProjection('requestTiming')
  const budget = useProjection('contextBudget')
  const assistant = useChat((snapshot) => {
    const open = timing?.open
    if (!open) return undefined
    const turn = snapshot.timeline.turns.get(open.turn)
    return turn?.steps.find(step => step.step === open.step)?.data.source('assistant-step')
  })
  const streaming = useSyncExternalStore(assistant?.subscribe ?? subscribeIdle,
    () => Boolean(assistant?.getSnapshot()?.blocks.length))
  const parentSessionId = useSession(snapshot => snapshot.subagent?.address.parentSessionId)
  const agentPreset = useSessions((snapshot) => {
    const preset = snapshot.byId[sessionId]?.projectionValues?.agentPreset
    return typeof preset === 'string' ? preset : undefined
  })
  const disconnected = useConnectionState(state => state === 'disconnected' || state === 'connecting')
  const latestTurnAnchor = useChat(snapshot => snapshot.navigation.items().at(-1)?.anchorKey)
  const runningStartTime = useChatNode(latestTurnAnchor ?? '', (node) => {
    const location = node?.location
    return location?.kind === 'turn' || location?.kind === 'step'
      ? location.turn.status === 'open' ? location.turn.start?.time : undefined
      : undefined
  })
  const latestTurnOpen = useChatNode(latestTurnAnchor ?? '', (node) => {
    const location = node?.location
    return (location?.kind === 'turn' || location?.kind === 'step') && location.turn.status === 'open'
  })
  const holding = !running && latestTurnOpen
  const seatProps = {
    nodeStore, useChatNode, useChatNodeBottom, useChatNodeProcess, usePresentation,
    useStore, actions, renderSlot, renderSlotChain, t, useGroupAction, deferCollapse, agentPreset, parentSessionId,
    cwd, openFile, inspectCall, inspectRequest, forkAt, loadImage, readOnly, expandProcess,
  }
  const notifications = inputNotificationGroups(entries, key => nodeStore.get(key))
  const rows = entries.map((entry): ReactElement => {
    switch (entry.kind) {
      case 'node': {
        const details = notifications.get(entry.key)
        return <ChatNodeSeat {...seatProps} history={history} key={chatRenderKey(entry)} nodeKey={entry.key}
          {...details === undefined ? {} : { inputNotifications: details }}
          {...entry.groupPart === undefined ? {} : { groupPart: entry.groupPart }} />
      }
      case 'group':
        return <ChatGroupSeat {...seatProps} deferHistory={deferHistory} renderFactorySlot={renderFactorySlot}
          key={chatRenderKey(entry)} groupKey={entry.key}
          useChatGroup={useChatGroup} useChatProcessStatus={useChatProcessStatus} useGroupHeaderAction={useGroupHeaderAction} />
      default:
        return assertNever(entry)
    }
  })
  // Transcript echoes open the running Turn and precede the status; steering
  // and Inbox echoes follow it, so the status stays on the running Turn's tail.
  // The first transcript echo opens the next Turn, whose first claim takes the
  // steering already pending ahead of it before that prompt; those echoes lead
  // the same Turn in claim order.
  const firstTranscript = pendingInputs.findIndex(isTranscriptEcho)
  const leadingRows: ReactElement[] = []
  const openingRows: ReactElement[] = []
  const pendingRows: ReactElement[] = []
  for (const [index, item] of pendingInputs.entries()) {
    const row = isLocalSubmission(item)
      ? <PendingSubmissionBubble key={item.requestId} submission={item}
        loadImage={loadImage} renderFactorySlot={renderFactorySlot} t={t} />
      : <PendingSteeringBubble key={item.id} content={item.content}
        loadImage={loadImage} renderFactorySlot={renderFactorySlot} t={t} />
    if (index <= firstTranscript) leadingRows.push(row)
    else if (isTranscriptEcho(item)) openingRows.push(row)
    else pendingRows.push(row)
  }
  const tail = entries.at(-1)
  const node = tail?.kind === 'node' ? nodeStore.get(tail.key) : undefined
  // An empty opening control follows the echoes that lead its Turn.
  // All rows share this keyed list so inserting the control keeps the echoes mounted.
  if (node?.kind === 'turn-process' && node.location.kind === 'turn'
    && node.location.turn.status === 'open' && node.location.turn.turn !== lastInputTurn) {
    rows.splice(rows.length - 1, 0, ...leadingRows.splice(0))
  }
  // Rows enter before the keyed status and echoes after it, so React never moves its DOM node. The
  // running bit and the Turn's end arrive separately: after the bit clears, an open latest Turn keeps
  // the status slot (hidden) until its actions row takes the slot in the same commit.
  return [
    ...rows, ...leadingRows, ...openingRows,
    ...running || holding ? [<RunningStatus key="running" startTime={runningStartTime} paused={disconnected}
      timing={timing} compactingSince={budget?.compactingSince} streaming={streaming}
      holding={holding} t={t} />] : [],
    ...pendingRows,
  ]
})
