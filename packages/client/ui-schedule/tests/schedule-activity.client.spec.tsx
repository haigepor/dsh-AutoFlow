// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { allowAllAccess, bindSnapshotSelector, contextMenuHook, makeTranslate, responsiveHooks, themeHooks } from '@deepseek-ai/dsh-client-test-runtime'
import type { SessionListState } from '@deepseek-ai/dsh-api-session-controller/client'
import type { WorkspaceSnapshot } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { ScheduleCatalogEntry, ScheduleDeliveryReceipt, ScheduleId } from '@deepseek-ai/dsh-schedule/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { TaskManagerPage, type TaskManagerPageProps } from '../src/client/TaskManagerPage.tsx'
import { createEditorStore } from '../src/client/editor-store.ts'
import type { HostTaskActions } from '../src/client/TaskDetail.tsx'
import { createScheduleActivityRegistry } from '../src/client/schedule-activity.ts'
import { zh } from '../src/client/task-manager-locales.ts'

afterEach(() => { cleanup() })

const liveSessionId = 'session-live-1' as SessionId

function makeSessions(running: boolean): SessionListState {
  return {
    ids: [liveSessionId],
    byId: {
      [liveSessionId]: {
        id: liveSessionId,
        displayTitle: 'S/A 流水线会话',
        running,
        blank: false,
        updatedAt: 2,
        retainedBy: {},
      },
    },
    phase: 'ready',
    projectionsBySession: {},
  }
}

function makeTask(id: string): ScheduleCatalogEntry {
  const receipt: ScheduleDeliveryReceipt = {
    scheduledAt: '2026-11-26T11:12:00.000Z',
    deliveredAt: '2026-11-26T11:12:01.000Z',
    messageId: 'e562f6f8-13b2-4972-bf4c-441ca996bba3' as ScheduleDeliveryReceipt['messageId'],
    targetSessionId: liveSessionId,
  }
  return {
    kind: 'rrule',
    id: id as ScheduleId,
    title: 'S/A 图自动找图裁剪 · S · 5×10',
    prompt: 'Run S/A pipeline',
    rrule: 'DTSTART;TZID=Asia/Singapore:20261126T191200\nRRULE:FREQ=DAILY;COUNT=1',
    scheduledAt: '2026-11-26T11:12:00.000Z',
    target: { kind: 'new', create: { cwd: 'C:\\workspace' } },
    involvedSessionIds: [],
    status: 'ended',
    createdAt: '2026-11-26T11:00:00.000Z',
    updatedAt: '2026-11-26T11:12:01.000Z',
    lastDelivery: receipt,
  }
}

describe('TaskManagerPage live session and plugin activity binding', () => {
  it('shows a one-shot ended task as running in the active tab while its linked session or plugin pipeline is running', () => {
    const task = makeTask('sched-sa-1')
    let sessionState = makeSessions(true)
    const sessionListeners = new Set<() => void>()
    const useSessions = bindSnapshotSelector({
      getSnapshot: () => sessionState,
      subscribe: (listener) => { sessionListeners.add(listener); return () => { sessionListeners.delete(listener) } },
    })

    const workspaces: WorkspaceSnapshot = { items: [], archivedSessionIds: [], pinnedSessionIds: [], state: 'idle', phase: 'ready', error: null }
    const editor = createEditorStore().create()
    const activity = createScheduleActivityRegistry()
    let pluginRunning: ReadonlySet<string> = new Set(['sched-sa-1'])
    const pluginListeners = new Set<() => void>()
    const unregister = activity.registry.register({
      getSnapshot: () => pluginRunning,
      subscribe: (listener) => { pluginListeners.add(listener); return () => { pluginListeners.delete(listener) } },
    })

    const props: TaskManagerPageProps = {
      renderFactorySlot: () => null,
      useStore: bindSnapshotSelector(editor),
      actions: editor.actions,
      useCatalog: select => select({ status: 'ready', records: [task], deleting: [], settled: true, readRequest: 1, readSettled: 1 }),
      useSessions,
      useWorkspaces: select => select(workspaces),
      usePanelInfo: select => select({ activePanelId: null }),
      useSessionStatus: select => select(new Map()),
      useSessionRetainInfo: () => undefined,
      useResource: () => { throw new Error('The task manager does not load document resources') },
      ...allowAllAccess, ...responsiveHooks(), ...themeHooks(),
      useContextMenu: contextMenuHook(),
      activity: activity.observable,
      t: makeTranslate(zh),
      onNewTask: vi.fn(), onUseRecommendation: vi.fn(),
      onClearEnded: vi.fn(async () => {}),
      onCreateTask: vi.fn<TaskManagerPageProps['onCreateTask']>(async () => ({ failed: 'host.createError' })),
      onDelete: vi.fn<TaskManagerPageProps['onDelete']>(async () => 'deleted'),
      onRetry: vi.fn(async () => {}),
      onOpenSession: vi.fn(),
      loadHistory: vi.fn<TaskManagerPageProps['loadHistory']>(async () => ({
        ok: true,
        value: {
          id: task.id, records: [], earlierRecordsUnavailable: false, earlierRecordsPruned: false,
          retention: { days: 30, records: 200 },
        },
      })),
      hostActions: {
        edit: vi.fn<HostTaskActions['edit']>(async () => 'saved'),
        run: vi.fn<HostTaskActions['run']>(async () => 'queued'),
        loadNewSessionInterval: vi.fn<HostTaskActions['loadNewSessionInterval']>(async () => 60),
      },
    }

    render(<TaskManagerPage {...props} />)

    // Default tab is 'active': one-shot task with running session stays visible and shows '执行中'.
    expect(screen.getByText('S/A 图自动找图裁剪 · S · 5×10')).toBeDefined()
    expect(screen.getByText('执行中')).toBeDefined()

    // Session becomes idle, but background plugin pipeline is still running -> still '执行中'.
    act(() => {
      sessionState = makeSessions(false)
      for (const listener of sessionListeners) listener()
    })
    expect(screen.getByText('执行中')).toBeDefined()

    // Background plugin pipeline completes -> task leaves 'active' tab (now truly ended).
    act(() => {
      pluginRunning = new Set()
      for (const listener of pluginListeners) listener()
    })
    expect(screen.queryByText('S/A 图自动找图裁剪 · S · 5×10')).toBeNull()

    unregister()
    activity.dispose()
  })
})
