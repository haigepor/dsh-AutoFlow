import { useCallback, useMemo, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import {
  subagentDisplayTitle,
  type SessionProjectionMap, type SessionSummary,
  type SessionProjectionSnapshot,
} from '@deepseek-ai/dsh-api-session-controller/client'
import type { SubagentAddress } from '@deepseek-ai/dsh-subagent/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import {
  AgentAvatar, Button, IconChevronDownOutlineRegular, IconChevronRightOutlineRegular, IconRefreshOutlineRegular, IconUsersOutlineRegular,
  IconCheckOutlineRegular, MenuSurface, relativeTime, StateDot, Tooltip,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { HostObservable, InjectFace, FactoryComponentPropsOf, PropsLocale, PropsRenderFactories, PropsRuntime, TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import { NS } from './locales.ts'
import { subagentChatAddress } from './sidebar-chat/index.tsx'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-token-meter/client'
import type {} from '@deepseek-ai/dsh-agent-team/types'
import type {} from './slots.ts'
import css from './SubagentHeaderLineage.module.css'

type SubagentCatalogSnapshot = Omit<SessionProjectionSnapshot, 'values' | 'state'> & {
  state: 'idle' | 'loading' | 'ready' | 'migration-required' | 'error'
  entries: (SessionProjectionMap['subagentCatalog'][number] & { activity: 'running' | 'inactive' })[]
}
type Catalogs = Readonly<Record<SessionId, SubagentCatalogSnapshot>>

/** Business actions supplied by the slot registration. */
export type SubagentCatalogInjected = {
  openChild: (address: SubagentAddress) => void
  openChildAside: (address: SubagentAddress) => void
  openCatalogSidebar: () => void
  refreshProjection: (parentSessionId: SessionId) => void
  /** Read this catalog and its direct children after explicit activation or retry. */
  prepareCatalog: (parentSessionId: SessionId) => Promise<void>
}

/** Root catalog actions and availability of its optional footer. */
export type SubagentCatalogActionInjected = SubagentCatalogInjected & {
  hooks: {
    /** Whether the catalog footer currently has a registered contributor. */
    footerAvailable: HostObservable<boolean>
  }
}

/** Native Sidebar navigation supplied to the reusable catalog control. */
export type SubagentCatalogControlInjected = SubagentCatalogActionInjected & {
  /** @param address Real direct-parent address. @param readOnly Transcript-only presentation. */
  openSidebarChild(address: SubagentAddress, readOnly: boolean): void
  /** @param readOnly Keep child detail transcripts read-only. */
  openSidebarCatalog(readOnly: boolean): void
}

/** Full props for the session-header lineage renderer. */
export type SubagentHeaderLineageProps =
  PropsRuntime<'conversation.session.header.lineage'> & InjectFace<SubagentCatalogInjected> & PropsLocale<typeof NS>

interface CatalogRowsProps {
  parentSessionId: SessionId
  currentSessionId: SessionId | undefined
  catalog: SubagentCatalogSnapshot
  catalogs: Catalogs
  summaries: Readonly<Record<SessionId, SessionSummary>>
  expanded: ReadonlySet<SessionId>
  level: number
  sidebar?: true
  openChild: (address: SubagentAddress, origin: HTMLElement) => void
  openChildAside?: (address: SubagentAddress) => void
  refreshProjection: (parentSessionId: SessionId) => void
  toggleBranch: (childSessionId: SessionId) => void
}

function treeItems(root: HTMLDivElement | null): HTMLElement[] {
  return root === null
    ? []
    : Array.from(root.querySelectorAll<HTMLElement>('[role="treeitem"]:not([aria-disabled="true"])'))
}

/** Compact token count shared in shape with the conversation stats strip. */
function formatTokens(value: number, t: TranslateNS<typeof NS>): string {
  const scaled = (next: number): string => next >= 100
    ? String(Math.round(next))
    : String(Math.round(next * 10) / 10)
  if (value < 1_000) return String(value)
  if (value < 1_000_000) return t('tokens.thousand', { value: scaled(value / 1_000) })
  return t('tokens.million', { value: scaled(value / 1_000_000) })
}

/** Sum the four disjoint durable provider-usage buckets. */
function tokenTotal(
  usage: SessionProjectionMap['tokenUsage'] | undefined,
): number | undefined {
  return usage === undefined
    ? undefined
    : usage.uncachedInputTokens + usage.outputTokens
      + usage.cacheReadTokens + usage.cacheWriteTokens
}

/** Exact whole-second active-turn duration for one catalog row. */
function activityDuration(
  summary: SessionSummary | undefined,
  activity: 'running' | 'inactive',
  now: number,
): number | undefined {
  if (summary === undefined) return undefined
  const timing: SessionProjectionMap['subagentTiming'] | undefined
    = summary.projectionValues?.subagentTiming
  if (timing === undefined) return undefined
  if (timing.active === undefined) return timing.settledMs
  const end = activity === 'running'
    ? now
    : timing.active.through
  return timing.settledMs + Math.max(0, end - timing.active.since)
}

interface DurationParts {
  seconds: number
  minutes: number
  hours: number
  days: number
  totalMinutes: number
  totalHours: number
}

function splitDuration(ms: number): DurationParts {
  const totalSeconds = Math.floor(Math.max(0, ms) / 1_000)
  const totalMinutes = Math.floor(totalSeconds / 60)
  const totalHours = Math.floor(totalMinutes / 60)
  return {
    seconds: totalSeconds % 60,
    minutes: totalMinutes % 60,
    hours: totalHours % 24,
    days: Math.floor(totalHours / 24),
    totalMinutes,
    totalHours,
  }
}

/** Format a duration with decreasing visual precision at larger scales. */
function formatDuration(ms: number, t: TranslateNS<typeof NS>): string {
  const { seconds, minutes, hours, days, totalMinutes, totalHours } = splitDuration(ms)
  if (days >= 365) {
    const years = Math.floor(days / 365)
    const months = Math.floor((days % 365) / 30)
    return months === 0
      ? t('duration.years', { years })
      : t('duration.yearsMonths', { years, months })
  }
  if (days >= 30) {
    const months = Math.floor(days / 30)
    const remainingDays = days % 30
    return remainingDays === 0
      ? t('duration.months', { months })
      : t('duration.monthsDays', { months, days: remainingDays })
  }
  if (days > 0) {
    return hours === 0
      ? t('duration.days', { days })
      : t('duration.daysHours', { days, hours })
  }
  if (totalHours > 0) {
    return t('duration.hours', {
      hours: totalHours,
      minutes: String(minutes).padStart(2, '0'),
      seconds: String(seconds).padStart(2, '0'),
    })
  }
  if (totalMinutes > 0) {
    return t('duration.minutes', {
      minutes: totalMinutes,
      seconds: String(seconds).padStart(2, '0'),
    })
  }
  return t('duration.seconds', { seconds })
}

/** Preserve exact whole seconds for hover and accessible naming. */
function formatExactDuration(ms: number, t: TranslateNS<typeof NS>): string {
  const { seconds, minutes, hours, days } = splitDuration(ms)
  return days === 0
    ? formatDuration(ms, t)
    : t('duration.exactDays', {
      days,
      hours: String(hours).padStart(2, '0'),
      minutes: String(minutes).padStart(2, '0'),
      seconds: String(seconds).padStart(2, '0'),
    })
}

function SubagentSwitcherIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 20 20"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M5.99951 12.7L8.95546 14.9478C9.40011 15.2859 9.62244 15.455 9.87526 15.488C9.95774 15.4988 10.0413 15.4988 10.1238 15.488C10.3766 15.455 10.5989 15.2859 11.0436 14.9478L13.9995 12.7"
        stroke="currentColor"
        strokeWidth="1.5"
      />
      <path
        d="M13.9995 7.7417L11.0436 5.49387C10.5989 5.15574 10.3766 4.98668 10.1238 4.95362C10.0413 4.94283 9.95775 4.94283 9.87527 4.95362C9.62245 4.98668 9.40012 5.15574 8.95547 5.49387L5.99952 7.7417"
        stroke="currentColor"
        strokeWidth="1.5"
      />
    </svg>
  )
}

/** Render catalog loading without inventing child membership. */
function CatalogLoadingRows({ t }: { t: TranslateNS<typeof NS> }) {
  return <div className={css.notice}>{t('loading.label')}</div>
}

/** Only confirmed child membership exposes a branch disclosure. */
function canExpandCatalog(entry: SubagentCatalogSnapshot['entries'][number], catalogs: Catalogs, summaries: CatalogRowsProps['summaries']): boolean {
  return entry.mode !== 'external' && (catalogs[entry.id]?.entries.length ?? 0) > 0
    && summaries[entry.id]?.formatStatus !== 'migration-required'
    && catalogs[entry.id]?.state !== 'migration-required'
}

/** The agent name unique among the row's siblings, or the Session ID for entries recorded without one. */
function entryName(entry: SubagentCatalogSnapshot['entries'][number]): string {
  return entry.mode === 'continuable' || entry.mode === 'external' ? entry.name ?? entry.id : entry.id
}

/** Only a local child's last closed, normally completed turn receives the completed marker. */
function completedEntry(entry: SubagentCatalogSnapshot['entries'][number], summary: SessionSummary | undefined): boolean {
  return entry.mode !== 'external' && entry.activity === 'inactive'
    && summary?.projectionValues?.subagentTiming?.lastTurnCompleted === true
}

/** Count direct catalog members without treating external or other inactive entries as completed. */
function catalogProgress(entries: SubagentCatalogSnapshot['entries'], summaries: CatalogRowsProps['summaries'], t: TranslateNS<typeof NS>): string {
  let completed = 0
  let active = 0
  let inactive = 0
  let external = 0
  for (const entry of entries) {
    if (entry.mode === 'external') external++
    else if (entry.activity === 'running') active++
    else if (completedEntry(entry, summaries[entry.id])) completed++
    else inactive++
  }
  return [
    ...completed > 0 ? [t('progress.completed', { count: completed })] : [],
    ...active > 0 ? [t('progress.active', { count: active })] : [],
    ...inactive > 0 ? [t('progress.inactive', { count: inactive })] : [],
    ...external > 0 ? [t('progress.external', { count: external })] : [],
  ].join('\u2002·\u2002')
}

function activityTime(at: number, now: number, t: TranslateNS<typeof NS>) {
  const { unit, n } = relativeTime(at, now)
  return unit === 'now' ? t('time.now') : t(`time.${unit}`, { n })
}

/** Render one catalog level and recurse only through explicitly expanded rows. */
function CatalogRows({
  parentSessionId, currentSessionId, catalog, catalogs, summaries, expanded, level, sidebar,
  openChild, openChildAside, refreshProjection, toggleBranch, t,
}: CatalogRowsProps & { t: TranslateNS<typeof NS> }) {
  const [now, setNow] = useState(() => Date.now())
  const running = catalog.entries.some(entry => entry.activity === 'running')
  const dated = sidebar && catalog.entries.some(entry => (summaries[entry.id]?.updatedAt ?? 0) > 0)
  useEffect(() => {
    if (!running && !dated) return
    const timer = setInterval(() => { setNow(Date.now()) }, running ? 1_000 : 30_000)
    return () => { clearInterval(timer) }
  }, [running, dated])
  const emptyLoading = catalog.state === 'loading' && catalog.entries.length === 0
  const reserveDisclosure = catalog.entries.some(entry => canExpandCatalog(entry, catalogs, summaries))
  return (
    <>
      {catalog.state === 'idle' && catalog.entries.length === 0 && (
        <div className={css.notice}>{t('load.idle')}</div>
      )}
      {emptyLoading && (
        <CatalogLoadingRows t={t} />
      )}
      {catalog.state === 'error' && (
        <div className={css.error}>
          <span>{catalog.error?.message ?? t('load.error')}</span>
          <button
            type="button"
            className={css.refresh}
            onClick={() => { refreshProjection(parentSessionId) }}
          >
            <IconRefreshOutlineRegular size={14} />
            {t('retry')}
          </button>
        </div>
      )}
      {catalog.entries.map((entry) => {
        const external = entry.mode === 'external'
        const childCatalog = catalogs[entry.id]
        const isCurrent = entry.id === currentSessionId
        const requiresOpening = summaries[entry.id]?.formatStatus === 'migration-required'
          || childCatalog?.state === 'migration-required'
        const canExpand = canExpandCatalog(entry, catalogs, summaries)
        const isExpanded = canExpand && expanded.has(entry.id)
        const summary = summaries[entry.id]
        const description = subagentDisplayTitle(summary, entry.label, entryName(entry))
        const name = entryName(entry)
        const primaryLabel = description || name
        const secondaryLabel = description && description !== name && !sidebar ? name : undefined
        const mode = external ? t('mode.external') : entry.mode === 'unknown' ? t('mode.unknown')
          : entry.mode === 'one-shot' ? t('mode.oneShot') : t('mode.continuable')
        const completed = completedEntry(entry, summary)
        const activity = external ? undefined : entry.activity === 'running'
          ? t('activity.running')
          : completed
            ? t('activity.completed')
            : t('activity.inactive')
        const secondary = [secondaryLabel, mode, activity]
          .filter(value => value !== undefined)
          .join(' · ')
        const totalTokens = tokenTotal(summary?.projectionValues?.tokenUsage)
        const durationMs = activityDuration(
          summary,
          entry.activity,
          now,
        )
        const tokenMetric = totalTokens === undefined
          ? undefined
          : t('tokens.total', { value: formatTokens(totalTokens, t) })
        const durationMetric = durationMs === undefined
          ? undefined
          : {
            compact: formatDuration(durationMs, t),
            exact: formatExactDuration(durationMs, t),
          }
        const updatedAt = sidebar && entry.activity === 'inactive' ? summary?.updatedAt : undefined
        const lastActivity = updatedAt !== undefined && updatedAt > 0 ? activityTime(updatedAt, now, t) : undefined
        const metrics = [lastActivity, tokenMetric, durationMetric?.exact]
          .filter(value => value !== undefined)
          .join(' · ')

        const open = (origin: HTMLElement): void => {
          if (external) return
          openChild({
            parentSessionId,
            childSessionId: entry.id,
            mode: entry.mode,
          }, origin)
        }
        const handleKey = (event: KeyboardEvent<HTMLDivElement>): void => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault()
            event.stopPropagation()
            open(event.currentTarget)
          } else if (
            (event.key === 'ArrowRight' && canExpand && !isExpanded)
            || (event.key === 'ArrowLeft' && isExpanded)
          ) {
            event.preventDefault()
            event.stopPropagation()
            toggleBranch(entry.id)
          }
        }
        const toggle = (event: MouseEvent<HTMLButtonElement>): void => {
          event.preventDefault()
          event.stopPropagation()
          toggleBranch(entry.id)
        }

        return (
          <div key={entry.id} className={css.node}>
            <div
              role="treeitem"
              tabIndex={external ? -1 : 0}
              aria-disabled={external || undefined}
              aria-level={level}
              aria-current={isCurrent || undefined}
              aria-label={[primaryLabel, secondary, metrics].filter(value => value !== '').join(' ')}
              title={[primaryLabel, name].join('\n')}
              {...canExpand ? { 'aria-expanded': isExpanded } : {}}
              data-subagent-catalog-id={sidebar ? entry.id : undefined}
              className={css.row}
              onClick={(event) => { open(event.currentTarget) }}
              onKeyDown={handleKey}
            >
              {!canExpand
                ? reserveDisclosure && <span className={css.disclosureSpace} />
                : (
                  <button
                    type="button"
                    tabIndex={-1}
                    className={`${css.disclosure} ${isExpanded ? css.disclosureOpen : ''}`}
                    aria-label={t(isExpanded ? 'branch.collapse' : 'branch.expand', { label: primaryLabel })}
                    onClick={toggle}
                  >
                    <IconChevronRightOutlineRegular />
                  </button>
                )}
              <div className={css.clickarea}>
                <span className={css.catalogAvatar} aria-hidden="true">
                  <AgentAvatar seed={entry.id} size={sidebar ? 32 : 24} busy={entry.activity === 'running'} />
                  <StateDot className={css.catalogAvatarStatus}
                    state={entry.activity === 'running' ? 'ongoing' : completed ? 'done' : 'idle'} size={10} />
                </span>
                <span className={css.content}>
                  <span className={`${css.label} ${isCurrent ? css.currentLabel : ''}`}>{primaryLabel}</span>
                  {secondaryLabel !== undefined && (
                    <span className={css.secondaryLabel}>{secondaryLabel}</span>
                  )}
                </span>
                <span className={css.metrics} data-has-age={lastActivity !== undefined || undefined}>
                  {lastActivity !== undefined && <span className={css.metricAge}>{lastActivity}</span>}
                  {tokenMetric !== undefined && <span className={css.metricToken}>{tokenMetric}</span>}
                  {durationMetric !== undefined && (
                    <span
                      className={css.metricDuration}
                      title={t('duration.exactTitle', { duration: durationMetric.exact })}
                    >
                      {durationMetric.compact}
                    </span>
                  )}
                </span>
                {isCurrent
                  ? (
                    <span className={`${css.sidebarSpace} ${css.currentCheck}`} aria-hidden data-subagent-current>
                      <IconCheckOutlineRegular size={16} />
                    </span>
                  )
                  : external ? <span className={css.sidebarSpace} /> : openChildAside === undefined
                    ? <span className={css.sidebarSpace} aria-hidden><IconChevronRightOutlineRegular /></span>
                    : (
                      <Tooltip label={t('open.sidebar')} delayMs={500} side="bottom" align="end">
                        <button
                          type="button"
                          className={css.sidebarButton}
                          aria-label={t('open.sidebar.aria', { label: primaryLabel })}
                          onClick={(event) => {
                            event.preventDefault()
                            event.stopPropagation()
                            openChildAside({ parentSessionId, childSessionId: entry.id, mode: entry.mode })
                          }}
                          onKeyDown={(event) => { event.stopPropagation() }}
                        >
                          <IconChevronRightOutlineRegular />
                        </button>
                      </Tooltip>
                    )}
              </div>
            </div>
            {!isExpanded && !external && !requiresOpening && childCatalog?.state === 'error' && (
              <div className={css.error} role="alert">
                <span>{t('load.error')}</span>
                <button type="button" className={css.refresh} onClick={() => { refreshProjection(entry.id) }}>
                  <IconRefreshOutlineRegular size={14} />
                  {t('retry')}
                </button>
              </div>
            )}
            {childCatalog !== undefined && isExpanded && (
              <div
                role="group"
                className={css.children}
              >
                <CatalogRows
                  parentSessionId={entry.id}
                  currentSessionId={currentSessionId}
                  catalog={childCatalog}
                  catalogs={catalogs}
                  summaries={summaries}
                  expanded={expanded}
                  level={level + 1}
                  {...sidebar === undefined ? {} : { sidebar }}
                  openChild={openChild}
                  {...openChildAside === undefined ? {} : { openChildAside }}
                  refreshProjection={refreshProjection}
                  toggleBranch={toggleBranch}
                  t={t}
                />
              </div>
            )}
          </div>
        )
      })}
    </>
  )
}

function useCatalogs(
  useSessions: SubagentHeaderLineageProps['useSessions'],
  useSessionStatus: SubagentHeaderLineageProps['useSessionStatus'],
) {
  const projections = useSessions(state => state.projectionsBySession)
  const summaries = useSessions(state => state.byId)
  const statuses = useSessionStatus(value => value)
  const catalogs = useMemo<Catalogs>(() => {
    return Object.fromEntries(Object.entries(projections).map(([id, snapshot]) => {
      const projected = snapshot.values.subagentCatalog
      const state = snapshot.state === 'idle'
        ? projected === undefined ? 'idle' : 'ready'
        : snapshot.state === 'migration-required' && projected !== undefined ? 'ready' : snapshot.state
      return [id, {
        state,
        error: snapshot.error,
        entries: (projected ?? []).map(entry => ({
          ...entry,
          activity: (statuses.get(entry.id)?.running ?? summaries[entry.id]?.running) === true
            ? 'running' as const : 'inactive' as const,
        })),
      } satisfies SubagentCatalogSnapshot]
    }))
  }, [projections, summaries, statuses])
  return { catalogs, summaries }
}

function prepareLevel(prepareCatalog: SubagentCatalogInjected['prepareCatalog'], sessionId: SessionId): void {
  void prepareCatalog(sessionId).catch((error: unknown) => {
    console.error('[ui-subagent] catalog discovery failed:', error)
  })
}

function useCatalogBranches(catalogs: Catalogs, prepareCatalog: SubagentCatalogInjected['prepareCatalog']) {
  const [expanded, setExpanded] = useState<ReadonlySet<SessionId>>(() => new Set())

  const closeBranch = (root: SessionId): void => {
    const closing = new Set<SessionId>()
    const visit = (parentSessionId: SessionId): void => {
      if (closing.has(parentSessionId) || !expanded.has(parentSessionId)) return
      closing.add(parentSessionId)
      const branch = catalogs[parentSessionId]
      for (const entry of branch?.entries ?? []) {
        visit(entry.id)
      }
    }
    visit(root)
    setExpanded(current => new Set([...current].filter(id => !closing.has(id))))
  }

  const toggleBranch = (childSessionId: SessionId): void => {
    if (expanded.has(childSessionId)) {
      closeBranch(childSessionId)
      return
    }
    setExpanded(current => new Set(current).add(childSessionId))
    prepareLevel(prepareCatalog, childSessionId)
  }

  const clearBranches = useCallback(() => { setExpanded(new Set()) }, [])
  const refreshProjection = useCallback((id: SessionId) => { prepareLevel(prepareCatalog, id) }, [prepareCatalog])
  return { expanded, toggleBranch, clearBranches, refreshProjection }
}

function focusCatalogItem(items: HTMLElement[], index: number): void {
  if (items.length === 0) return
  items[(index + items.length) % items.length]?.focus()
}

function navigateCatalog(event: KeyboardEvent<HTMLDivElement>, root: HTMLDivElement | null): void {
  const items = treeItems(root)
  const index = items.findIndex(item => item === document.activeElement)
  switch (event.key) {
    case 'Home': event.preventDefault(); focusCatalogItem(items, 0); break
    case 'End': event.preventDefault(); focusCatalogItem(items, items.length - 1); break
    case 'ArrowDown': event.preventDefault(); focusCatalogItem(items, index + 1); break
    case 'ArrowUp': event.preventDefault(); focusCatalogItem(items, index < 0 ? items.length - 1 : index - 1); break
  }
}

interface CatalogDropdownSharedProps extends Omit<InjectFace<SubagentCatalogInjected>, 'openCatalogSidebar'> {
  /** Session whose direct catalog roots the tree. */
  rootSessionId: SessionId
  useSessions: SubagentHeaderLineageProps['useSessions']
  useSessionStatus: SubagentHeaderLineageProps['useSessionStatus']
  t: TranslateNS<typeof NS>
  /** Section labels are useful only beside a visible shared-task list. */
  hasSharedTasks?: boolean
  /** Retain an empty catalog's entry for shared tasks or a task-board error. */
  hasBoardContent?: boolean
  renderFooter?: () => ReactNode
}

type CatalogDropdownProps = CatalogDropdownSharedProps & (
  | {
    /** Descendant-count control. */
    variant: 'count'
    openCatalogSidebar: () => void
    currentSessionId?: never
    displayTitle?: never
    openTitle?: never
  }
  | {
    /** Current-title sibling switcher. */
    variant: 'switcher'
    openCatalogSidebar?: never
    /** Selected descendant highlighted in the catalog. */
    currentSessionId: SessionId
    /** Visible title included in the switcher's hover target. */
    displayTitle: string
    /** Optional ancestor navigation when the combined title is clicked. */
    openTitle?: () => void
  }
)

/** One trigger-plus-tree dropdown over the catalog rooted at `rootSessionId`. */
function CatalogDropdown(props: CatalogDropdownProps) {
  const {
    rootSessionId, currentSessionId, displayTitle, openTitle, variant,
    useSessions, useSessionStatus, openChild, openChildAside, prepareCatalog, t, hasSharedTasks = false,
  } = props
  const ancestorSwitcher = variant === 'switcher' && openTitle !== undefined
  const { catalogs, summaries } = useCatalogs(useSessions, useSessionStatus)
  const catalog = catalogs[rootSessionId]
  const [open, setOpen] = useState(false)
  const { expanded, clearBranches, toggleBranch, refreshProjection } = useCatalogBranches(catalogs, prepareCatalog)
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const countRef = useRef<HTMLSpanElement>(null)
  const activityId = useId()
  const menuRef = useRef<HTMLDivElement>(null)
  const anchorName = `--dsh-subagents-${activityId.replaceAll(':', '')}`
  const hoverOpenTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const hoverCloseTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  // A click-opened (pinned) menu ignores hover-out; only explicit dismissal closes it.
  const pinnedRef = useRef(false)
  const currentEntry = currentSessionId === undefined
    ? undefined
    : catalog?.entries.find(entry => entry.id === currentSessionId)
  const switcherDisplayTitle = currentEntry !== undefined
    ? subagentDisplayTitle(summaries[currentEntry.id], currentEntry.label, entryName(currentEntry)) || entryName(currentEntry)
    : displayTitle
  const directChildren = catalog?.entries ?? []
  const directCount = directChildren.length
  const runningCount = directChildren.filter(entry => entry.activity === 'running').length
  const progress = catalogProgress(directChildren, summaries, t)
  const totalCountKey = directCount === 1 ? 'count.total.one' : 'count.total.other'
  const runningCountKey = runningCount === 1 ? 'count.running.one' : 'count.running.other'
  const presentedCatalog: SubagentCatalogSnapshot | undefined = catalog ?? (variant === 'switcher' || props.hasBoardContent
    ? { entries: [], state: 'idle', error: null }
    : undefined)

  const cancelHoverClose = useCallback((): void => {
    if (hoverCloseTimer.current === undefined) return
    clearTimeout(hoverCloseTimer.current)
    hoverCloseTimer.current = undefined
  }, [])

  const cancelHoverOpen = useCallback((): void => {
    if (hoverOpenTimer.current === undefined) return
    clearTimeout(hoverOpenTimer.current)
    hoverOpenTimer.current = undefined
  }, [])

  const changeOpen = useCallback((next: boolean, restoreFocus = false): void => {
    cancelHoverOpen()
    cancelHoverClose()
    if (next) {
      const trigger = triggerRef.current
      /* v8 ignore next -- a queued callback can outlive the trigger */
      if (trigger === null) return
      setOpen(true)
    }
    else {
      pinnedRef.current = false
      setOpen(false)
      clearBranches()
    }
    if (restoreFocus) queueMicrotask(() => { triggerRef.current?.focus({ preventScroll: true }) })
  }, [cancelHoverOpen, cancelHoverClose, clearBranches])

  // CSS owns the header-width breakpoint; interaction reads its result only when scheduling hover.
  const allowsHoverOpen = (): boolean => variant === 'switcher'
    || (countRef.current !== null && getComputedStyle(countRef.current).display !== 'none')

  const scheduleHoverOpen = (): void => {
    cancelHoverOpen()
    cancelHoverClose()
    if (open || !allowsHoverOpen()) return
    hoverOpenTimer.current = setTimeout(() => {
      hoverOpenTimer.current = undefined
      if (allowsHoverOpen()) changeOpen(true)
    }, 150)
  }

  const enterMenu = useCallback((event: { pointerType: string }) => {
    if (event.pointerType !== 'touch') cancelHoverClose()
  }, [cancelHoverClose])
  const selectChild = useCallback((address: SubagentAddress) => {
    openChild(address)
    changeOpen(false)
  }, [openChild, changeOpen])
  const selectChildAside = useCallback((address: SubagentAddress) => {
    openChildAside(address)
    changeOpen(false)
  }, [openChildAside, changeOpen])
  const scheduleHoverClose = useCallback((): void => {
    cancelHoverOpen()
    cancelHoverClose()
    if (pinnedRef.current) return
    hoverCloseTimer.current = setTimeout(() => {
      hoverCloseTimer.current = undefined
      changeOpen(false)
    }, 120)
  }, [cancelHoverOpen, cancelHoverClose, changeOpen])

  useEffect(() => {
    if (!open) return
    const closeOutside = (event: PointerEvent): void => {
      if (
        event.target instanceof Node
        && !rootRef.current?.contains(event.target)
        && !menuRef.current?.contains(event.target)
      ) {
        changeOpen(false)
      }
    }
    document.addEventListener('pointerdown', closeOutside)
    const dismiss = (event: globalThis.KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      changeOpen(false, menuRef.current?.contains(document.activeElement) === true)
    }
    document.addEventListener('keydown', dismiss)
    return () => {
      document.removeEventListener('pointerdown', closeOutside)
      document.removeEventListener('keydown', dismiss)
    }
  }, [open])

  useEffect(() => () => {
    cancelHoverOpen()
    cancelHoverClose()
  }, [])

  const visible = presentedCatalog !== undefined
    && (variant === 'switcher'
      || props.hasBoardContent || presentedCatalog.state === 'error'
      || presentedCatalog.entries.length > 0)
  useEffect(() => {
    if (visible) return
    cancelHoverOpen()
    cancelHoverClose()
    if (!open) return
    pinnedRef.current = false
    setOpen(false)
    clearBranches()
  }, [visible, open])

  if (!visible) return null

  const navigate = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.target instanceof Element
      && event.target !== triggerRef.current && event.target !== menuRef.current
      && event.target.closest('[role="tree"]') === null) return
    navigateCatalog(event, menuRef.current)
  }

  return (
    <div
      className={`${css.root} ${variant === 'switcher' ? css.switcherRoot : ''}`}
      ref={rootRef}
      data-subagent-action
      onKeyDown={navigate}
      onPointerLeave={scheduleHoverClose}
    >
      <Tooltip
        label={t(totalCountKey, { count: directCount })}
        disabled={open || variant === 'switcher'}
        delayMs={500} portal side="bottom"
      >
        <button
          ref={triggerRef}
          style={{ anchorName }}
          onPointerEnter={(event) => {
            if (event.pointerType !== 'touch') scheduleHoverOpen()
          }}
          type="button"
          className={variant === 'switcher'
            ? `${css.switcherTrigger} ${ancestorSwitcher ? css.ancestorSwitcherTrigger : ''}`
            : css.trigger}
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-label={variant === 'switcher'
            ? t('switcher.aria', { title: switcherDisplayTitle })
            : t(totalCountKey, { count: directCount })}
          aria-describedby={variant === 'count' && runningCount > 0 ? activityId : undefined}
          onClick={() => {
            if (variant === 'count') {
              changeOpen(false)
              props.openCatalogSidebar()
              return
            }
            if (openTitle !== undefined) {
              changeOpen(false)
              openTitle()
              return
            }
            pinnedRef.current = true
            changeOpen(true)
            prepareLevel(prepareCatalog, rootSessionId)
            queueMicrotask(() => { menuRef.current?.focus({ preventScroll: true }) })
          }}
          onKeyDown={(event) => {
            if (event.key !== 'ArrowDown') return
            event.preventDefault()
            event.stopPropagation()
            cancelHoverOpen()
            cancelHoverClose()
            pinnedRef.current = true
            if (!open) changeOpen(true)
            prepareLevel(prepareCatalog, rootSessionId)
            queueMicrotask(() => { focusCatalogItem(treeItems(menuRef.current), 0) })
          }}
        >
          {variant === 'switcher'
            ? <span className={css.switcherTitle}>{switcherDisplayTitle}</span>
            : (
              <>
                <span className={css.activitySlot} aria-hidden>
                  <IconUsersOutlineRegular size={14} className={runningCount > 0 ? css.compactIcon : undefined} />
                  {runningCount > 0 && <StateDot state="ongoing" className={css.textModeActivity} />}
                </span>
                <span ref={countRef} className={css.count} data-subagent-count>{t(totalCountKey, { count: directCount })}</span>
              </>
            )}
          {variant === 'switcher' && <SubagentSwitcherIcon />}
        </button>
      </Tooltip>
      {variant === 'count' && runningCount > 0 && (
        <span id={activityId} hidden>{t(runningCountKey, { count: runningCount })}</span>
      )}
      {open && createPortal((
        <MenuSurface
          ref={menuRef}
          className={css.menu}
          style={{ positionAnchor: anchorName }}
          role="dialog"
          tabIndex={-1}
          aria-label={t('tree.aria')}
          data-subagent-panel
          onPointerEnter={enterMenu}
          onPointerLeave={scheduleHoverClose}
        >
          <div className={css.menuBody}>
            {hasSharedTasks && (
              <div className={css.sectionHeader} data-subagent-section-header>
                <span className={css.sectionIcon} aria-hidden><IconUsersOutlineRegular size={14} /></span>
                <h3 className={css.sectionTitle}>{t('section.title')}</h3>
                {progress && <span className={css.sectionProgress}>{progress}</span>}
              </div>
            )}
            {hasSharedTasks && presentedCatalog.state === 'ready' && directCount === 0 && (
              <p className={css.sectionEmpty}>{t('section.empty')}</p>
            )}
            <div role="tree" aria-label={t('tree.aria')}>
              <CatalogRows
                parentSessionId={rootSessionId}
                currentSessionId={currentSessionId}
                catalog={presentedCatalog}
                catalogs={catalogs}
                summaries={summaries}
                expanded={expanded}
                level={1}
                openChild={selectChild}
                openChildAside={selectChildAside}
                refreshProjection={refreshProjection}
                toggleBranch={toggleBranch}
                t={t}
              />
            </div>
            {props.renderFooter?.()}
          </div>
        </MenuSurface>
      ), document.body)}
    </div>
  )
}

/**
 * Render task-board contributions inside either catalog surface.
 * @param props - The Session-scoped footer slot renderer.
 * @returns Content contributed to the catalog footer.
 */
export function SubagentCatalogFooter({ renderSlot }: FactoryComponentPropsOf<'subagent.catalog.footer'>) {
  return renderSlot('conversation.session.header.actions.subagent.footer', {})
}

/**
 * Label the catalog tab with its existing subagent icon.
 * @param props - Catalog locale.
 * @returns Icon and tab label.
 */
export function SubagentCatalogTitle({ t }: PropsLocale<typeof NS>) {
  return (
    <>
      <IconUsersOutlineRegular size={16} className={css.sidebarTabIcon} aria-hidden />
      <span className={css.sidebarTabLabel}>{t('section.title')}</span>
    </>
  )
}

const completedPageSize = 10
const sidebarGroupOrder = ['active', 'completed', 'inactive', 'external'] as const

function SidebarCatalogSections(props: Omit<CatalogRowsProps, 'level' | 'sidebar'> & { t: TranslateNS<typeof NS> }) {
  const { catalog, currentSessionId, summaries, t } = props
  const [completedLimit, setCompletedLimit] = useState(completedPageSize)
  const completedTree = useRef<HTMLDivElement>(null)
  const headingId = useId()
  const groups: Record<(typeof sidebarGroupOrder)[number], SubagentCatalogSnapshot['entries']> = {
    active: [], completed: [], inactive: [], external: [],
  }
  for (const entry of catalog.entries) {
    const group = entry.mode === 'external' ? 'external'
      : entry.activity === 'running' ? 'active'
        : completedEntry(entry, summaries[entry.id]) ? 'completed' : 'inactive'
    groups[group].push(entry)
  }
  groups.completed.sort((left, right) => (summaries[right.id]?.updatedAt ?? 0) - (summaries[left.id]?.updatedAt ?? 0))
  const currentIndex = groups.completed.findIndex(entry => entry.id === currentSessionId)
  const completedShown = Math.max(completedLimit, currentIndex + 1)
  const showMore = useCallback(() => {
    setCompletedLimit(completedShown + completedPageSize)
    requestAnimationFrame(() => {
      const items = completedTree.current?.querySelectorAll<HTMLElement>('[role="treeitem"][aria-level="1"]')
      items?.[completedShown]?.focus()
    })
  }, [completedShown])
  if (catalog.entries.length === 0) {
    return catalog.state === 'ready'
      ? <p className={css.catalogEmpty}>{t('section.empty')}</p>
      : <CatalogRows {...props} level={1} sidebar />
  }

  return (
    <>
      {catalog.state === 'error' && (
        <CatalogRows {...props} level={1} catalog={{ ...catalog, entries: [] }} sidebar />
      )}
      {sidebarGroupOrder.map((group) => {
        const entries = groups[group]
        if (group !== 'active' && entries.length === 0) return null
        const currentHeading = `${headingId}-${group}`
        const visible = group === 'completed' ? entries.slice(0, completedShown) : entries
        const remaining = entries.length - visible.length
        return (
          <section key={group} className={css.catalogGroup} aria-labelledby={currentHeading}>
            <h3 id={currentHeading} className={css.catalogGroupHeading}>
              {t(`sidebar.group.${group}`)}{' '}
              <span className={css.catalogCount}>{entries.length}</span>
            </h3>
            {visible.length === 0
              ? <p className={css.catalogEmpty}>{t('sidebar.emptyActive')}</p>
              : (
                <div
                  id={`${currentHeading}-rows`}
                  ref={group === 'completed' ? completedTree : undefined}
                  role="tree"
                  aria-labelledby={currentHeading}
                  onKeyDown={(event) => { navigateCatalog(event, event.currentTarget) }}
                >
                  <CatalogRows {...props} catalog={{ ...catalog, state: 'ready', entries: visible }} level={1} sidebar />
                </div>
              )}
            {remaining > 0 && (
              <Button
                size="sm"
                variant="ghost"
                className={css.revealCompleted}
                aria-controls={`${currentHeading}-rows`}
                onClick={showMore}
              >
                {t('sidebar.showMore', { count: Math.min(remaining, completedPageSize) })}
                <IconChevronDownOutlineRegular size={14} aria-hidden />
              </Button>
            )}
          </section>
        )
      })}
    </>
  )
}

/** Props supplied to the parent-Session catalog sidebar. */
export type SubagentCatalogSidebarProps = PropsRuntime<'sidebar.right.pane.tab'> & PropsLocale<typeof NS>
  & PropsRenderFactories & Pick<SubagentCatalogInjected, 'prepareCatalog'>

/**
 * Show the current Session's tree in a retained tab and open details beside its tab chip.
 * @param props - Parent Session, sidebar navigation, and projection discovery.
 * @returns The scrollable catalog and contributed footer.
 */
export function SubagentCatalogSidebar({
  sessionId, useSession, useSessions, useSessionStatus, useTabInfo, prepareCatalog, renderFactorySlot, t,
}: SubagentCatalogSidebarProps) {
  const { panel, tab } = useTabInfo()
  const { catalogs, summaries } = useCatalogs(useSessions, useSessionStatus)
  const { expanded, toggleBranch, refreshProjection } = useCatalogBranches(catalogs, prepareCatalog)
  const parentSessionId = useSession(snapshot => snapshot.subagent?.address.parentSessionId)
  const rootSessionId = parentSessionId ?? sessionId
  const showFooter = parentSessionId === undefined && summaries[sessionId]?.origin !== 'subagent'
  const catalog: SubagentCatalogSnapshot = catalogs[rootSessionId] ?? { entries: [], state: 'idle', error: null }
  const scroller = useRef<HTMLDivElement>(null)
  const position = useRef<{ scrollTop: number; childSessionId: SessionId } | null>(null)
  useEffect(() => { prepareLevel(prepareCatalog, rootSessionId) }, [prepareCatalog, rootSessionId])
  useLayoutEffect(() => {
    const list = scroller.current
    if (!tab.visible || position.current === null || list === null) return
    const { scrollTop, childSessionId } = position.current
    list.scrollTop = scrollTop
    position.current = null
    // The tab host clears inert in its own layout effect.
    queueMicrotask(() => {
      const items = treeItems(list)
      const current = items.find(row => row.dataset.subagentCatalogId === childSessionId)
      const target = current ?? list.querySelector<HTMLButtonElement>(`.${css.revealCompleted}`) ?? items[0]
      target?.focus()
    })
  }, [tab.visible])

  const openChild = useCallback((address: SubagentAddress): void => {
    if (scroller.current !== null) {
      position.current = { scrollTop: scroller.current.scrollTop, childSessionId: address.childSessionId }
    }
    const params = tab.navigation.params
    const readOnly = params !== undefined && 'childReadOnly' in params && params.childReadOnly
    tab.actions.openResource(subagentChatAddress(address), { params: { catalogPaneId: panel.id, ...(readOnly ? { readOnly: true } : {}) } })
  }, [tab, panel.id])

  return (
    <div ref={scroller} className={css.sidebarCatalog} data-subagent-sidebar-list="">
      <SidebarCatalogSections
        key={rootSessionId}
        parentSessionId={rootSessionId}
        currentSessionId={parentSessionId === undefined ? undefined : sessionId}
        catalog={catalog}
        catalogs={catalogs}
        summaries={summaries}
        expanded={expanded}
        openChild={openChild}
        refreshProjection={refreshProjection}
        toggleBranch={toggleBranch}
        t={t}
      />
      {showFooter && renderFactorySlot('subagent.catalog.footer', {})}
    </div>
  )
}

/** Full props for the root-session catalog entry in the header actions band. */
export type SubagentCatalogActionProps =
  PropsRuntime<'conversation.session.header.actions'> & InjectFace<SubagentCatalogActionInjected> & PropsLocale<typeof NS>
  & PropsRenderFactories

/**
 * Session-header catalog action for root sessions with a sidebar entry and hover preview. Child sessions render nothing
 * here — their breadcrumb switcher in the lineage slot owns the same
 * navigation.
 * @param props - Session standard props plus the catalog actions and translator.
 * @returns The count control for a root session.
 */
export function SubagentCatalogAction(props: SubagentCatalogActionProps) {
  const addressedChild = props.useSession(snapshot => snapshot.subagent !== null)
  const listedChild = props.useSessions(state => state.byId[props.sessionId]?.origin === 'subagent')
  if (addressedChild || listedChild) return null
  return <RootCatalogAction {...props} />
}

/**
 * Present the existing native count control without navigating away from its Sidebar host.
 * @param props Session-scoped native catalog sources and child presentation.
 * @returns The standard catalog control and native list navigation.
 */
export function SubagentCatalogControl(props: FactoryComponentPropsOf<'subagent.catalog.control'>) {
  const { openSidebarChild, openSidebarCatalog, childReadOnly } = props
  const openChild = useCallback((address: SubagentAddress) => {
    openSidebarChild(address, childReadOnly === true)
  }, [openSidebarChild, childReadOnly])
  const openCatalogSidebar = useCallback(() => { openSidebarCatalog(childReadOnly === true) }, [openSidebarCatalog, childReadOnly])
  return <SubagentCatalogAction {...props} openChild={openChild} openChildAside={openChild} openCatalogSidebar={openCatalogSidebar} />
}

/** Bind task-board visibility only in root conversations. */
function RootCatalogAction({
  sessionId, useProjection, useSessions, useSessionStatus, useFooterAvailable,
  openChild, openChildAside, refreshProjection, prepareCatalog, openCatalogSidebar, t, renderFactorySlot,
}: SubagentCatalogActionProps) {
  const hasSharedTasks = useProjection('agentTeam', team => team?.enabled === true
    && team.tasks.some(task => task.status !== 'deleted'))
  const hasTaskFailure = useProjection('agentTeam', team => team?.enabled === true && team.failure !== undefined)
  const footerAvailable = useFooterAvailable(value => value)
  const renderFooter = useCallback(() => renderFactorySlot('subagent.catalog.footer', {}), [renderFactorySlot])
  return (
    <CatalogDropdown
      key={sessionId}
      rootSessionId={sessionId}
      variant="count"
      openCatalogSidebar={openCatalogSidebar}
      hasSharedTasks={footerAvailable && hasSharedTasks}
      hasBoardContent={footerAvailable && (hasSharedTasks || hasTaskFailure)}
      renderFooter={renderFooter}
      useSessions={useSessions}
      useSessionStatus={useSessionStatus}
      openChild={openChild}
      openChildAside={openChildAside}
      refreshProjection={refreshProjection}
      prepareCatalog={prepareCatalog}
      t={t}
    />
  )
}

/**
 * Render one breadcrumb title together with its subagent navigation.
 * @param props - Breadcrumb title, session standard props, and catalog actions.
 * @returns A title-and-chevron sibling switcher, or nothing on a root session.
 */
export function SubagentHeaderLineage({
  lineageSessionId, displayTitle, openTitle,
  useSessions, useSession, useSessionStatus, openChild, openChildAside, openCatalogSidebar, refreshProjection, prepareCatalog, t,
}: SubagentHeaderLineageProps) {
  const address = useSession(session => session.subagent?.address)
  const parentId = useSessions((state) => {
    if (address?.childSessionId === lineageSessionId) return address.parentSessionId
    for (const [parentId, snapshot] of Object.entries(state.projectionsBySession)) {
      if (snapshot.values.subagentCatalog?.some(entry => entry.id === lineageSessionId)) return parentId as SessionId
    }
    const summary = state.byId[lineageSessionId]
    return summary?.origin === 'subagent' ? summary.parentId : undefined
  })
  const shared = { useSessions, useSessionStatus, openChild, openChildAside, refreshProjection, prepareCatalog, t }
  // Root sessions carry no breadcrumb; their descendant count lives in the
  // header actions band (SubagentCatalogAction).
  if (parentId === undefined) return null
  return (
    <>
      <CatalogDropdown
        key={`switcher:${lineageSessionId}`}
        rootSessionId={parentId}
        currentSessionId={lineageSessionId}
        variant="switcher"
        displayTitle={displayTitle}
        {...openTitle === undefined ? {} : { openTitle }}
        {...shared}
      />
      {openTitle === undefined && (
        <CatalogDropdown
          key={`children:${lineageSessionId}`}
          rootSessionId={lineageSessionId}
          variant="count"
          openCatalogSidebar={openCatalogSidebar}
          {...shared}
        />
      )}
    </>
  )
}
