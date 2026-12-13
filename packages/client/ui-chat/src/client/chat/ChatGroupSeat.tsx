/** Stable process container; display policy changes visibility, never member parents. */
import { memo, useCallback, useEffect, useId, useRef, useState, type ComponentProps, type ReactNode } from 'react'
import {
  IconCheckCircleOutlineRegular, IconWarningOutlineRegular, IconClockOutlineRegular, IconAgentPresetOutlineRegular,
  IconApiOutlineRegular, IconBrowseOutlineRegular, IconChevronDownOutlineRegular,
  IconChevronRightOutlineRegular, IconCodeOutlineRegular, IconContextInjectionOutlineRegular, IconEditOutlineRegular,
  IconGlobeOutlineRegular, IconPlanOutlineRegular, IconQuestionOutlineRegular, IconSearchOutlineRegular, IconSparkleRegular,
  IconThinkOutlineRegular, IconPluginPinwheelOutlineRegular, LinkIconRegular, TextShimmer,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { GroupKey, NodeReference } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { LogicalProcessSection, ProcessActivity, RunningProcessActivity } from '../contract/process-groups.ts'
import type { ChatStoreState } from '../contract/store.ts'
import type { ChatFlowSlotProps } from '../contract/slots.ts'
import { turnProcessOpen } from '../stores.ts'
import { ChatLogicalGroupNode, ChatNodeSeat } from './ChatNodeSeat.tsx'
import { hiddenOrCollapsing } from './flow-motion.ts'
import { chatRenderKey } from './render-entry.ts'
import { processTitle, stepRunsGrouped, thinkingTitle } from './step-process.ts'
import { useDisclosure } from './use-disclosure.ts'
import { useProcessScroll } from './use-process-scroll.ts'
import { inputNotificationGroups } from './notification-groups.ts'
import css from './ChatGroupSeat.module.css'

type SeatProps = Omit<ComponentProps<typeof ChatNodeSeat>, 'nodeKey' | 'groupPart'>
type ChatGroupSeatProps = SeatProps & Pick<ChatFlowSlotProps, 'renderFactorySlot'> & {
  readonly groupKey: GroupKey
  readonly useChatGroup: ChatFlowSlotProps['useChatGroup']
  readonly useChatProcessStatus: ChatFlowSlotProps['useChatProcessStatus']
  readonly useGroupHeaderAction: ChatFlowSlotProps['useGroupHeaderAction']
}
const PROCESS_TITLE_MINIMUM_MS = 150

type ProcessTitleActivity = ProcessActivity | 'thinking'

interface LiveProcessTitle {
  readonly activity: RunningProcessActivity | 'thinking'
  readonly detail: string
  readonly preparing: boolean
  /** Thinking title composed from the counts when this title was desired; empty while a tool is live. */
  readonly thinking: string
}

const PROCESS_ICONS: Record<ProcessTitleActivity, ReactNode> = {
  thinking: <IconThinkOutlineRegular />,
  read: <IconBrowseOutlineRegular size={14} />,
  readImage: <LinkIconRegular kind="image" />,
  search: <IconSearchOutlineRegular size={14} />,
  edit: <IconEditOutlineRegular size={14} />,
  write: <IconEditOutlineRegular size={14} />,
  commands: <IconApiOutlineRegular size={14} />,
  code: <IconCodeOutlineRegular size={14} />,
  webSearch: <IconGlobeOutlineRegular />,
  webFetch: <IconBrowseOutlineRegular size={14} />,
  subagents: <IconAgentPresetOutlineRegular size={14} />,
  plan: <IconPlanOutlineRegular />,
  questions: <IconQuestionOutlineRegular />,
  tools: <IconSparkleRegular size={14} />,
  context: <IconContextInjectionOutlineRegular size={14} />,
}

function sameLiveProcessTitle(left: LiveProcessTitle, right: LiveProcessTitle): boolean {
  return left.activity === right.activity && left.detail === right.detail && left.preparing === right.preparing
    && left.thinking === right.thinking
}

function useStableLiveProcessTitle(desired: LiveProcessTitle, active: boolean): LiveProcessTitle {
  const [displayed, setDisplayed] = useState(desired)
  const displayedRef = useRef(displayed)
  const desiredRef = useRef(desired)
  const displayedAtRef = useRef(Date.now())
  useEffect(() => {
    desiredRef.current = desired
    if (!active || sameLiveProcessTitle(displayedRef.current, desired)) return
    const remaining = PROCESS_TITLE_MINIMUM_MS - (Date.now() - displayedAtRef.current)
    const commit = (): void => {
      const next = desiredRef.current
      displayedRef.current = next
      displayedAtRef.current = Date.now()
      setDisplayed(next)
    }
    if (remaining <= 0) {
      commit()
      return
    }
    const timer = setTimeout(commit, remaining)
    return () => { clearTimeout(timer) }
  }, [active, desired.activity, desired.detail, desired.preparing, desired.thinking])
  return active ? displayed : desired
}


const GroupMembers = memo(function GroupMembers({ members, compactNotifications, ...props }: SeatProps & {
  readonly members: readonly NodeReference[]
  readonly compactNotifications: boolean
}) {
  // Logical sections separate owner rows from execution, so their remaining adjacency is not transcript adjacency.
  const notifications = compactNotifications ? inputNotificationGroups(members, key => props.nodeStore.get(key)) : undefined
  return members.map((member) => {
    const details = notifications?.get(member.key)
    return <ChatNodeSeat {...props} key={chatRenderKey(member)} nodeKey={member.key}
      {...details === undefined ? {} : { inputNotifications: details }}
      {...member.groupPart === undefined ? {} : { groupPart: member.groupPart }} />
  })
})

const LogicalExecutionRows = memo(function LogicalExecutionRows({ members, ...props }: SeatProps & {
  readonly members: readonly NodeReference[]
}) {
  const { expanded, setExpanded, toggle } = useDisclosure()
  const id = useId()
  const reveal = useCallback(() => setExpanded(true), [setExpanded])
  const ref = props.useGroupAction(!expanded, reveal, true)
  return <div data-chat-logical-details>
    <button type="button" className={`${css.title} ${css.logicalDetailsTitle}`} aria-expanded={expanded} aria-controls={id}
      onClick={(event) => { event.currentTarget.focus(); toggle() }}>
      <span className={css.leading} aria-hidden="true"><IconCodeOutlineRegular size={14} /></span>
      {props.t('message.logicalSection.details')}
      <span className={css.logicalChevron} aria-hidden="true"><IconChevronRightOutlineRegular size={12} /></span>
    </button>
    <div ref={ref} id={id} className={css.content}>
      <GroupMembers {...props} members={members} compactNotifications={false} />
    </div>
  </div>
})

const LogicalSection = memo(function LogicalSection({ section, ...props }: SeatProps & {
  readonly section: LogicalProcessSection
}) {
  const { expanded, setExpanded, toggle } = useDisclosure()
  const id = useId()
  const reveal = useCallback(() => setExpanded(true), [setExpanded])
  const ref = props.useGroupAction(!expanded, reveal, true)
  const evidence: NodeReference[] = []
  const execution: NodeReference[] = []
  for (const member of section.members) {
    const rows = section.directMembers.has(member.key) ? evidence : execution
    rows.push(member)
  }
  return <section className={css.logicalSection} data-chat-logical-section
    data-chat-logical-section-error={section.hasToolError || undefined}>
    <button type="button" className={`${css.title} ${css.logicalSectionTitle}`} aria-expanded={expanded} aria-controls={id}
      aria-labelledby={`${id}-label${section.hasToolError ? ` ${id}-error` : ''}`} aria-describedby={`${id}-summary`}
      onClick={(event) => { event.currentTarget.focus(); toggle() }}>
      <span className={`${css.leading} ${css.logicalChevron}`} aria-hidden="true">
        <IconChevronRightOutlineRegular size={14} />
      </span>
      <span className={css.logicalSectionText}>
        <span id={`${id}-label`}>
          <ChatLogicalGroupNode {...props} nodeKey={section.marker} groupPart="logical-section-heading"
            fallback={props.t('message.logicalSection.details')} />
        </span>
        <span className={css.logicalSectionSeparator} aria-hidden="true">·</span>
        <span id={`${id}-summary`} className={css.logicalSectionSummary}>
          <ChatLogicalGroupNode {...props} nodeKey={section.marker} groupPart="logical-section-summary" />
        </span>
      </span>
      {section.hasToolError && <span id={`${id}-error`} className={css.errorStatus} data-chat-logical-section-error-label>{props.t('message.toolError')}</span>}
    </button>
    <div ref={ref} id={id} className={`${css.content} ${css.logicalSectionContent}`} data-chat-logical-section-body>
      <GroupMembers {...props} members={evidence} compactNotifications={false} />
      {execution.length > 0 && <LogicalExecutionRows {...props} members={execution} />}
    </div>
  </section>
})

const ProcessGroupHeader = memo(function ProcessGroupHeader({
  groupKey, useChatGroup, usePresentation, renderSlot, t, open, bodyId, toggle,
}: {
  readonly groupKey: GroupKey
  readonly useChatGroup: ChatFlowSlotProps['useChatGroup']
  readonly usePresentation: ChatFlowSlotProps['usePresentation']
  readonly renderSlot: ChatFlowSlotProps['renderSlot']
  readonly t: ChatFlowSlotProps['t']
  readonly open: boolean
  readonly bodyId: string
  readonly toggle: () => void
}) {
  const data = useChatGroup(groupKey, group => group?.data)
  const detailed = usePresentation(policy => data?.closed === false && policy.liveProcessDetail)
  const previewReasoning = usePresentation(policy => policy.settledReasoningPreview)
  const live = useStableLiveProcessTitle({
    activity: data?.summary.running ?? 'thinking',
    detail: data?.summary.running === undefined && !previewReasoning ? '' : data?.summary.runningDetail ?? '',
    preparing: data?.summary.preparing === true,
    thinking: data === undefined || data.closed || data.summary.running !== undefined ? '' : thinkingTitle(data.summary, t),
  }, data !== undefined && !data.closed)
  if (data === undefined) return null
  const label = data.closed ? processTitle(data.summary, t)
    : live.preparing ? t(`message.stepProcess.prepare.${live.activity === 'thinking' ? 'tools' : live.activity}`)
      : live.activity === 'thinking' ? live.thinking : t(`message.stepProcess.${live.activity}`)
  const detail = detailed && !data.closed ? live.detail : ''
  const title = detail === '' ? label : `${label}${t('message.turnProcess.separator')}${detail}`
  const outcome = data.summary.outcome
  const activity = !data.closed ? live.activity
    : outcome === 'dependencies' || outcome === 'structure' ? 'read'
      : outcome === 'editedTested' || outcome === 'files' ? 'edit'
        : data.summary.counts[0]?.kind ?? 'thinking'
  const renderLeadingIcon = (icon: ReactNode) => (
    <span className={css.leading} aria-hidden="true" data-step-process-icon>{icon}</span>
  )
  const integration = data.closed ? data.summary.integrations?.[0] : undefined
  const icon = data.closed && (outcome === 'passed' || outcome === 'retried') ? <IconCheckCircleOutlineRegular size={14} />
    : data.closed && outcome === 'failed' ? <IconWarningOutlineRegular size={14} />
      : data.closed && outcome === 'background' ? <IconClockOutlineRegular size={14} />
        : integration === 'GitHub' ? <LinkIconRegular kind="url" href="https://github.com" />
          : integration === 'Playwright' ? <IconGlobeOutlineRegular size={14} />
            : integration ? <IconPluginPinwheelOutlineRegular size={14} /> : PROCESS_ICONS[activity]
  const fallback = <>
    {renderLeadingIcon(icon)}
    <TextShimmer active={!data.closed}>
      <TextShimmer className={css.label}>{title}</TextShimmer>
    </TextShimmer>
  </>
  const tool = data.lastTool
  const toolName = tool === undefined ? undefined : 'phase' in tool ? tool.name : tool.call?.name ?? tool.name
  return (
    <button type="button" className={css.title} aria-expanded={open} aria-controls={bodyId}
      data-process-activity={activity} onClick={(event) => { event.currentTarget.focus(); toggle() }}>
      {tool !== undefined && toolName != null ? renderSlot('conversation.chat.process.status', {
        turn: data.turn, tool, closed: data.closed, fallback, renderLeadingIcon,
      }, { entryKey: toolName, fallback }) : fallback}
      {data.closed && data.summary.hasToolError && <span className={css.errorStatus}>{t('message.toolError')}</span>}
      <span className={css.chevron} aria-hidden="true" data-step-process-chevron><IconChevronDownOutlineRegular size={14} /></span>
    </button>
  )
})

/** Render a process group with local disclosure and the existing outer-Turn visibility. */
export const ChatGroupSeat = memo(function ChatGroupSeat({ groupKey, useChatGroup, useGroupHeaderAction, ...props }: ChatGroupSeatProps) {
  const members = useChatGroup(groupKey, group => group?.members)
  const images = useChatGroup(groupKey, group => group?.data.summary.images)
  const quiet = props.usePresentation(policy => policy.mode === 'compact' || policy.mode === 'standard')
  const turn = useChatGroup(groupKey, group => group?.data.turn)
  const closed = useChatGroup(groupKey, group => group?.data.closed)
  const logicalMarker = useChatGroup(groupKey, group => group?.data.logicalMarker)
  const contextSummary = useChatGroup(groupKey, group => group?.data.summary.counts[0]?.kind === 'context')
  const logicalSections = useChatGroup(groupKey, group => group?.data.logicalSections)
  const hasToolError = useChatGroup(groupKey, group => group?.data.summary.hasToolError === true)
  const toolName = useChatGroup(groupKey, (group) => {
    const tool = group?.data.lastTool
    return tool === undefined ? undefined : 'phase' in tool ? tool.name : tool.call?.name ?? tool.name
  })
  const featureStatus = props.useChatProcessStatus(toolName ?? '') && toolName !== undefined
  const foldCompleted = props.usePresentation(policy => policy.foldCompletedTurns) && !props.expandProcess
  const { expanded: open, setExpanded: setOpen } = useDisclosure()
  const firstKey = members?.[0]?.key ?? ''
  const contextOnly = props.useChatNode(firstKey, node => node?.kind === 'context') && contextSummary && logicalMarker === undefined
  const bottom = props.useChatNodeBottom(firstKey)
  const deferCollapse = bottom === true && props.deferCollapse
  const presentation = props.useChatNodeProcess(firstKey)
  const turnLocation = props.useChatNode(firstKey, (node) => {
    const location = node?.location
    return location?.kind === 'turn' || location?.kind === 'step' ? location.turn : undefined
  })
  // Detailed keeps the latest completed Turn flat, like a running one, until the next input.
  const grouped = props.usePresentation(policy => !props.expandProcess && !contextOnly
    && (logicalMarker !== undefined || presentation?.compact === true || featureStatus
      || stepRunsGrouped(policy.stepGrouping, turnLocation?.status === 'open', deferCollapse)))
  const reason = turnLocation?.end?.data.reason.kind
  const alwaysOpen = presentation?.turnClosed === false || presentation?.hasInterleavedInput === true
    || reason === 'aborted' || reason === 'interrupted' || reason === 'error'
  const spec = presentation?.spec
  const selectOpen = useCallback((state: Readonly<ChatStoreState>) => spec !== undefined
    && turnProcessOpen(state, spec, deferCollapse), [spec, deferCollapse])
  const storedOpen = props.useStore(selectOpen)
  const outerHidden = foldCompleted && presentation?.turnClosed === true && spec !== undefined
    && logicalMarker === undefined && presentation.compact !== true && !alwaysOpen && !storedOpen
  const revealOuter = useCallback(() => {
    if (spec !== undefined && !alwaysOpen) props.actions.setTurnProcessOpen(spec.turn, spec.answerStep ?? 0, true)
  }, [props.actions, spec, alwaysOpen])
  const rootRef = props.useGroupAction(outerHidden, revealOuter)
  // The header appears when a flat latest Turn becomes historical; it grows on the fold clock while the
  // body closes. A group whose whole Turn is folding never shows one in the frame it starts closing.
  const headerRef = useRef<HTMLDivElement>(null)
  const deferCompletedTurns = props.usePresentation(policy => policy.collapseTiming === 'next-input')
  useGroupHeaderAction(headerRef, !grouped || (deferCompletedTurns && outerHidden))
  useEffect(() => {
    if (outerHidden && rootRef.current !== null && hiddenOrCollapsing(rootRef.current)) setOpen(false)
  }, [outerHidden, rootRef, setOpen])
  const reveal = useCallback(() => { setOpen(true) }, [setOpen])
  const bodyRef = props.useGroupAction(grouped && !open, reveal, logicalMarker !== undefined)
  const contentRef = useRef<HTMLDivElement>(null)
  const bodyId = useId()
  const { edges, events, initialize } = useProcessScroll(bodyRef, contentRef, open, grouped)
  const toggle = useCallback(() => {
    if (!open) initialize(closed === false ? 'bottom' : 'top')
    setOpen(!open)
  }, [closed, initialize, open, setOpen])
  // With next-input timing the height cap applies only to a group the reader opened. A closing body keeps
  // the cap it was last shown with, so the transition starts from what is on screen: a reader-opened group
  // closes from its cap, and a flat latest Turn becoming historical closes from its flat height.
  const shownCap = !grouped ? false : open ? true : undefined
  const [closingCap, setClosingCap] = useState(shownCap ?? true)
  if (shownCap !== undefined && shownCap !== closingCap) setClosingCap(shownCap)
  if (members === undefined) return null
  const capped = grouped && (!deferCompletedTurns || (shownCap ?? closingCap))
  const classes = [css.body, !capped ? css.expandedBody : '', logicalMarker !== undefined ? css.logicalBody : '',
    capped && edges.canScrollUp ? css.fadeTop : '', capped && edges.canScrollDown ? css.fadeBottom : '']
  return (
    <div ref={rootRef} className={css.root} data-chat-group-key={groupKey}
      data-chat-flow-key={groupKey} data-chat-anchor-key={`group:${groupKey}`} data-chat-turn={turn}
      data-chat-paging-anchor={grouped && !open || undefined}
      data-quiet-process={grouped && quiet && !logicalMarker || undefined}
      data-step-process data-chat-logical-process={logicalMarker !== undefined || undefined}
      data-group-expanded-mode={!grouped || undefined}>
      {!contextOnly && <div ref={headerRef}>
        {logicalMarker === undefined ? (
          <ProcessGroupHeader groupKey={groupKey} useChatGroup={useChatGroup}
            usePresentation={props.usePresentation} renderSlot={props.renderSlot} t={props.t} open={open} bodyId={bodyId} toggle={toggle} />
        ) : (
          <button type="button" className={css.title} aria-expanded={open} aria-controls={bodyId}
            onClick={(event) => { event.currentTarget.focus(); toggle() }}>
            <span className={`${css.leading} ${css.logicalChevron}`} aria-hidden="true">
              <IconChevronRightOutlineRegular />
            </span>
            <ChatLogicalGroupNode {...props} nodeKey={logicalMarker} groupPart="logical-process-heading"
              fallback={props.t(closed ? 'message.stepProcess.done.thinking' : 'message.stepProcess.thinking')} />
            {hasToolError && <span className={css.errorStatus}>{props.t('message.toolError')}</span>}
          </button>
        )}
      </div>}
      <div ref={bodyRef} id={bodyId} className={classes.join(' ')} data-step-process-body
        data-scroll-up={edges.canScrollUp || undefined} data-scroll-down={edges.canScrollDown || undefined}
        {...events}>
        <div ref={contentRef} className={css.content} data-step-process-content data-chat-flow="">
          {grouped && open && images && <div className={css.images}>
            {props.renderFactorySlot('conversation.images.content', {
              images, loadImage: props.loadImage, align: 'start', thumbnail: true,
            })}
          </div>}
          {logicalMarker !== undefined && logicalSections !== undefined &&
            <ChatLogicalGroupNode {...props} nodeKey={logicalMarker} groupPart="logical-process-actions" />}
          {logicalSections === undefined ? <GroupMembers {...props} members={members} compactNotifications={logicalMarker === undefined} />
            : logicalSections.map(section => <LogicalSection {...props} key={section.key} section={section} />)}
        </div>
      </div>
      {logicalMarker !== undefined && <ChatLogicalGroupNode {...props} nodeKey={logicalMarker} groupPart="logical-process-summary" />}
    </div>
  )
})
