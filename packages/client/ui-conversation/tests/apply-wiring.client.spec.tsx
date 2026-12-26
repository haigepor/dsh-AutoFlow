// @vitest-environment jsdom
import './control-row-dom.ts'
import { syncedConfig } from '@deepseek-ai/dsh-client-test-runtime'
import { apply as applyMenus, inject as injectMenus } from '@deepseek-ai/dsh-client-ui-context-menu/client'
import { fireEvent, waitFor } from '@testing-library/react'
import type { HocShare, SlotMap, PropsRuntime, PropsRenderFactories } from '@deepseek-ai/dsh-client-ui-slots/client'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import type { ISession } from '@deepseek-ai/dsh-api-session-controller/client'
import {
  SlotTestRuntime, stubConfigForm, usePinnedBrowserLanguages,
} from '@deepseek-ai/dsh-client-test-runtime'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { createSnapshotStore, type ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import {
  apply, inject, type ConversationInjected, type ConversationShellInjected, type ViewTab,
} from '@deepseek-ai/dsh-client-ui-conversation/client'

usePinnedBrowserLanguages('zh-CN')

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface SlotMap {
    'spec.embedded-parent': { kind: 'single'; scope: 'session' }
  }
}

const SID = 'session-1' as SessionId

async function bench(options: { declareConversation?: boolean } = {}) {
  const runtime = await SlotTestRuntime.create()
  const developerTools = createSnapshotStore(true)
  runtime.ctx.provide('uiWorkspace', {
    openWorkspace: vi.fn(async (_workspaceId: unknown, beforeOpen: (id: SessionId) => void) => {
      beforeOpen(SID)
    }),
    openSession: vi.fn(),
  } as never)
  runtime.ctx.provide('configForms', { developerTools: { enabled: developerTools }, get: () => stubConfigForm().scope } as never)
  const locale = new LocaleRuntime(runtime.ctx)
  runtime.ctx.provide('locale', locale)
  runtime.slots.installLocale(locale)
  runtime.ctx.provide('shortcuts', { catalog: createSnapshotStore([]) })
  await runtime.mount({ inject: [...injectMenus], apply: applyMenus }, syncedConfig({ resolutionTimeoutMs: 1000 }))
  if (options.declareConversation !== false) {
    await runtime.root.declare({
      'main': { kind: 'keyed', scope: 'root' },
      'settings.general.group.interaction.item': { kind: 'list', scope: 'root' },
    }, (_props: { renderSlot?: unknown }) => null)
  }
  const feature = await runtime.mount({ inject: [...inject], apply }, syncedConfig({ busyEnter: 'queue', maxConcurrentFileUploads: 2 }))
  if (options.declareConversation !== false) runtime.renderRoot()
  return { runtime, feature, developerTools }
}

function entry(
  runtime: SlotTestRuntime,
  key: 'main.conversation' | 'conversation.session' | 'conversation.session.header',
) {
  return runtime.slots.entries(key)[0] as { store?: unknown } | undefined
}

describe('target-neutral Conversation apply wiring', () => {
  it('hands every Session header the same in-memory View pins without restoring saved choices', async () => {
    localStorage.setItem('dsh.slot.manual-order.conversation.view.v1', JSON.stringify({ unpinned: ['trajectory'] }))
    try {
      const b = await bench()
      const header = b.runtime.slots.entries('conversation.session.header')[0]!
      type PinHooks = {
        hooks: { entryPins: ObservableSnapshot<readonly string[]>; entryActions: ObservableSnapshot<boolean> }
        setPinned: (id: string, pinned: boolean) => void
      }
      const inject = header.inject as (sessionId: SessionId) => PinHooks
      const injected = inject(SID)
      const first = injected.hooks.entryPins
      expect(first.getSnapshot()).toEqual([])
      expect(inject('session-2' as SessionId).hooks.entryPins).toBe(first)
      injected.setPinned('timeline', false)
      expect(first.getSnapshot()).toEqual(['timeline'])
      const actions = injected.hooks.entryActions
      const changed = vi.fn()
      actions.subscribe(changed)
      expect(actions.getSnapshot()).toBe(false)
      b.runtime.slots.register({ name: 'conversation.session.header.views.actions', id: 'probe' }, (() => null) as never)
      expect(actions.getSnapshot()).toBe(true)
      await vi.waitFor(() => { expect(changed).toHaveBeenCalled() })
      await b.runtime.dispose()
    } finally {
      localStorage.clear()
    }
  })

  it('hides only the Trajectory View while developer tools are disabled and restores it when enabled', async () => {
    const b = await bench()
    const header = b.runtime.slots.entries('conversation.session.header')[0]!
    const source = (header.inject!() as { hooks: { conversationViews: ObservableSnapshot<readonly ViewTab[]> } }).hooks.conversationViews
    for (const id of ['chat', 'trajectory', 'probe']) {
      b.runtime.slots.register({ name: 'conversation.view', id, label: id }, (() => null) as never)
    }
    await vi.waitFor(() => { expect(source.getSnapshot().map(tab => tab.id)).toEqual(['chat', 'trajectory', 'probe']) })
    b.developerTools.set(false)
    expect(source.getSnapshot().map(tab => tab.id)).toEqual(['chat', 'probe'])
    b.developerTools.set(true)
    expect(source.getSnapshot().map(tab => tab.id)).toEqual(['chat', 'trajectory', 'probe'])
    await b.runtime.dispose()
  })
  it('waits for the layout-owned conversation declaration before registering its subtree', async () => {
    const b = await bench({ declareConversation: false })
    expect(b.runtime.slots.entries('main')).toHaveLength(0)
    expect(b.runtime.slots.entries('main.conversation')).toHaveLength(0)

    await b.runtime.root.declare({
      'main': { kind: 'keyed', scope: 'root' },
      'settings.general.group.interaction.item': { kind: 'list', scope: 'root' },
    }, (_props: { renderSlot?: unknown }) => null)
    b.runtime.renderRoot()
    expect(b.runtime.slots.entries('main').map(row => row.options.key)).toEqual(['conversation'])
    expect(b.runtime.slots.entries('main.conversation')).toHaveLength(1)
    const shell = b.runtime.slots.spec('main.conversation') as { inject: ConversationShellInjected }
    expect(shell.inject.openWorkspace).toBeTypeOf('function')
    expect(shell).toEqual({ kind: 'single', scope: 'session-maybe', inject: shell.inject })
    expect(b.runtime.factoryOf('conversation.content').slots)
      .toMatchObject({ views: { scope: 'session' } })
    expect(b.runtime.slots.entries('conversation.session')).toHaveLength(1)
    expect(b.runtime.slots.entries('conversation.session.header')).toHaveLength(1)
    expect(b.runtime.slots.spec('conversation.header')).toEqual({ kind: 'single', scope: 'session-maybe' })
    expect(b.runtime.slots.spec('conversation.header.leading')).toEqual({ kind: 'single', scope: 'root' })
    expect(b.runtime.slots.entries('conversation.composer.bar')).toHaveLength(1)
    await b.runtime.dispose()
  })

  it('provides both action and assembly services without installing Chat', async () => {
    const b = await bench()
    expect(b.runtime.ctx.get('conversation')).toBeDefined()
    expect(b.runtime.ctx.get('uiConversation')).toBeDefined()
    expect(b.runtime.slots.entries('conversation.view')).toHaveLength(0)
    await b.runtime.dispose()
  })

  it('binds an addressed child Session from its parent scope without a composer or owner-prop overlap', async () => {
    const b = await bench({ declareConversation: false })
    await b.runtime.sessions.add({ id: SID })
    const parent = await b.runtime.sessions.add({ id: 'parent-session' })
    const parentReference = b.runtime.sessions.retain(parent)
    const retain = vi.spyOn(b.runtime.sessions, 'retain')
    await b.runtime.root.declare({
      'main': { kind: 'keyed', scope: 'root' },
      'spec.embedded-parent': { kind: 'single', scope: 'session' },
    }, ({ renderFactorySlot, SessionProvider }) => <SessionProvider session={parentReference}>{renderFactorySlot('conversation.embedded-session', { targetSessionId: SID, parent: { sessionId: parent, mode: 'continuable' }, turn: 4, expandProcess: true })}</SessionProvider>)
    b.runtime.slots.register({ name: 'conversation.view', id: 'chat', label: 'Chat' },
      ({ sessionId, readOnly }) => <span>{`${sessionId} / ${readOnly?.turn} / ${String(readOnly?.expandProcess)}`}</span>)
    const view = b.runtime.renderRoot()
    expect(await view.findByText(`${SID} / 4 / true`)).toBeDefined()
    expect(view.container.querySelector('[data-composer-seat]')).toBeNull()
    expect(retain).toHaveBeenCalledWith(
      { childSessionId: SID, parentSessionId: parent, mode: 'continuable' },
      { source: 'embeddedConversation' },
    )
    expect(b.runtime.sessions.retainInfo(SID).getSnapshot().retainedBy).toEqual({ embeddedConversation: 1 })
    view.unmount()
    expect(b.runtime.sessions.retainInfo(SID).getSnapshot().retainedBy).toEqual({})
    await b.runtime.dispose()
  })

  it.each([false, true])('embeds a different Session inside native Conversation content while rejecting same-Session recursion (%s)', async (sameSession) => {
    const b = await bench({ declareConversation: false })
    onTestFinished(() => b.runtime.dispose())
    await b.runtime.sessions.add({ id: SID })
    const parent = await b.runtime.sessions.add({ id: 'parent-session' })
    const reference = b.runtime.sessions.retain(parent)
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    onTestFinished(() => errors.mockRestore())
    await b.runtime.root.declare({
      'main': { kind: 'keyed', scope: 'root' },
      'spec.embedded-parent': { kind: 'single', scope: 'session' },
    }, ({ renderFactorySlot, SessionProvider }) => <SessionProvider session={reference}>{renderFactorySlot('conversation.content', { variant: 'embedded', phase: 'active', hero: false, readOnly: {}, onWorkspaceSelected: async () => {} })}</SessionProvider>)
    b.runtime.slots.register({ name: 'conversation.view', id: 'chat' }, ({ sessionId }) => <span>{sessionId} native history</span>)
    b.runtime.slots.register({ name: 'conversation.view.frame', id: 'nested-worker' }, ({ sessionId, children, renderFactorySlot }: PropsRuntime<'conversation.view.frame'> & HocShare<SlotMap['conversation.view.frame']> & PropsRenderFactories) => sessionId !== parent ? children : renderFactorySlot('conversation.embedded-session', {
      targetSessionId: sameSession ? parent : SID, interactive: false, expandProcess: true,
    }))
    const view = b.runtime.renderRoot()
    if (sameSession) await waitFor(() => expect(errors.mock.calls.flat().some(value => String(value).includes('recursive render of factory'))).toBe(true))
    if (!sameSession) {
      expect(await view.findByText(`${SID} native history`)).toBeDefined()
      expect(view.container.querySelector('[data-slot-error]')).toBeNull()
      expect(errors).not.toHaveBeenCalled()
    }
  })

  it('addresses native composer actions and contributions to the explicitly embedded Session', async () => {
    // The draft editor scrolls the selection into view, which jsdom's Range omits.
    Range.prototype.getBoundingClientRect = () => new DOMRect()
    onTestFinished(() => { Reflect.deleteProperty(Range.prototype, 'getBoundingClientRect') })
    const b = await bench({ declareConversation: false })
    onTestFinished(() => b.runtime.dispose())
    b.runtime.ctx.locale.setLocale('en')
    const prompt = vi.fn<ISession['prompt']>(async () => ({ ok: true, value: { accepted: true } }))
    const cancel = vi.fn<ISession['cancel']>(async () => ({ ok: true, value: { accepted: true } }))
    await b.runtime.sessions.add({ id: SID, session: { prompt, cancel } })
    const mainId = await b.runtime.sessions.add({ id: 'main-session' })
    const main = b.runtime.sessions.retain(mainId, { source: 'mainView' })
    onTestFinished(() => main.release())
    await b.runtime.root.declare({
      'main': { kind: 'keyed', scope: 'root' },
    }, ({ renderFactorySlot }) => renderFactorySlot('conversation.embedded-session', { targetSessionId: SID, turn: 4, interactive: true }))
    b.runtime.slots.register({ name: 'conversation.view', id: 'chat', label: 'Chat' },
      ({ sessionId, focus, readOnly, inputActions }) => (
        <button onClick={() => inputActions.setDraft('Refine this crop')}>
          {`${sessionId} / ${focus?.turn} / ${readOnly === undefined ? 'editable' : 'read-only'}`}
        </button>
      ))
    b.runtime.slots.register({ name: 'conversation.input.model' },
      ({ sessionId }) => <span>{`Model: ${sessionId}`}</span>)
    b.runtime.slots.register({ name: 'conversation.input.attachments' },
      ({ sessionId }) => <span>{`Attachments: ${sessionId}`}</span>)
    const view = b.runtime.renderRoot()
    const draft = await view.findByRole('button', { name: `${SID} / 4 / editable` })
    expect(view.getByText(`Model: ${SID}`)).toBeDefined()
    expect(view.getByText(`Attachments: ${SID}`)).toBeDefined()
    fireEvent.click(draft)
    fireEvent.click(view.getByRole('button', { name: 'Send message' }))
    await vi.waitFor(() => { expect(prompt).toHaveBeenCalledTimes(1) })
    expect(prompt.mock.calls[0]?.[0]).toEqual([{ type: 'text', text: 'Refine this crop' }])

    await b.runtime.sessions.updateSessionSnapshot(SID, (session) => { session.running = true })
    fireEvent.click(await view.findByRole('button', { name: 'Stop generating' }))
    expect(cancel).toHaveBeenCalledTimes(1)
    expect(b.runtime.sessions.calls).toEqual([])
    expect(b.runtime.ctx.uiWorkspace.openSession).not.toHaveBeenCalled()
  })

  it('owns shell slots and shares only the Conversation store', async () => {
    const b = await bench()
    const session = entry(b.runtime, 'conversation.session')
    const header = entry(b.runtime, 'conversation.session.header')
    expect(entry(b.runtime, 'main.conversation')?.store).toBeUndefined()
    expect(b.runtime.factoryOf('conversation.content').store).toBeUndefined()
    expect(session?.store).toBeDefined()
    expect(header?.store).toBe(session?.store)
    expect(b.runtime.slots.spec('conversation.composer'))
      .toEqual({ kind: 'chain', scope: 'session' })
    expect(b.runtime.slots.entries('settings.general.group.interaction.item').map(row => row.options.id))
      .toEqual(['composer-enter'])
    await b.runtime.dispose()
  })

  it('binds a cached locale-aware View roster only to its shell entries', async () => {
    const b = await bench()
    await b.runtime.sessions.add({ id: SID })
    using reference = b.runtime.sessions.retain(SID)
    expect(b.runtime.ctx.uiSession.adapter.bindingSource(reference).getSnapshot().hooks.conversationViews).toBeUndefined()
    const header = b.runtime.slots.entries('conversation.session.header')[0]
    const source = (header?.inject?.() as {
      hooks: { conversationViews: ObservableSnapshot<readonly ViewTab[]> }
    } | undefined)?.hooks.conversationViews
    expect(source).toBeDefined()
    expect(source?.getSnapshot()).toBe(source?.getSnapshot())

    const disposeView = b.runtime.slots.register({
      name: 'conversation.view',
      id: 'probe',
      label: () => b.runtime.ctx.locale.getSnapshot().active,
    }, (() => null) as never)
    await vi.waitFor(() => {
      expect(source?.getSnapshot()).toEqual([{ id: 'probe', label: 'zh' }])
    })
    const chinese = source?.getSnapshot()

    b.runtime.ctx.locale.setLocale('en')
    expect(source?.getSnapshot()).toEqual([{ id: 'probe', label: 'en' }])
    expect(source?.getSnapshot()).not.toBe(chinese)

    disposeView()
    await vi.waitFor(() => { expect(source?.getSnapshot()).toEqual([]) })
    await b.runtime.dispose()
  })

  it('declares the workspace control\'s mark list and tells the control whether a mark is registered', async () => {
    const b = await bench()
    expect(b.runtime.slots.spec('conversation.hero.workspace.mark')).toEqual({ kind: 'list', scope: 'session', inline: true })
    const injected = b.runtime.factoryOf('conversation.content').inject as (sessionId: SessionId | undefined) => Record<string, unknown>
    const source = (sessionId: SessionId | undefined) => (injected(sessionId).hooks as ConversationInjected['hooks']).workspaceMark
    // One source for every occurrence and Session: the hook the renderer binds is cached by source identity.
    const marked = source(SID)
    expect(source(undefined)).toBe(marked)
    expect(marked.getSnapshot()).toBe(false)
    const changes = vi.fn()
    const unsubscribe = marked.subscribe(changes)

    // A plugin's mark, registered from its own fiber as a feature package registers one.
    const occupant = await b.runtime.mount({
      inject: ['slots'],
      apply: (ctx: typeof b.runtime.ctx) => {
        ctx.slots.inject('conversation.hero.workspace.mark', () => ctx.slots.register({
          name: 'conversation.hero.workspace.mark', id: 'probe',
        }, () => null))
      },
    })
    expect(marked.getSnapshot()).toBe(true)
    expect(changes).toHaveBeenCalled()
    expect(b.runtime.slots.entries('conversation.hero.workspace.mark').map(entry => entry.options.id)).toEqual(['probe'])

    // Disposing the occupant's fiber withdraws its mark, and the control hears of it.
    changes.mockClear()
    await occupant.dispose()
    expect(b.runtime.slots.entries('conversation.hero.workspace.mark')).toEqual([])
    expect(marked.getSnapshot()).toBe(false)
    expect(changes).toHaveBeenCalled()
    unsubscribe()
    await b.runtime.dispose()
  })

  it('removes services, entries, and declarations with the plugin fiber', async () => {
    const b = await bench()
    await b.feature.dispose()
    expect(b.runtime.ctx.get('conversation')).toBeUndefined()
    expect(b.runtime.ctx.get('uiConversation')).toBeUndefined()
    expect(b.runtime.slots.entries('main')).toHaveLength(0)
    expect(b.runtime.slots.entries('main.conversation')).toHaveLength(0)
    expect(b.runtime.slots.spec('main.conversation')).toBeUndefined()
    expect(b.runtime.slots.spec('conversation.view')).toBeUndefined()
    expect(b.runtime.slots.spec('conversation.hero.workspace.mark')).toBeUndefined()
    await b.runtime.dispose()
  })
})
