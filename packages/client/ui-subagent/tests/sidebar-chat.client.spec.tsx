import { fromAny } from '@total-typescript/shoehorn'
// @vitest-environment jsdom
import type { ReactNode } from 'react'
import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import type {
  ISessions, SessionListState, SessionReference, SessionSnapshot,
} from '@deepseek-ai/dsh-api-session-controller/client'
import type { ResourceProvider, ResourceSnapshot } from '@deepseek-ai/dsh-client-resources/client'
import { makeTranslate, RemoteError, sessionSnapshot } from '@deepseek-ai/dsh-client-test-runtime'
import type { ConversationViewsProps } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { SidebarRightTabDefinition } from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type { PaneId } from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import { SessionSeq, type SessionId } from '@deepseek-ai/dsh-session/types'
import type { SubagentAddress } from '@deepseek-ai/dsh-subagent/client'
import {
  ConversationSlotPanel, FixedChatConversationView, parseSubagentChatAddress,
  registerSidebarChat, sessionChatAddress, subagentChatAddress, SUBAGENT_CHAT_ID, type SidebarChatTabProps, type SubagentChatResource,
} from '../src/client/sidebar-chat/index.tsx'
import { SidebarChatTab } from '../src/client/sidebar-chat/index.tsx'
import { en } from '../src/client/locales.ts'

const PARENT = 'parent/a' as SessionId
const CHILD = 'child#1' as SessionId
const ADDRESS: SubagentAddress = {
  parentSessionId: PARENT,
  childSessionId: CHILD,
  mode: 'continuable',
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('Sidebar chat address', () => {
  it('round-trips the child identity and direct-parent routing metadata', () => {
    const resource = subagentChatAddress(ADDRESS)
    expect(resource).toBe('dsh-resource://subagentchat/session/child%231?parent=parent%2Fa&mode=continuable')
    expect(parseSubagentChatAddress(resource)).toEqual(ADDRESS)
    expect(parseSubagentChatAddress(subagentChatAddress({ ...ADDRESS, mode: 'one-shot' })))
      .toEqual({ ...ADDRESS, mode: 'one-shot' })
    expect(parseSubagentChatAddress(subagentChatAddress({ ...ADDRESS, mode: 'unknown' })))
      .toEqual({ ...ADDRESS, mode: 'unknown' })
  })

  it('addresses a root Session without a routing query', () => {
    const resource = sessionChatAddress(CHILD)
    expect(resource).toBe('dsh-resource://subagentchat/session/child%231')
    expect(parseSubagentChatAddress(resource)).toBe(CHILD)
  })

  it.each([
    'not an address',
    'https://chat/session/child?parent=parent&mode=continuable',
    'dsh-resource://other/session/child?parent=parent&mode=continuable',
    'dsh-resource://subagentchat/other/child?parent=parent&mode=continuable',
    'dsh-resource://subagentchat/session/child?mode=continuable',
    'dsh-resource://subagentchat/session/child?parent=&mode=continuable',
    'dsh-resource://subagentchat/session/child?parent=parent&mode=invalid',
    'dsh-resource://subagentchat/session/%?parent=parent&mode=continuable',
    'dsh-resource://subagentchat/session/%',
  ])('rejects %s', (address) => {
    expect(parseSubagentChatAddress(address)).toBeUndefined()
  })
})

describe('Sidebar chat registration', () => {
  it('registers the resource, tab, and child slot and retains the child for the resource lifetime', async () => {
    const release = vi.fn()
    const reference = fromAny<SessionReference, unknown>({
      sessionId: CHILD,
      ready: Promise.resolve(undefined),
      release,
      [Symbol.dispose]: release,
    })
    const retain = vi.fn(() => reference)
    const using = vi.fn(() => Promise.resolve())
    const refreshProjections = vi.fn(() => Promise.resolve())
    const child = {
      id: CHILD, displayTitle: 'Projected title', running: false, retainedBy: {}, blank: false, updatedAt: 1,
      projectionValues: { subagent: { mode: 'continuable', label: 'Worker', seq: SessionSeq(1) } },
    } satisfies SessionListState['byId'][SessionId]
    let listState: SessionListState = {
      ids: [], byId: { [CHILD]: child }, phase: 'ready', projectionsBySession: {},
    }
    const list = {
      getSnapshot: () => listState,
      subscribe: () => () => {},
    }
    let provider: ResourceProvider<'subagentchat'> | undefined
    let definition: SidebarRightTabDefinition | undefined
    const registrations: { options: Record<string, unknown>; component: unknown }[] = []
    const disposers: (() => void)[] = []
    const openWorkspace = vi.fn(() => Promise.resolve())
    const ctx = fromAny<Context, unknown>({
      sessions: fromAny<ISessions, unknown>({ retain, using, refreshProjections, list }),
      resources: { register: (value: ResourceProvider<'subagentchat'>) => { provider = value; return () => {} } },
      sidebarRightTabs: { register: (value: SidebarRightTabDefinition) => { definition = value; return () => {} } },
      slots: {
        inject: (_name: string, install: () => () => void) => install(),
        register: (options: Record<string, unknown>, component: unknown) => {
          registrations.push({ options, component })
          return () => {}
        },
      },
      effect: (install: () => unknown) => { install(); return () => {} },
    })
    const childSnapshot = list.getSnapshot
    list.getSnapshot = () => {
      const snapshot = childSnapshot()
      return { ...snapshot, byId: { ...snapshot.byId, [PARENT]: { ...snapshot.byId[CHILD]!, displayTitle: 'Root title', projectionValues: {} } } }
    }

    const openResource = vi.fn()
    let onScreen: SessionId | undefined = PARENT
    registerSidebarChat(
      Object.assign(ctx, {
        uiWorkspace: { openWorkspace },
        sidebarRight: { openResource, mounted: { getSnapshot: () => onScreen } },
        effect: (install: () => (() => void) | undefined) => {
          const dispose = install()
          if (dispose !== undefined) disposers.push(dispose)
          return () => {}
        },
      }),
      (key: string) => key === 'sidebar.chat' ? 'Chat' : key,
    )

    expect(definition?.id).toBe(SUBAGENT_CHAT_ID)
    expect(definition?.kind).toBe('subagentchat')
    expect(definition?.canOpen?.(subagentChatAddress(ADDRESS))).toBe(true)
    expect(definition?.canOpen?.('dsh-resource://subagentchat/invalid')).toBe(false)
    expect(definition?.title(subagentChatAddress(ADDRESS))).toBe('Worker')
    listState = { ...listState, byId: { [CHILD]: { ...child, title: 'Automatic prompt title', projectionValues: { ...child.projectionValues, titleSource: 'fallback' } } } }
    expect(definition?.title(subagentChatAddress(ADDRESS))).toBe('Worker')
    listState = { ...listState, byId: { [CHILD]: { ...child, title: 'Persisted title', projectionValues: { ...child.projectionValues, titleSource: 'user' } } } }
    expect(definition?.title(subagentChatAddress(ADDRESS))).toBe('Persisted title')
    listState = {
      ...listState,
      projectionsBySession: {
        [PARENT]: {
          state: 'ready', error: null,
          values: { subagentCatalog: [{ id: CHILD, mode: 'continuable', createdAt: 1, label: 'Crop and edge check' }] },
        },
      },
    }
    expect(definition?.title(subagentChatAddress(ADDRESS))).toBe('Persisted title')
    listState = { ...listState, byId: {} }
    expect(definition?.title(subagentChatAddress(ADDRESS))).toBe('Crop and edge check')
    expect(definition?.title(subagentChatAddress({ ...ADDRESS, childSessionId: 'unknown' as SessionId }))).toBe('unknown')
    expect(definition?.title(sessionChatAddress(PARENT))).toBe('Root title')
    expect(definition?.title('invalid')).toBe('Chat')
    expect(registrations.map(entry => entry.options.name)).toEqual([
      'sidebar.right.pane.tab.title',
      'sidebar.right.pane.tab',
      'sidebar.chat.conversation',
      'shell.overlay',
    ])
    const inject = registrations.find(registration => registration.options.name === 'sidebar.chat.conversation')?.options.inject
    if (typeof inject !== 'function') throw new Error('Missing child history recovery action')
    inject().retryHistory(CHILD)
    expect(using).toHaveBeenCalledWith(CHILD, { source: 'sidebarChat' }, expect.any(Function))
    // A dropped root Session opens in the on-screen Session's Sidebar column.
    const drop = registrations.find(registration => registration.options.name === 'shell.overlay')?.options.inject as () => {
      hooks: { sessionDrag: { getSnapshot: () => { sessionId: SessionId } | undefined } }
      openAside: (sessionId: SessionId, paneId?: string) => void
    }
    drop().openAside(CHILD)
    expect(openResource).toHaveBeenCalledWith(sessionChatAddress(CHILD), { kind: 'subagentchat', destination: 'sidebar' })
    drop().openAside(CHILD, 'pane-2')
    expect(openResource).toHaveBeenLastCalledWith(sessionChatAddress(CHILD), { kind: 'subagentchat', paneId: 'pane-2' })
    onScreen = undefined
    drop().openAside(CHILD)
    expect(openResource).toHaveBeenCalledTimes(2)
    onScreen = PARENT
    // The tracker compares the dragged row with the Sidebar's on-screen Session and stops listening on disposal.
    const dragStart = (): void => {
      const event = new Event('dragstart', { bubbles: true })
      Object.defineProperty(event, 'dataTransfer', { value: { getData: () => CHILD } })
      document.body.dispatchEvent(event)
    }
    dragStart()
    expect(drop().hooks.sessionDrag.getSnapshot()?.sessionId).toBe(CHILD)
    document.body.dispatchEvent(new Event('dragend', { bubbles: true }))
    for (const dispose of disposers) dispose()
    dragStart()
    expect(drop().hooks.sessionDrag.getSnapshot()).toBeUndefined()
    // A Workspace picked in the child's Hero opens as the main Session, as it does in the main Conversation.
    const children = registrations.find(registration => registration.options.name === 'sidebar.right.pane.tab')?.options.children as {
      'sidebar.chat.conversation': { inject: { openWorkspace: (workspaceId: string, adopt: () => void) => Promise<void> } }
    }
    const adopt = vi.fn()
    await children['sidebar.chat.conversation'].inject.openWorkspace('workspace-1', adopt)
    expect(openWorkspace).toHaveBeenCalledWith('workspace-1', adopt)

    const controller = new AbortController()
    const stream = provider!.open(subagentChatAddress(ADDRESS), { signal: controller.signal })[Symbol.asyncIterator]()
    expect(await stream.next()).toEqual({ done: false, value: { ok: true, value: { address: ADDRESS, reference } } })
    expect(refreshProjections).not.toHaveBeenCalled()
    expect(retain).toHaveBeenCalledWith(ADDRESS, { source: 'sidebarChat', facets: { conversation: true }, signal: controller.signal })
    const completion = stream.next()
    await Promise.resolve()
    controller.abort()
    expect(await completion).toEqual({ done: true, value: undefined })
    expect(release).toHaveBeenCalledOnce()

    const abortedAfterYield = new AbortController()
    const yielded = provider!.open(subagentChatAddress(ADDRESS), { signal: abortedAfterYield.signal })[Symbol.asyncIterator]()
    expect((await yielded.next()).done).toBe(false)
    abortedAfterYield.abort()
    expect(await yielded.next()).toEqual({ done: true, value: undefined })
    expect(release).toHaveBeenCalledTimes(2)

    const alreadyAborted = new AbortController()
    alreadyAborted.abort()
    const stopped = provider!.open(subagentChatAddress(ADDRESS), { signal: alreadyAborted.signal })[Symbol.asyncIterator]()
    expect(await stopped.next()).toEqual({ done: true, value: undefined })
    expect(retain).toHaveBeenCalledTimes(2)
    expect(release).toHaveBeenCalledTimes(2)

    const invalid = provider!.open('invalid', { signal: new AbortController().signal })[Symbol.asyncIterator]()
    await expect(invalid.next()).rejects.toThrow('invalid chat resource address')
  })
})

describe('Sidebar chat components', () => {
  it('reports missing chat resources and keeps the child conversation through a later failure', () => {
    const reference = { sessionId: CHILD } as SessionReference
    let snapshot: ResourceSnapshot<SubagentChatResource> = { status: 'loading', value: undefined, failure: undefined }
    const SessionProvider = vi.fn(({ children }: { children: ReactNode }) => <>{children}</>)
    const renderSlot = vi.fn(() => <span>child conversation</span>)
    const openTab = vi.fn(), close = vi.fn()
    let params: { catalogPaneId?: PaneId; readOnly?: boolean } | undefined = undefined
    const props = fromAny<SidebarChatTabProps, unknown>({
      useTabInfo: () => ({ tab: { contentId: subagentChatAddress(ADDRESS), navigation: { params }, actions: { openTab, close } } }),
      useResource: () => snapshot,
      SessionProvider,
      renderSlot,
      t: makeTranslate(en),
    })
    const view = render(<SidebarChatTab {...props} />)
    expect(view.getByRole('status').textContent).toBe('Loading subagent conversation…')
    expect(renderSlot).not.toHaveBeenCalled()

    snapshot = { status: 'none', value: undefined, failure: undefined }
    view.rerender(<SidebarChatTab {...props} />)
    expect(view.getByRole('alert').textContent).toBe('The subagent conversation is unavailable')

    snapshot = { status: 'live', value: { address: ADDRESS, reference }, failure: undefined }
    view.rerender(<SidebarChatTab {...props} />)
    expect(view.queryByRole('alert')).toBeNull()
    expect(view.getByText('child conversation')).toBeTruthy()
    // React 18 passes a legacy context object as a second argument; React 19 passes none.
    expect(SessionProvider.mock.lastCall?.[0]).toEqual(expect.objectContaining({ session: reference }))
    expect(renderSlot).toHaveBeenCalledWith('sidebar.chat.conversation', {})

    snapshot = {
      status: 'failed', value: { address: ADDRESS, reference },
      failure: new RemoteError('gateway/internal', 'temporary connection failure', {}),
    }
    view.rerender(<SidebarChatTab {...props} />)
    expect(view.getByRole('alert').textContent).toBe('The subagent conversation is unavailable')
    expect(view.getByText('child conversation')).toBeTruthy()
    params = { catalogPaneId: 'catalog' as PaneId, readOnly: true }
    view.rerender(<SidebarChatTab {...props} />)
    expect(renderSlot).toHaveBeenLastCalledWith('sidebar.chat.conversation', { readOnly: true })
    fireEvent.click(view.getByRole('button', { name: 'back' }))
    expect(openTab).toHaveBeenCalledWith('subagentcatalog', { paneId: 'catalog', params: { childReadOnly: true } })
    expect(close).toHaveBeenCalledOnce()
  })

  it.each([
    {
      name: 'active',
      session: { blank: false, awaitingFirstTurn: false, running: false },
      summaryBlank: false,
      expected: { phase: 'active', hero: false },
    },
    {
      name: 'hero',
      session: { blank: true, awaitingFirstTurn: true, running: false, openState: 'open' },
      summaryBlank: true,
      expected: { phase: 'hero', hero: true },
    },
    {
      name: 'prompt attempted',
      session: { blank: true, awaitingFirstTurn: true, running: false, openState: 'open', promptAttempted: true },
      summaryBlank: false,
      expected: { phase: 'active', hero: false },
    },
    {
      name: 'loading',
      session: { blank: true, awaitingFirstTurn: true, running: false, openState: 'loading' },
      summaryBlank: false,
      expected: { phase: 'settling', hero: false },
    },
    {
      name: 'history failure',
      session: { blank: true, awaitingFirstTurn: true, running: false, openState: 'error' },
      summaryBlank: false,
      expected: { phase: 'active', hero: false },
    },
    {
      name: 'continuable child without parent availability',
      session: {
        blank: false,
        awaitingFirstTurn: false,
        running: false,
        subagent: { address: ADDRESS },
      },
      summaryBlank: false,
      expected: { phase: 'active', hero: false },
    },
    {
      name: 'read-only continuable child', session: { blank: false, running: false }, summaryBlank: false,
      readOnly: true, expected: { phase: 'active', hero: false },
    },
  ])('derives the $name embedded phase and fixes the local view to Chat', ({ session: patch, summaryBlank, expected, readOnly }) => {
    const snapshot = { ...sessionSnapshot(CHILD), ...patch } as SessionSnapshot
    const renderFactorySlot = vi.fn(() => <span>embedded conversation</span>)
    const openWorkspace = vi.fn()
    const retryHistory = vi.fn()
    const view = render(<ConversationSlotPanel {...(fromAny<Parameters<typeof ConversationSlotPanel>[0], unknown>({
      sessionId: CHILD,
      useSession: (select: (value: SessionSnapshot) => unknown) => select(snapshot),
      useConversation: (select: (value: { activeTargets: ReadonlySet<string> }) => unknown) => select({ activeTargets: new Set() }),
      useSessions: (select: (value: SessionListState) => unknown) => select(fromAny<SessionListState, unknown>({
        ids: [], byId: { [CHILD]: { blank: summaryBlank } }, phase: 'ready', projectionsBySession: {}, jobsBySession: {},
      })),
      renderFactorySlot,
      ...(readOnly ? { readOnly } : {}),
      retryHistory, openWorkspace,
      t: makeTranslate(en),
    }))} />)
    expect(renderFactorySlot).toHaveBeenCalledWith(
      'conversation.content',
      { variant: 'embedded', ...expected, onWorkspaceSelected: openWorkspace, ...(readOnly ? { readOnly: {} } : {}) },
      { slots: { views: FixedChatConversationView } },
    )
    const retry = view.queryByRole('button', { name: 'Retry loading history' })
    if (snapshot.openState === 'error') {
      expect(retry).not.toBeNull()
      fireEvent.click(retry!)
      expect(retryHistory).toHaveBeenCalledWith(CHILD)
      expect(view.getByText('embedded conversation')).toBeTruthy()
    } else {
      expect(retry).toBeNull()
    }
  })

  it('routes the fixed local view through the ordinary Conversation Session slot', () => {
    const renderSlot = vi.fn(() => null)
    render(<FixedChatConversationView {...(fromAny<ConversationViewsProps, unknown>({ renderSlot }))} />)
    expect(renderSlot).toHaveBeenCalledWith('conversation.session', { view: 'chat' })
  })
})
