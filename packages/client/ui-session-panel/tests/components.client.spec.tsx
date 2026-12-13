// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { act, cleanup, createEvent, fireEvent, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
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
const CAPSULE: SessionPanelVisibility = { hidden: false, expanded: false }
const DOCKED: SessionPanelVisibility = { hidden: false, expanded: true }
const HIDDEN: SessionPanelVisibility = { hidden: true, expanded: true }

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
      sessionId: SID, watchIsland: () => () => {}, useDockable: selectorOf(entries),
      useVisibility: selectorOf(visibility), toggle, renderFactorySlot, t,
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

  it('toggles visibility when the overview has room and stays disabled otherwise', () => {
    const wide = toggleProps(true, DOCKED)
    render(<SessionPanelToggle {...wide.props} />)
    fireEvent.click(screen.getByRole('button'))
    expect(wide.toggle).toHaveBeenCalledWith(SID)
    cleanup()
    const narrow = toggleProps(false, DOCKED)
    render(<SessionPanelToggle {...narrow.props} />)
    const button = screen.getByRole('button')
    expect(button.getAttribute('aria-pressed')).toBe('false')
    expect(button.getAttribute('aria-disabled')).toBe('true')
    expect(button.hasAttribute('aria-controls')).toBe(false)
    fireEvent.click(button)
    expect(narrow.toggle).not.toHaveBeenCalled()
  })

  it('reports a visible overview as pressed while it is docked', () => {
    const { props } = toggleProps(true, DOCKED)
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
    { id: 'environment', kind: 'slot', label: '环境' },
    { id: 'change-requests', kind: 'slot', label: '变更请求' },
  ]

  /** Ids of the probes the rendered panels created, so a later props object answers for the mounted panel. */
  const probeIds = new Set<string>()
  afterEach(() => {
    probeIds.clear()
  })

  /** Panel props whose dock probes all have, or all lack, room to dock. */
  function panelProps(dockable: boolean, visibility: SessionPanelVisibility) {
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
    // The renderer supplies the standard Session kit; the panel under test reads
    // only its own injected values, so these stand in for it.
    const standard = {
      useAccess: () => true,
      useChat: vi.fn(),
      useConversation: vi.fn(),
      useInput: vi.fn(),
      useSessionRetainInfo: vi.fn(),
      useWorkspaces: vi.fn(),
      inputActions: {} as SessionPanelProps['inputActions'],
    }
    const props = {
      ...standard,
      sessionId: SID,
      useVisibility: selectorOf(visibility),
      useSections: selectorOf(SECTIONS),
      useActivityItems: selectorOf(new Map()),
      watchActivityItems: () => () => {},
      useMediaQuery: () => false,
      useProbes: <S,>(select: (probes: SessionPanelProbes) => S): S => select(new Map([...probeIds].map(id => [id, dockable]))),
      createProbeRef,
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
    return { props, owners, createProbeRef, attached, moveSection }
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
    render(<SessionPanel {...base.props} useProjection={(key: string) => key === 'todos' ? todos : undefined} renderSlot={renderSlot} renderFactorySlot={renderFactorySlot} />)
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

  it.each([
    { label: 'the Session title', summary: { displayTitle: 'Refactor the docking rules' }, directory: '/work/Example', heading: 'Refactor the docking rules' },
    { label: 'the folder, with no Session title', summary: { displayTitle: '' }, directory: '/work/Example', heading: 'Example' },
    { label: 'the overview name, with neither', summary: undefined, directory: undefined, heading: '会话概览' },
  ])('opens on $label as its heading', ({ summary, directory, heading }) => {
    const base = panelProps(true, DOCKED)
    const props = {
      ...base.props,
      useSessions: selectorOf({ byId: summary === undefined ? {} : { [SID]: summary } }),
      useProjection: (key: string) => key === 'workingDirectory' ? directory : undefined,
    } as SessionPanelProps
    render(<SessionPanel {...props} />)
    expect(screen.getByRole('button', { name: '收起会话概览' }).textContent).toBe(heading)
  })

  it('summarizes completed task progress and opens the docked overview only after capsule activation', () => {
    const state = new SessionPanelState()
    onTestFinished(() => { state.dispose() })
    const callbacks: FrameRequestCallback[] = []
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { callbacks.push(callback); return callbacks.length })
    const base = panelProps(true, CAPSULE)
    const props = {
      ...base.props,
      useVisibility: bindSnapshotSelector(state.visibility),
      useProbes: (() => true) as SessionPanelProps['useProbes'],
      createProbeRef: (sid: SessionId, probe: string) => state.createProbeRef(sid, probe),
      expand: (sid: SessionId, probe: string) => { state.expand(sid, probe) },
      collapse: (sid: SessionId) => { state.collapse(sid) },
      useProjection: (key: string) => key === 'workingDirectory' ? '/work/Example' : [
        { content: 'First', status: 'completed' }, { content: 'Second', status: 'in_progress' }, { content: 'Third', status: 'pending' },
      ],
    } as SessionPanelProps
    state.createProbeRef(SID, 'seed-before-collapse')(document.createElement('span'))
    state.collapse(SID)
    render(<SessionPanel {...props} />)
    expect(screen.getByRole('button', { name: '展开会话概览' }).textContent).toContain('任务 1/3')
    expect(screen.getByRole('button', { name: '展开会话概览' }).textContent).toContain('Second')
    expect(base.owners).toHaveLength(0)
    fireEvent.click(screen.getByRole('button', { name: '展开会话概览' }))
    expect(screen.getByRole('complementary').getAttribute('data-session-panel')).toBe('docked')
    // The header names the Session and where it works; the Environment title no longer repeats it.
    expect(screen.getByRole('button', { name: '收起会话概览' }).textContent).toContain('Example')
    expect(screen.getByRole('button', { name: '环境' }).textContent).not.toContain('Example')
    fireEvent.click(screen.getByRole('button', { name: '收起会话概览' }))
    act(() => { for (const callback of callbacks) callback(0) })
    expect(screen.queryByRole('complementary')).toBeNull()
    expect(screen.getByRole('button', { name: '展开会话概览' }).getAttribute('aria-expanded')).toBe('false')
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

  it('hides the expanded overview while its container is narrow and docks it once the probe has room', () => {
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
    // Without room the expanded overview is absent; the probe alone remains.
    expect(screen.queryByRole('complementary')).toBeNull()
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
    expect(screen.queryByRole('complementary')).toBeNull()
    expect(state.dockable.getSnapshot().get(SID)).toBe(false)
    view.unmount()
    expect(state.dockable.getSnapshot().has(SID)).toBe(false)
  })

  it('shares one expansion across panels as they mount and unmount', () => {
    const state = new SessionPanelState()
    onTestFinished(() => { state.dispose() })
    const mount = (sessionId: SessionId) => {
      const base = panelProps(true, CAPSULE)
      const props = {
        ...base.props,
        sessionId,
        useVisibility: bindSnapshotSelector(state.visibility),
        useProbes: (() => true) as SessionPanelProps['useProbes'],
        createProbeRef: (sid: SessionId, probe: string) => state.createProbeRef(sid, probe),
        expand: (sid: SessionId, probe: string) => { state.expand(sid, probe) },
        collapse: (sid: SessionId) => { state.collapse(sid) },
      } as SessionPanelProps
      return { base, view: render(<SessionPanel {...props} />) }
    }
    const first = mount(SID)
    state.createProbeRef(SID, 'seed-before-collapse')(document.createElement('span'))
    state.collapse(SID)
    first.view.rerender(<SessionPanel {...{
      ...first.base.props,
      useVisibility: bindSnapshotSelector(state.visibility),
      useProbes: (() => true) as SessionPanelProps['useProbes'],
      createProbeRef: (sid: SessionId, probe: string) => state.createProbeRef(sid, probe),
      expand: (sid: SessionId, probe: string) => { state.expand(sid, probe) },
      collapse: (sid: SessionId) => { state.collapse(sid) },
    }} />)
    expect(screen.getByRole('button', { name: '展开会话概览' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '展开会话概览' }))
    expect(screen.getByRole('complementary').getAttribute('data-session-panel')).toBe('docked')
    // Switching to another Session keeps the shared expansion.
    first.view.unmount()
    const second = mount(OTHER_SID)
    expect(screen.getByRole('complementary').getAttribute('data-session-panel')).toBe('docked')
    fireEvent.click(screen.getByRole('button', { name: '收起会话概览' }))
    expect(screen.getByRole('button', { name: '展开会话概览' })).toBeTruthy()
    second.view.unmount()
    // Coming back to the first Session shows the shared collapsed state.
    mount(SID)
    expect(screen.getByRole('button', { name: '展开会话概览' })).toBeTruthy()
    expect(JSON.parse(localStorage.getItem(EXPANDED_STORAGE_KEY) ?? 'null')).toBe(false)
    expect(state.visibility.getSnapshot().expanded).toBe(false)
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
    const THREE: readonly SessionPanelSectionEntry[] = [...SECTIONS, { id: 'jobs', kind: 'slot', label: '后台任务' }]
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

    it('makes every title row but Environment a drag source that ends with a handle, with keyboard shortcuts', () => {
      const { props } = threeSections()
      render(<SessionPanel {...props} />)
      for (const id of ['change-requests', 'jobs']) {
        expect(headOf(id).draggable).toBe(true)
        const grip = gripOf(id)!
        expect(headOf(id).lastElementChild).toBe(grip)
        expect(grip.getAttribute('aria-keyshortcuts')).toBe('Alt+ArrowUp Alt+ArrowDown')
      }
      // The overview collapse control precedes section actions.
      expect(screen.getAllByRole('button').map(button => button.getAttribute('aria-label') ?? button.textContent)).toEqual(['收起会话概览', '环境', '变更请求', '刷新', '后台任务'])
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
      const sections = ['environment', 'missing', 'jobs', 'text', 'zero', 'element'].map(id => ({ id, label: id, kind: 'slot' as const }))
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

    it('moves the focused section using Alt and the arrow keys', () => {
      const { props, moveSection } = threeSections()
      render(<SessionPanel {...props} />)
      fireEvent.keyDown(gripOf('jobs')!, { altKey: true, key: 'ArrowUp' })
      expect(moveSection).toHaveBeenCalledWith('jobs', 'change-requests', 'before')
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
    render(<>{EnvironmentSection({ presentation: 'docked', dismissOverlay, renderSlot } as Pick<EnvironmentSectionProps,
      'presentation' | 'dismissOverlay' | 'renderSlot'> as EnvironmentSectionProps)}</>)
    expect(renderSlot).toHaveBeenCalledWith('conversation.session.panel.environment.row', { presentation: 'docked', dismissOverlay })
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

describe('SessionPanel rightbar transition coordination', () => {
  interface StubAnimation {
    readonly keyframes: unknown
    readonly options: KeyframeAnimationOptions
    readonly cancel: ReturnType<typeof vi.fn>
    readonly finish: () => void
    readonly finished: Promise<void>
  }

  function installMotionStubs(reducedMotion: boolean) {
    const observers: { target: Element | null; cb: ResizeObserverCallback; disconnected: boolean }[] = []
    vi.stubGlobal('ResizeObserver', class {
      private entry: { target: Element | null; cb: ResizeObserverCallback; disconnected: boolean }
      constructor(cb: ResizeObserverCallback) {
        this.entry = { target: null, cb, disconnected: false }
        observers.push(this.entry)
      }
      observe(target: Element): void { this.entry.target = target }
      unobserve(): void {}
      disconnect(): void { this.entry.disconnected = true }
    })
    vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: reducedMotion, addEventListener() {}, removeEventListener() {} })))
    const animations: StubAnimation[] = []
    const animateSpy = vi.fn((keyframes: Keyframe[] | PropertyIndexedKeyframes | null, options?: number | KeyframeAnimationOptions) => {
      let resolveFinish = () => {}
      const finished = new Promise<void>((resolve) => { resolveFinish = resolve })
      const cancel = vi.fn(() => { resolveFinish() })
      const resolvedOptions: KeyframeAnimationOptions = typeof options === 'number' ? { duration: options } : (options ?? {})
      const stub: StubAnimation = { keyframes, options: resolvedOptions, cancel, finish: resolveFinish, finished }
      animations.push(stub)
      return stub
    })
    Object.defineProperty(HTMLElement.prototype, 'animate', { configurable: true, writable: true, value: animateSpy })
    onTestFinished(() => { Reflect.deleteProperty(HTMLElement.prototype, 'animate') })
    return { observers, animations, animateSpy }
  }

  function makeProps(fits: boolean, visibility: SessionPanelVisibility, probeIds: Set<string>): SessionPanelProps {
    const renderSlot = ((_key: string, _owner: object, opts?: { only?: string }): ReactNode =>
      <p>{opts?.only ?? 'body'}</p>) as SessionPanelProps['renderSlot']
    return {
      sessionId: SID,
      useAccess: () => true,
      useChat: vi.fn(),
      useConversation: vi.fn(),
      useInput: vi.fn(),
      useSessionRetainInfo: vi.fn(),
      useWorkspaces: vi.fn(),
      inputActions: {} as SessionPanelProps['inputActions'],
      useSession: selectorOf({ subagent: null }),
      useSessions: selectorOf({ byId: { [SID]: { id: SID, cwd: '/work/demo', displayTitle: 'Demo' } } }),
      useVisibility: selectorOf(visibility),
      useActivityItems: selectorOf(new Map()),
      watchActivityItems: () => () => {},
      useMediaQuery: () => false,
      useSections: selectorOf([{ id: 'subagents', label: '子代理' }, { id: 'environment', label: '环境' }]),
      useProbes: <S,>(select: (probes: SessionPanelProbes) => S): S => select(new Map([...probeIds].map(id => [id, fits]))),
      createProbeRef: (_sessionId: SessionId, probe: string) => {
        probeIds.add(probe)
        return () => {}
      },
      expand: vi.fn(),
      collapse: vi.fn(),
      moveSection: vi.fn(),
      renderSlot,
      renderFactorySlot: vi.fn(() => null),
      useProjection: () => undefined,
      t,
    } as SessionPanelProps
  }

  it('tracks live 24cqi width changes in global clearance via ResizeObserver and disconnects on unmount', () => {
    const { observers } = installMotionStubs(false)
    let panelWidth = 304
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const w = this.hasAttribute('data-session-panel') ? panelWidth : 200
      return { width: w, height: 200, top: 0, left: 0, right: w, bottom: 200, x: 0, y: 0, toJSON: () => ({}) }
    })
    const probeIds = new Set<string>()
    const { rerender, unmount } = render(<SessionPanel {...makeProps(true, DOCKED, probeIds)} />)
    rerender(<SessionPanel {...makeProps(true, DOCKED, probeIds)} />)
    expect(document.documentElement.style.getPropertyValue('--dsh-conversation-rail-clearance-global'))
      .toBe('calc(304px + var(--dsh-conversation-rail-gap))')

    panelWidth = 264
    act(() => {
      for (const obs of observers) if (!obs.disconnected) obs.cb([], {} as ResizeObserver)
    })
    expect(document.documentElement.style.getPropertyValue('--dsh-conversation-rail-clearance-global'))
      .toBe('calc(264px + var(--dsh-conversation-rail-gap))')

    unmount()
    expect(observers.every(obs => obs.disconnected)).toBe(true)
  })

  it('dismisses cleanly on discrete cross-920px open, pre-reserves incoming width on close, and staggers back in', async () => {
    const { animations } = installMotionStubs(false)
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => ({
      width: 288, height: 120, top: 0, left: 0, right: 288, bottom: 120, x: 0, y: 0, toJSON: () => ({}),
    }))
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, get: () => 40 })
    onTestFinished(() => { Reflect.deleteProperty(HTMLElement.prototype, 'offsetHeight') })

    const probeIds = new Set<string>()
    const view = render(
      <div data-app-frame="">
        <button type="button" id={`dsh-session-panel-toggle-${SID}`}>Toggle</button>
        <SessionPanel {...makeProps(true, DOCKED, probeIds)} />
      </div>,
    )
    view.rerender(
      <div data-app-frame="">
        <button type="button" id={`dsh-session-panel-toggle-${SID}`}>Toggle</button>
        <SessionPanel {...makeProps(true, DOCKED, probeIds)} />
      </div>,
    )
    const frame = view.container.firstElementChild as HTMLElement
    const panel = view.container.querySelector<HTMLElement>('[data-session-panel]')!
    const titleButton = panel.querySelector<HTMLButtonElement>('h2 button')!
    titleButton.focus()
    expect(document.activeElement).toBe(titleButton)
    expect(animations).toHaveLength(0)

    // 1. Discrete rightbar open with target center < 920px dismisses the panel immediately, returns focus, and releases clearance.
    await act(async () => {
      frame.setAttribute('data-animating', 'true')
      frame.setAttribute('data-center-target', '640')
      await Promise.resolve()
    })
    expect(view.container.querySelector('[data-session-panel]')).toBeNull()
    expect(document.activeElement?.id).toBe(`dsh-session-panel-toggle-${SID}`)
    expect(document.documentElement.style.getPropertyValue('--dsh-conversation-rail-clearance-global')).toBe('0px')

    // 2. Rapid reverse toggle before fits drops remounts cleanly with staggered entrance and restores clearance.
    await act(async () => {
      frame.setAttribute('data-center-target', '1040')
      await Promise.resolve()
    })
    const restored = view.container.querySelector<HTMLElement>('[data-session-panel]')
    expect(restored).not.toBeNull()
    expect(restored?.hasAttribute('inert')).toBe(false)
    expect(animations.length).toBeGreaterThan(0)
    expect(animations[0]?.options.duration).toBe(160)
    expect(document.documentElement.style.getPropertyValue('--dsh-conversation-rail-clearance-global'))
      .toBe('calc(288px + var(--dsh-conversation-rail-gap))')

    // 3. While hidden below 920px, discrete close toward >= 920px publishes incoming target width on the probe at t=0.
    view.rerender(
      <div data-app-frame="" data-animating="true" data-center-target="1000">
        <button type="button" id={`dsh-session-panel-toggle-${SID}`}>Toggle</button>
        <SessionPanel {...makeProps(false, DOCKED, probeIds)} />
      </div>,
    )
    expect(view.container.querySelector('[data-session-panel]')).toBeNull()
    const probe = view.container.querySelector<HTMLElement>('[data-session-panel-probe]')
    expect(probe?.getAttribute('data-conversation-rail-incoming')).toBe('264')
    expect(document.documentElement.style.getPropertyValue('--dsh-conversation-rail-clearance-global'))
      .toBe('calc(264px + var(--dsh-conversation-rail-gap))')

    // 4. Crossing 920px mounts and staggers in smoothly without clearing the reservation.
    const beforeEnter = animations.length
    view.rerender(
      <div data-app-frame="" data-animating="true" data-center-target="1000">
        <button type="button" id={`dsh-session-panel-toggle-${SID}`}>Toggle</button>
        <SessionPanel {...makeProps(true, DOCKED, probeIds)} />
      </div>,
    )
    expect(animations.length).toBeGreaterThan(beforeEnter)
    expect(animations[beforeEnter]?.options.duration).toBe(160)
    expect(probe?.hasAttribute('data-conversation-rail-incoming')).toBe(false)
  })

  it('never auto-expands a manually collapsed capsule and skips cross-breakpoint animation under reduced motion or drag', async () => {
    const { animations } = installMotionStubs(true)
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => ({
      width: 288, height: 120, top: 0, left: 0, right: 288, bottom: 120, x: 0, y: 0, toJSON: () => ({}),
    }))
    const probeIds = new Set<string>()
    const view = render(
      <div data-app-frame="" data-animating="true" data-center-target="1040">
        <SessionPanel {...makeProps(false, CAPSULE, probeIds)} />
      </div>,
    )
    view.rerender(
      <div data-app-frame="" data-animating="true" data-center-target="1040">
        <SessionPanel {...makeProps(true, CAPSULE, probeIds)} />
      </div>,
    )
    expect(view.container.querySelector('[data-session-panel]')).toBeNull()
    expect(view.container.querySelector('[data-session-panel-capsule]')).not.toBeNull()
    expect(animations).toHaveLength(0)
  })
})
