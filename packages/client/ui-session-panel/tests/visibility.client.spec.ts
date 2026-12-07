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
  return { state, a: probeOf(state, A), b: probeOf(state, B) }
}

describe('presentationOf', () => {
  const expanded = (...ids: SessionId[]): ReadonlySet<SessionId> => new Set(ids)
  it.each<readonly [boolean, boolean, ReadonlySet<SessionId>, string]>([
    [true, false, expanded(), 'capsule'],
    [true, false, expanded(A), 'docked'],
    [false, false, expanded(), 'capsule'],
    [false, false, expanded(A), 'overlay'],
    [true, false, expanded(B), 'capsule'],
    [false, false, expanded(B), 'capsule'],
    [true, true, expanded(), 'hidden'],
    [false, true, expanded(A), 'hidden'],
  ])('fits=%s hidden=%s expanded=%s shows %s', (fits, hidden, ids, expected) => {
    expect(presentationOf(fits, { hidden, expanded: ids }, A)).toBe(expected)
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
  it('shows a capsule by default and keeps the snapshot until a member changes', () => {
    const { state } = newState()
    const first = state.visibility.getSnapshot()
    expect(first).toEqual({ hidden: false, expanded: new Set() })
    expect(state.visibility.getSnapshot()).toBe(first)
    expect(presentationOf(false, first, A)).toBe('capsule')
  })

  it('persists hide and show without expanding a capsule', () => {
    const { state } = newState()
    state.toggle(A)
    expect(state.visibility.getSnapshot()).toEqual({ hidden: true, expanded: new Set() })
    expect(JSON.parse(localStorage.getItem(HIDDEN_STORAGE_KEY) ?? 'null')).toBe(true)
    expect(createState().visibility.getSnapshot().hidden).toBe(true)
    state.toggle(A)
    expect(state.visibility.getSnapshot()).toEqual({ hidden: false, expanded: new Set() })
    expect(JSON.parse(localStorage.getItem(HIDDEN_STORAGE_KEY) ?? 'null')).toBe(false)
  })

  it('retains every expansion across hide and show', () => {
    const { state, a } = newState()
    state.expand(A, a.id)
    state.toggle(A)
    expect(state.visibility.getSnapshot()).toEqual({ hidden: true, expanded: new Set([A]) })
    expect(presentationOf(false, state.visibility.getSnapshot(), A)).toBe('hidden')
    state.toggle(A)
    expect(presentationOf(false, state.visibility.getSnapshot(), A)).toBe('overlay')
  })

  it('expands each Session separately and restores the choices from storage', () => {
    const { state, a, b } = newState()
    state.expand(A, a.id)
    expect(JSON.parse(localStorage.getItem(EXPANDED_STORAGE_KEY) ?? 'null')).toEqual([A])
    expect(presentationOf(false, state.visibility.getSnapshot(), A)).toBe('overlay')
    // A second Session's wide container still shows its capsule: the expansion is A's alone.
    b.resize(1)
    expect(presentationOf(true, state.visibility.getSnapshot(), B)).toBe('capsule')
    state.expand(B, b.id)
    expect(JSON.parse(localStorage.getItem(EXPANDED_STORAGE_KEY) ?? 'null')).toEqual([A, B])
    expect(presentationOf(true, state.visibility.getSnapshot(), B)).toBe('docked')
    const restored = createState()
    expect(restored.visibility.getSnapshot().expanded).toEqual(new Set([A, B]))
  })

  it('ignores an expansion the Session already holds', () => {
    const { state, a } = newState()
    state.expand(A, a.id)
    const before = state.visibility.getSnapshot()
    state.expand(A, a.id)
    expect(state.visibility.getSnapshot()).toBe(before)
    expect(JSON.parse(localStorage.getItem(EXPANDED_STORAGE_KEY) ?? 'null')).toEqual([A])
  })

  it('collapses only the Session asked, leaving the other expanded and persisted', () => {
    const { state, a, b } = newState()
    state.expand(A, a.id)
    state.expand(B, b.id)
    state.collapse(A)
    expect(state.visibility.getSnapshot().expanded).toEqual(new Set([B]))
    expect(JSON.parse(localStorage.getItem(EXPANDED_STORAGE_KEY) ?? 'null')).toEqual([B])
    expect(presentationOf(false, state.visibility.getSnapshot(), A)).toBe('capsule')
    const before = state.visibility.getSnapshot()
    state.collapse(A)
    expect(state.visibility.getSnapshot()).toBe(before)
    expect(createState().visibility.getSnapshot().expanded).toEqual(new Set([B]))
  })

  it('keeps each expansion while its probe resizes or its panel detaches and returns', () => {
    const { state, a, b } = newState()
    a.resize(1)
    state.expand(A, a.id)
    expect(presentationOf(true, state.visibility.getSnapshot(), A)).toBe('docked')
    a.resize(0)
    expect(state.visibility.getSnapshot().expanded).toEqual(new Set([A]))
    expect(presentationOf(false, state.visibility.getSnapshot(), A)).toBe('overlay')
    a.resize(1)
    expect(presentationOf(true, state.visibility.getSnapshot(), A)).toBe('docked')
    // Switching to another Session detaches this probe; its own attach enters narrow and keeps the expansion.
    a.detach()
    expect(state.visibility.getSnapshot().expanded).toEqual(new Set([A]))
    expect(state.dockable.getSnapshot().has(A)).toBe(false)
    const returning = probeOf(state, A)
    expect(presentationOf(false, state.visibility.getSnapshot(), A)).toBe('overlay')
    returning.detach()
    expect(state.visibility.getSnapshot().expanded).toEqual(new Set([A]))
    b.detach()
    expect(state.visibility.getSnapshot().expanded).toEqual(new Set([A]))
  })

  it('keeps the expansion when the plugin disposes, so a reload of the same page shows it again', () => {
    const { state, a } = newState()
    state.expand(A, a.id)
    state.dispose()
    expect(state.visibility.getSnapshot().expanded).toEqual(new Set([A]))
    expect(state.dockable.getSnapshot().size).toBe(0)
    expect(createState().visibility.getSnapshot().expanded).toEqual(new Set([A]))
  })

  it('dismisses one narrow overlay without collapsing a docked overview or another Session', () => {
    const state = createState()
    const wide = probeOf(state, A, 1)
    const narrow = probeOf(state, B)
    state.expand(A, wide.id)
    expect(presentationOf(true, state.visibility.getSnapshot(), A)).toBe('docked')
    // Session A's own overview docks, so dismissing its overlay would contradict what the reader sees.
    state.closeOverlay(A)
    expect(state.visibility.getSnapshot().expanded).toEqual(new Set([A]))
    state.expand(B, narrow.id)
    // Session B covers its transcript, so its overlay closes; A's docked overview stays expanded.
    state.closeOverlay(B)
    expect(state.visibility.getSnapshot().expanded).toEqual(new Set([A]))
    expect(JSON.parse(localStorage.getItem(EXPANDED_STORAGE_KEY) ?? 'null')).toEqual([A])
    const before = state.visibility.getSnapshot()
    state.closeOverlay(B)
    expect(state.visibility.getSnapshot()).toBe(before)
  })

  it('dismisses an overlay opened from a narrow occurrence even when another occurrence of the Session docks', () => {
    const state = createState()
    probeOf(state, A, 1)
    const narrow = probeOf(state, A)
    state.expand(A, narrow.id)
    expect(state.dockable.getSnapshot().get(A)).toBe(true)
    expect(presentationOf(false, state.visibility.getSnapshot(), A)).toBe('overlay')
    state.closeOverlay(A)
    expect(state.visibility.getSnapshot().expanded).toEqual(new Set())
  })

  it('ignores actions for a Session that no Conversation body shows', () => {
    const state = createState()
    const before = state.visibility.getSnapshot()
    state.toggle(A)
    state.expand(A, 'missing')
    state.expand(A, '')
    state.collapse(A)
    state.closeOverlay(A)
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
    expect(visibility).toEqual({ hidden: false, expanded: new Set() })
  })

  it.each(['true', 'false', '1'])('ignores the boolean expansion an earlier version stored: %s', (stored) => {
    localStorage.setItem(EXPANDED_STORAGE_KEY, stored)
    expect(createState().visibility.getSnapshot().expanded.size).toBe(0)
  })

  it('reads only non-empty string Session ids from the stored expansion', () => {
    localStorage.setItem(EXPANDED_STORAGE_KEY, JSON.stringify(['', 1, null, A, A, B]))
    expect(createState().visibility.getSnapshot().expanded).toEqual(new Set([A, B]))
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
