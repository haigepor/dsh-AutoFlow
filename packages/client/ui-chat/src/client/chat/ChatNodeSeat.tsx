import { memo, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { reportsMilestone } from '@deepseek-ai/dsh-commentary-guidance/shared'
import { JsonBlock } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { ConversationLocationDataStore, ConversationTurnDataMap } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { ChatInputPresentationOwnerProps, ChatNodeHookContext, ChatNodeOwnerProps, ChatFlowSlotProps, UsePresentation } from '../contract/slots.ts'
import { hasAssistantReplyContent } from '../contract/assistant-content.ts'
import type { ChatNode } from '../contract/chat-nodes.ts'
import type { ChatNodeStore } from '../contract/snapshot.ts'
import { isAtOrOutside } from '../contract/group-tree.ts'
import { turnProcessAlwaysOpen } from '../contract/turn-process.ts'
import { turnProcessOpen } from '../stores.ts'
import { hiddenOrCollapsing } from './flow-motion.ts'
import { stepRunsGrouped } from './step-process.ts'
import css from './ChatView.module.css'

interface ChatNodeSeatProps extends ChatNodeOwnerProps, Pick<ChatInputPresentationOwnerProps, 'agentPreset' | 'parentSessionId'> {
  readonly expandProcess?: boolean | undefined
  readonly history?: IntersectionObserver | undefined
  readonly nodeKey: string
  /** A replaced Builder must rebind keyed hooks even when references and keys survive. */
  readonly nodeStore: ChatNodeStore
  readonly useChatNode: ChatFlowSlotProps['useChatNode']
  readonly useChatNodeProcess: ChatFlowSlotProps['useChatNodeProcess']
  readonly usePresentation: UsePresentation
  readonly useStore: ChatFlowSlotProps['useStore']
  readonly actions: ChatFlowSlotProps['actions']
  readonly renderSlot: ChatFlowSlotProps['renderSlot']
  readonly renderSlotChain: ChatFlowSlotProps['renderSlotChain']
  readonly t: ChatFlowSlotProps['t']
  readonly useChatNodeBottom: ChatFlowSlotProps['useChatNodeBottom']
  readonly deferCollapse: boolean
  readonly useGroupAction: ChatFlowSlotProps['useGroupAction']
}

type RoutedChatNodeOwner = {
  [Kind in ChatNode['kind']]: ChatNodeOwnerProps & { readonly node: ChatNode<Kind> }
}[ChatNode['kind']]

function turnDataOf(node: ChatNode | undefined): ConversationLocationDataStore<ConversationTurnDataMap> | undefined {
  const location = node?.location
  return location?.kind === 'turn' || location?.kind === 'step' ? location.turn.data : undefined
}

function turnOf(node: ChatNode | undefined): number | undefined {
  const location = node?.location
  return location?.kind === 'turn' || location?.kind === 'step' ? location.turn.turn : undefined
}

type LogicalGroupNodeProps = Pick<ChatNodeSeatProps, 'cwd' | 'openFile' | 'inspectCall' | 'forkAt' | 'readOnly'
  | 'loadImage' | 'useChatNode' | 'useGroupAction' | 'usePresentation' | 'renderSlot'> & {
    readonly nodeKey: string
    readonly groupPart: 'logical-process-heading' | 'logical-process-summary' | 'logical-process-actions'
    | 'logical-section-heading' | 'logical-section-summary'
    readonly fallback?: ReactNode
  }

/** Render owner-defined group copy without duplicating the marker's transcript row. */
export const ChatLogicalGroupNode = memo(function ChatLogicalGroupNode({
  nodeKey, groupPart, fallback, cwd, openFile, inspectCall, forkAt, readOnly, loadImage,
  useChatNode, useGroupAction, usePresentation, renderSlot,
}: LogicalGroupNodeProps) {
  const node = useChatNode(nodeKey) as ChatNode | undefined
  const [disclosureReset] = useState(() => createSnapshotStore(0))
  const turnData = turnDataOf(node)
  const hookContext = useMemo<ChatNodeHookContext>(
    () => ({ turnData, disclosureReset, useGroupAction, usePresentation }), [turnData, disclosureReset, useGroupAction, usePresentation],
  )
  if (node === undefined) return fallback
  const owner = { node, groupPart, cwd, openFile, inspectCall, forkAt, readOnly, loadImage } as RoutedChatNodeOwner
  return renderSlot('conversation.chat.node', owner, { entryKey: node.kind, hookContext, fallback })
})

/**
 * Subscribe, apply Turn-process visibility, and dispatch one stable Context key.
 * Policy reads select this seat's own conclusion, so a mode change re-renders
 * only seats whose visibility actually changes.
 */
export const ChatNodeSeat = memo(function ChatNodeSeat({
  nodeKey, groupPart, useChatNode, useChatNodeProcess, usePresentation,
  cwd, openFile, inspectCall, inspectRequest, forkAt, readOnly,
  loadImage, useStore, actions, renderSlot, renderSlotChain, t, useChatNodeBottom, deferCollapse, useGroupAction,
  agentPreset, parentSessionId, inputNotifications, expandProcess, history,
}: ChatNodeSeatProps) {
  const bottom = useChatNodeBottom(nodeKey)
  const node = useChatNode(nodeKey)
  const routedNode = node as ChatNode | undefined
  const turn = turnOf(routedNode)
  const processPresentation = useChatNodeProcess(nodeKey)
  const processSpec = processPresentation?.spec
  const choice = useStore(state => processSpec === undefined ? undefined : turnProcessOpen(state, processSpec))
  const storedOpen = choice ?? (processSpec !== undefined && bottom === true && deferCollapse)
  const liveProcess = processPresentation !== undefined && !processPresentation.turnClosed
  const interleavedInput = processPresentation?.hasInterleavedInput === true
  const alwaysOpen = liveProcess || interleavedInput || turnProcessAlwaysOpen(routedNode)
  const processOpen = alwaysOpen || storedOpen
  const setOpen = useCallback((open: boolean) => {
    if (processSpec !== undefined && !alwaysOpen) {
      actions.setTurnProcessOpen(processSpec.turn, processSpec.answerStep ?? 0, open)
    }
  }, [actions, processSpec, alwaysOpen])
  const foldCompleted = usePresentation(policy => policy.foldCompletedTurns) && !expandProcess && processPresentation?.compact !== true
  const foldedReplies = usePresentation(policy => policy.foldedReplies)
  const keepReplies = foldedReplies === 'all'
  // A loaded end makes a partial historical Turn eligible without its start.
  const processWindowReady = processSpec !== undefined
    && processPresentation !== undefined
    && foldCompleted
    && processPresentation.turn === processSpec.turn
    && (processPresentation.turnStarted || processPresentation.turnClosed)
  // Only standalone replies can survive the outer fold. Their reasoning stays in the work details.
  const replyRow = routedNode?.kind === 'assistant-step'
    && groupPart !== 'reasoning'
    && hasAssistantReplyContent(routedNode.data.blocks)
    && (keepReplies || (foldedReplies === 'milestones' && !liveProcess && groupPart === 'response'
      && reportsMilestone(routedNode.data.blocks.flatMap(block => block.kind === 'text' ? [block.text] : []).join(''))))
  const processMember = routedNode !== undefined
    && processWindowReady
    && !replyRow
    && groupPart !== 'process-result'
    && !isAtOrOutside(routedNode, 'turn')
    && routedNode.anchorSeq >= processSpec.processStartSeq
    && (liveProcess || processSpec.answerAnchorSeq === null || routedNode.anchorSeq < processSpec.answerAnchorSeq
      || (groupPart === 'reasoning' && routedNode.kind === 'assistant-step' && routedNode.data.step === processSpec.answerStep))
  const processAnswer = routedNode !== undefined
    && processWindowReady
    && !liveProcess
    && groupPart !== 'reasoning'
    && routedNode.kind === 'assistant-step'
    && routedNode.data.step === processSpec.answerStep
  const ownsDisclosure = routedNode?.kind === 'turn-process' || processAnswer || replyRow
  const foldable = processWindowReady
    && (liveProcess || processMember || ownsDisclosure)
  const turnProcess = useMemo(() => processSpec === undefined
    ? undefined
    : {
      spec: processSpec,
      foldable,
      hasContent: !interleavedInput && (processSpec.inlineReasoning || (keepReplies
        ? processPresentation?.hasNonReplyProcess === true
        : processPresentation?.hasExternalProcess === true)),
      ...processPresentation?.hasToolError ? { hasToolError: processPresentation.hasToolError } : {},
      open: processOpen,
      setOpen,
    }, [
    foldable, interleavedInput, keepReplies, processOpen, processSpec,
    processPresentation?.hasExternalProcess, processPresentation?.hasNonReplyProcess, processPresentation?.hasToolError, setOpen,
  ])
  const controllerInactive = routedNode?.kind === 'turn-process'
    && foldCompleted && !foldable
  const processHidden = controllerInactive || (foldable && processMember && !processOpen)
  const revealProcess = useCallback(() => {
    if (processMember) setOpen(true)
  }, [processMember, setOpen])
  const truncatedLabel = useCallback((total: number) => t('json.truncated', { total }), [t])
  const wrapperRef = useGroupAction(processHidden, revealProcess, choice !== undefined)
  const [disclosureReset] = useState(() => createSnapshotStore(0))
  const turnData = turnDataOf(routedNode)
  const hookContext = useMemo<ChatNodeHookContext>(
    () => ({ turnData, disclosureReset, useGroupAction, usePresentation }),
    [turnData, disclosureReset, useGroupAction, usePresentation],
  )
  useEffect(() => {
    if (processMember && processHidden && wrapperRef.current !== null && hiddenOrCollapsing(wrapperRef.current)) {
      disclosureReset.set(disclosureReset.getSnapshot() + 1)
    }
  }, [processMember, processHidden, wrapperRef, disclosureReset])
  const turnStatus = routedNode?.location.kind === 'turn' || routedNode?.location.kind === 'step'
    ? routedNode.location.turn.status
    : undefined
  const historical = !bottom && turnStatus !== 'open' && !processMember && (routedNode?.kind === 'user'
    || (routedNode?.kind === 'assistant-step' && groupPart !== 'reasoning' && routedNode.data.status === 'settled'))
  useEffect(() => {
    const row = wrapperRef.current
    if (!historical || !history || !row) return
    history.observe(row)
    return () => {
      history.unobserve(row)
      row.removeAttribute('data-chat-offscreen')
      row.style.removeProperty('--dsh-history-height')
    }
  }, [historical, history, wrapperRef])
  const stepRunsGroupedHere = usePresentation(policy =>
    stepRunsGrouped(policy.stepGrouping, turnStatus === 'open', bottom === true && deferCollapse))
  const owner = useMemo<ChatNodeOwnerProps | null>(() => node === undefined
    ? null
    : {
      ...groupPart === undefined ? {} : { groupPart },
      cwd,
      openFile,
      inspectCall,
      inspectRequest,
      forkAt,
      readOnly,
      loadImage,
      turnProcess,
      stepRunsGrouped: stepRunsGroupedHere,
      ...(inputNotifications === undefined ? {} : { inputNotifications }),
    }, [
    node, groupPart, cwd, openFile, inspectCall, inspectRequest, forkAt, readOnly,
    loadImage, turnProcess, inputNotifications, stepRunsGroupedHere,
  ])
  const quiet = usePresentation(policy => policy.mode === 'compact' || policy.mode === 'standard')
  if (quiet && routedNode?.kind === 'context' && routedNode.data.producer.label === 'commentary-guidance'
    && inputNotifications === undefined) return null
  if (routedNode === undefined || owner === null || inputNotifications?.length === 0
    || (routedNode.kind === 'turn-process'
      && (processPresentation?.compact === true || processPresentation?.quietCompletion === true))) return null
  // Runtime dispatch owns the correlation: every Node's discriminant is the
  // keyed-slot entry passed alongside that same Node. TypeScript does not
  // distribute an object containing a union into a union of objects itself.
  const routedOwner = { ...owner, node: routedNode } as RoutedChatNodeOwner
  // TurnProcessNodeView shows nothing until the Turn ends, and an empty row takes no spacing.
  const empty = routedNode.kind === 'turn-process' && turnStatus !== 'closed'
  // Messages of earlier exchanges show their actions on hover or focus.
  const earlierInput = (routedNode.kind === 'user' || routedNode.kind === 'steering') && bottom !== true
  const flowKey = groupPart === undefined || groupPart === 'response' ? routedNode.key : JSON.stringify([routedNode.key, groupPart])
  const content = renderSlot('conversation.chat.node', routedOwner, {
    entryKey: routedNode.kind,
    hookContext,
    fallback: (
      <JsonBlock
        label={t('message.unknownSurface', { type: routedNode.kind })}
        payload={routedNode.data}
        truncatedLabel={truncatedLabel}
      />
    ),
  })
  const input = routedNode.kind === 'user' || routedNode.kind === 'steering'
    || routedNode.kind === 'turn-trigger' || routedNode.kind === 'context'
  return (
    <div
      ref={wrapperRef}
      className={css.flowItem}
      data-chat-anchor-key={flowKey}
      data-chat-flow-key={flowKey}
      data-chat-paging-anchor={routedNode.kind !== 'turn-process' || undefined}
      data-chat-node-key={routedNode.key}
      data-chat-group-part={groupPart}
      data-chat-flow-kind={routedNode.kind}
      data-chat-history-row={historical || undefined}
      data-chat-empty={empty || undefined}
      data-chat-steering-batch={routedNode.kind === 'steering' && routedNode.data.batchStart === true ? 'start' : undefined}
      data-actions-reveal={earlierInput ? 'hover' : undefined}
      data-chat-turn={turn}
      data-turn-process-member={processMember || undefined}
      data-turn-process-hidden={processHidden || undefined}
    >
      {input ? renderSlotChain('conversation.chat.input.presentation', {
        input: routedNode.data, loadImage, agentPreset, parentSessionId,
      }, { fallback: content }) : content}
    </div>
  )
})
