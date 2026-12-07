// @vitest-environment jsdom
/** Official Session-panel coverage alongside the retained sidebar catalog suite. */
import { contextMenuHook, responsiveHooks, themeHooks } from '@deepseek-ai/dsh-client-test-runtime'
import { createDocumentPortal } from '@deepseek-ai/dsh-client-ui-renderer/src/client/document-portal.tsx'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { useState } from 'react'
import { allowAllAccess, bindSnapshotSelector, makeTranslate, RemoteError, sessionSnapshot } from '@deepseek-ai/dsh-client-test-runtime'
import type { SessionListState, SessionSummary, SessionSnapshot } from '@deepseek-ai/dsh-api-session-controller/client'
import type { SubagentAddress, SubagentCatalogEntry } from '@deepseek-ai/dsh-subagent/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { SessionStatusSnapshot } from '@deepseek-ai/dsh-client-ui-session-status/client'
import { SubagentHeaderLineage, type SubagentHeaderLineageProps } from '../src/client/SubagentHeaderLineage.tsx'
import { SubagentsProgress, SubagentsRunningIndicator, SubagentsSection, type SubagentsProgressProps, type SubagentsRunningIndicatorProps, type SubagentsSectionProps } from '../src/client/SubagentsSection.tsx'
import { createSubagentsSectionStore } from '../src/client/subagents-store.ts'
import { en, zh } from '../src/client/locales.ts'
import type { PanelDetailsProps, PanelFoldProps } from '@deepseek-ai/dsh-client-ui-session-panel/client'


/** The renderer's portal into this test document, as a mounted Slot receives it. */
const Portal = createDocumentPortal(document)


afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const PARENT = 'parent' as SessionId
const CHILD = 'child' as SessionId
const GRANDCHILD = 'grandchild' as SessionId
const t: SubagentHeaderLineageProps['t'] = makeTranslate(zh)

/** One Session's section store, as the registration mints it. */
type SectionStore = ReturnType<ReturnType<typeof createSubagentsSectionStore>['create']>

type HeaderCatalogProps = SubagentHeaderLineageProps & { dismissOverlay?: () => void; store?: SectionStore | undefined }

type CatalogFixtureEntry<Entry = SubagentCatalogEntry> = Entry extends SubagentCatalogEntry
  ? Omit<Entry, 'createdAt'> & { activity: 'running' | 'inactive' }
  : never

type CatalogFixture = {
  entries: readonly CatalogFixtureEntry[]
  state: SessionListState['projectionsBySession'][SessionId]['state']
  error: SessionListState['projectionsBySession'][SessionId]['error']
}

function catalog(over: Partial<CatalogFixture> = {}): CatalogFixture {
  return {
    entries: [
      {
        id: CHILD, mode: 'continuable', label: 'worker',
        activity: 'running',
      },
      {
        id: 'child-2' as SessionId, mode: 'one-shot',
        label: 'reviewer', activity: 'inactive',
      },
    ],
    state: 'ready',
    error: null,
    ...over,
  }
}

function props(
  value: CatalogFixture | undefined,
  nested: Readonly<Record<SessionId, CatalogFixture>> = {},
  summaries?: Readonly<Record<SessionId, SessionSummary>>,
  boundAddress?: SubagentAddress,
) {
  const catalogs = value === undefined ? nested : { [PARENT]: value, ...nested }
  const statuses: SessionStatusSnapshot = new Map()
  const state = {
    ids: [CHILD],
    byId: summaries ?? {
      ...Object.fromEntries(Object.values(catalogs).flatMap(catalog => catalog.entries.map(entry => [entry.id, {
        id: entry.id, displayTitle: entry.label ?? entry.id, running: entry.activity === 'running', blank: false, updatedAt: 1, retainedBy: {},
      }]))),
      [CHILD]: {
        id: CHILD,
        title: '正在扫描项目文件',
        displayTitle: 'worker',
        running: Object.values(catalogs).some(catalog => catalog.entries.some(entry => entry.id === CHILD && entry.activity === 'running')),
        retainedBy: {},
        blank: false,
        updatedAt: Date.now(),
      },
    },
    phase: 'ready',
    projectionsBySession: Object.fromEntries(Object.entries(catalogs).map(([id, catalog]) => [id, {
      state: catalog.state, error: catalog.error,
      values: {
        subagentCatalog: catalog.entries.map(({ activity: _activity, ...entry }) => ({ ...entry, createdAt: 1 })),
      },
    }])) ,
  } satisfies SessionListState
  function useSessions<T>(select: (snapshot: SessionListState) => T): T {
    return select(state)
  }
  const snapshot: SessionSnapshot = {
    ...sessionSnapshot(PARENT),
    subagent: boundAddress === undefined ? null : { address: boundAddress },
  }
  const unused = (): never => { throw new Error('Subagent header fixture does not provide this slot source or action') }
  const standard = {
    usePanelInfo: unused,
    useSessionRetainInfo: unused,
    useWorkspaces: unused,
    useResource: unused,
    ...allowAllAccess,
    useContextMenu: contextMenuHook(),
    ...responsiveHooks({ portal: Portal }), ...themeHooks(),
    useProjection: unused,
    useConversation: unused,
    useInput: unused,
    useChat: unused,
    useTrajectory: unused,
    inputActions: {
      insertQuote: () => false,
      captureInsertion: unused,
      insertText: unused,
      setDraft: unused,
      persistDraft: unused,
      addAttachments: unused,
      removeAttachment: unused,
      pruneAttachments: unused,
      submit: unused,
    },
  }
  return {
    ...standard,
    sessionId: PARENT,
    useSessions,
    useSessionStatus: <T,>(select: (snapshot: SessionStatusSnapshot) => T): T => select(statuses),
    useSession: <T,>(select: (snapshot: SessionSnapshot) => T): T => select(snapshot),
    openChild: vi.fn(),
    openCatalogSidebar: vi.fn(),
    openChildAside: vi.fn(),
    refreshProjection: vi.fn(),
    prepareCatalog: vi.fn<(id: SessionId) => Promise<void>>().mockResolvedValue(),
    lineageSessionId: PARENT,
    displayTitle: 'Parent title',
    t,
  } satisfies HeaderCatalogProps
}

function summary(id: SessionId, updatedAt: number): SessionSummary {
  return {
    id,
    displayTitle: id,
    running: false,
    retainedBy: {},
    blank: false,
    updatedAt,
  }
}

function hoverCatalog(trigger: HTMLElement): void {
  vi.useFakeTimers()
  fireEvent.pointerEnter(trigger)
  act(() => { vi.advanceTimersByTime(150) })
}

/**
 * Rest the pointer on a Session panel row past the hover card's 500ms dwell and
 * read the card's parts in order, then leave it.
 * @param row - the row's treeitem.
 * @returns the card's lines, or null while no card shows.
 */
async function hoverDetailsOf(row: HTMLElement): Promise<string[] | null> {
  vi.stubGlobal('matchMedia', vi.fn((query: string) => ({ matches: query === '(any-hover: hover)' })))
  const anchor = row.parentElement as HTMLElement
  fireEvent.pointerEnter(anchor, { pointerType: 'mouse' })
  await act(async () => { await vi.advanceTimersByTimeAsync(500) })
  const card = document.querySelector('[data-session-panel-details]')
  const lines = card === null ? null : [...card.children].map(child => child.textContent ?? '')
  fireEvent.pointerLeave(anchor, { pointerType: 'mouse' })
  await act(async () => { await vi.advanceTimersByTimeAsync(400) })
  return lines
}

/**
 * The two surfaces as the real page composes them: the breadcrumb switcher
 * (child sessions, lineage slot) and the Session panel section listing the
 * Session's own subagents. The section sees the same Session the lineage renders.
 */
function HeaderCatalog({ store, ...props }: HeaderCatalogProps) {
  return (
    <>
      <SubagentHeaderLineage {...props} />
      <Section {...props} sessionId={props.lineageSessionId} store={store} />
    </>
  )
}

/**
 * The Session panel's Factories as these suites render them: the fold control as a button with its state, name, and
 * label, and a row's details as one element per part in order. ui-session-panel's own suite owns their markup.
 */
function renderPanelFactory(name: string, input: object) {
  if (name === 'conversation.session.panel.details') {
    const { title, lines = [], status, facts = [] } = input as PanelDetailsProps
    return (
      <div data-session-panel-details="">
        {title !== undefined && <div>{title}</div>}
        {lines.map(line => <div key={line}>{line}</div>)}
        {status !== undefined && <div data-state={status.state}>{status.label}</div>}
        {facts.length > 0 && <div>{facts.map(fact => <span key={fact.kind} data-fact={fact.kind}>{fact.label}</span>)}</div>}
      </div>
    )
  }
  const fold = input as PanelFoldProps
  return <button type="button" data-fold="" aria-expanded={fold.expanded} aria-label={fold.name} onClick={fold.onToggle}>{fold.label}</button>
}

/** The section with the panel owner values, its Session's store (a fresh one unless given), and the fold control. */
function Section({ store, dismissOverlay, ...props }: Omit<HeaderCatalogProps, 'lineageSessionId' | 'displayTitle'>) {
  const [own] = useState(() => store ?? createSubagentsSectionStore().create())
  const [useStore] = useState(() => bindSnapshotSelector(own))
  const sectionProps = {
    ...props, presentation: 'docked', dismissOverlay: dismissOverlay ?? vi.fn(), useStore, actions: own.actions, renderFactorySlot: renderPanelFactory,
  } as SubagentsSectionProps
  return <SubagentsSection {...sectionProps} />
}

describe('SubagentsSection', () => {


  it('shows the description on one line, the Session id in its hover card, and opens the row without a description toggle', async () => {
    vi.useFakeTimers()
    const description = 'Check the construction and all bounds. '.repeat(20).trim()
    const input = props(catalog({
      entries: [{ id: CHILD, mode: 'continuable', label: description, activity: 'running' }],
    }))
    const dismissOverlay = vi.fn()
    render(<HeaderCatalog {...input} dismissOverlay={dismissOverlay} />)
    const row = screen.getByRole('treeitem', { name: new RegExp(CHILD) })
    const primary = within(row).getByText(description)
    expect(within(row).queryByText(CHILD)).toBeNull()
    expect((await hoverDetailsOf(row))?.slice(0, 2)).toEqual([description, `负责人：${CHILD}`])
    expect(row.getAttribute('aria-label')).toMatch(/^Check the construction/)
    expect(primary.tagName).toBe('SPAN')
    expect(primary.getAttribute('aria-expanded')).toBeNull()
    expect(primary.querySelector('svg')).toBeNull()
    expect(within(row).queryByRole('button', { name: /描述/ })).toBeNull()
    fireEvent.click(primary)
    expect(input.openChild).toHaveBeenCalledExactlyOnceWith({ parentSessionId: PARENT, childSessionId: CHILD, mode: 'continuable' })
    // Opening a subagent closes the panel overlay; the section keeps its tree.
    expect(dismissOverlay).toHaveBeenCalledOnce()
    expect(screen.getByRole('treeitem')).toBeTruthy()
  })


  it('shows current catalog-only child status before Host list discovery', () => {
    const input = props(catalog({ entries: [{ id: CHILD, mode: 'continuable', label: 'worker', activity: 'inactive' }] }))
    const initial = input.useSessions(state => state)
    const statuses: SessionStatusSnapshot = new Map([[CHILD, {
      running: true, completionUnread: false, completionFailed: false, pendingInteraction: undefined,
    }]])
    render(<HeaderCatalog {...input}
      useSessions={select => select({ ...initial, ids: [] })}
      useSessionStatus={select => select(statuses)}
    />)
    expect(screen.getByRole('treeitem', { name: /worker.*正在运行/ })).toBeTruthy()
  })


  it('shows retained children while an idle projection awaits refresh', () => {
    const injected = props(catalog())
    const initial = injected.useSessions(state => state)
    let projections: SessionListState['projectionsBySession'] = {
      [PARENT]: { state: 'idle', error: null, values: {} },
    }
    const current: HeaderCatalogProps = {
      ...injected,
      useSessions: select => select({ ...initial, projectionsBySession: projections }),
    }
    const view = render(<HeaderCatalog {...current} />)
    expect(screen.queryByRole('tree')).toBeNull()

    projections = {
      [PARENT]: { ...initial.projectionsBySession[PARENT]!, state: 'idle' },
    }
    view.rerender(<HeaderCatalog {...current} />)
    expect(screen.getByRole('treeitem', { name: /worker/ })).toBeTruthy()
    expect(screen.getByRole('treeitem', { name: /reviewer/ })).toBeTruthy()
  })


  it('renders stable rows and catalog-addressed navigation', () => {
    const input = props(catalog())
    render(<HeaderCatalog {...input} />)

    expect(input.refreshProjection).not.toHaveBeenCalled()
    expect(screen.getAllByRole('treeitem')).toHaveLength(2)
    expect(screen.getByText('worker')).toBeTruthy()
    expect(screen.queryByText('正在扫描项目文件')).toBeNull()
    expect(screen.getByRole('treeitem', { name: /reviewer child-2 · 一次性 · 当前未运行/ })).toBeTruthy()
    expect(screen.queryByRole('button', { name: '展开 worker 的下级子智能体' })).toBeNull()
    expect(screen.queryByRole('button', { name: '展开 reviewer 的下级子智能体' })).toBeNull()

    const sidebarButton = within(screen.getByRole('treeitem', { name: /worker/ }))
      .getByRole('button', { name: '在侧边栏打开 worker' })
    fireEvent.keyDown(sidebarButton, { key: 'Enter' })
    fireEvent.click(sidebarButton)
    expect(input.openChildAside).toHaveBeenCalledWith({
      parentSessionId: PARENT, childSessionId: CHILD, mode: 'continuable',
    })

    fireEvent.click(screen.getByRole('treeitem', { name: /worker/ }))
    expect(input.openChild).toHaveBeenCalledWith({
      parentSessionId: PARENT,
      childSessionId: CHILD, mode: 'continuable',
    })
  })


  it('covers fallback labels and keyboard row activation', () => {
    const unlabeled = 'unlabeled' as SessionId
    const input = props(catalog({
      entries: [
        {
          id: CHILD, mode: 'continuable', label: 'worker',
          activity: 'running',
        },
        {
          id: unlabeled, mode: 'one-shot',
          activity: 'inactive',
        },
      ],
    }))
    render(<HeaderCatalog {...input} />)

    fireEvent.keyDown(screen.getByRole('treeitem', { name: /worker/ }), { key: 'Enter' })
    expect(input.openChild).toHaveBeenLastCalledWith({
      parentSessionId: PARENT,
      childSessionId: CHILD, mode: 'continuable',
    })
    fireEvent.keyDown(screen.getByRole('treeitem', { name: /unlabeled/ }), { key: ' ' })
    expect(input.openChild).toHaveBeenLastCalledWith({
      parentSessionId: PARENT,
      childSessionId: unlabeled, mode: 'one-shot',
    })
  })


  it('shows durable completion and token totals, ticks active duration, and freezes inactive rows', async () => {
    const now = 2_000_000_000_000
    const minute = 60_000
    const hour = 60 * minute
    const day = 24 * hour
    vi.useFakeTimers()
    vi.setSystemTime(now)
    const rows = [
      ['running', 'running', 65_000, now - 5_000, now - 1_000, now],
      ['finished', 'inactive', 3_723_000, undefined, undefined, now - 60_000],
      ['interrupted', 'inactive', 2_000, now - 7_000, now - 3_000, now + 60_000],
      ['days', 'inactive', 12 * day + 5 * hour + 6 * minute + 7_000, undefined, undefined, now],
      ['whole-day', 'inactive', day, undefined, undefined, now],
      ['months', 'inactive', 192 * day, undefined, undefined, now],
      ['whole-month', 'inactive', 30 * day, undefined, undefined, now],
      ['years', 'inactive', 832 * day, undefined, undefined, now],
      ['whole-year', 'inactive', 365 * day, undefined, undefined, now],
    ] as const
    const usageById = {
      running: {
        uncachedInputTokens: 1_000,
        outputTokens: 200,
        cacheReadTokens: 3_000,
        cacheWriteTokens: 400,
      },
      finished: {
        uncachedInputTokens: 123,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
      },
      interrupted: {
        uncachedInputTokens: 123_000_000,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
      },
    } as const
    const entries = rows.map(([id, activity]) => ({
      id: id as SessionId,
      mode: 'continuable' as const,
      label: id,
      activity,
    }))
    const summaries = Object.fromEntries(rows.map(([
      id, activity, settledMs, activeSince, activeThrough, updatedAt,
    ]) => {
      const childId = id as SessionId
      return [id, {
        ...summary(childId, updatedAt),
        parentId: PARENT,
        origin: 'subagent' as const,
        running: activity === 'running',
        projectionValues: {
          subagentTiming: {
            settledMs,
            ...(id === 'finished'
              ? { lastTurnCompleted: true }
              : id === 'interrupted'
                ? { lastTurnCompleted: false }
                : {}),
            ...(activeSince === undefined || activeThrough === undefined
              ? {}
              : { active: { since: activeSince, through: activeThrough } }),
          },
          tokenUsage: id in usageById
            ? usageById[id as keyof typeof usageById]
            : undefined,
        },
      }]
    })) as Record<SessionId, SessionSummary>
    const input = props(catalog({ entries }), {}, summaries)
    render(<HeaderCatalog {...input} />)
    // Nine rows fold to five; this case reads every row's measures.
    fireEvent.click(document.querySelector('[data-fold]') as HTMLElement)

    const runningRow = screen.getByRole('treeitem', { name: /running.*4\.6K tok · 1分10秒/ })
    // The row keeps only the compact duration; the tokens and exact duration show in its hover card.
    expect(within(runningRow).queryByText('4.6K tok')).toBeNull()
    expect(within(runningRow).getByText('1分10秒')).toBeTruthy()
    const finishedRow = screen.getByRole('treeitem', { name: /finished.*已完成.*123 tok · 1小时02分03秒/ })
    expect(finishedRow.querySelector('[data-state="done"]')).not.toBeNull()
    const interruptedRow = screen.getByRole('treeitem', { name: /interrupted.*当前未运行.*123M tok · 6秒/ })
    expect(interruptedRow.querySelector('[data-state="idle"]')).not.toBeNull()
    for (const row of [runningRow, finishedRow, interruptedRow]) {
      expect(row.querySelector('[data-state]')?.parentElement?.className).toContain('rowActivitySlot')
    }
    expect(screen.getByRole('treeitem', { name: /days.*12天05小时06分07秒/ })).toBeTruthy()
    // The exact duration reaches the row's accessible name; the compact cell carries no native title.
    expect(screen.getByText('12天5小时').hasAttribute('title')).toBe(false)
    expect(screen.getByText('1天')).toBeTruthy()
    expect(screen.getByText('约6个月12天')).toBeTruthy()
    expect(screen.getByText('约1个月')).toBeTruthy()
    expect(screen.getByText('约2年3个月')).toBeTruthy()
    expect(screen.getByText('约1年')).toBeTruthy()

    await act(async () => { await vi.advanceTimersByTimeAsync(1_000) })
    expect(screen.getByRole('treeitem', { name: /running.*4\.6K tok · 1分11秒/ })).toBeTruthy()
    expect(screen.getByRole('treeitem', { name: /finished.*已完成.*123 tok · 1小时02分03秒/ })).toBeTruthy()
    expect(screen.getByRole('treeitem', { name: /interrupted.*当前未运行.*123M tok · 6秒/ })).toBeTruthy()
    // Hovering lets the clock run, so the running row's card is read last.
    expect(await hoverDetailsOf(finishedRow)).toEqual(['finished', '负责人：finished', '已完成 · 可继续', '123 tok1小时02分03秒'])
    const live = await hoverDetailsOf(screen.getByRole('treeitem', { name: /^running/ }))
    expect(live?.slice(0, 3)).toEqual(['running', '负责人：running', '正在运行 · 可继续'])
    expect(live?.[3]).toMatch(/^4\.6K tok1分1\d秒$/)
  })


  it.each([false, true])('keeps legacy rows navigable without a migration notice, with cached descendants=%s', (cached) => {
    const input = props(catalog(), cached ? {
      [CHILD]: catalog({ entries: [{ id: GRANDCHILD, mode: 'continuable', label: 'indexer', activity: 'inactive' }] }),
    } : {}, {
      [CHILD]: { ...summary(CHILD, 1), formatStatus: 'migration-required', running: true },
    })
    let state = input.useSessions(value => value)
    const current = { ...input, useSessions: <T,>(select: (value: SessionListState) => T): T => select(state) }
    const view = render(<HeaderCatalog {...current} />)

    const child = screen.getByRole('treeitem', { name: /worker/ })
    expect(within(child).queryByText(/需要迁移/)).toBeNull()
    expect(child.getAttribute('aria-label')).not.toContain('需要迁移')
    expect(within(child).queryByRole('button', { name: /下级子智能体/ })).toBeNull()
    fireEvent.keyDown(child, { key: 'ArrowRight' })
    expect(input.refreshProjection).not.toHaveBeenCalled()
    fireEvent.click(child)
    expect(input.openChild).toHaveBeenCalledExactlyOnceWith({
      parentSessionId: PARENT, childSessionId: CHILD, mode: 'continuable',
    })

    state = { ...state, byId: { ...state.byId, [CHILD]: { ...state.byId[CHILD]!, formatStatus: 'current' } } }
    view.rerender(<HeaderCatalog {...current} />)
    expect(screen.queryByText(/需要迁移/)).toBeNull()
    if (cached) {
      fireEvent.click(screen.getByRole('button', { name: '展开 worker 的下级子智能体' }))
      expect(input.prepareCatalog).toHaveBeenLastCalledWith(CHILD)
    } else {
      expect(screen.queryByRole('button', { name: '展开 worker 的下级子智能体' })).toBeNull()
    }
    expect(input.refreshProjection).not.toHaveBeenCalled()
  })


  it.each(['ready', 'migration-required'] as const)('stops at a migration-required child until its real catalog arrives with %s read state', (readState) => {
    const fork = 'ordinary-fork' as SessionId
    const summaries = {
      [CHILD]: { ...summary(CHILD, 1), running: true, parentId: PARENT, origin: 'subagent' as const },
      [GRANDCHILD]: { ...summary(GRANDCHILD, 1), parentId: CHILD, origin: 'subagent' as const },
      [fork]: { ...summary(fork, 1), parentId: CHILD },
    }
    const input = props(catalog(), {}, summaries)
    const initial = input.useSessions(state => state)
    let state: SessionListState = {
      ...initial,
      ids: [CHILD, GRANDCHILD, fork],
      projectionsBySession: {
        ...initial.projectionsBySession,
        [CHILD]: { state: 'loading', error: null, values: {} },
      },
    }
    const current = { ...input, useSessions: <T,>(select: (snapshot: SessionListState) => T): T => select(state) }
    const view = render(<HeaderCatalog {...current} />)
    expect(screen.queryByRole('button', { name: '展开 worker 的下级子智能体' })).toBeNull()
    expect(screen.queryByRole('treeitem', { name: /grandchild/ })).toBeNull()

    state = {
      ...state,
      projectionsBySession: {
        ...state.projectionsBySession,
        [CHILD]: { state: 'migration-required', error: null, values: {} },
      },
    }
    view.rerender(<HeaderCatalog {...current} />)

    expect(screen.queryByRole('treeitem', { name: /grandchild/ })).toBeNull()
    expect(screen.queryByRole('treeitem', { name: /ordinary-fork/ })).toBeNull()
    const child = screen.getByRole('treeitem', { name: /worker/ })
    expect(within(child).queryByText(/需要迁移/)).toBeNull()
    expect(child.getAttribute('aria-label')).not.toContain('需要迁移')
    expect(within(child).queryByText(/模式未知/)).toBeNull()
    expect(child.hasAttribute('aria-expanded')).toBe(false)
    expect(within(child).queryByRole('button', { name: /下级子智能体/ })).toBeNull()
    expect(screen.queryByRole('group')).toBeNull()
    expect(screen.queryByText('正在加载子智能体…')).toBeNull()
    fireEvent.keyDown(child, { key: 'ArrowRight' })
    expect(input.refreshProjection).not.toHaveBeenCalled()
    expect(input.openChild).not.toHaveBeenCalled()
    fireEvent.click(child)
    expect(input.openChild).toHaveBeenCalledExactlyOnceWith({
      parentSessionId: PARENT, childSessionId: CHILD, mode: 'continuable',
    })
    expect(input.openChildAside).not.toHaveBeenCalled()

    const projected = props(catalog(), {
      [CHILD]: catalog({
        state: readState,
        entries: [{ id: GRANDCHILD, mode: 'continuable', label: 'indexer', activity: 'inactive' }],
      }),
    }, summaries)
    state = { ...state, projectionsBySession: projected.useSessions(value => value.projectionsBySession) }
    view.rerender(<HeaderCatalog {...current} />)
    fireEvent.click(screen.getByRole('button', { name: '展开 worker 的下级子智能体' }))
    expect(screen.queryByText(/需要迁移/)).toBeNull()
    expect(screen.queryByText(/模式未知/)).toBeNull()
    expect(screen.getByRole('treeitem', { name: /indexer grandchild/ })).toBeTruthy()
    fireEvent.click(screen.getByRole('treeitem', { name: /indexer/ }))
    expect(input.openChild).toHaveBeenLastCalledWith({
      parentSessionId: CHILD, childSessionId: GRANDCHILD, mode: 'continuable',
    })
    expect(input.openChild).toHaveBeenCalledTimes(2)
  })


  it.each(['pending', 'ready'] as const)('opens a migration-required child through keyboard and aside while the Session list is %s', (phase) => {
    const input = props(catalog(), {}, {
      [CHILD]: { ...summary(CHILD, 1), running: true, parentId: PARENT, origin: 'subagent' },
      [GRANDCHILD]: { ...summary(GRANDCHILD, 1), parentId: CHILD, origin: 'subagent' },
    })
    const initial = input.useSessions(state => state)
    const state: SessionListState = {
      ...initial,
      ids: [CHILD, GRANDCHILD],
      phase,
      projectionsBySession: {
        ...initial.projectionsBySession,
        [CHILD]: { state: 'migration-required', error: null, values: {} },
      },
    }
    const current = { ...input, useSessions: <T,>(select: (snapshot: SessionListState) => T): T => select(state) }
    render(<HeaderCatalog {...current} />)

    const child = screen.getByRole('treeitem', { name: /worker/ })
    fireEvent.keyDown(child, { key: 'ArrowRight' })
    fireEvent.keyDown(child, { key: 'ArrowRight' })
    expect(input.refreshProjection).not.toHaveBeenCalled()
    expect(within(child).queryByText(/需要迁移/)).toBeNull()
    expect(child.getAttribute('aria-label')).not.toContain('需要迁移')
    expect(within(child).queryByText(/模式未知/)).toBeNull()
    expect(child.hasAttribute('aria-expanded')).toBe(false)
    expect(within(child).queryByRole('button', { name: /下级子智能体/ })).toBeNull()
    expect(screen.queryByRole('treeitem', { name: /grandchild/ })).toBeNull()
    expect(screen.queryByText('正在加载子智能体…')).toBeNull()
    expect(screen.queryByRole('group')).toBeNull()
    expect(input.openChild).not.toHaveBeenCalled()
    fireEvent.keyDown(child, { key: 'Enter' })
    expect(input.openChild).toHaveBeenCalledExactlyOnceWith({
      parentSessionId: PARENT, childSessionId: CHILD, mode: 'continuable',
    })
    expect(input.openChildAside).not.toHaveBeenCalled()

    const aside = within(screen.getByRole('treeitem', { name: /worker/ }))
      .getByRole('button', { name: '在侧边栏打开 worker' })
    fireEvent.keyDown(aside, { key: 'Enter' })
    fireEvent.click(aside)
    expect(input.openChildAside).toHaveBeenCalledExactlyOnceWith({
      parentSessionId: PARENT, childSessionId: CHILD, mode: 'continuable',
    })
    expect(input.openChild).toHaveBeenCalledOnce()
    expect(input.refreshProjection).not.toHaveBeenCalled()
  })


  it('uses ArrowRight and ArrowLeft for branch disclosure', async () => {
    const input = props(catalog(), {
      [CHILD]: catalog({
        entries: [{
          id: GRANDCHILD, mode: 'continuable',
          label: 'indexer', activity: 'running',
        }],
      }),
    })
    render(<HeaderCatalog {...input} />)
    await Promise.resolve()
    const worker = screen.getByRole('treeitem', { name: /worker/ })
    fireEvent.keyDown(worker, { key: 'ArrowRight' })
    expect(screen.getByRole('treeitem', { name: /indexer/ })).toBeTruthy()
    fireEvent.keyDown(worker, { key: 'ArrowLeft' })
    expect(screen.queryByRole('treeitem', { name: /indexer/ })).toBeNull()
  })


  it('hides a bare loading catalog and keeps the error fallback without focusable rows', async () => {
    // A loading snapshot without evidence of children must not flash the action in.
    const loading = props(catalog({ entries: [], state: 'loading' }))
    const view = render(<HeaderCatalog {...loading} />)
    expect(screen.queryByRole('tree')).toBeNull()
    expect(document.querySelector('[data-subagents-section]')).toBeNull()
    view.unmount()

    const failed = props(catalog({ entries: [], state: 'error', error: null }))
    render(<HeaderCatalog {...failed} />)
    expect(screen.getByText('无法加载子智能体')).toBeTruthy()
    await Promise.resolve()
    expect(screen.getByRole('tree')).toBeTruthy()
    fireEvent.keyDown(screen.getByRole('tree'), { key: 'ArrowUp' })
    fireEvent.click(screen.getByRole('button', { name: /重试/ }))
    expect(failed.prepareCatalog).toHaveBeenCalledWith(PARENT)
    expect(failed.refreshProjection).not.toHaveBeenCalled()
  })


  it('reads nothing when the section shows and prepares only the branch the reader expands', () => {
    const input = props(catalog(), {
      [CHILD]: catalog({ entries: [{ id: GRANDCHILD, mode: 'continuable', label: 'indexer', activity: 'inactive' }] }),
    })
    let state = input.useSessions(value => value)
    const current = { ...input, useSessions: <T,>(select: (value: SessionListState) => T): T => select(state) }
    const view = render(<HeaderCatalog {...current} />)
    const added = props(catalog({ entries: [
      ...catalog().entries,
      { id: 'child-3' as SessionId, mode: 'one-shot', label: 'critic', activity: 'running' },
    ] }))
    const addedParent = added.useSessions(value => value.projectionsBySession[PARENT])!
    state = { ...state, projectionsBySession: { ...state.projectionsBySession, [PARENT]: addedParent } }
    view.rerender(<HeaderCatalog {...current} />)
    expect(screen.getByRole('treeitem', { name: /critic/ })).toBeTruthy()
    expect(input.prepareCatalog).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: '展开 worker 的下级子智能体' }))
    expect(input.prepareCatalog.mock.calls).toEqual([[CHILD]])
    fireEvent.click(screen.getByRole('button', { name: '收起 worker 的下级子智能体' }))
    expect(input.prepareCatalog).toHaveBeenCalledOnce()
    expect(input.refreshProjection).not.toHaveBeenCalled()
  })

  it.each([
    { running: true, completed: false, dot: 'ongoing' },
    { running: false, completed: true, dot: 'done' },
    { running: false, completed: false, dot: 'idle' },
  ])('preserves the $dot activity marker while an unknown directory loads', ({ running, completed, dot }) => {
    const input = props(catalog({ entries: [{
      id: CHILD, mode: 'continuable', label: 'worker', activity: running ? 'running' : 'inactive',
    }] }), {}, { [CHILD]: {
      ...summary(CHILD, 1), running,
      projectionValues: { subagentTiming: { settledMs: 0, lastTurnCompleted: completed } },
    } })
    let state = input.useSessions(value => value)
    const current = { ...input, useSessions: <T,>(select: (value: SessionListState) => T): T => select(state) }
    const view = render(<HeaderCatalog {...current} />)
    const row = screen.getByRole('treeitem', { name: /worker/ })
    const marker = row.querySelector(`[data-state="${dot}"]`)
    expect(marker).not.toBeNull()
    expect(row.children).toHaveLength(1)

    state = { ...state, projectionsBySession: { ...state.projectionsBySession, [CHILD]: { state: 'loading', error: null, values: {} } } }
    view.rerender(<HeaderCatalog {...current} />)
    expect(screen.getByRole('treeitem', { name: /worker/ })).toBe(row)
    expect(row.querySelector(`[data-state="${dot}"]`)).toBe(marker)
    expect(screen.queryByText('正在加载子智能体…')).toBeNull()
    expect(row.hasAttribute('aria-busy')).toBe(false)
    expect(row.hasAttribute('aria-expanded')).toBe(false)
    expect(within(row).getByRole('button', { name: '在侧边栏打开 worker' }).hasAttribute('disabled')).toBe(false)
    expect(input.refreshProjection).not.toHaveBeenCalled()
  })

  it('retries a collapsed child whose catalog failed to load', () => {
    const input = props(catalog(), {}, { [CHILD]: summary(CHILD, 1) })
    let state = input.useSessions(value => value)
    const current = { ...input, useSessions: <T,>(select: (value: SessionListState) => T): T => select(state) }
    const view = render(<HeaderCatalog {...current} />)
    expect(screen.queryByRole('button', { name: '展开 worker 的下级子智能体' })).toBeNull()

    state = { ...state, projectionsBySession: {
      ...state.projectionsBySession,
      [CHILD]: { state: 'error', values: {}, error: new RemoteError('gateway/internal', 'private diagnostic', {}) },
    } }
    view.rerender(<HeaderCatalog {...current} />)
    expect(screen.getByRole('alert').textContent).toContain('无法加载子智能体')
    expect(screen.queryByText('private diagnostic')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    expect(input.prepareCatalog.mock.calls.at(-1)).toEqual([CHILD])
    expect(input.refreshProjection).not.toHaveBeenCalled()
    expect(input.openChild).not.toHaveBeenCalled()

    state = { ...state, projectionsBySession: {
      ...state.projectionsBySession, [CHILD]: { state: 'ready', values: { subagentCatalog: [] }, error: null },
    } }
    view.rerender(<HeaderCatalog {...current} />)
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.queryByRole('button', { name: '展开 worker 的下级子智能体' })).toBeNull()
  })

  it('updates disclosure when a visible leaf gains children', () => {
    const input = props(catalog())
    let state = input.useSessions(value => value)
    const current = { ...input, useSessions: <T,>(select: (value: SessionListState) => T): T => select(state) }
    const view = render(<HeaderCatalog {...current} />)
    const worker = screen.getByRole('treeitem', { name: /worker/ })
    expect(worker.hasAttribute('aria-expanded')).toBe(false)
    state = { ...state, projectionsBySession: { ...state.projectionsBySession, [CHILD]: {
      state: 'idle', error: null, values: {
        subagentCatalog: [{ id: GRANDCHILD, createdAt: 1, mode: 'continuable', label: 'indexer' }],
      },
    } } }
    view.rerender(<HeaderCatalog {...current} />)
    expect(screen.getByRole('treeitem', { name: /worker/ })).toBe(worker)
    expect(worker.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(screen.getByRole('button', { name: '展开 worker 的下级子智能体' }))
    expect(screen.getByRole('treeitem', { name: /indexer/ })).toBeTruthy()
    expect(input.refreshProjection).not.toHaveBeenCalled()
  })

  it('prepares the parent level from the switcher only on a pinning click or ArrowDown', () => {
    const input = {
      ...props(catalog(), {}, { [CHILD]: { ...summary(CHILD, 1), parentId: PARENT, origin: 'subagent' as const } }),
      sessionId: CHILD,
      lineageSessionId: CHILD,
      displayTitle: 'worker',
    }
    render(<HeaderCatalog {...input} />)
    const switcher = screen.getByRole('button', { name: '切换子智能体：worker' })
    hoverCatalog(switcher)
    expect(input.prepareCatalog).not.toHaveBeenCalled()
    fireEvent.click(switcher)
    expect(input.prepareCatalog.mock.calls).toEqual([[PARENT]])
    fireEvent.keyDown(document, { key: 'Escape' })
    fireEvent.keyDown(switcher, { key: 'ArrowDown' })
    expect(input.prepareCatalog.mock.calls).toEqual([[PARENT], [PARENT]])
  })

  it('reports an unexpected catalog preparation failure', async () => {
    const input = props(catalog(), {
      [CHILD]: catalog({ entries: [{ id: GRANDCHILD, mode: 'continuable', label: 'indexer', activity: 'inactive' }] }),
    })
    const failure = new Error('projection reader failed')
    input.prepareCatalog.mockRejectedValueOnce(failure)
    const report = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      render(<HeaderCatalog {...input} />)
      fireEvent.click(screen.getByRole('button', { name: '展开 worker 的下级子智能体' }))
      await vi.waitFor(() => { expect(report).toHaveBeenCalledWith('[ui-subagent] catalog discovery failed:', failure) })
    } finally {
      report.mockRestore()
    }
  })

  it('moves focus through the tree with Home, End, and the arrow keys', () => {
    const input = props(catalog())
    render(<HeaderCatalog {...input} />)
    const tree = screen.getByRole('tree')
    const worker = screen.getByRole('treeitem', { name: /worker/ })
    const reviewer = screen.getByRole('treeitem', { name: /reviewer/ })
    fireEvent.keyDown(tree, { key: 'ArrowUp' })
    expect(document.activeElement).toBe(reviewer)
    fireEvent.keyDown(reviewer, { key: 'ArrowDown' })
    expect(document.activeElement).toBe(worker)
    fireEvent.keyDown(worker, { key: 'End' })
    expect(document.activeElement).toBe(reviewer)
    fireEvent.keyDown(reviewer, { key: 'Home' })
    expect(document.activeElement).toBe(worker)
    fireEvent.keyDown(worker, { key: 'ArrowUp' })
    expect(document.activeElement).toBe(reviewer)
    fireEvent.keyDown(reviewer, { key: 'a' })
    expect(document.activeElement).toBe(reviewer)
  })



  it('shows external membership without an execution status or child Session navigation', () => {
    const input = props(catalog({ entries: [
      { id: CHILD, mode: 'external', label: 'External review', activity: 'inactive' },
    ] }))
    render(<HeaderCatalog {...input} />)
    const row = screen.getByRole('treeitem', { name: /External review.*外部任务/ })
    expect(row.getAttribute('aria-disabled')).toBe('true')
    expect(row.hasAttribute('aria-expanded')).toBe(false)
    expect(row.getAttribute('aria-label')).not.toMatch(/已完成|未运行|结果待定/)
    fireEvent.click(row)
    expect(input.openChild).not.toHaveBeenCalled()
    expect(input.openChildAside).not.toHaveBeenCalled()
  })


  it('collapses a branch together with its expanded descendants', () => {
    const input = props(catalog(), {
      [CHILD]: catalog({ entries: [{ id: GRANDCHILD, mode: 'continuable', label: 'indexer', activity: 'inactive' }] }),
      [GRANDCHILD]: catalog({ entries: [{ id: 'great' as SessionId, mode: 'continuable', label: 'great', activity: 'inactive' }] }),
    })
    render(<HeaderCatalog {...input} />)
    fireEvent.click(screen.getByRole('button', { name: '展开 worker 的下级子智能体' }))
    fireEvent.click(screen.getByRole('button', { name: '展开 indexer 的下级子智能体' }))
    expect(screen.getByRole('treeitem', { name: /great/ })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '收起 worker 的下级子智能体' }))
    expect(screen.queryByRole('treeitem', { name: /indexer/ })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '展开 worker 的下级子智能体' }))
    expect(screen.queryByRole('treeitem', { name: /great/ })).toBeNull()
  })

  /** A catalog entry named by its id. */
  const member = (id: string, activity: 'running' | 'inactive' = 'inactive'): CatalogFixtureEntry =>
    ({ id: id as SessionId, mode: 'continuable', label: id, activity })
  /** Summaries that give a running subagent the start of its open turn and another one its last update. */
  const timed = (rows: Readonly<Record<string, { running?: number; updated?: number }>>): Record<SessionId, SessionSummary> =>
    Object.fromEntries(Object.entries(rows).map(([id, { running, updated }]) => [id, {
      ...summary(id as SessionId, updated ?? 0),
      running: running !== undefined,
      ...running === undefined
        ? {}
        : { projectionValues: { subagentTiming: { settledMs: 0, active: { since: running, through: running } } } },
    }]))
  /** The rows' names in display order; a row's accessible name starts with its label. */
  const shownRows = (): string[] => screen.getAllByRole('treeitem').map(row => (row.getAttribute('aria-label') ?? '').split(' ')[0] ?? '')
  const fold = (): HTMLElement | null => document.querySelector('[data-fold]')

  it('lists running subagents first by latest start, then the others by latest update, and a subagent without either by its creation', () => {
    const entries = [
      member('old-done'), member('early-run', 'running'), member('new-done'), member('late-run', 'running'), member('unlisted'), member('unknown'),
    ]
    render(<HeaderCatalog {...props(catalog({ entries }), {}, timed({
      'old-done': { updated: 10 }, 'early-run': { running: 100, updated: 999 },
      'new-done': { updated: 30 }, 'late-run': { running: 200, updated: 5 },
      // The stand-in row of a Session outside the Host list carries no update time.
      'unlisted': { updated: 0 },
    }))} />)
    // `unlisted` has no update time and `unknown` no summary: both sort by the fixture's creation time, 1, in catalog order.
    expect(shownRows()).toEqual(['late-run', 'early-run', 'new-done', 'old-done', 'unlisted', 'unknown'])
    expect(fold()).toBeNull()
  })

  it('sorts a running subagent whose turn timing is not read yet by its creation', () => {
    const entries = [member('timed', 'running'), member('untimed', 'running')]
    render(<HeaderCatalog {...props(catalog({ entries }), {}, {
      ...timed({ timed: { running: 0 } }),
      ['untimed' as SessionId]: { ...summary('untimed' as SessionId, 50), running: true },
    })} />)
    // `untimed` falls back to the fixture's creation time, 1, which is later than the other row's turn start.
    expect(shownRows()).toEqual(['untimed', 'timed'])
  })

  it('keeps catalog order among rows that tie', () => {
    const entries = [member('a'), member('b', 'running'), member('c'), member('d', 'running')]
    const summaries = timed({ a: { updated: 7 }, b: { running: 3 }, c: { updated: 7 }, d: { running: 3 } })
    render(<HeaderCatalog {...props(catalog({ entries }), {}, summaries)} />)
    expect(shownRows()).toEqual(['b', 'd', 'a', 'c'])
  })

  it('shows six rows in full and holds two back from seven, behind a fold control that shows them and folds again', () => {
    const six = ['a', 'b', 'c', 'd', 'e', 'f'].map(id => member(id))
    const full = render(<HeaderCatalog {...props(catalog({ entries: six }))} />)
    expect(shownRows()).toHaveLength(6)
    expect(fold()).toBeNull()
    full.unmount()
    render(<HeaderCatalog {...props(catalog({ entries: [...six, member('g')] }))} />)
    expect(shownRows()).toEqual(['a', 'b', 'c', 'd', 'e'])
    const control = fold() as HTMLElement
    expect([control.textContent, control.getAttribute('aria-label'), control.getAttribute('aria-expanded')])
      .toEqual(['显示其余 2 个', '显示其余 2 个（子智能体）', 'false'])
    // The control follows the tree instead of joining it, so the tree holds only its rows.
    expect(screen.getByRole('tree').contains(control)).toBe(false)
    fireEvent.click(control)
    expect(shownRows()).toEqual(['a', 'b', 'c', 'd', 'e', 'f', 'g'])
    expect([fold()?.textContent, fold()?.getAttribute('aria-label'), fold()?.getAttribute('aria-expanded')])
      .toEqual(['收起', '收起（子智能体）', 'true'])
    fireEvent.click(fold() as HTMLElement)
    expect(shownRows()).toHaveLength(5)
  })

  it('holds back running subagents too once more than five run, counting every row behind the control', () => {
    const entries = [...Array.from({ length: 8 }, (_, index) => member(`run-${index}`, 'running')), member('done-0'), member('done-1')]
    render(<HeaderCatalog {...props(catalog({ entries }), {}, timed(Object.fromEntries(entries.map((entry, index) =>
      [entry.id, entry.activity === 'running' ? { running: index } : { updated: index }]))))} />)
    expect(shownRows()).toEqual(['run-7', 'run-6', 'run-5', 'run-4', 'run-3'])
    expect(fold()?.textContent).toBe('显示其余 5 个')
  })

  it('keeps the fold in the Session store while the section is unmounted', () => {
    const store = createSubagentsSectionStore().create()
    const entries = Array.from({ length: 9 }, (_, index) => member(`s-${index}`))
    const first = render(<HeaderCatalog {...props(catalog({ entries }))} store={store} />)
    fireEvent.click(fold() as HTMLElement)
    expect(store.getSnapshot()).toEqual({ unfolded: true })
    first.unmount()
    render(<HeaderCatalog {...props(catalog({ entries }))} store={store} />)
    expect(shownRows()).toHaveLength(9)
    expect(fold()?.getAttribute('aria-expanded')).toBe('true')
  })

  it.each(Object.entries({ zh, en }))('names the fold control with its visible text first in %s', (_locale, copy) => {
    for (const label of [copy['list.more'].replace('{count}', '3'), copy['list.less']]) {
      expect(copy['list.foldName'].replace('{label}', label).startsWith(label)).toBe(true)
    }
  })

  it('renders nothing without subagents or a failed read, and keeps a failed read reachable', () => {
    const empty = render(<HeaderCatalog {...props(catalog({ entries: [] }))} />)
    expect(document.querySelector('[data-subagents-section]')).toBeNull()
    empty.unmount()
    const absent = render(<Section {...props(undefined)} />)
    expect(absent.container.innerHTML).toBe('')
    absent.unmount()
    render(<HeaderCatalog {...props(catalog({ entries: [], state: 'error', error: new RemoteError('gateway/internal', 'read failed', {}) }))} />)
    expect(document.querySelector('[data-subagents-section]')).not.toBeNull()
  })

  it('shows a named running dot while direct subagents run and the panel does not show them', () => {
    const indicator = (over: Parameters<typeof catalog>[0], panelShown: boolean, summaries?: Record<SessionId, SessionSummary>) => {
      const input = props(catalog(over), {}, summaries)
      const dotProps = { ...input, sessionId: PARENT, panelShown } as SubagentsRunningIndicatorProps
      return render(<SubagentsRunningIndicator {...dotProps} />)
    }
    const external = 'external' as SessionId
    const running = {
      entries: [
        { id: CHILD, mode: 'continuable', label: 'worker', activity: 'running' },
        { id: external, mode: 'external', label: 'external', activity: 'running' },
      ],
    } satisfies Parameters<typeof catalog>[0]
    const summaries = { [CHILD]: { ...summary(CHILD, 1), running: true }, [external]: { ...summary(external, 1), running: true } }
    const shown = indicator(running, false, summaries)
    // External tasks never count as running.
    expect(shown.container.querySelector('[data-subagents-running]')?.textContent).toBe(zh['indicator.running'].replace('{count}', '1'))
    shown.unmount()
    expect(indicator(running, true, summaries).container.innerHTML).toBe('')
    cleanup()
    const idle = { entries: [{ id: CHILD, mode: 'continuable', label: 'worker', activity: 'inactive' }] } satisfies Parameters<typeof catalog>[0]
    expect(indicator(idle, false).container.innerHTML).toBe('')
    cleanup()
    const noCatalog = props(undefined)
    const absent = { ...noCatalog, sessionId: PARENT, panelShown: false } as SubagentsRunningIndicatorProps
    expect(render(<SubagentsRunningIndicator {...absent} />).container.innerHTML).toBe('')
  })

  it('shows only running internal subagents in the visible summary and clears it when they stop', () => {
    const external = 'external' as SessionId
    const input = props(catalog({ entries: [
      { id: CHILD, mode: 'continuable', label: 'worker', activity: 'running' },
      { id: external, mode: 'external', label: 'external', activity: 'running' },
    ] }), {}, {
      [CHILD]: { ...summary(CHILD, 1), running: true },
      [external]: { ...summary(external, 1), running: true },
    })
    const dotProps = { ...input, sessionId: PARENT, panelShown: false, summary: true } as SubagentsRunningIndicatorProps
    const view = render(<SubagentsRunningIndicator {...dotProps} />)
    expect(view.container.querySelector('[data-panel-summary="running"]')?.textContent).toBe(zh['indicator.summary'].replace('{count}', '1'))
    expect(view.container.querySelector('[data-subagents-running]')).toBeNull()
    const idle = props(catalog({ entries: [{ id: CHILD, mode: 'continuable', label: 'worker', activity: 'inactive' }] }))
    const idleProps = { ...idle, sessionId: PARENT, panelShown: false, summary: true } as SubagentsRunningIndicatorProps
    view.rerender(<SubagentsRunningIndicator {...idleProps} />)
    expect(view.container.innerHTML).toBe('')
  })

  it('shows direct-member progress beside the section title and omits zero counts', () => {
    const finished = 'finished' as SessionId
    const paused = 'paused' as SessionId
    const external = 'external' as SessionId
    const entries: CatalogFixture['entries'] = [
      { id: CHILD, mode: 'continuable', label: 'worker', activity: 'running' },
      { id: finished, mode: 'continuable', label: 'finished', activity: 'inactive' },
      { id: paused, mode: 'continuable', label: 'paused', activity: 'inactive' },
      { id: external, mode: 'external', label: 'external', activity: 'running' },
    ]
    const summaries: Record<SessionId, SessionSummary> = {
      [CHILD]: { ...summary(CHILD, 1), running: true },
      [finished]: { ...summary(finished, 1), projectionValues: { subagentTiming: { settledMs: 0, lastTurnCompleted: true } } },
      [paused]: { ...summary(paused, 1), projectionValues: { subagentTiming: { settledMs: 0, lastTurnCompleted: false } } },
      [external]: { ...summary(external, 1), running: true },
    }
    const input = props(catalog({ entries }), {}, summaries)
    const progressProps: SubagentsProgressProps = { ...input, sessionId: PARENT }
    const view = render(<SubagentsProgress {...progressProps} />)
    expect(view.container.textContent).toBe('1 已完成\u2002·\u20021 进行中\u2002·\u20021 未运行\u2002·\u20021 外部任务')
    view.rerender(<SubagentsProgress {...progressProps} t={makeTranslate(en)} />)
    expect(view.container.textContent).toBe('1 completed\u2002·\u20021 in progress\u2002·\u20021 not running\u2002·\u20021 external')
    const done = props(catalog({ entries: [{ id: finished, mode: 'continuable', label: 'finished', activity: 'inactive' }] }), {}, summaries)
    view.rerender(<SubagentsProgress {...done} sessionId={PARENT} />)
    expect(view.container.textContent).toBe('1 已完成')
    const running = props(catalog())
    view.rerender(<SubagentsProgress {...running} sessionId={PARENT} />)
    expect(view.container.textContent).toBe('1 进行中\u2002·\u20021 未运行')
    const none = props(undefined)
    view.rerender(<SubagentsProgress {...none} sessionId={PARENT} />)
    expect(view.container.innerHTML).toBe('')
  })
})
