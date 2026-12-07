// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { act, cleanup, createEvent, fireEvent, render, screen } from '@testing-library/react'
import { useRef, type ReactNode } from 'react'
import { useModalLayer } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { SlotTestRuntime, bindSnapshotSelector, contextMenuHook, makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { FactoryComponentPropsOf } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { EnvironmentSection } from '../src/client/EnvironmentSection.tsx'
import { PanelDetails } from '../src/client/PanelDetails.tsx'
import { PanelFold } from '../src/client/PanelFold.tsx'
import { ProjectRow } from '../src/client/ProjectRow.tsx'
import { SessionPanel } from '../src/client/SessionPanel.tsx'
import { SessionPanelIndicators } from '../src/client/SessionPanelIndicators.tsx'
import panelStyles from '../src/client/SessionPanel.module.css'
import { SessionPanelToggle } from '../src/client/SessionPanelToggle.tsx'
import type {
  EnvironmentSectionProps, PanelDetailsProps, ProjectRowProps, SessionPanelDockable, SessionPanelProbes, SessionPanelProps,
  SessionPanelSectionEntry, SessionPanelSectionOwnerProps, SessionPanelToggleProps, SessionPanelVisibility, SessionPanelIndicatorsProps,
} from '../src/client/slots.ts'
import { EXPANDED_STORAGE_KEY, SessionPanelState } from '../src/client/visibility.ts'
import { en, zh } from '../src/client/locales.ts'

const SID = 'session-1' as SessionId
const OTHER_SID = 'session-2' as SessionId
const t = makeTranslate(zh) as SessionPanelToggleProps['t']
const CAPSULE: SessionPanelVisibility = { hidden: false, expanded: new Set() }
const DOCKED: SessionPanelVisibility = { hidden: false, expanded: new Set([SID]) }
const HIDDEN: SessionPanelVisibility = { hidden: true, expanded: new Set([SID]) }

function selectorOf<T>(value: T) {
  return <S,>(select: (current: T) => S): S => select(value)
}

beforeEach(() => {
  localStorage.clear()
  vi.stubGlobal('ResizeObserver', class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  })
  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: true, addEventListener() {}, removeEventListener() {} })))
})

afterEach(() => {
  cleanup()
  localStorage.clear()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

/** Whether a hovered anchor's tooltip shows before and at 500ms of hover. */
function tooltipAfterHover(anchor: Element): { readonly early: boolean; readonly at500: boolean } {
  vi.useFakeTimers()
  fireEvent.pointerEnter(anchor, { pointerType: 'mouse' })
  act(() => { vi.advanceTimersByTime(499) })
  const early = screen.queryByRole('tooltip', { hidden: true }) !== null
  act(() => { vi.advanceTimersByTime(1) })
  return { early, at500: screen.queryByRole('tooltip', { hidden: true }) !== null }
}

describe('SessionPanelToggle', () => {
  function toggleProps(dockable: boolean | undefined, visibility: SessionPanelVisibility, toggle = vi.fn()) {
    const renderFactorySlot = vi.fn(() => <span>需要处理</span>)
    const entries: SessionPanelDockable = new Map(dockable === undefined ? [] : [[SID, dockable]])
    const props = {
      sessionId: SID, useDockable: selectorOf(entries), useVisibility: selectorOf(visibility), toggle, renderFactorySlot, t,
      useSession: selectorOf({ subagent: null }), useSessions: selectorOf({ byId: {} }),
    } as SessionPanelToggleProps
    return { props, toggle, renderFactorySlot }
  }

  it('names the overview together with its indicators and reports visibility as pressed', () => {
    const { props, renderFactorySlot } = toggleProps(true, DOCKED)
    render(<SessionPanelToggle {...props} />)
    const button = screen.getByRole('button', { name: '会话概览 需要处理' })
    expect(button.getAttribute('aria-pressed')).toBe('true')
    expect(button.getAttribute('aria-controls')).toBe(`dsh-session-panel-${SID}`)
    expect(renderFactorySlot).toHaveBeenCalledWith('conversation.session.panel.indicators', { panelShown: true })
  })

  it('toggles visibility at either container width', () => {
    const wide = toggleProps(true, DOCKED)
    render(<SessionPanelToggle {...wide.props} />)
    fireEvent.click(screen.getByRole('button'))
    expect(wide.toggle).toHaveBeenCalledWith(SID)
    cleanup()
    const narrow = toggleProps(false, DOCKED)
    render(<SessionPanelToggle {...narrow.props} />)
    const button = screen.getByRole('button')
    expect(button.getAttribute('aria-pressed')).toBe('true')
    expect(button.getAttribute('aria-controls')).toBe(`dsh-session-panel-${SID}`)
    fireEvent.click(button)
    expect(narrow.toggle).toHaveBeenCalledWith(SID)
  })

  it('reports a visible overview as pressed while its overlay is open', () => {
    const { props } = toggleProps(false, DOCKED)
    render(<SessionPanelToggle {...props} />)
    expect(screen.getByRole('button').getAttribute('aria-pressed')).toBe('true')
  })

  it('tells its indicators whether the panel shows', () => {
    const { props, renderFactorySlot } = toggleProps(false, CAPSULE)
    render(<SessionPanelToggle {...props} />)
    expect(renderFactorySlot).toHaveBeenCalledWith('conversation.session.panel.indicators', { panelShown: false })
  })

  it('names the show action while the overview is hidden', () => {
    const { props } = toggleProps(true, { ...CAPSULE, hidden: true })
    render(<SessionPanelToggle {...props} />)
    const button = screen.getByRole('button')
    expect(button.getAttribute('aria-pressed')).toBe('false')
    expect(button.hasAttribute('aria-controls')).toBe(false)
    fireEvent.keyDown(document.body, { key: 'Tab' })
    fireEvent.focus(button)
    expect(screen.getByRole('tooltip', { hidden: true }).textContent).toBe('显示会话概览')
  })

  it('shows its tooltip after 500ms of hover', () => {
    const { props } = toggleProps(true, DOCKED)
    render(<SessionPanelToggle {...props} />)
    expect(tooltipAfterHover(screen.getByRole('button'))).toEqual({ early: false, at500: true })
  })

  it('is unavailable and says why while no Chat View shows the Session', () => {
    const { props } = toggleProps(undefined, DOCKED)
    render(<SessionPanelToggle {...props} />)
    const button = screen.getByRole('button')
    expect(button.getAttribute('aria-disabled')).toBe('true')
    expect(button.getAttribute('aria-pressed')).toBe('false')
    expect(button.hasAttribute('aria-controls')).toBe(false)
    fireEvent.keyDown(document.body, { key: 'Tab' })
    fireEvent.focus(button)
    expect(screen.getByRole('tooltip', { hidden: true }).textContent).toBe('切换到「对话」视图后可显示会话面板')
  })

  it.each([
    { kind: 'addressed', over: { useSession: () => ({ subagent: { address: { parentSessionId: OTHER_SID, childSessionId: SID, mode: 'one-shot' } } }) } },
    { kind: 'listed', over: { useSessions: () => ({ byId: { [SID]: { origin: 'subagent' } } }) } },
  ])('renders nothing for a $kind subagent Session', ({ over }) => {
    const { props, renderFactorySlot } = toggleProps(true, DOCKED)
    render(<SessionPanelToggle {...props} {...over as Partial<SessionPanelToggleProps>} />)
    expect(screen.queryByRole('button')).toBeNull()
    expect(renderFactorySlot).not.toHaveBeenCalled()
  })
})

describe('SessionPanelIndicators', () => {
  it.each([false, true])('forwards summary=%s to the shared indicator list', (summary) => {
    const renderSlot = vi.fn(() => <span>提醒</span>)
    render(<SessionPanelIndicators {...{ panelShown: false, summary, renderSlot } as SessionPanelIndicatorsProps} />)
    expect(renderSlot).toHaveBeenCalledWith('conversation.session.panel.indicator', { panelShown: false, summary })
    expect(screen.getByText('提醒')).toBeTruthy()
  })

  it('uses header mode when no summary mode is supplied', () => {
    const renderSlot = vi.fn(() => null)
    render(<SessionPanelIndicators {...{ panelShown: true, renderSlot } as SessionPanelIndicatorsProps} />)
    expect(renderSlot).toHaveBeenCalledWith('conversation.session.panel.indicator', { panelShown: true, summary: false })
  })
})

describe('SessionPanel', () => {
  const SECTIONS: readonly SessionPanelSectionEntry[] = [
    { id: 'environment', label: '环境' },
    { id: 'change-requests', label: '变更请求' },
  ]

  /** Ids of the probes the rendered panels created, so a later props object answers for the mounted panel. */
  const probeIds = new Set<string>()
  afterEach(() => {
    probeIds.clear()
  })

  /** Panel props whose dock probes all have, or all lack, room to dock. */
  function panelProps(dockable: boolean, visibility: SessionPanelVisibility, closeOverlay = vi.fn()) {
    const owners: SessionPanelSectionOwnerProps[] = []
    const renderSlot = ((key: string, owner: object, opts?: { only?: string; entryKey?: string }): ReactNode => {
      if (key === 'conversation.session.panel.section.actions') {
        return opts?.entryKey === 'change-requests' ? <button type="button">刷新</button> : null
      }
      if (key === 'conversation.body.overlay') return null
      owners.push(owner as SessionPanelSectionOwnerProps)
      return <p>{`${opts?.only ?? ''} body`}</p>
    }) as SessionPanelProps['renderSlot']
    const moveSection = vi.fn<(id: string, target: string, placement: 'before' | 'after') => void>()
    const attached = vi.fn<(element: HTMLElement | null) => void>()
    const createProbeRef = vi.fn((_sessionId: SessionId, probe: string) => {
      probeIds.add(probe)
      return attached
    })
    const props = {
      sessionId: SID,
      useVisibility: selectorOf(visibility),
      useSections: selectorOf(SECTIONS),
      useProbes: <S,>(select: (probes: SessionPanelProbes) => S): S => select(new Map([...probeIds].map(id => [id, dockable]))),
      createProbeRef,
      closeOverlay,
      expand: vi.fn(),
      collapse: vi.fn(),
      useProjection: () => undefined,
      useSession: selectorOf({ subagent: null }),
      useSessions: selectorOf({ byId: {} }),
      renderFactorySlot: vi.fn(() => null),
      moveSection,
      renderSlot,
      t,
    } as SessionPanelProps
    return { props, owners, closeOverlay, createProbeRef, attached, moveSection }
  }

  it.each([
    { kind: 'addressed', over: { useSession: () => ({ subagent: { address: { parentSessionId: OTHER_SID, childSessionId: SID, mode: 'one-shot' } } }) } },
    { kind: 'listed', over: { useSessions: () => ({ byId: { [SID]: { origin: 'subagent' } } }) } },
  ])('mounts no probe and no overview for a $kind subagent Session', ({ over }) => {
    const base = panelProps(true, DOCKED)
    const renderSlot = vi.fn(() => null)
    const renderFactorySlot = vi.fn(() => null)
    const view = render(
      <SessionPanel
        {...base.props}
        {...over as Partial<SessionPanelProps>}
        renderSlot={renderSlot}
        renderFactorySlot={renderFactorySlot}
      />,
    )
    expect(view.container.firstChild).toBeNull()
    expect(base.createProbeRef).not.toHaveBeenCalled()
    expect(renderSlot).not.toHaveBeenCalled()
    expect(renderFactorySlot).not.toHaveBeenCalled()
  })

  it.each([
    { plan: 'absent', todos: undefined },
    { plan: 'empty', todos: [] },
  ])('shows a named capsule without mounting full sections when the plan is $plan', ({ todos }) => {
    const base = panelProps(true, CAPSULE)
    const renderSlot = vi.fn(() => null)
    const renderFactorySlot = vi.fn(() => <span>需要处理</span>)
    render(<SessionPanel {...base.props} useProjection={() => todos} renderSlot={renderSlot} renderFactorySlot={renderFactorySlot} />)
    const capsule = screen.getByRole('button', { name: '展开会话概览' })
    expect(capsule.textContent).toContain('会话概览')
    expect(capsule.textContent).toContain('需要处理')
    expect(capsule.getAttribute('aria-expanded')).toBe('false')
    expect(renderFactorySlot).toHaveBeenCalledWith('conversation.session.panel.indicators', { panelShown: false, summary: true })
    expect(renderSlot).not.toHaveBeenCalled()
    expect(screen.queryByRole('complementary')).toBeNull()
    fireEvent.click(capsule)
    expect(base.props.expand).toHaveBeenCalledWith(SID, expect.any(String))
  })

  it('summarizes completed task progress and opens the narrow overlay only after capsule activation', () => {
    const state = new SessionPanelState()
    onTestFinished(() => { state.dispose() })
    const callbacks: FrameRequestCallback[] = []
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { callbacks.push(callback); return callbacks.length })
    const base = panelProps(false, CAPSULE)
    const props = {
      ...base.props,
      useVisibility: bindSnapshotSelector(state.visibility),
      useProbes: bindSnapshotSelector(state.probes),
      createProbeRef: (sid: SessionId, probe: string) => state.createProbeRef(sid, probe),
      expand: (sid: SessionId, probe: string) => { state.expand(sid, probe) },
      collapse: (sid: SessionId) => { state.collapse(sid) },
      useProjection: () => [
        { content: 'First', status: 'completed' }, { content: 'Second', status: 'in_progress' }, { content: 'Third', status: 'pending' },
      ],
    } as SessionPanelProps
    render(<SessionPanel {...props} />)
    expect(screen.getByRole('button', { name: '展开会话概览' }).textContent).toContain('任务 1/3')
    expect(base.owners).toHaveLength(0)
    fireEvent.click(screen.getByRole('button', { name: '展开会话概览' }))
    expect(screen.getByRole('complementary').getAttribute('data-session-panel')).toBe('overlay')
    fireEvent.click(screen.getByRole('button', { name: '收起会话概览' }))
    act(() => { for (const callback of callbacks) callback(0) })
    expect(screen.queryByRole('complementary')).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: '展开会话概览' }))
  })

  it('places the task plan before sections and keeps Environment details folded until activated', () => {
    const base = panelProps(true, DOCKED)
    const renderSlot: SessionPanelProps['renderSlot'] = (key, owner, options) => key === 'conversation.body.overlay'
      ? <section aria-label="任务计划">任务内容</section>
      : base.props.renderSlot(key, owner, options)
    render(<SessionPanel {...base.props} renderSlot={renderSlot} />)
    const panel = screen.getByRole('complementary')
    const regions = [...panel.querySelectorAll('section')]
    expect(regions[0]?.getAttribute('aria-label')).toBe('任务计划')
    const environment = screen.getByRole('button', { name: '环境' })
    const details = document.getElementById(environment.getAttribute('aria-controls')!)!
    expect(environment.getAttribute('aria-expanded')).toBe('false')
    expect(details.hidden).toBe(true)
    fireEvent.click(environment)
    expect(environment.getAttribute('aria-expanded')).toBe('true')
    expect(details.hidden).toBe(false)
    fireEvent.click(environment)
    expect(details.hidden).toBe(true)
  })

  it('attaches its dock probe through the injected ref once and detaches it on unmount', () => {
    const { props, createProbeRef, attached } = panelProps(true, DOCKED)
    const view = render(<SessionPanel {...props} />)
    const probe = view.container.querySelector('[data-session-panel-probe]')
    expect(probe).not.toBeNull()
    expect(createProbeRef.mock.calls).toEqual([[SID, expect.any(String)]])
    expect(attached.mock.calls).toEqual([[probe]])
    // A later render keeps the ref, so the probe is neither detached nor attached again.
    const next = panelProps(true, DOCKED)
    view.rerender(<SessionPanel {...next.props} />)
    expect(next.createProbeRef).not.toHaveBeenCalled()
    expect(attached).toHaveBeenCalledTimes(1)
    view.unmount()
    // React 19's development build detaches a callback ref with extra undefined arguments after null.
    expect(attached.mock.calls.at(-1)?.[0]).toBeNull()
  })

  it('shows the expanded overview as an overlay in its narrow container and docks it once the probe has room', () => {
    const observed: { readonly element: Element; readonly callback: ResizeObserverCallback }[] = []
    vi.stubGlobal('ResizeObserver', class {
      private readonly callback: ResizeObserverCallback
      constructor(callback: ResizeObserverCallback) { this.callback = callback }
      observe(element: Element): void { observed.push({ element, callback: this.callback }) }
      unobserve(): void {}
      disconnect(): void {}
    })
    const state = new SessionPanelState()
    onTestFinished(() => { state.dispose() })
    const base = panelProps(false, DOCKED)
    const props = {
      ...base.props,
      useProbes: bindSnapshotSelector(state.probes),
      createProbeRef: (sessionId: SessionId, probe: string) => state.createProbeRef(sessionId, probe),
    } as SessionPanelProps
    const view = render(<SessionPanel {...props} />)
    const resize = (width: number): void => {
      act(() => {
        for (const { element, callback } of observed) {
          callback([{ target: element, contentRect: { width } } as ResizeObserverEntry], {} as ResizeObserver)
        }
      })
    }
    expect(observed.map(entry => entry.element)).toEqual([view.container.querySelector('[data-session-panel-probe]')])
    // The expansion survives an enter without room: the panel covers the transcript instead of collapsing.
    expect(screen.getByRole('complementary').getAttribute('data-session-panel')).toBe('overlay')
    expect(state.dockable.getSnapshot().get(SID)).toBe(false)
    resize(1)
    expect(screen.getByRole('complementary').getAttribute('data-session-panel')).toBe('docked')
    // CSS sizes the docked panel; no measured width reaches its style.
    expect(screen.getByRole('complementary').getAttribute('style')).toBeNull()
    const settled = base.owners.length
    resize(1)
    expect(base.owners).toHaveLength(settled)
    // A probe under 1px wide sits within a pixel below the gutter that docks the panel.
    resize(0.5)
    expect(screen.getByRole('complementary').getAttribute('data-session-panel')).toBe('overlay')
    expect(state.dockable.getSnapshot().get(SID)).toBe(false)
    view.unmount()
    expect(state.dockable.getSnapshot().has(SID)).toBe(false)
  })

  it('keeps each Session\'s own expansion as panels mount and unmount', () => {
    const state = new SessionPanelState()
    onTestFinished(() => { state.dispose() })
    const mount = (sessionId: SessionId) => {
      const base = panelProps(false, CAPSULE)
      const props = {
        ...base.props,
        sessionId,
        useVisibility: bindSnapshotSelector(state.visibility),
        useProbes: bindSnapshotSelector(state.probes),
        createProbeRef: (sid: SessionId, probe: string) => state.createProbeRef(sid, probe),
        expand: (sid: SessionId, probe: string) => { state.expand(sid, probe) },
        collapse: (sid: SessionId) => { state.collapse(sid) },
      } as SessionPanelProps
      return { base, view: render(<SessionPanel {...props} />) }
    }
    const first = mount(SID)
    expect(screen.getByRole('button', { name: '展开会话概览' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '展开会话概览' }))
    expect(screen.getByRole('complementary').getAttribute('data-session-panel')).toBe('overlay')
    // Switching to another Session shows that Session's own capsule, not the first one's expansion.
    first.view.unmount()
    const second = mount(OTHER_SID)
    expect(screen.getByRole('button', { name: '展开会话概览' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '展开会话概览' }))
    expect(screen.getByRole('complementary').getAttribute('data-session-panel')).toBe('overlay')
    fireEvent.click(screen.getByRole('button', { name: '收起会话概览' }))
    expect(screen.getByRole('button', { name: '展开会话概览' })).toBeTruthy()
    second.view.unmount()
    // Coming back to the first Session shows its own expansion again.
    mount(SID)
    expect(screen.getByRole('complementary').getAttribute('data-session-panel')).toBe('overlay')
    expect(JSON.parse(localStorage.getItem(EXPANDED_STORAGE_KEY) ?? 'null')).toEqual([SID])
    expect(state.visibility.getSnapshot().expanded).toEqual(new Set([SID]))
  })

  it('renders only its dock probe while hidden', () => {
    const { props } = panelProps(true, { ...CAPSULE, hidden: true })
    const view = render(<SessionPanel {...props} />)
    expect(view.container.querySelector('[data-session-panel]')).toBeNull()
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('docks with one titled region per section in roster order and each section body', () => {
    const { props, owners } = panelProps(true, DOCKED)
    render(<SessionPanel {...props} />)
    const panel = screen.getByRole('complementary', { name: '会话概览' })
    expect(panel.getAttribute('data-session-panel')).toBe('docked')
    expect(panel.id).toBe(`dsh-session-panel-${SID}`)
    const regions = screen.getAllByRole('region')
    expect(regions.map(region => region.getAttribute('aria-labelledby'))).toEqual([
      `dsh-session-panel-${SID}-environment`, `dsh-session-panel-${SID}-change-requests`,
    ])
    expect(screen.getByRole('heading', { name: '变更请求' })).toBeTruthy()
    expect(screen.getByText('environment body')).toBeTruthy()
    expect(screen.getByRole('button', { name: '刷新' })).toBeTruthy()
    expect(owners.every(owner => owner.presentation === 'docked')).toBe(true)
  })

  it('closes the overlay on Escape from inside and returns focus to the toggle', () => {
    const { props, owners, closeOverlay } = panelProps(false, DOCKED)
    const toggle = document.createElement('button')
    toggle.id = `dsh-session-panel-toggle-${SID}`
    document.body.append(toggle)
    try {
      render(<SessionPanel {...props} />)
      const panel = screen.getByRole('complementary')
      expect(panel.getAttribute('data-session-panel')).toBe('overlay')
      fireEvent.keyDown(document, { key: 'Enter' })
      expect(closeOverlay).not.toHaveBeenCalled()
      screen.getByRole('button', { name: '刷新' }).focus()
      fireEvent.keyDown(document.activeElement as Element, { key: 'Escape' })
      expect(closeOverlay).toHaveBeenCalledWith(SID)
      expect(document.activeElement).toBe(toggle)
      owners[0]?.dismissOverlay()
      expect(closeOverlay).toHaveBeenCalledTimes(2)
    } finally {
      toggle.remove()
    }
  })

  it('closes the overlay on Escape from inside without a toggle to hand focus to', () => {
    const { props, closeOverlay } = panelProps(false, DOCKED)
    render(<SessionPanel {...props} />)
    screen.getByRole('button', { name: '刷新' }).focus()
    fireEvent.keyDown(document.activeElement as Element, { key: 'Escape' })
    expect(closeOverlay).toHaveBeenCalledWith(SID)
  })

  it('leaves Escape from outside the overlay to the page', () => {
    const { props, closeOverlay } = panelProps(false, DOCKED)
    render(<SessionPanel {...props} />)
    const outside = document.createElement('input')
    document.body.append(outside)
    try {
      outside.focus()
      fireEvent.keyDown(outside, { key: 'Escape' })
      expect(closeOverlay).not.toHaveBeenCalled()
      expect(document.activeElement).toBe(outside)
    } finally {
      outside.remove()
    }
  })

  it('keeps the overlay open on a press outside it, so reading elsewhere does not dismiss it', () => {
    const { props, closeOverlay } = panelProps(false, DOCKED)
    const toggle = document.createElement('button')
    toggle.id = `dsh-session-panel-toggle-${SID}`
    document.body.append(toggle)
    try {
      render(<SessionPanel {...props} />)
      fireEvent.pointerDown(screen.getByText('environment body'))
      fireEvent.pointerDown(toggle)
      fireEvent.pointerDown(document.body)
      expect(closeOverlay).not.toHaveBeenCalled()
    } finally {
      toggle.remove()
    }
  })

  it('leaves Escape to other handlers while docked, after another handler took it, or behind a modal', () => {
    const docked = panelProps(true, DOCKED)
    render(<SessionPanel {...docked.props} />)
    screen.getByRole('button', { name: '刷新' }).focus()
    fireEvent.keyDown(document, { key: 'Escape' })
    fireEvent.pointerDown(document.body)
    expect(docked.closeOverlay).not.toHaveBeenCalled()
    cleanup()
    const overlay = panelProps(false, DOCKED)
    render(<SessionPanel {...overlay.props} />)
    screen.getByRole('button', { name: '刷新' }).focus()
    const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    event.preventDefault()
    document.dispatchEvent(event)
    expect(overlay.closeOverlay).not.toHaveBeenCalled()
    // A modal opened over the overlay registers its Escape after the panel's, so the panel sees it first.
    function Modal() {
      const dialog = useRef<HTMLDivElement>(null)
      useModalLayer(dialog, true, () => {})
      return <div ref={dialog} role="dialog" aria-modal="true" />
    }
    const modal = render(<Modal />)
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(overlay.closeOverlay).not.toHaveBeenCalled()
    modal.unmount()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(overlay.closeOverlay).toHaveBeenCalledWith(SID)
  })

  it('leaves Escape to an input method composing text, including the key that ends the composition', () => {
    const { props, closeOverlay } = panelProps(false, DOCKED)
    render(<SessionPanel {...props} />)
    screen.getByRole('button', { name: '刷新' }).focus()
    fireEvent(document, new Event('compositionstart'))
    fireEvent.keyDown(document, { key: 'Escape', isComposing: true })
    fireEvent(document, new Event('compositionend'))
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(closeOverlay).not.toHaveBeenCalled()
    fireEvent.keyUp(document, { key: 'Escape' })
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(closeOverlay).toHaveBeenCalledWith(SID)
  })

  it('hands focus to the toggle when the panel hides with the keyboard inside it', () => {
    const toggle = document.createElement('button')
    toggle.id = `dsh-session-panel-toggle-${SID}`
    const outside = document.createElement('button')
    document.body.append(toggle, outside)
    try {
      const docked = panelProps(true, DOCKED)
      const view = render(<SessionPanel {...docked.props} />)
      const control = screen.getByRole('button', { name: '刷新' })
      control.focus()
      // Moves within the panel, and blurs that name no next target, keep the keyboard inside.
      fireEvent.focusOut(control, { relatedTarget: screen.getByRole('complementary') })
      fireEvent.focusOut(control, { relatedTarget: null })
      view.rerender(<SessionPanel {...panelProps(true, HIDDEN).props} />)
      expect(document.activeElement).toBe(toggle)
      // Focus that already left the panel stays where it went.
      view.rerender(<SessionPanel {...docked.props} />)
      screen.getByRole('button', { name: '刷新' }).focus()
      outside.focus()
      view.rerender(<SessionPanel {...panelProps(true, HIDDEN).props} />)
      expect(document.activeElement).toBe(outside)
      // A panel that hides without having held focus moves nothing.
      view.rerender(<SessionPanel {...docked.props} />)
      view.rerender(<SessionPanel {...panelProps(true, HIDDEN).props} />)
      expect(document.activeElement).toBe(outside)
    } finally {
      toggle.remove()
      outside.remove()
    }
  })

  describe('section order', () => {
    const THREE: readonly SessionPanelSectionEntry[] = [...SECTIONS, { id: 'jobs', label: '后台任务' }]
    const sectionOf = (id: string): HTMLElement => document.querySelector<HTMLElement>(`[data-session-panel-section="${id}"]`)!
    const headOf = (id: string): HTMLElement => sectionOf(id).firstElementChild as HTMLElement
    const gripOf = (id: string): Element | null => headOf(id).querySelector('[data-session-panel-grip]')
    const transfer = () => ({
      setData: vi.fn(), effectAllowed: '', dropEffect: '',
      setDragImage: vi.fn<(image: HTMLElement, x: number, y: number) => void>(),
    })
    /** Give a section a box from `top` down, 40px tall and 300px wide; jsdom lays nothing out. */
    const place = (id: string, top: number): void => {
      vi.spyOn(sectionOf(id), 'getBoundingClientRect').mockReturnValue({
        top, bottom: top + 40, left: 0, right: 300, width: 300, height: 40, x: 0, y: top, toJSON: () => ({}),
      })
    }
    /** jsdom's DragEvent fallback drops pointer coordinates from event options. */
    const drag = (
      target: HTMLElement, kind: 'dragOver' | 'dragLeave' | 'drop', point: { x?: number; y: number }, dataTransfer = transfer(),
    ) => {
      const event = createEvent[kind](target)
      Object.defineProperties(event, {
        clientX: { value: point.x ?? 150 }, clientY: { value: point.y }, dataTransfer: { value: dataTransfer },
      })
      fireEvent(target, event)
      return { event, dataTransfer }
    }
    const marks = (): (string | null)[][] => ['environment', 'change-requests', 'jobs'].map(id => [
      sectionOf(id).getAttribute('data-dragging'), sectionOf(id).getAttribute('data-drop-target'),
    ])
    const NONE = [[null, null], [null, null], [null, null]]
    function threeSections() {
      const base = panelProps(true, DOCKED)
      return { ...base, props: { ...base.props, useSections: selectorOf(THREE) } as SessionPanelProps }
    }

    it('makes every title row but Environment a drag source that ends with a handle, which is a mark and no control', () => {
      const { props } = threeSections()
      render(<SessionPanel {...props} />)
      for (const id of ['change-requests', 'jobs']) {
        expect(headOf(id).draggable).toBe(true)
        const grip = gripOf(id)!
        expect(headOf(id).lastElementChild).toBe(grip)
        expect([grip.tagName, grip.getAttribute('aria-hidden')]).toEqual(['SPAN', 'true'])
      }
      // The overview collapse control precedes section actions.
      expect(screen.getAllByRole('button').map(button => button.getAttribute('aria-label') ?? button.textContent)).toEqual(['收起会话概览', '环境', '刷新'])
      // Environment keeps its place: its title row is no drag source and has no handle.
      expect(headOf('environment').draggable).toBe(false)
      expect(gripOf('environment')).toBeNull()
      const dataTransfer = transfer()
      fireEvent.dragStart(headOf('environment'), { dataTransfer })
      expect(dataTransfer.setData).not.toHaveBeenCalled()
      expect(marks()).toEqual(NONE)
    })

    it.each([
      { rows: 'absent', movable: false, shown: ['text'] },
      { rows: 'empty', movable: false, shown: ['text'] },
      { rows: 'folder', movable: false, shown: ['environment', 'text'] },
      { rows: 'folder', movable: true, shown: ['environment', 'text', 'zero', 'element'] },
      { rows: 'text fallback', movable: false, shown: ['environment', 'text'] },
    ])('shows titles and starts drags only for populated sections (rows: $rows, reorder: $movable)', async ({ rows: content, movable, shown: ids }) => {
      const sheet = document.createElement('style')
      // Vitest supplies the CSS Module class names but does not install their stylesheet in jsdom.
      sheet.textContent = readFileSync(resolve(import.meta.dirname, '../src/client/SessionPanel.module.css'), 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '').replaceAll(':global(', ':is(').replace(/'[^']*'|"[^"]*"|\.([a-zA-Z][\w-]*)/g, (token, local: string | undefined) =>
          local === undefined ? token : `.${panelStyles[local]}`)
      document.head.append(sheet)
      onTestFinished(() => { sheet.remove() })
      const runtime = await SlotTestRuntime.create()
      onTestFinished(() => runtime.dispose())
      await runtime.declare({ 'conversation.body.rail': { kind: 'single', scope: 'session' } })
      await runtime.sessions.add({ id: SID })
      const session = runtime.sessions.retain(SID)
      onTestFinished(() => { cleanup(); session.release() })
      await session.ready
      const body = 'conversation.session.panel.section'
      const actions = 'conversation.session.panel.section.actions'
      const rows = 'conversation.session.panel.environment.row'
      const sections = ['environment', 'missing', 'jobs', 'text', 'zero', 'element'].map(id => ({ id, label: id }))
      const { props } = panelProps(true, DOCKED)
      runtime.slots.register({ name: 'conversation.body.rail', children: {
        'conversation.body.overlay': { kind: 'list', scope: 'session' },
        [body]: { kind: 'list', scope: 'session' }, [actions]: { kind: 'keyed', scope: 'session' },
      } }, ({ renderSlot }) => <SessionPanel {...props} useSections={selectorOf(sections)} renderSlot={renderSlot} />)
      const environment = { name: body, id: 'environment', children: { [rows]: { kind: 'list', scope: 'session' } } } as const
      if (content === 'text fallback') {
        runtime.slots.register(environment, ({ renderSlot, presentation, dismissOverlay }) =>
          renderSlot(rows, { presentation, dismissOverlay }, { fallback: 'No configured rows' }))
      } else {
        runtime.slots.register(environment, EnvironmentSection)
      }
      if (content === 'empty' || content === 'folder') {
        runtime.slots.register({ name: rows, id: 'a' }, () => null)
        runtime.slots.register({ name: rows, id: 'b' }, () => null)
      }
      if (content === 'folder') runtime.slots.register({ name: rows, id: 'folder' }, () => <span />)
      runtime.slots.register({ name: body, id: 'jobs' }, () => null)
      runtime.slots.register({ name: actions, key: 'jobs' }, () => <b>Count</b>)
      runtime.slots.register({ name: body, id: 'text' }, () => 'Text only')
      if (movable) {
        runtime.slots.register({ name: body, id: 'zero' }, () => 0)
        runtime.slots.register({ name: body, id: 'element' }, () => <span />)
      }
      runtime.renderSlot('conversation.body.rail', {}, { session })
      const shown = screen.getAllByRole('region')
      expect(shown.map(region => region.dataset.sessionPanelSection)).toEqual(ids)
      const start = createEvent.dragStart(headOf('text'))
      Object.defineProperty(start, 'dataTransfer', { value: transfer() })
      fireEvent(headOf('text'), start)
      expect(start.defaultPrevented).toBe(!movable)
      fireEvent.dragEnd(headOf('text'))
    })

    it('starts no drag while only one shown section can move, since it could land nowhere else', () => {
      const { props, moveSection } = threeSections()
      render(<SessionPanel {...props} />)
      // CSS hides a section whose body rendered nothing; here, the other movable one.
      sectionOf('change-requests').style.display = 'none'
      const dataTransfer = transfer()
      const start = createEvent.dragStart(headOf('jobs'))
      Object.defineProperty(start, 'dataTransfer', { value: dataTransfer })
      fireEvent(headOf('jobs'), start)
      expect(start.defaultPrevented).toBe(true)
      expect(dataTransfer.setData).not.toHaveBeenCalled()
      expect(marks()).toEqual(NONE)
      expect(moveSection).not.toHaveBeenCalled()
      // With both shown the drag starts.
      sectionOf('change-requests').style.display = ''
      fireEvent.dragStart(headOf('jobs'), { dataTransfer })
      expect(dataTransfer.setData).toHaveBeenCalledWith('application/x-dsh-session-panel-section', 'jobs')
    })

    it('marks the dragged section and the edge it would land at, and moves it on the drop', () => {
      const { props, moveSection } = threeSections()
      render(<SessionPanel {...props} />)
      place('environment', 100)
      place('change-requests', 140)
      place('jobs', 180)
      const dataTransfer = transfer()
      fireEvent.dragStart(headOf('jobs'), { dataTransfer })
      expect(dataTransfer.setData).toHaveBeenCalledWith('application/x-dsh-session-panel-section', 'jobs')
      expect(dataTransfer.effectAllowed).toBe('move')
      // The drag image is a copy of the title row.
      expect(dataTransfer.setDragImage).toHaveBeenCalledTimes(1)
      expect(dataTransfer.setDragImage.mock.calls[0]?.[0].textContent).toContain('后台任务')
      expect(marks()).toEqual([[null, null], [null, null], ['', null]])

      const over = drag(sectionOf('change-requests'), 'dragOver', { y: 150 })
      expect(over.event.defaultPrevented).toBe(true)
      expect(over.dataTransfer.dropEffect).toBe('move')
      expect(marks()).toEqual([[null, null], [null, 'before'], ['', null]])
      drag(sectionOf('change-requests'), 'dragOver', { y: 150 })
      drag(sectionOf('change-requests'), 'dragOver', { y: 170 })
      expect(marks()).toEqual([[null, null], [null, 'after'], ['', null]])
      // A leave for a child of the same section keeps the mark; one whose pointer is outside the section clears it.
      drag(sectionOf('change-requests'), 'dragLeave', { y: 160 })
      expect(marks()[1]).toEqual([null, 'after'])
      // Another section's leave does not clear this one's mark.
      drag(sectionOf('environment'), 'dragLeave', { y: 300 })
      expect(marks()[1]).toEqual([null, 'after'])
      for (const outside of [{ y: 139 }, { y: 180 }, { x: -1, y: 160 }, { x: 300, y: 160 }]) {
        drag(sectionOf('change-requests'), 'dragOver', { y: 170 })
        drag(sectionOf('change-requests'), 'dragLeave', outside)
        expect(marks()[1]).toEqual([null, null])
      }
      // Over the dragged section itself there is nowhere to land.
      drag(sectionOf('change-requests'), 'dragOver', { y: 150 })
      expect(drag(sectionOf('jobs'), 'dragOver', { y: 190 }).event.defaultPrevented).toBe(true)
      expect(marks()).toEqual([[null, null], [null, null], ['', null]])

      drag(sectionOf('change-requests'), 'dragOver', { y: 150 })
      const drop = drag(sectionOf('change-requests'), 'drop', { y: 150 })
      expect(drop.event.defaultPrevented).toBe(true)
      expect(moveSection.mock.calls).toEqual([['jobs', 'change-requests', 'before']])
      expect(marks()).toEqual(NONE)
      fireEvent.dragEnd(headOf('jobs'))
      expect(marks()).toEqual(NONE)
    })

    it('lands a section before Environment whichever half of it the pointer is over', () => {
      const { props, moveSection } = threeSections()
      render(<SessionPanel {...props} />)
      place('environment', 100)
      fireEvent.dragStart(headOf('jobs'), { dataTransfer: transfer() })
      drag(sectionOf('environment'), 'dragOver', { y: 105 })
      expect(marks()[0]).toEqual([null, 'before'])
      drag(sectionOf('environment'), 'dragOver', { y: 135 })
      expect(marks()[0]).toEqual([null, 'before'])
      drag(sectionOf('environment'), 'drop', { y: 105 })
      expect(moveSection.mock.calls).toEqual([['jobs', 'environment', 'before']])
    })

    it('clears the marks when the drag ends without a drop', () => {
      const { props, moveSection } = threeSections()
      render(<SessionPanel {...props} />)
      place('change-requests', 140)
      fireEvent.dragStart(headOf('jobs'), { dataTransfer: transfer() })
      drag(sectionOf('change-requests'), 'dragOver', { y: 170 })
      fireEvent.dragEnd(headOf('jobs'))
      expect(marks()).toEqual(NONE)
      expect(moveSection).not.toHaveBeenCalled()
      // A drag end that this panel did not start changes nothing.
      fireEvent.dragEnd(headOf('jobs'))
      expect(marks()).toEqual(NONE)
    })

    it('ignores a drag that did not start on one of its title rows', () => {
      const { props, moveSection } = threeSections()
      render(<SessionPanel {...props} />)
      place('change-requests', 140)
      expect(drag(sectionOf('change-requests'), 'dragOver', { y: 150 }).event.defaultPrevented).toBe(false)
      expect(drag(sectionOf('change-requests'), 'drop', { y: 150 }).event.defaultPrevented).toBe(false)
      expect(marks()).toEqual(NONE)
      expect(moveSection).not.toHaveBeenCalled()
    })
  })
})

describe('EnvironmentSection', () => {
  it('renders its rows straight into the section body with the section owner values', () => {
    const renderSlot = vi.fn(() => <span>row</span>)
    const dismissOverlay = vi.fn<() => void>()
    render(<>{EnvironmentSection({ presentation: 'overlay', dismissOverlay, renderSlot } as Pick<EnvironmentSectionProps,
      'presentation' | 'dismissOverlay' | 'renderSlot'> as EnvironmentSectionProps)}</>)
    expect(renderSlot).toHaveBeenCalledWith('conversation.session.panel.environment.row', { presentation: 'overlay', dismissOverlay })
    expect(screen.getByText('row')).toBeTruthy()
  })
})

describe('ProjectRow', () => {
  function rowProps(over: {
    workingDirectory?: string | null
    workspacePath?: string
    cwd?: string
    home?: string
  }, open = vi.fn()) {
    const renderFactorySlot = vi.fn((_name: string, input: { label: string }) => <button type="button">{input.label}</button>)
    const props = {
      sessionId: SID,
      useProjection: (key: string) => key === 'workingDirectory' ? over.workingDirectory : undefined,
      useWorkspaces: selectorOf({
        items: over.workspacePath === undefined ? [] : [{ path: over.workspacePath, sessionIds: [SID] }],
      }),
      useSessions: selectorOf({ byId: over.cwd === undefined ? {} : { [SID]: { cwd: over.cwd } } }),
      useHost: selectorOf({ home: over.home, isLoopback: true }),
      useContextMenu: contextMenuHook(open),
      renderFactorySlot,
      t,
    } as ProjectRowProps
    return { props, renderFactorySlot, open }
  }

  function folderOf(container: HTMLElement): { name: string | null; parent: string | null } {
    const folder = container.querySelector('[data-session-panel-project] [tabindex="0"]') as HTMLElement
    const [name, parent] = [...folder.children]
    return { name: name?.textContent ?? null, parent: parent?.textContent ?? null }
  }

  it('shows the working directory as its name and parent folder, with the label and full path in the tooltip', () => {
    const { props, renderFactorySlot } = rowProps({
      workingDirectory: '/Users/me/projects/app/.worktrees/fix',
      cwd: '/Users/me/projects/app',
      workspacePath: '/Users/me/projects/app',
      home: '/Users/me',
    })
    const view = render(<ProjectRow {...props} />)
    expect(folderOf(view.container)).toEqual({ name: 'fix', parent: '~/projects/app/.worktrees' })
    fireEvent.keyDown(document.body, { key: 'Tab' })
    fireEvent.focus(view.container.querySelector('[data-session-panel-project] [tabindex="0"]') as HTMLElement)
    expect(screen.getByRole('tooltip', { hidden: true }).textContent).toBe('工作目录\n~/projects/app/.worktrees/fix')
    fireEvent.blur(view.container.querySelector('[data-session-panel-project] [tabindex="0"]') as HTMLElement)
    expect(tooltipAfterHover(view.container.querySelector('[data-session-panel-project] [tabindex="0"]') as HTMLElement))
      .toEqual({ early: false, at500: true })
    expect(renderFactorySlot).toHaveBeenCalledWith('contextMenu.button', expect.objectContaining({
      target: { kind: 'directory', value: { sessionId: SID, path: '/Users/me/projects/app/.worktrees/fix' } },
      label: '工作目录操作',
    }))
    expect(renderFactorySlot.mock.calls[0]?.[1]).not.toHaveProperty('size')
    expect(screen.getByRole('button', { name: '工作目录操作' })).toBeTruthy()
  })

  it('marks its parts for the panel\'s row rules: icon and folder in the body, then the More button as the row menu', () => {
    const view = render(<ProjectRow {...rowProps({ cwd: '/srv/app' }).props} />)
    const row = view.container.querySelector('[data-session-panel-row]') as HTMLElement
    expect(row.hasAttribute('data-session-panel-project')).toBe(true)
    expect([...row.children].map(part => part.getAttribute('data-row-part'))).toEqual(['body', 'menu'])
    const [body, menu] = [...row.children] as [HTMLElement, HTMLElement]
    expect(body.tagName).toBe('SPAN')
    expect([...body.children].map(part => part.getAttribute('data-row-part'))).toEqual(['icon', 'content'])
    expect(body.children[0]?.getAttribute('aria-hidden')).toBe('true')
    expect(body.children[1]?.textContent).toBe('app/srv')
    expect(menu.querySelector('button')?.textContent).toBe('工作目录操作')
  })

  it('falls back to the directory the Session was created in and opens the directory menu on right-click', () => {
    const { props, open } = rowProps({ cwd: '/srv/app', workspacePath: '/srv' })
    const view = render(<ProjectRow {...props} />)
    expect(folderOf(view.container)).toEqual({ name: 'app', parent: '/srv' })
    fireEvent.contextMenu(view.container.querySelector('[data-session-panel-project]') as HTMLElement)
    expect(open).toHaveBeenCalledWith({ kind: 'directory', value: { sessionId: SID, path: '/srv/app' } }, expect.anything())
  })

  it('falls back to the listing Workspace when no directory is recorded, keeping a root parent and omitting an absent one', () => {
    const atRoot = render(<ProjectRow {...rowProps({ workingDirectory: null, workspacePath: '/srv' }).props} />)
    expect(folderOf(atRoot.container)).toEqual({ name: 'srv', parent: '/' })
    atRoot.unmount()
    const atHome = render(<ProjectRow {...rowProps({ workingDirectory: '/Users/me', home: '/Users/me' }).props} />)
    expect(folderOf(atHome.container)).toEqual({ name: '~', parent: null })
  })

  it('renders nothing before the Session directory is known', () => {
    const { props } = rowProps({})
    const view = render(<ProjectRow {...props} />)
    expect(view.container.innerHTML).toBe('')
  })
})

describe('PanelFold', () => {
  type FoldProps = FactoryComponentPropsOf<'conversation.session.panel.fold'>

  /** Render the control with the props a list passes; the renderer's standard seats are left out, as the control reads none. */
  function fold(expanded: boolean) {
    const onToggle = vi.fn<() => void>()
    const props = {
      expanded, onToggle,
      label: expanded ? 'Show less' : 'Show 14 more',
      name: expanded ? 'Show less (subagents)' : 'Show 14 more (subagents)',
    } as Pick<FoldProps, 'expanded' | 'label' | 'name' | 'onToggle'> as FoldProps
    const view = render(<PanelFold {...props} />)
    return { onToggle, row: view.container.firstElementChild as HTMLElement }
  }

  it('is a panel row whose body is the button, with a down chevron in the icon part while rows are held back', () => {
    const { row, onToggle } = fold(false)
    expect(row.getAttribute('data-session-panel-row')).toBe('fold')
    expect([...row.children].map(part => `${part.tagName}:${part.getAttribute('data-row-part') ?? ''}`)).toEqual(['BUTTON:body'])
    const button = screen.getByRole('button', { name: 'Show 14 more (subagents)' })
    expect(button.getAttribute('aria-expanded')).toBe('false')
    expect([...button.children].map(part => part.getAttribute('data-row-part'))).toEqual(['icon', 'content'])
    expect(button.children[0]?.getAttribute('aria-hidden')).toBe('true')
    expect(button.querySelector('svg')?.getAttribute('data-icon')).toBe('dsw-icon-chevron-down-outline-regular')
    expect(button.children[1]?.textContent).toBe('Show 14 more')
    fireEvent.click(button)
    expect(onToggle).toHaveBeenCalledOnce()
  })

  it('points the chevron up and reports expanded once the list shows every row', () => {
    const { row } = fold(true)
    const button = screen.getByRole('button', { name: 'Show less (subagents)' })
    expect(button.getAttribute('aria-expanded')).toBe('true')
    expect(row.querySelector('svg')?.getAttribute('data-icon')).toBe('dsw-icon-chevron-up-outline-regular')
    expect(row.querySelector('[data-row-part="content"]')?.textContent).toBe('Show less')
  })
})

describe('PanelDetails', () => {
  /** Render the details with the props a row passes; the renderer's standard seats are left out, as the details read none. */
  function details(input: PanelDetailsProps): HTMLElement {
    const view = render(<PanelDetails {...input as FactoryComponentPropsOf<'conversation.session.panel.details'>} />)
    return view.container.querySelector('[data-session-panel-details]') as HTMLElement
  }

  it('stacks the title, lines, state, and measures in order, each measure after the icon of its kind', () => {
    const root = details({
      title: 'Survey open-source harnesses',
      lines: ['Owner: open-source-arch'],
      status: { state: 'done', label: 'Completed' },
      facts: [{ kind: 'tokens', label: '3.3M tok' }, { kind: 'duration', label: '6m 56s' }],
    })
    expect([...root.children].map(child => child.textContent))
      .toEqual(['Survey open-source harnesses', 'Owner: open-source-arch', 'Completed', '3.3M tok6m 56s'])
    expect(root.children[2]?.querySelector('[data-state="done"]')).not.toBeNull()
    const facts = [...(root.children[3] as HTMLElement).children]
    expect(facts.map(fact => [fact.getAttribute('data-fact'), fact.querySelector('svg')?.getAttribute('data-icon')])).toEqual([
      ['tokens', 'dsw-icon-database-outline-regular'],
      ['duration', 'dsw-icon-clock-outline-regular'],
    ])
    expect(facts.every(fact => fact.firstElementChild?.getAttribute('aria-hidden') === 'true')).toBe(true)
  })

  it('renders only the title when nothing else is given', () => {
    expect(details({ title: 'sleep 30' }).children).toHaveLength(1)
  })

  it('starts with the lines when the title is omitted', () => {
    const root = details({ lines: ['bash'], status: { state: 'ongoing', label: 'running' } })
    expect([...root.children].map(child => child.textContent)).toEqual(['bash', 'running'])
  })
})

describe('dictionaries', () => {
  it('keeps the English dictionary key-identical to the Chinese source of truth', () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(zh).sort())
  })
})
