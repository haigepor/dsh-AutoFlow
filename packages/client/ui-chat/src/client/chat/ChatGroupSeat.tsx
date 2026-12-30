/** Stable process container; display policy changes visibility, never member parents. */
import { memo, useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ComponentProps, type ReactNode, type RefObject } from 'react'
import {
  IconCheckCircleOutlineRegular, IconClockOutlineRegular, IconChevronDownOutlineRegular,
  IconChevronRightOutlineRegular, IconCodeOutlineRegular, IconContextInjectionOutlineRegular,
  IconPluginPinwheelOutlineRegular, LinkIconRegular, TextShimmer, Tooltip,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import { pathPartsOf, resolveWorkspacePath } from '@deepseek-ai/dsh-util-workspace-path'
import type { GroupKey, NodeReference } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { LogicalProcessSection, ProcessActivity, ProcessGroupData, ProcessSymbol, RunningProcessActivity } from '../contract/process-groups.ts'
import type { ChatStoreState } from '../contract/store.ts'
import type { ChatFlowSlotProps, ChatProcessStatusOwnerProps } from '../contract/slots.ts'
import { turnProcessOpen } from '../stores.ts'
import { ChatLogicalGroupNode, ChatNodeSeat } from './ChatNodeSeat.tsx'
import { hiddenOrCollapsing, motionEnabled } from './flow-motion.ts'
import { chatRenderKey } from './render-entry.ts'
import { hasSemanticProcessTitle, processTitle, stageHeading, stepRunsGrouped, thinkingTitle } from './step-process.ts'
import { useDisclosure } from './use-disclosure.ts'
import { useProcessScroll } from './use-process-scroll.ts'
import { inputNotificationGroups } from './notification-groups.ts'
import { ProcessIcon } from './ProcessIcon.tsx'
import css from './ChatGroupSeat.module.css'

type SeatProps = Omit<ComponentProps<typeof ChatNodeSeat>, 'nodeKey' | 'groupPart'>
type ChatGroupSeatProps = SeatProps & Pick<ChatFlowSlotProps, 'renderFactorySlot'> & {
  readonly deferHistory: boolean
  readonly findRequest: number
  readonly groupKey: GroupKey
  readonly useChatGroup: ChatFlowSlotProps['useChatGroup']
  readonly useChatProcessStatus: ChatFlowSlotProps['useChatProcessStatus']
  readonly useGroupHeaderAction: ChatFlowSlotProps['useGroupHeaderAction']
}
const PROCESS_TITLE_MINIMUM_MS = 150
const BATCH_TITLE_MINIMUM_MS = 1_200
const BATCH_MIN_CALLS = 3

/** A folded run shows progress instead of cycling through each tool's description. */
function foldedBatchSize(group: ProcessGroupData | undefined, open: boolean): number {
  if (!group?.latestStep || (open && !group.closed) || group.summary.interrupted
    || group.logicalMarker !== undefined) return 0
  const step = group.latestStep
  const activity = step.running ?? step.counts[0]?.kind
  // A test can finish while its run continues. Its result changes the recap, not the count.
  if (activity === 'questions' || group.summary.outcome === 'background') return 0
  const total = group.summary.counts.reduce((sum, row) => sum + row.count, 0)
  // A streaming plan can move to a new group once its active item is known.
  const count = group.summary.running === 'plan' && group.summary.preparing ? total - 1 : total
  return count >= BATCH_MIN_CALLS ? count : 0
}

function foldedActivity(summary: ProcessGroupData['summary']): RunningProcessActivity | undefined {
  const { counts } = summary
  // Alternating searches and reads can trade first place whenever their counts tie.
  if (counts.every(row => row.kind === 'read' || row.kind === 'search' || row.kind === 'plan')
    && counts.some(row => row.kind === 'read')) return 'read'
  const kind = counts.find(row => row.kind !== 'plan')?.kind
  return kind === 'context' ? undefined : kind
}

type ProcessTitleActivity = ProcessActivity | 'thinking' | 'structure'

interface LiveProcessTitle {
  readonly batched: boolean
  readonly heading: string | undefined
  readonly symbol: ProcessSymbol
  readonly activity: RunningProcessActivity | 'thinking'
  readonly detail: string
  readonly preparing: boolean
  /** Thinking title composed from the counts when this title was desired; empty while a tool is live. */
  readonly thinking: string
}

function sameLiveProcessTitle(left: LiveProcessTitle, right: LiveProcessTitle): boolean {
  return left.batched === right.batched && left.heading === right.heading
    && left.symbol === right.symbol && left.activity === right.activity
    && left.detail === right.detail && left.preparing === right.preparing && left.thinking === right.thinking
}

function useStableLiveProcessTitle(desired: LiveProcessTitle, active: boolean): LiveProcessTitle {
  const [displayed, setDisplayed] = useState(desired)
  const displayedRef = useRef(displayed)
  const desiredRef = useRef(desired)
  const displayedAtRef = useRef(Date.now())
  useEffect(() => {
    desiredRef.current = desired
    if (!active || sameLiveProcessTitle(displayedRef.current, desired)) return
    const minimumMs = desired.batched ? BATCH_TITLE_MINIMUM_MS : PROCESS_TITLE_MINIMUM_MS
    const remaining = minimumMs - (Date.now() - displayedAtRef.current)
    const commit = (): void => {
      const next = desiredRef.current
      displayedRef.current = next
      displayedAtRef.current = Date.now()
      setDisplayed(next)
    }
    if (remaining <= 0 || desired.batched !== displayedRef.current.batched) {
      commit()
      return
    }
    const timer = setTimeout(commit, remaining)
    return () => { clearTimeout(timer) }
  }, [active, desired.batched, desired.heading, desired.symbol, desired.activity, desired.detail, desired.preparing, desired.thinking])
  return active && displayed.batched === desired.batched ? displayed : desired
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

const PAGE_CALLS = 24

/** Keep each tool with its surrounding transcript. Native find temporarily needs every row. */
const ProcessDetails = memo(function ProcessDetails({
  members, rows, failures, live, paged, findRequest, ...props
}: SeatProps & {
  readonly members: readonly NodeReference[]
  readonly rows: readonly number[] | undefined
  readonly failures: readonly string[] | undefined
  readonly live: boolean
  readonly paged: boolean
  readonly findRequest: number
}) {
  const [limit, setLimit] = useState(PAGE_CALLS)
  const [filteredAt, setFilteredAt] = useState<number>()
  const onlyFailures = filteredAt === findRequest
  const [fromEnd] = useState(live)
  const failed = paged && failures?.length ? failures : undefined
  const filtering = failed && onlyFailures
  const remaining = paged && findRequest === 0 && !filtering && rows ? rows.length - limit : 0
  let visible = members
  if (filtering) {
    const keys = new Set(failed)
    visible = members.filter(member => keys.has(member.key))
  } else if (rows && remaining > 0) {
    visible = fromEnd ? members.slice((rows[remaining - 1] ?? 0) + 1) : members.slice(0, (rows[limit - 1] ?? 0) + 1)
  }
  const more = remaining > 0 && <button type="button" className={css.detailAction}
    onClick={() => { setLimit(value => value + PAGE_CALLS) }}>
    {props.t(fromEnd ? 'message.process.earlier' : 'message.process.more', { count: Math.min(PAGE_CALLS, remaining) })}
  </button>
  return <>
    {failed && <button type="button" className={css.detailAction} aria-pressed={onlyFailures}
      onClick={() => { setFilteredAt(onlyFailures ? undefined : findRequest) }}>
      {props.t(onlyFailures ? 'message.process.all' : 'message.process.onlyFailures')}
    </button>}
    {fromEnd && more}
    <GroupMembers {...props} members={visible} compactNotifications />
    {!fromEnd && more}
  </>
})

const LogicalExecutionRows = memo(function LogicalExecutionRows({ members, ...props }: SeatProps & {
  readonly members: readonly NodeReference[]
}) {
  const { expanded, setExpanded, toggle } = useDisclosure()
  const id = useId()
  const reveal = useCallback(() => { setExpanded(true) }, [setExpanded])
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
  const reveal = useCallback(() => { setExpanded(true) }, [setExpanded])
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

function processIcon({ closed, summary }: ProcessGroupData, activity: ProcessTitleActivity, live: LiveProcessTitle): ReactNode {
  if (!closed) {
    if (live.activity === 'questions') return <ProcessIcon symbol="questions" />
    const active = live.activity !== 'thinking' || (live.symbol === 'thinking' && summary.counts.length === 0)
    return <ProcessIcon symbol={live.symbol} active={active} />
  }
  if (summary.interrupted) return <ProcessIcon symbol="cancelled" />
  const failed = summary.hasToolError || summary.outcome === 'failed'
  if (!failed && (summary.outcome === 'passed' || summary.outcome === 'retried')) return <IconCheckCircleOutlineRegular size={14} />
  if (!failed && summary.outcome === 'background') return <IconClockOutlineRegular size={14} />
  const symbol = summary.settledSymbol ?? (summary.outcome === 'structure' ? 'structure' : activity)
  if (symbol === 'context') return <IconContextInjectionOutlineRegular size={14} />
  if (symbol === 'tools' && summary.integrations?.length) {
    if (summary.integrations[0] === 'GitHub') return <LinkIconRegular kind="url" href="https://github.com" />
    return <IconPluginPinwheelOutlineRegular size={14} />
  }
  return <ProcessIcon symbol={symbol} />
}

function liveAction(live: LiveProcessTitle, t: ChatFlowSlotProps['t']): string {
  if (live.activity === 'thinking') return live.thinking
  if (live.preparing) return t(`message.stepProcess.prepare.${live.activity}`)
  switch (live.symbol) {
    case 'test': return t('message.stepProcess.testing')
    case 'analysis': case 'dependencies': case 'structure': case 'download': case 'diff': case 'retry':
    case 'webFetch': case 'subagents': case 'build': case 'poll': case 'device': case 'capture': case 'performance': case 'repository':
    case 'browser': case 'jobs': case 'stopJob': case 'skill': case 'present': case 'read': case 'search':
      return t(`message.stepProcess.${live.symbol}`)
    default: return t(`message.stepProcess.${live.activity}`)
  }
}

const rollEase = 'cubic-bezier(.28, .06, .16, 1)'

function StepSymbol({ symbol, live, children, previous }: {
  previous: RefObject<ProcessSymbol | undefined>
  symbol: ProcessSymbol
  live: boolean
  children: ReactNode
}) {
  const ref = useRef<HTMLSpanElement>(null)
  const [outgoing, setOutgoing] = useState<ProcessSymbol>()
  useLayoutEffect(() => {
    const before = previous.current
    previous.current = symbol
    const slot = ref.current
    if (!live || !before || symbol === before || !slot?.animate || !motionEnabled(slot, true)) {
      setOutgoing(undefined)
      return
    }
    setOutgoing(before)
    const fade = slot.animate([{ opacity: .15 }, { opacity: 1 }], { duration: 210, easing: rollEase })
    fade.onfinish = () => { setOutgoing(undefined) }
    const motion = matchMedia('(prefers-reduced-motion: reduce)')
    const finish = () => { fade.finish() }
    motion.addEventListener('change', finish)
    return () => {
      motion.removeEventListener('change', finish)
      fade.cancel()
    }
  }, [symbol, live, previous])
  return <span className={css.leading} aria-hidden="true" data-step-process-icon>
    {outgoing && <span key={outgoing} className={css.oldSymbol}><ProcessIcon symbol={outgoing} /></span>}
    <span ref={ref} className={css.symbol}>{children}</span>
  </span>
}

function StepLabel({ title, suffix, active, preparing, previous, transition = active }: {
  transition?: boolean
  previous: RefObject<{ title: string; suffix: string; width: number }>
  title: string
  suffix: string
  active: boolean
  preparing: boolean
}) {
  const ref = useRef<HTMLSpanElement>(null)
  const old = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    const before = previous.current
    const label = ref.current
    const outgoing = old.current
    if (!transition || !label?.animate || !outgoing || !motionEnabled(label, true)) {
      previous.current = { title, suffix, width: 0 }
      return
    }
    const width = label.offsetWidth
    previous.current = { title, suffix, width }
    const same = title === before.title
    if (!width || !before.width || preparing || (same && suffix === before.suffix)) return
    // A streamed argument extends the current step; it is not a new carousel item.
    if (!same && title.startsWith(before.title) && suffix === before.suffix) return
    const wrapped = label.clientHeight > parseFloat(getComputedStyle(label).lineHeight) * 1.5
    const local = same && !wrapped
    const incoming = label.querySelectorAll<HTMLElement>(local ? `.${css.action}` : ':scope > :first-child')
    const timing = { duration: wrapped ? 140 : local ? 230 : 320, easing: rollEase }
    const animations: Animation[] = []
    if (!wrapped) {
      // Generated text stays out of selection, browser find and the button's accessible name.
      outgoing.dataset.title = local ? '' : before.title
      outgoing.dataset.suffix = before.suffix
      outgoing.style.left = local ? `${incoming[0]?.offsetLeft ?? width}px` : '0'
      const leave = outgoing.animate([
        { transform: 'translateY(0)', opacity: 1 }, { transform: 'translateY(-100%)', opacity: .16 },
      ], timing)
      animations.push(leave)
      const arrow = label.closest('button')?.querySelector<HTMLElement>('[data-step-process-chevron]')
      if (arrow && width !== before.width) {
        animations.push(arrow.animate([{ translate: `${before.width - width}px` }, { translate: '0px' }], timing))
      }
    }
    for (const part of incoming) {
      animations.push(part.animate(wrapped ? [{ opacity: .4 }, { opacity: 1 }] : [
        { transform: 'translateY(100%)', opacity: .42 }, { transform: 'translateY(0)', opacity: 1 },
      ], timing))
    }
    const motion = matchMedia('(prefers-reduced-motion: reduce)')
    const cancel = () => {
      for (const animation of animations) animation.cancel()
    }
    motion.addEventListener('change', cancel)
    return () => {
      motion.removeEventListener('change', cancel)
      cancel()
      delete outgoing.dataset.title
      delete outgoing.dataset.suffix
    }
  }, [transition, preparing, title, suffix, previous])
  return <span ref={ref} className={css.label}>
    <TextShimmer active={active} contentClassName={css.line}>
      <TextShimmer>{title}</TextShimmer>
      {suffix && <TextShimmer className={css.action}>{suffix}</TextShimmer>}
    </TextShimmer>
    {transition && <span ref={old} className={css.outgoing} aria-hidden="true" />}
  </span>
}

// The preview keeps a bounded tail. Match the surviving text even as the left edge is trimmed.
function sharedPreviewLength(before: string, text: string): number {
  if (text.startsWith(before)) return before.length
  if (!text.startsWith('…')) return 0
  for (let i = 1; i < before.length; i++) {
    if (text.startsWith(before.slice(i), 1)) return 1 + before.length - i
  }
  return 0
}

function StepPreview({ text }: { text: string }) {
  const track = useRef<HTMLSpanElement>(null)
  const previous = useRef<{ text: string; width: number; end: number; slide?: Animation }>(undefined)
  useLayoutEffect(() => {
    const line = track.current
    const viewport = line?.parentElement
    if (!line?.animate || !viewport || !line.firstChild) return
    const before = previous.current
    const { width, right } = viewport.getBoundingClientRect()
    const bounds = line.getBoundingClientRect()
    const end = Math.min(width, bounds.width)
    previous.current = { text, width, end }
    before?.slide?.cancel()
    if (!before || before.width !== width || bounds.width <= width || !motionEnabled(line, true)) return

    const shared = sharedPreviewLength(before.text, text)
    if (!shared) return
    // Follow the actual glyph advances, carrying over any unfinished travel between fast deltas.
    const appended = document.createRange()
    appended.setStart(line.firstChild, shared)
    appended.setEnd(line.firstChild, text.length)
    const remaining = bounds.right - right
    const shift = appended.getBoundingClientRect().width - (end - before.end) + remaining
    if (shift <= 0 || shift >= width) return
    previous.current.slide = line.animate([
      { transform: `translateX(${shift}px)` }, { transform: 'translateX(0)' },
    ], { duration: 110, easing: 'ease-out' })
  }, [text])
  return <span className={css.preview} data-live-step-preview><span ref={track}>{text}</span></span>
}

const ProcessGroupHeader = memo(function ProcessGroupHeader({
  groupKey, useChatGroup, usePresentation, renderSlot, t, cwd, open, bodyId, toggle,
}: {
  readonly cwd: string | undefined
  readonly groupKey: GroupKey
  readonly useChatGroup: ChatFlowSlotProps['useChatGroup']
  readonly usePresentation: ChatFlowSlotProps['usePresentation']
  readonly renderSlot: ChatFlowSlotProps['renderSlot']
  readonly t: ChatFlowSlotProps['t']
  readonly open: boolean
  readonly bodyId: string
  readonly toggle: () => void
}) {
  // Slot ownership can change between a reference read and generation in the same run.
  const previousLabel = useRef({ title: '', suffix: '', width: 0 })
  const previousIcon = useRef<ProcessSymbol | undefined>(undefined)
  const groupData = useChatGroup(groupKey, group => group?.data)
  const batchSize = foldedBatchSize(groupData, open)
  const batched = batchSize > 0
  const recap = groupData && (batched || groupData.summary.semanticTitle || groupData.summary.webFocus || (groupData.closed && groupData.summary.outcome === 'files'
    && !groupData.summary.hasToolError && (groupData.summary.editPaths?.length ?? 0) > 1))
  const data = groupData?.latestStep && !recap ? { ...groupData, summary: groupData.latestStep } : groupData
  const detailed = usePresentation(policy => data?.closed === false && policy.liveProcessDetail) && !batched
  const settled = data?.summary.settledSymbol ?? data?.summary.titleActivity ?? data?.summary.counts[0]?.kind
  const latest = data?.latestStep
  const recovery = data?.summary.outcome === 'failed' && latest && latest.outcome !== 'failed'
    && latest.counts[0]?.kind !== 'plan' ? latest : undefined
  const batchActivity = batched && data ? foldedActivity(recovery ?? data.summary) : undefined
  const symbol = data?.summary.runningSymbol ?? data?.summary.running ?? (settled && settled !== 'context' ? settled : 'thinking')
  const live = useStableLiveProcessTitle({
    batched,
    heading: data === undefined || data.closed ? undefined : stageHeading(recovery ?? data.summary, t, false),
    symbol: batchActivity && batchActivity !== 'commands' ? batchActivity : symbol,
    activity: batchActivity ?? data?.summary.running ?? 'thinking',
    detail: batched || data?.summary.running === undefined ? '' : data.summary.runningDetail,
    preparing: !batched && data?.summary.preparing === true,
    thinking: data === undefined || data.closed || data.summary.running !== undefined || batched ? '' : thinkingTitle(data.summary, t),
  }, data !== undefined && !data.closed)
  if (data === undefined) return null
  const liveSemantic = live.heading
  let action = data.closed ? '' : liveAction(live, t)
  if (live.activity === 'thinking' && (liveSemantic || batched)) {
    action = data.summary.outcome === 'background'
      ? t('message.recap.background', { count: data.summary.amount ?? 0 })
      : t('message.stepProcess.analyzing')
  }
  const browser = data.summary.browserAction
  const operation = browser ? t(`message.browserAction.${browser}`) : action
  const label = data.closed ? processTitle(data.summary, t)
    : liveSemantic ?? (batched ? action : operation)
  if (batched && (!data.closed || data.summary.semanticTitle || data.summary.outcome !== 'commands')) {
    action = t('message.turnProcess.toolCalls.other', { count: batchSize })
  } else if (browser || action === label || (liveSemantic && !open && live.activity !== 'questions')) action = ''
  const paths = data.summary.running === undefined || data.summary.running === 'edit' || data.summary.running === 'write'
    ? data.summary.editPaths : undefined
  const file = paths?.[0] && pathPartsOf(paths[0]).name
  const detail = !file && detailed && !live.preparing && (open || !liveSemantic)
    && live.detail !== label && liveSemantic === data.summary.semanticTitle ? live.detail : ''
  const title = detail === '' ? label : `${label}${t('message.turnProcess.separator')}${detail}`
  const outcome = data.summary.outcome
  const thinking = !data.closed && live.activity === 'thinking' && outcome !== 'background'
  const preview = detailed && thinking && (open || !liveSemantic) && data.summary.running === undefined
    && data.summary.runningDetail !== label ? data.summary.runningDetail : ''
  const activity = !data.closed ? live.activity
    : outcome === 'dependencies' || outcome === 'structure' ? 'read'
      : outcome === 'editedTested' || outcome === 'files' ? 'edit'
        : data.summary.counts[0]?.kind ?? 'thinking'
  const renderLeadingIcon: ChatProcessStatusOwnerProps['renderLeadingIcon'] = (icon, status) => (
    <StepSymbol previous={previousIcon} symbol={status ?? live.symbol} live={!data.closed && (status ? status === 'generate' || status === 'retouch' : live.activity !== 'questions')}>
      {status && status !== 'failed' ? <ProcessIcon symbol={status} active={!data.closed && (status === 'generate' || status === 'retouch')} /> : icon}
    </StepSymbol>
  )
  const semantic = data.closed ? hasSemanticProcessTitle(data.summary) : liveSemantic !== undefined
  const iconActivity = semantic ? data.summary.titleActivity ?? activity : activity
  const active = !data.closed && live.activity !== 'questions' && !(live.activity === 'thinking' && outcome === 'background')
  const fallback = <>
    {renderLeadingIcon(processIcon(data, iconActivity, live))}
    <StepLabel previous={previousLabel} title={title} suffix={action && t('message.turnProcess.separator') + action}
      active={active} preparing={live.preparing} transition={active && !batched} />
    {file && <Tooltip label={paths.map(path => resolveWorkspacePath(cwd, path)).join('\n')} side="top" portal delayMs={180}>
      <span className={css.editTarget} data-process-files>
        <bdi>{file}</bdi>{paths.length > 1 && <span> +{paths.length - 1}</span>}
      </span>
    </Tooltip>}
    {preview && <StepPreview text={preview} />}
  </>
  const tool = data.lastTool
  const toolName = tool === undefined ? undefined : 'phase' in tool ? tool.name : tool.call?.name ?? tool.name
  return (
    <button type="button" className={css.title} aria-expanded={open} aria-controls={bodyId}
      data-process-activity={activity} data-semantic-title={semantic || undefined}
      onClick={(event) => { event.currentTarget.focus(); toggle() }}>
      {tool !== undefined && toolName != null ? renderSlot('conversation.chat.process.status', {
        turn: data.turn, tool, closed: data.closed, fallback, renderLeadingIcon,
        ...data.generation && { generation: data.generation },
        renderLabel: (heading, status, active) => <StepLabel previous={previousLabel}
          title={heading} suffix={status && t('message.turnProcess.separator') + status} active={active} transition={!data.closed} preparing={false} />,
      }, { entryKey: toolName, fallback }) : fallback}
      {groupData?.summary.failureCount
        ? <span className={groupData.summary.hasToolError ? css.errorStatus : css.failureCount}>
          {t('message.process.failures', { count: groupData.summary.failureCount })}
        </span>
        : groupData?.summary.hasToolError && !data.summary.running && <span className={css.errorStatus}>{t('message.toolError')}</span>}
      <span className={css.chevron} aria-hidden="true" data-step-process-chevron><IconChevronDownOutlineRegular size={14} /></span>
    </button>
  )
})

/** Render a process group with local disclosure and the existing outer-Turn visibility. */
export const ChatGroupSeat = memo(function ChatGroupSeat({
  deferHistory, findRequest, groupKey, useChatGroup, useGroupHeaderAction, ...props
}: ChatGroupSeatProps) {
  const members = useChatGroup(groupKey, group => group?.members)
  const toolRows = useChatGroup(groupKey, group => group?.data.toolRows)
  const failedRows = useChatGroup(groupKey, group => group?.data.failedRows)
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
  const turnState = props.useChatNode(firstKey, (node) => {
    const location = node?.location
    if (location?.kind !== 'turn' && location?.kind !== 'step') return undefined
    return location.turn.status === 'open' ? 'open' : location.turn.end?.data.reason.kind
  })
  // Detailed keeps the latest completed Turn flat, like a running one, until the next input.
  const grouped = props.usePresentation(policy => !props.expandProcess && !contextOnly
    && (logicalMarker !== undefined || presentation?.compact === true || featureStatus
      || stepRunsGrouped(policy.stepGrouping, turnState === 'open', deferCollapse)))
  const alwaysOpen = presentation?.turnClosed === false || presentation?.hasInterleavedInput === true
    || turnState === 'aborted' || turnState === 'interrupted' || turnState === 'error'
  const spec = presentation?.spec
  const selectChoice = useCallback((state: Readonly<ChatStoreState>) => spec === undefined
    ? undefined : turnProcessOpen(state, spec), [spec])
  const choice = props.useStore(selectChoice)
  const storedOpen = choice ?? deferCollapse
  const outerHidden = foldCompleted && presentation?.turnClosed === true && spec !== undefined
    && logicalMarker === undefined && presentation.compact !== true && !alwaysOpen && !storedOpen
  const revealOuter = useCallback(() => {
    if (spec !== undefined && !alwaysOpen) props.actions.setTurnProcessOpen(spec.turn, spec.answerStep ?? 0, true)
  }, [props.actions, spec, alwaysOpen])
  const rootRef = props.useGroupAction(outerHidden, revealOuter, choice !== undefined)
  // An automatic fold suppresses the new header when a flat Turn becomes historical.
  // On manual toggles the group root owns the transition, including its existing header.
  const headerRef = useRef<HTMLDivElement>(null)
  const deferCompletedTurns = props.usePresentation(policy => policy.collapseTiming === 'next-input')
  useGroupHeaderAction(headerRef, !grouped || (deferCompletedTurns && outerHidden && choice === undefined))
  useEffect(() => {
    if (outerHidden && rootRef.current !== null && hiddenOrCollapsing(rootRef.current)) setOpen(false)
  }, [outerHidden, rootRef, setOpen])
  const reveal = useCallback(() => { setOpen(true) }, [setOpen])
  // A flat Turn becoming historical closes automatically. Only an open
  // disclosure had a height cap before the reader toggled it shut.
  const shownCap = grouped && !open ? undefined : grouped
  const [closingCap, setClosingCap] = useState(shownCap ?? true)
  if (shownCap !== undefined && shownCap !== closingCap) setClosingCap(shownCap)
  const readerDisclosure = grouped && !outerHidden && (shownCap ?? closingCap)
  const bodyRef = props.useGroupAction(grouped && !open, reveal, readerDisclosure)
  const contentRef = useRef<HTMLDivElement>(null)
  const bodyId = useId()
  const { edges, events, initialize } = useProcessScroll(bodyRef, contentRef, open, grouped)
  const toggle = useCallback(() => {
    if (!open) initialize(closed === false ? 'bottom' : 'top')
    setOpen(!open)
  }, [closed, initialize, open, setOpen])
  // Keep the searchable shell and the closing animation. Release only a fully
  // hidden history body, never a running group or an expanded disclosure.
  const deferMembers = deferHistory && grouped && !open && closed === true && logicalMarker === undefined
  const [mounted, setMounted] = useState(!deferMembers)
  if (!mounted && !deferMembers) setMounted(true)
  useEffect(() => {
    const body = bodyRef.current
    if (!mounted || !deferMembers || !body) return
    if (body.hidden) {
      setMounted(false)
      return
    }
    const observer = new MutationObserver(() => {
      if (body.hidden) setMounted(false)
    })
    observer.observe(body, { attributes: true, attributeFilter: ['hidden'] })
    return () => { observer.disconnect() }
  }, [bodyRef, mounted, deferMembers])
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
      data-logical-expanded={(logicalMarker !== undefined && open) || undefined}
      data-group-expanded-mode={!grouped || undefined}>
      {!contextOnly && <div ref={headerRef}>
        {logicalMarker === undefined ? (
          <ProcessGroupHeader groupKey={groupKey} useChatGroup={useChatGroup} cwd={props.cwd}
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
          {logicalMarker === undefined && mounted &&
            <ProcessDetails {...props} members={members} rows={toolRows} failures={failedRows}
              live={closed === false} paged={grouped} findRequest={findRequest} />}
          {logicalMarker !== undefined && logicalSections === undefined && mounted &&
            <GroupMembers {...props} members={members} compactNotifications={false} />}
          {logicalSections?.map(section => <LogicalSection {...props} key={section.key} section={section} />)}
        </div>
      </div>
      {logicalMarker !== undefined && <ChatLogicalGroupNode {...props} nodeKey={logicalMarker} groupPart="logical-process-summary" />}
    </div>
  )
})
