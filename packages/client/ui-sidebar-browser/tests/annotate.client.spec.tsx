// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { useSyncExternalStore } from 'react'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { PaneId, TabId } from '@deepseek-ai/dsh-client-ui-dockkit/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import {
  buildStableSelector,
  formatElementAnnotation,
  parseGuestAnnotationMessage,
  type BrowserAnnotateHandlers,
  type BrowserElementAnnotation,
} from '../src/client/browser/annotate.ts'
import { createBrowserControllers, type BrowserControllerState, type BrowserInjected } from '../src/client/browser/BrowserController.ts'
import { emptyBrowserFrame, type BrowserFrameState } from '../src/client/browser/BrowserFrame.ts'
import { createBrowserStore } from '../src/client/browser/store.ts'
import { BrowserBody, type BrowserBodyProps } from '../src/client/view/BrowserBody.tsx'
import { zh } from '../src/client/locales.ts'

const SESSION = 'session-annotate' as SessionId
const TAB = 'tab-annotate' as TabId
const messages: Readonly<Record<string, string>> = zh
const lifetimes = new Set<AbortController>()
const controllers: BrowserInjected[] = []
let seq = 0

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

afterEach(async () => {
  cleanup()
  await Promise.all(controllers.splice(0).map(controller => controller.dispose()))
  for (const lifetime of lifetimes) lifetime.abort()
  lifetimes.clear()
  localStorage.clear()
  vi.restoreAllMocks()
})

describe('browser element annotation engine', () => {
  it('prefers unique id and test attributes when building stable CSS selectors', () => {
    const doc = document.implementation.createHTMLDocument('Test')
    doc.body.innerHTML = '<main><button id="save-btn">Save</button><span>Outside</span><div data-testid="card-1"><span>Hello</span></div></main>'
    expect(buildStableSelector(doc.getElementById('save-btn')!, doc)).toBe('#save-btn')
    expect(buildStableSelector(doc.querySelector('[data-testid="card-1"]')!, doc)).toBe('[data-testid="card-1"]')
    expect(buildStableSelector(doc.querySelector('[data-testid="card-1"] span')!, doc)).toBe('[data-testid="card-1"] > span')
  })

  it('sanitizes guest console messages and formats composer quotes cleanly', () => {
    const picked = parseGuestAnnotationMessage(JSON.stringify({
      type: 'pick',
      element: {
        url: 'http://localhost:5173/dashboard',
        pageTitle: 'Dashboard',
        selector: '#submit-btn',
        tag: 'BUTTON',
        domId: 'submit-btn',
        role: 'button',
        accessibleName: 'Submit order',
        text: 'Submit',
        attributes: { type: 'submit' },
        rect: { x: 10.4, y: 20.6, width: 120.2, height: 36.1 },
        viewport: { width: 1280, height: 800 },
      },
    }))
    expect(picked?.type).toBe('pick')
    if (picked?.type !== 'pick') return
    const formatted = formatElementAnnotation(picked.annotation, 'Change background to muted gray')
    expect(formatted.text).toContain('[Page element] <button#submit-btn>')
    expect(formatted.text).toContain('Selector: `#submit-btn`')
    expect(formatted.text).toContain('Note: Change background to muted gray')
    expect(formatted.summary.label).toBe('<button#submit-btn>')
    expect(formatted.summary.body).toBe('Change background to muted gray')
    const iconOnly = formatElementAnnotation({
      ...picked.annotation,
      url: 'https://github.com/',
      pageTitle: 'GitHub · Change is constant. GitHub keeps you ahead. · GitHub',
      tag: 'path',
      domId: null,
      text: null,
      accessibleName: null,
      selector: 'div > a > svg.octicon > path',
      rect: { x: 12, y: 14, width: 23, height: 22 },
    })
    expect(iconOnly.summary.title).toBe('GitHub · Change is constant. GitHub keeps you ahead.')
    expect(iconOnly.summary.detail).toBe('github.com · 23×22')
    expect(iconOnly.summary.body).toBe('div > a > svg.octicon > path')
    expect(parseGuestAnnotationMessage(JSON.stringify({ type: 'exit' }))).toEqual({ type: 'exit' })
    expect(parseGuestAnnotationMessage('not-json')).toBeNull()
  })

  it('shows HTTPS/localhost security indicator, viewport presets, and interactive element annotation in BrowserBody', () => {
    const frameState = createSnapshotStore<BrowserFrameState>({
      ...emptyBrowserFrame(),
      target: { kind: 'http', url: 'http://localhost:5173/', title: 'Dev app' },
      address: 'observed',
    })
    let activeHandlers: BrowserAnnotateHandlers | undefined
    const stopSpy = vi.fn()
    const insertSpy = vi.fn<(_text: string) => boolean>(() => true)
    const store = createBrowserStore().create(`annotate-body-${String(++seq)}`)
    const lifetime = new AbortController()
    lifetimes.add(lifetime)
    const injected = createBrowserControllers(store.actions, () => ({
      presentation: { mount: () => () => {} },
      frame: {
        getSnapshot: () => frameState.getSnapshot(),
        subscribe: listener => frameState.subscribe(listener),
        loadUrl: vi.fn(),
        goBack: vi.fn(),
        goForward: vi.fn(),
        reload: vi.fn(),
        dispose: async () => {},
        annotator: {
          start: (handlers) => { activeHandlers = handlers },
          stop: stopSpy,
        },
      },
    }), () => true, insertSpy)
    controllers.push(injected)
    const { keyedHooks, ...commands } = injected
    const tabActions = { bindCommands: vi.fn(() => vi.fn()), openResource: vi.fn(), openTab: vi.fn(), close: vi.fn() }
    const props = {
      sessionId: SESSION,
      useTabInfo: () => ({
        sidebar: { expanded: true, fullscreen: false },
        panel: { id: 'pane' as PaneId, isFloating: false },
        tab: {
          id: TAB, kind: 'browser', title: 'Browser', contentId: 'sidebar://browser/1', visible: true,
          navigation: { address: 'sidebar://browser/1', params: undefined, revision: 0 },
          signal: lifetime.signal,
          actions: tabActions,
        },
      }),
      useStore: hookOf(store),
      actions: store.actions,
      t: (key: string) => messages[key] ?? key,
      ...commands,
      useBrowserState: (key: string) => {
        const state = keyedHooks.browserState(key) ?? absentState
        return useSyncExternalStore(state.subscribe, state.getSnapshot)
      },
    }
    const view = render(<BrowserBody {...props as BrowserBodyProps} />)

    expect(view.container.querySelector('[data-security="local"]')).not.toBeNull()

    const viewportBtn = view.getByRole('button', { name: zh['viewport.fit'] })
    fireEvent.click(viewportBtn)
    expect(view.container.querySelector('[data-viewport-preset="tablet"]')).not.toBeNull()
    fireEvent.click(view.getByRole('button', { name: zh['viewport.tablet'] }))
    expect(view.container.querySelector('[data-viewport-preset="mobile"]')).not.toBeNull()

    const annotateBtn = view.getByRole('button', { name: zh['annotate.toggle'] })
    fireEvent.click(annotateBtn)
    expect(activeHandlers).toBeDefined()
    expect(view.getByText(zh['annotate.activeHint'])).toBeDefined()

    const sample: BrowserElementAnnotation = {
      url: 'http://localhost:5173/',
      pageTitle: 'Dev app',
      selector: '#hero-cta',
      tag: 'button',
      domId: 'hero-cta',
      role: 'button',
      accessibleName: 'Start',
      text: 'Start now',
      attributes: {},
      rect: { x: 12, y: 44, width: 140, height: 40 },
      viewport: { width: 1280, height: 800 },
    }
    act(() => { activeHandlers?.onPick(sample) })

    const noteInput = view.getByPlaceholderText(zh['annotate.notePlaceholder'])
    fireEvent.change(noteInput, { target: { value: 'Make this button pill-shaped' } })
    fireEvent.click(view.getByRole('button', { name: zh['annotate.insert'] }))

    expect(insertSpy).toHaveBeenCalledTimes(1)
    expect(insertSpy.mock.calls[0]?.[0]).toContain('Make this button pill-shaped')
    expect(stopSpy).toHaveBeenCalled()
  })
})
