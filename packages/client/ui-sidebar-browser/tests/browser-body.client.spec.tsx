// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { useSyncExternalStore } from 'react'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { PaneId, TabId } from '@deepseek-ai/dsh-client-ui-dockkit/client'
import { createBrowserControllers, type BrowserControllerState, type BrowserInjected } from '../src/client/browser/BrowserController.ts'
import { createBrowserStore } from '../src/client/browser/store.ts'
import type { BrowserBodyProps } from '../src/client/view/BrowserBody.tsx'
import { BrowserBody } from '../src/client/view/BrowserBody.tsx'
import { WEB_BROWSER_SANDBOX } from '../src/client/view/IframePresentation.ts'
import { createIframePage } from '../src/client/pages.ts'
import { zh } from '../src/client/locales.ts'
import { browserAddressCheckpoint, type BrowserTabState } from '../src/client/browser/BrowserPersistence.ts'
import type { BrowserPageFactory, BrowserPageOptions } from '../src/client/browser/BrowserPage.ts'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { emptyBrowserFrame, type BrowserFrameState } from '../src/client/browser/BrowserFrame.ts'

const SESSION = 'session' as SessionId
const TAB = 'tab' as TabId
const messages: Readonly<Record<string, string>> = zh
const lifetimes = new Set<AbortController>()
const controllers: BrowserInjected[] = []
let mountSequence = 0

function hookOf<T>(store: { subscribe(listener: () => void): () => void; getSnapshot(): T }) {
  return function useSelector<S>(select: (state: T) => S): S {
    return select(useSyncExternalStore(
      listener => store.subscribe(listener),
      () => store.getSnapshot(),
    ))
  }
}

const absentState = {
  subscribe: (_listener: () => void): (() => void) => () => {},
  getSnapshot: (): BrowserControllerState | undefined => undefined,
}

function mountBrowser(navigation?: { readonly url?: string },
  options: { initial?: BrowserTabState; createPage?: BrowserPageFactory; refreshShortcut?: ReturnType<BrowserBodyProps['useTabInfo']>['tab']['refreshShortcut'] } = {}) {
  const store = createBrowserStore().create(`browser-body-test-${String(++mountSequence)}`)
  if (options.initial !== undefined) store.actions.replace(TAB, options.initial)
  const lifetime = new AbortController()
  lifetimes.add(lifetime)
  const injected = createBrowserControllers(store.actions, options.createPage ?? createIframePage, () => true)
  controllers.push(injected)
  const { keyedHooks, ...commands } = injected
  const tabActions = { bindCommands: vi.fn<ReturnType<BrowserBodyProps['useTabInfo']>['tab']['actions']['bindCommands']>(() => vi.fn()), openResource: vi.fn(), openTab: vi.fn(), close: vi.fn() }
  const props: Pick<BrowserBodyProps, 'sessionId' | 'useTabInfo' | 'useStore' | 'actions' | 't' | 'useBrowserState'>
    & Omit<BrowserInjected, 'keyedHooks'> = {
      sessionId: SESSION,
      useTabInfo: () => ({
        sidebar: { expanded: true, fullscreen: false }, panel: { id: 'pane' as PaneId, isFloating: false },
        tab: {
          id: TAB, kind: 'browser', title: 'Browser', contentId: 'sidebar://browser/1', visible: true,
          navigation: { address: 'sidebar://browser/1', params: navigation, revision: 0 },
          signal: lifetime.signal,
          actions: tabActions, refreshShortcut: options.refreshShortcut,
        },
      }),
      useStore: hookOf(store),
      actions: store.actions,
      t: (key, params) => {
        const template = messages[key] ?? key
        return params === undefined ? template : template.replace(/\{(\w+)\}/g, (_match, name: string) => String(params[name]))
      },
      ...commands,
      useBrowserState: (key: string) => {
        const state = keyedHooks.browserState(key) ?? absentState
        return useSyncExternalStore(state.subscribe, state.getSnapshot)
      },
    }
  const renderBody = () => render(<BrowserBody {...props as BrowserBodyProps} />)
  return {
    view: renderBody(), remount: renderBody, store, lifetime, injected, tabActions,
  }
}

afterEach(async () => {
  cleanup()
  await Promise.all(controllers.splice(0).map(controller => controller.dispose()))
  for (const lifetime of lifetimes) lifetime.abort()
  lifetimes.clear()
  localStorage.clear()
  vi.restoreAllMocks()
})

describe('BrowserBody', () => {
  it('displays the effective browser refresh accelerator', () => {
    const mounted = mountBrowser(undefined, { refreshShortcut: { id: 'page.refresh' as never,
      label: 'Refresh', aliases: [], binding: null, keys: ['Ctrl', 'R'], aria: 'Control+R',
      modified: true, conflicts: [], issue: null } })
    expect(mounted.view.getByRole('button', { name: zh.reload }).getAttribute('aria-keyshortcuts')).toBe('Control+R')
  })
  it('shows the saved title and URL without loading until Restore is clicked', async () => {
    const target = { kind: 'https' as const, url: 'https://saved.example/page', title: 'Saved title' }
    const mounted = mountBrowser(undefined, { initial: browserAddressCheckpoint(target, 1) })
    expect(mounted.view.getByText(target.title)).toBeDefined()
    expect(mounted.view.getByText(target.url)).toBeDefined()
    expect(mounted.view.container.querySelector('iframe')).toBeNull()
    expect(mounted.view.getByRole('button', { name: zh.reload })).toHaveProperty('disabled', false)
    fireEvent.click(mounted.view.getByRole('button', { name: zh['restore.action'] }))
    await waitFor(() => { expect(mounted.view.container.querySelector('iframe')?.src).toBe(target.url) })
    expect(mounted.view.queryByText(target.title)).toBeNull()
  })

  it('renders native error details and routes provider open requests through the source tab', () => {
    const state = createSnapshotStore<BrowserFrameState>({ ...emptyBrowserFrame(), error: { code: -105, description: 'DNS failure' } })
    const providers: BrowserPageOptions[] = []
    const mounted = mountBrowser(undefined, { createPage: (options) => {
      providers.push(options)
      return {
        presentation: { mount: () => () => {} },
        frame: { getSnapshot: () => state.getSnapshot(), subscribe: listener => state.subscribe(listener),
          loadUrl: vi.fn(), goBack: vi.fn(), goForward: vi.fn(), reload: vi.fn(), dispose: async () => {} },
      }
    } })
    expect(mounted.view.getByRole('status').textContent).toContain('DNS failure')
    expect(mounted.view.getByRole('status').textContent).toContain('-105')
    act(() => { state.set({ ...state.getSnapshot(), error: { code: -105, description: undefined } }) })
    expect(mounted.view.getByRole('status').textContent).toBe(zh['load.failed'])
    act(() => { providers[0]!.openRequested('https://new.example/') })
    expect(mounted.tabActions.openTab).toHaveBeenCalledExactlyOnceWith('browser', {
      params: { url: 'https://new.example/' }, revealIfOpened: false,
    })
  })

  it('routes address input to the controller and renders parser failures', async () => {
    const mounted = mountBrowser()
    const input = mounted.view.getByRole('textbox')
    fireEvent.change(input, { target: { value: 'javascript:alert(1)' } })
    fireEvent.submit(input.closest('form')!)
    await waitFor(() => { expect(mounted.view.getByRole('alert').textContent).toBe(zh['error.protocol']) })
    expect(input).toHaveProperty('value', 'javascript:alert(1)')
    expect(mounted.view.container.querySelector('iframe')).toBeNull()
    fireEvent.change(input, { target: { value: 'file:///work/index.html' } })
    fireEvent.submit(input.closest('form')!)
    expect(mounted.view.getByRole('alert').textContent).toBe(zh['error.protocol'])
  })

  it('renders HTTPS in the fixed sandbox and follows controller history', async () => {
    const mounted = mountBrowser()
    const input = mounted.view.getByRole('textbox')
    fireEvent.change(input, { target: { value: 'example.com/one' } })
    fireEvent.submit(input.closest('form')!)
    await waitFor(() => { expect(mounted.view.container.querySelector('iframe')).not.toBeNull() })
    expect(input).toHaveProperty('value', 'https://example.com/one')
    let frame = mounted.view.container.querySelector('iframe')!
    expect(frame.getAttribute('src')).toBe('https://example.com/one')
    expect(frame.getAttribute('sandbox')).toBe(WEB_BROWSER_SANDBOX)
    expect(frame.getAttribute('allow')).toBeNull()
    // jsdom does not reflect the iframe referrerPolicy property to its attribute.
    expect(frame.referrerPolicy).toBe('no-referrer')
    const disableSandbox = mounted.view.getByRole('button', { name: zh['sandbox.disable'] })
    const protectedMark = disableSandbox.querySelector('svg path:last-child')?.getAttribute('d')
    fireEvent.click(disableSandbox)
    await waitFor(() => { expect(mounted.view.container.querySelector('iframe')?.getAttribute('sandbox')).toBeNull() })
    expect(mounted.view.getByRole('status').textContent).toBe(zh['sandbox.warning'])
    const enableSandbox = mounted.view.getByRole('button', { name: zh['sandbox.enable'] })
    expect(enableSandbox.querySelector('svg path:last-child')?.getAttribute('d')).not.toBe(protectedMark)
    fireEvent.click(enableSandbox)
    await waitFor(() => { expect(mounted.view.container.querySelector('iframe')?.getAttribute('sandbox')).toBe(WEB_BROWSER_SANDBOX) })
    expect(mounted.view.getByRole('button', { name: zh['sandbox.disable'] }).querySelector('svg path:last-child')?.getAttribute('d')).toBe(protectedMark)

    fireEvent.change(input, { target: { value: 'https://example.com/two' } })
    fireEvent.submit(input.closest('form')!)
    await waitFor(() => { expect(mounted.view.container.querySelector('iframe')?.getAttribute('src')).toBe('https://example.com/two') })
    fireEvent.click(mounted.view.getByRole('button', { name: zh.back }))
    await waitFor(() => { expect(mounted.view.container.querySelector('iframe')?.getAttribute('src')).toBe('https://example.com/one') })
    expect(input).toHaveProperty('value', 'https://example.com/one')
    frame = mounted.view.container.querySelector('iframe')!
    expect(frame.getAttribute('src')).toBe('https://example.com/one')
    expect(mounted.store.getSnapshot().byTab[TAB]?.index).toBe(0)
    fireEvent.click(mounted.view.getByRole('button', { name: zh.forward }))
    await waitFor(() => { expect(mounted.view.container.querySelector('iframe')?.getAttribute('src')).toBe('https://example.com/two') })
    expect(input).toHaveProperty('value', 'https://example.com/two')

    const beforeReload = mounted.store.getSnapshot().byTab[TAB]!.request!.revision
    fireEvent.click(mounted.view.getByRole('button', { name: zh.reload }))
    expect(mounted.store.getSnapshot().byTab[TAB]!.request?.revision).toBe(beforeReload + 1)
    fireEvent.submit(input.closest('form')!)
    expect(mounted.store.getSnapshot().byTab[TAB]!.request?.revision).toBe(beforeReload + 2)
    act(() => { mounted.tabActions.bindCommands.mock.calls.at(-1)![0].refresh!() })
    expect(mounted.store.getSnapshot().byTab[TAB]!.request?.revision).toBe(beforeReload + 3)
  })

  it('marks later frame loads unknown and limits unsafe toolbar actions', async () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null)
    const mounted = mountBrowser()
    const input = mounted.view.getByRole('textbox')
    fireEvent.change(input, { target: { value: 'https://example.com/one' } })
    fireEvent.submit(input.closest('form')!)
    await waitFor(() => { expect(mounted.view.container.querySelector('iframe')).not.toBeNull() })
    fireEvent.change(input, { target: { value: 'https://example.com/two' } })
    fireEvent.submit(input.closest('form')!)
    await waitFor(() => { expect(mounted.view.container.querySelector('iframe')?.getAttribute('src')).toBe('https://example.com/two') })
    const frame = mounted.view.container.querySelector('iframe')!
    const revision = mounted.store.getSnapshot().byTab[TAB]!.request!.revision

    fireEvent.load(frame)
    expect(mounted.store.getSnapshot().byTab[TAB]?.navigation).toEqual({ status: 'known', revision })
    expect(mounted.view.getByRole('button', { name: zh.back })).toHaveProperty('disabled', false)
    fireEvent.load(frame)
    expect(mounted.store.getSnapshot().byTab[TAB]?.navigation).toEqual({ status: 'unknown', revision })
    expect(mounted.view.getByText(zh['address.changed'])).toBeDefined()
    expect(mounted.view.getByRole('button', { name: zh.back })).toHaveProperty('disabled', true)
    expect(mounted.view.getByRole('button', { name: zh.forward })).toHaveProperty('disabled', true)
    expect(mounted.view.getByRole('button', { name: zh.external })).toHaveProperty('disabled', true)
    expect(mounted.view.getByRole('button', { name: zh.reload })).toHaveProperty('disabled', false)
    fireEvent.click(mounted.view.getByRole('button', { name: zh.external }))
    expect(open).not.toHaveBeenCalled()

    fireEvent.click(mounted.view.getByRole('button', { name: zh.reload }))
    expect(mounted.store.getSnapshot().byTab[TAB]?.navigation).toEqual({ status: 'loading', revision: revision + 1 })
  })

  it('shows a best-effort iframe error notice until the next controlled load', async () => {
    const mounted = mountBrowser()
    const input = mounted.view.getByRole('textbox')
    fireEvent.change(input, { target: { value: 'https://example.com/one' } })
    fireEvent.submit(input.closest('form')!)
    await waitFor(() => { expect(mounted.view.container.querySelector('iframe')).not.toBeNull() })
    const failedFrame = mounted.view.container.querySelector('iframe')!

    fireEvent.error(failedFrame)
    expect(mounted.injected.keyedHooks.browserState(TAB)?.getSnapshot().frame.error).toBeDefined()
    await waitFor(() => { expect(mounted.view.getByText(zh['load.failed'])).toBeDefined() })
    fireEvent.click(mounted.view.getByRole('button', { name: zh.reload }))
    await waitFor(() => { expect(mounted.view.queryByText(zh['load.failed'])).toBeNull() })
    fireEvent.error(failedFrame)
    expect(mounted.view.queryByText(zh['load.failed'])).toBeNull()
  })

  it('loads loopback under the default sandbox and keeps it across sandbox changes', async () => {
    const mounted = mountBrowser()
    const input = mounted.view.getByRole('textbox')
    fireEvent.change(input, { target: { value: 'http://localhost:5173/' } })
    fireEvent.submit(input.closest('form')!)
    await waitFor(() => { expect(mounted.view.container.querySelector('iframe')?.getAttribute('src')).toBe('http://localhost:5173/') })
    expect(mounted.view.container.querySelector('iframe')?.getAttribute('sandbox')).toBe(WEB_BROWSER_SANDBOX)

    fireEvent.click(mounted.view.getByRole('button', { name: zh['sandbox.disable'] }))
    await waitFor(() => { expect(mounted.view.container.querySelector('iframe')?.getAttribute('sandbox')).toBeNull() })
    fireEvent.click(mounted.view.getByRole('button', { name: zh['sandbox.enable'] }))
    await waitFor(() => { expect(mounted.view.container.querySelector('iframe')?.getAttribute('sandbox')).toBe(WEB_BROWSER_SANDBOX) })
    expect(mounted.view.container.querySelector('iframe')?.getAttribute('src')).toBe('http://localhost:5173/')
  })

  it('opens known Web targets externally and consumes an initial typed navigation', async () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null)
    const mounted = mountBrowser({ url: 'https://initial.example/path' })
    const input = mounted.view.getByRole('textbox') as HTMLInputElement
    await waitFor(() => { expect(input.value).toBe('https://initial.example/path') })
    await waitFor(() => { expect(mounted.view.container.querySelector('iframe')).not.toBeNull() })
    fireEvent.click(mounted.view.getByRole('button', { name: zh.external }))
    expect(open).toHaveBeenCalledWith('https://initial.example/path', '_blank', 'noopener,noreferrer')
  })

  it('keeps a rejected initial URL in the address input for editing', async () => {
    const mounted = mountBrowser({ url: 'file:/work/index.html' })
    const input = mounted.view.getByRole('textbox')
    await waitFor(() => { expect(mounted.view.getByRole('alert').textContent).toBe(zh['error.protocol']) })
    expect(input).toHaveProperty('value', 'file:/work/index.html')
    expect(mounted.view.container.querySelector('iframe')).toBeNull()
  })

  it('reloads the latest controlled URL instead of replaying the initial URL after remount', async () => {
    const mounted = mountBrowser({ url: 'https://initial.example/path' })
    const input = mounted.view.getByRole('textbox')
    await waitFor(() => { expect(mounted.view.container.querySelector('iframe')?.getAttribute('src')).toBe('https://initial.example/path') })
    fireEvent.change(input, { target: { value: 'https://latest.example/path' } })
    fireEvent.submit(input.closest('form')!)
    await waitFor(() => { expect(mounted.view.container.querySelector('iframe')?.getAttribute('src')).toBe('https://latest.example/path') })

    mounted.view.unmount()
    const remounted = mounted.remount()
    await waitFor(() => { expect(remounted.container.querySelector('iframe')?.getAttribute('src')).toBe('https://latest.example/path') })
    expect(remounted.getByRole('textbox')).toHaveProperty('value', 'https://latest.example/path')
    expect(mounted.store.getSnapshot().byTab[TAB]?.entries.at(-1)?.url).toBe('https://latest.example/path')
  })

  it('renders the host-side agent cursor, target highlight, drag trace, and status pill while operating', async () => {
    const state = createSnapshotStore<BrowserFrameState>(emptyBrowserFrame())
    const mounted = mountBrowser(undefined, {
      createPage: () => ({
        presentation: { mount: () => () => {} },
        frame: {
          getSnapshot: () => state.getSnapshot(),
          subscribe: listener => state.subscribe(listener),
          loadUrl: vi.fn(),
          goBack: vi.fn(),
          goForward: vi.fn(),
          reload: vi.fn(),
          dispose: async () => {},
        },
      }),
    })

    expect(mounted.view.container.querySelector('[data-agent-browser-overlay]')).toBeNull()

    act(() => {
      state.set({
        ...state.getSnapshot(),
        agentAction: {
          lease: 'lease-1' as never,
          sequence: 1,
          kind: 'click',
          startedAt: Date.now(),
          fromX: 40,
          fromY: 40,
          x: 200,
          y: 120,
          travelMs: 180,
          rect: { x: 160, y: 100, width: 80, height: 40 },
          viewport: { width: 800, height: 600 },
          label: '登录',
        },
      })
    })
    const clickOverlay = mounted.view.container.querySelector('[data-agent-browser-overlay="click"]')
    expect(clickOverlay).not.toBeNull()
    expect(clickOverlay?.querySelector('[data-agent-cursor="click"]')).not.toBeNull()
    expect(clickOverlay?.textContent).toContain('点击 登录')

    act(() => {
      state.set({
        ...state.getSnapshot(),
        agentAction: {
          lease: 'lease-1' as never,
          sequence: 2,
          kind: 'drag',
          startedAt: Date.now(),
          fromX: 200,
          fromY: 120,
          x: 100,
          y: 100,
          toX: 300,
          toY: 100,
          travelMs: 160,
          dragMs: 240,
          viewport: { width: 800, height: 600 },
        },
      })
    })
    const dragOverlay = mounted.view.container.querySelector('[data-agent-browser-overlay="drag"]')
    expect(dragOverlay?.querySelector('svg line')).not.toBeNull()

    act(() => {
      state.set({
        ...state.getSnapshot(),
        loading: true,
        agentAction: {
          lease: 'lease-1' as never,
          sequence: 3,
          kind: 'loading',
          startedAt: Date.now(),
        },
      })
    })
    expect(mounted.view.container.querySelector('[data-agent-browser-overlay="loading"]')).not.toBeNull()
    expect(mounted.view.container.querySelector('[data-agent-progress="true"]')).not.toBeNull()

    act(() => {
      state.set({
        ...state.getSnapshot(),
        loading: false,
        agentAction: {
          lease: 'lease-1' as never,
          sequence: 4,
          kind: 'thinking',
          startedAt: Date.now(),
          x: 300,
          y: 100,
          viewport: { width: 800, height: 600 },
        },
      })
    })
    const thinkingOverlay = mounted.view.container.querySelector('[data-agent-browser-overlay="thinking"]')
    expect(thinkingOverlay?.querySelector('[data-agent-dots="active"]')).not.toBeNull()
    expect(thinkingOverlay?.querySelector('[data-pill-side="right"]')).not.toBeNull()
    expect(thinkingOverlay?.textContent).toContain(zh['agent.thinking'])

    // Verify smart-flip to the left side when cursor is on the right half + live elapsed seconds counter
    act(() => {
      state.set({
        ...state.getSnapshot(),
        agentAction: {
          lease: 'lease-1' as never,
          sequence: 41,
          kind: 'thinking',
          startedAt: Date.now() - 11_000,
          x: 620,
          y: 120,
          viewport: { width: 800, height: 600 },
        },
      })
    })
    const rightSideThinking = mounted.view.container.querySelector('[data-agent-browser-overlay="thinking"]')
    expect(rightSideThinking?.querySelector('[data-pill-side="left"]')).not.toBeNull()
    expect(rightSideThinking?.textContent).toContain('11 秒')

    act(() => {
      state.set({
        ...state.getSnapshot(),
        agentAction: {
          lease: 'lease-1' as never,
          sequence: 5,
          kind: 'paused',
          startedAt: Date.now(),
          x: 300,
          y: 100,
          viewport: { width: 800, height: 600 },
        },
      })
    })
    const pausedOverlay = mounted.view.container.querySelector('[data-agent-browser-overlay="paused"]')
    expect(pausedOverlay?.querySelector('[data-agent-dots="paused"]')).not.toBeNull()
    expect(pausedOverlay?.textContent).toContain(zh['agent.paused'])

    act(() => {
      state.set({ ...state.getSnapshot(), agentAction: undefined })
    })
    expect(mounted.view.container.querySelector('[data-agent-browser-overlay]')?.getAttribute('data-leaving')).toBe('true')
    await waitFor(() => {
      expect(mounted.view.container.querySelector('[data-agent-browser-overlay]')).toBeNull()
    })
  })

  it('keeps the cursor node mounted across action transitions, sanitizes selector labels, handles stop pending state, and supports takeover', () => {
    const state = createSnapshotStore<BrowserFrameState>({
      ...emptyBrowserFrame(),
      target: { kind: 'https', url: 'https://example.com/', title: 'Example' },
      address: 'observed',
    })
    const onStop = vi.fn()
    const onTakeOver = vi.fn()
    const store = createBrowserStore().create(`browser-body-test-${String(++mountSequence)}`)
    const lifetime = new AbortController()
    lifetimes.add(lifetime)
    const injected = createBrowserControllers(store.actions, () => ({
      presentation: { mount: () => () => {} },
      frame: {
        getSnapshot: () => state.getSnapshot(),
        subscribe: listener => state.subscribe(listener),
        loadUrl: vi.fn(),
        goBack: vi.fn(),
        goForward: vi.fn(),
        reload: vi.fn(),
        setAgentTakeover: onTakeOver,
        dispose: async () => {},
      },
    }), () => true, undefined, onStop)
    controllers.push(injected)
    const { keyedHooks, ...commands } = injected
    const tabActions = { bindCommands: vi.fn(() => vi.fn()), openResource: vi.fn(), openTab: vi.fn(), close: vi.fn() }
    const props: Pick<BrowserBodyProps, 'sessionId' | 'useTabInfo' | 'useStore' | 'actions' | 't' | 'useBrowserState'>
      & Omit<BrowserInjected, 'keyedHooks'> = {
        sessionId: SESSION,
        useTabInfo: () => ({
          sidebar: { expanded: true, fullscreen: false }, panel: { id: 'pane' as PaneId, isFloating: false },
          tab: {
            id: TAB, kind: 'browser', title: 'Browser', contentId: 'sidebar://browser/1', visible: true,
            navigation: { address: 'sidebar://browser/1', params: undefined, revision: 0 },
            signal: lifetime.signal,
            actions: tabActions,
          },
        }),
        useStore: hookOf(store),
        actions: store.actions,
        t: (key, params) => {
          const template = messages[key] ?? key
          return params === undefined ? template : template.replace(/\{(\w+)\}/g, (_match, name: string) => String(params[name]))
        },
        ...commands,
        useBrowserState: (key: string) => {
          const obs = keyedHooks.browserState(key) ?? absentState
          return useSyncExternalStore(obs.subscribe, obs.getSnapshot)
        },
      }
    const view = render(<BrowserBody {...props as BrowserBodyProps} />)

    act(() => {
      state.set({
        ...state.getSnapshot(),
        loading: true,
        agentAction: {
          lease: 'lease-1' as never,
          sequence: 1,
          kind: 'click',
          startedAt: Date.now(),
          x: 220,
          y: 120,
          viewport: { width: 400, height: 600 },
          label: '#btn-submit',
        },
      })
    })
    // Loaded page should not be obscured by full-screen placeholder while navigating.
    expect(view.queryByText(zh.loading)).toBeNull()
    // Narrow sidebar flips pill to left side to avoid right-edge clipping, and suppresses raw CSS selector label.
    const cursorNodeBefore = view.container.querySelector('[data-agent-cursor]')
    expect(cursorNodeBefore).not.toBeNull()
    expect(view.container.querySelector('[data-pill-side="left"]')).not.toBeNull()
    expect(view.container.textContent).not.toContain('#btn-submit')
    expect(view.container.textContent).toContain(zh['agent.clicking'])

    act(() => {
      state.set({
        ...state.getSnapshot(),
        loading: false,
        agentAction: {
          lease: 'lease-1' as never,
          sequence: 2,
          kind: 'thinking',
          startedAt: Date.now(),
          x: 220,
          y: 120,
          viewport: { width: 400, height: 600 },
        },
      })
    })
    // Cursor container remains continuously mounted across action transitions (zero remount flicker).
    expect(view.container.querySelector('[data-agent-cursor]')).toBe(cursorNodeBefore)

    // When cursor works near the bottom-left corner, controls auto-dodge to bottom-right.
    act(() => {
      state.set({
        ...state.getSnapshot(),
        agentAction: {
          lease: 'lease-1' as never,
          sequence: 21,
          kind: 'click',
          startedAt: Date.now(),
          x: 90,
          y: 540,
          viewport: { width: 400, height: 600 },
          label: '选项 A',
        },
      })
    })
    expect(view.container.querySelector('[data-controls-dock="right"]')).not.toBeNull()

    // Take Over button triggers takeover callback and hides cursor while in takeover mode.
    fireEvent.click(view.getByRole('button', { name: zh['agent.takeOver'] }))
    expect(onTakeOver).toHaveBeenCalledWith(true)

    act(() => {
      state.set({
        ...state.getSnapshot(),
        agentAction: {
          lease: 'lease-1' as never,
          sequence: 3,
          kind: 'takeover',
          startedAt: Date.now(),
        },
      })
    })
    expect(view.container.querySelector('[data-agent-browser-overlay="takeover"]')).not.toBeNull()
    expect(view.container.querySelector('[data-agent-cursor]')).toBeNull()
    expect(view.container.textContent).toContain(zh['agent.takeoverActive'])
    fireEvent.click(view.getByRole('button', { name: zh['agent.resumeAgent'] }))
    expect(onTakeOver).toHaveBeenCalledWith(false)

    // Clicking Stop transitions immediately into pending disabled state to prevent double-clicks.
    const stopBtn = view.getByRole('button', { name: zh['agent.stop'] })
    fireEvent.click(stopBtn)
    expect(onStop).toHaveBeenCalledOnce()
    expect(view.getByRole('button', { name: zh['agent.stopping'] })).toHaveProperty('disabled', true)
  })

})
