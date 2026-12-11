// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { EXPANDED_STORAGE_KEY, HIDDEN_STORAGE_KEY, SessionPanelState, presentationOf } from '../src/client/visibility.ts'

const A = 'session-a' as SessionId
const B = 'session-b' as SessionId

/** Each mounted probe owns a report callback and observer lifetime. */
interface Observation {
  readonly report: (width: number) => void
  disconnected: boolean
}

const observations = new Map<Element, Observation>()
let nextProbe = 0

beforeEach(() => {
  localStorage.clear()
  observations.clear()
  vi.stubGlobal('ResizeObserver', class {
    private readonly callback: ResizeObserverCallback
    private readonly targets: Observation[] = []
    constructor(callback: ResizeObserverCallback) { this.callback = callback }
    observe(element: Element): void {
      const observation: Observation = {
        report: (width) => { this.callback([{ target: element, contentRect: { width } } as ResizeObserverEntry], {} as ResizeObserver) },
        disconnected: false,
      }
      this.targets.push(observation)
      observations.set(element, observation)
    }

    unobserve(): void {}
    disconnect(): void { for (const observation of this.targets) observation.disconnected = true }
  })
})

afterEach(() => {
  localStorage.clear()
  vi.unstubAllGlobals()
})

function createState(): SessionPanelState {
  const state = new SessionPanelState()
  onTestFinished(() => { state.dispose() })
  return state
}

/** A mounted panel's CSS probe; reports are delivered directly without waiting for a browser layout. */
function probeOf(state: SessionPanelState, sessionId: SessionId, width = 0) {
  nextProbe += 1
  const id = `probe-${nextProbe}`
  const element = document.createElement('span')
  const ref = state.createProbeRef(sessionId, id)
  ref(element)
  const observation = observations.get(element)
  if (observation === undefined) throw new Error('the probe element is not observed')
  if (width > 0) observation.report(width)
  return { id, element, observation, resize: observation.report, detach: () => { ref(null) } }
}

function newState() {
  const state = createState()
  const a = probeOf(state, A)
  const b = probeOf(state, B)
  state.collapse(A)
  return { state, a, b }
}

describe('presentationOf', () => {
  it.each<readonly [boolean, boolean, boolean, string]>([
    [true, false, false, 'capsule'],
    [true, false, true, 'docked'],
    [false, false, false, 'hidden'],
    [false, false, true, 'hidden'],
    [true, true, false, 'hidden'],
    [false, true, true, 'hidden'],
  ])('fits=%s hidden=%s expanded=%s shows %s', (fits, hidden, expanded, expected) => {
    expect(presentationOf(fits, { hidden, expanded })).toBe(expected)
  })
})

describe('SessionPanelState dock probes', () => {
  it('enters an attached probe without room and gives it room from 1px of width', () => {
    const state = createState()
    expect(state.probes.getSnapshot().size).toBe(0)
    const probe = probeOf(state, A)
    expect(state.probes.getSnapshot().get(probe.id)).toBe(false)
    expect(state.dockable.getSnapshot().get(A)).toBe(false)
    probe.resize(0.5)
    expect(state.probes.getSnapshot().get(probe.id)).toBe(false)
    probe.resize(1)
    expect(state.probes.getSnapshot().get(probe.id)).toBe(true)
    expect(state.dockable.getSnapshot().get(A)).toBe(true)
    probe.resize(0)
    expect(state.probes.getSnapshot().get(probe.id)).toBe(false)
    expect(state.dockable.getSnapshot().get(A)).toBe(false)
  })

  it('gives a Session room while any of its probes has it, and drops it after its last probe detaches', () => {
    const state = createState()
    const main = probeOf(state, A, 1)
    const embedded = probeOf(state, A)
    expect(state.probes.getSnapshot()).toEqual(new Map([[main.id, true], [embedded.id, false]]))
    expect(state.dockable.getSnapshot().get(A)).toBe(true)
    main.detach()
    expect(main.observation.disconnected).toBe(true)
    expect(state.probes.getSnapshot()).toEqual(new Map([[embedded.id, false]]))
    expect(state.dockable.getSnapshot().get(A)).toBe(false)
    embedded.resize(1)
    expect(state.dockable.getSnapshot().get(A)).toBe(true)
    embedded.detach()
    expect(state.dockable.getSnapshot().has(A)).toBe(false)
    expect(state.probes.getSnapshot().size).toBe(0)
    const before = state.dockable.getSnapshot()
    embedded.detach()
    expect(state.dockable.getSnapshot()).toBe(before)
  })

  it('publishes only when a probe flips or a Session changes its room', () => {
    const state = createState()
    const main = probeOf(state, A, 1)
    const probes = state.probes.getSnapshot()
    const dockable = state.dockable.getSnapshot()
    const probeListener = vi.fn()
    const sessionListener = vi.fn()
    const offProbes = state.probes.subscribe(probeListener)
    const offSessions = state.dockable.subscribe(sessionListener)
    onTestFinished(() => { offProbes(); offSessions() })
    main.resize(1)
    expect(state.probes.getSnapshot()).toBe(probes)
    expect(state.dockable.getSnapshot()).toBe(dockable)
    const embedded = probeOf(state, A)
    expect([probeListener.mock.calls.length, sessionListener.mock.calls.length]).toEqual([1, 0])
    main.resize(0)
    expect([probeListener.mock.calls.length, sessionListener.mock.calls.length]).toEqual([2, 1])
    embedded.detach()
    expect([probeListener.mock.calls.length, sessionListener.mock.calls.length]).toEqual([3, 1])
  })

  it('keeps a probe without room where ResizeObserver is missing', () => {
    vi.stubGlobal('ResizeObserver', undefined)
    const state = createState()
    const ref = state.createProbeRef(A, 'unobserved')
    ref(document.createElement('span'))
    expect(state.probes.getSnapshot().get('unobserved')).toBe(false)
    expect(state.dockable.getSnapshot().get(A)).toBe(false)
    ref(null)
    expect(state.dockable.getSnapshot().has(A)).toBe(false)
  })

  it('disconnects every observer and ignores late reports and detachments after disposal', () => {
    const { state, a, b } = newState()
    state.dispose()
    expect([a.observation.disconnected, b.observation.disconnected]).toEqual([true, true])
    expect(state.probes.getSnapshot().size).toBe(0)
    expect(state.dockable.getSnapshot().size).toBe(0)
    const before = state.probes.getSnapshot()
    a.resize(1)
    b.resize(1)
    a.detach()
    expect(state.probes.getSnapshot()).toBe(before)
    expect(state.dockable.getSnapshot().size).toBe(0)
  })
})

describe('SessionPanelState visibility', () => {
  it('starts expanded and keeps the snapshot until a member changes', () => {
    const state = createState()
    const first = state.visibility.getSnapshot()
    expect(first).toEqual({ hidden: false, expanded: true })
    expect(state.visibility.getSnapshot()).toBe(first)
    expect(presentationOf(true, first)).toBe('docked')
    expect(presentationOf(false, first)).toBe('hidden')
  })

  it('persists hide and show without expanding a capsule', () => {
    const { state } = newState()
    state.toggle(A)
    expect(state.visibility.getSnapshot()).toEqual({ hidden: true, expanded: false })
    expect(JSON.parse(localStorage.getItem(HIDDEN_STORAGE_KEY) ?? 'null')).toBe(true)
    expect(createState().visibility.getSnapshot().hidden).toBe(true)
    state.toggle(A)
    expect(state.visibility.getSnapshot()).toEqual({ hidden: false, expanded: false })
    expect(JSON.parse(localStorage.getItem(HIDDEN_STORAGE_KEY) ?? 'null')).toBe(false)
  })

  it('retains every expansion across hide and show', () => {
    const { state, a } = newState()
    state.expand(A, a.id)
    state.toggle(A)
    expect(state.visibility.getSnapshot()).toEqual({ hidden: true, expanded: true })
    expect(presentationOf(false, state.visibility.getSnapshot())).toBe('hidden')
    state.toggle(A)
    expect(presentationOf(true, state.visibility.getSnapshot())).toBe('docked')
  })

  it('expands every Session at once and restores the choice from storage', () => {
    const { state, a, b } = newState()
    state.expand(A, a.id)
    expect(JSON.parse(localStorage.getItem(EXPANDED_STORAGE_KEY) ?? 'null')).toBe(true)
    expect(presentationOf(true, state.visibility.getSnapshot())).toBe('docked')
    // A second Session's wide container docks the same shared expansion.
    b.resize(1)
    expect(presentationOf(true, state.visibility.getSnapshot())).toBe('docked')
    state.collapse(B)
    expect(presentationOf(true, state.visibility.getSnapshot())).toBe('capsule')
    const restored = createState()
    expect(restored.visibility.getSnapshot().expanded).toBe(false)
  })

  it('ignores an expansion the Session already holds', () => {
    const { state, a } = newState()
    state.expand(A, a.id)
    const before = state.visibility.getSnapshot()
    state.expand(A, a.id)
    expect(state.visibility.getSnapshot()).toBe(before)
    expect(JSON.parse(localStorage.getItem(EXPANDED_STORAGE_KEY) ?? 'null')).toBe(true)
  })

  it('collapses every Session at once', () => {
    const { state, a } = newState()
    state.expand(A, a.id)
    state.collapse(A)
    expect(state.visibility.getSnapshot().expanded).toBe(false)
    expect(JSON.parse(localStorage.getItem(EXPANDED_STORAGE_KEY) ?? 'null')).toBe(false)
    expect(presentationOf(true, state.visibility.getSnapshot())).toBe('capsule')
    const before = state.visibility.getSnapshot()
    state.collapse(A)
    expect(state.visibility.getSnapshot()).toBe(before)
    expect(createState().visibility.getSnapshot().expanded).toBe(false)
  })

  it('keeps the expansion while a probe resizes or a panel detaches and returns', () => {
    const { state, a, b } = newState()
    a.resize(1)
    state.expand(A, a.id)
    expect(presentationOf(true, state.visibility.getSnapshot())).toBe('docked')
    a.resize(0)
    expect(state.visibility.getSnapshot().expanded).toBe(true)
    expect(presentationOf(false, state.visibility.getSnapshot())).toBe('hidden')
    a.resize(1)
    expect(presentationOf(true, state.visibility.getSnapshot())).toBe('docked')
    // Switching to another Session detaches this probe; its own attach enters narrow and keeps the expansion.
    a.detach()
    expect(state.visibility.getSnapshot().expanded).toBe(true)
    expect(state.dockable.getSnapshot().has(A)).toBe(false)
    const returning = probeOf(state, A)
    expect(presentationOf(false, state.visibility.getSnapshot())).toBe('hidden')
    returning.detach()
    expect(state.visibility.getSnapshot().expanded).toBe(true)
    b.detach()
    expect(state.visibility.getSnapshot().expanded).toBe(true)
  })

  it('keeps the expansion when the plugin disposes, so a reload of the same page shows it again', () => {
    const { state, a } = newState()
    state.expand(A, a.id)
    state.dispose()
    expect(state.visibility.getSnapshot().expanded).toBe(true)
    expect(state.dockable.getSnapshot().size).toBe(0)
    expect(createState().visibility.getSnapshot().expanded).toBe(true)
  })

  it('ignores actions for a Session that no Conversation body shows', () => {
    const state = createState()
    const before = state.visibility.getSnapshot()
    state.toggle(A)
    state.expand(A, 'missing')
    state.expand(A, '')
    state.collapse(A)
    expect(state.visibility.getSnapshot()).toBe(before)
  })

  it.each(['true', '1'])('honors stored hidden preference %s', (stored) => {
    localStorage.setItem(HIDDEN_STORAGE_KEY, stored)
    expect(createState().visibility.getSnapshot().hidden).toBe(true)
  })

  it.each(['false', '0', '"yes"', '{}', 'null'])('uses the visible default for stored value %s', (stored) => {
    localStorage.setItem(HIDDEN_STORAGE_KEY, stored)
    localStorage.setItem(EXPANDED_STORAGE_KEY, stored)
    const visibility = createState().visibility.getSnapshot()
    expect(visibility).toEqual({ hidden: false, expanded: false })
  })

  it.each([['true', true], ['false', false], ['1', true], ['0', false]])(
    'reads the stored expansion %s as %s',
    (stored, expected) => {
      localStorage.setItem(EXPANDED_STORAGE_KEY, stored)
      expect(createState().visibility.getSnapshot().expanded).toBe(expected)
    },
  )

  it('carries a non-empty legacy expanded Session id into the shared expansion', () => {
    localStorage.setItem(EXPANDED_STORAGE_KEY, JSON.stringify(['', 1, null, A, A, B]))
    expect(createState().visibility.getSnapshot().expanded).toBe(true)
  })

  it('treats an empty legacy expansion array as collapsed', () => {
    localStorage.setItem(EXPANDED_STORAGE_KEY, '[]')
    expect(createState().visibility.getSnapshot().expanded).toBe(false)
  })

  it('notifies subscribers of visibility changes and stops after unsubscribe', () => {
    const { state, a } = newState()
    const listener = vi.fn()
    const off = state.visibility.subscribe(listener)
    onTestFinished(off)
    state.expand(A, a.id)
    state.collapse(A)
    state.toggle(A)
    expect(listener).toHaveBeenCalledTimes(3)
    off()
    state.toggle(A)
    expect(listener).toHaveBeenCalledTimes(3)
  })

  it('ignores expansion from an obsolete probe or a probe owned by another Session', () => {
    const { state, a, b } = newState()
    const before = state.visibility.getSnapshot()
    state.expand(A, b.id)
    a.detach()
    state.expand(A, a.id)
    expect(state.visibility.getSnapshot()).toBe(before)
  })
})
