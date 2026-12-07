/** Shared overview visibility, each Session's expansion state, and CSS docking probes. */
import { createSnapshotStore, type ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import { SessionId } from '@deepseek-ai/dsh-session/types'
import type { SessionPanelDockable, SessionPanelPresentation, SessionPanelProbes, SessionPanelVisibility } from './slots.ts'

/** localStorage key of the shared hidden preference, including the former task rail's numeric value. */
export const HIDDEN_STORAGE_KEY = 'dsh:conversation-task-rail-hidden'

/** localStorage key of the expanded Session ids, stored as a JSON array. */
export const EXPANDED_STORAGE_KEY = 'dsh.sessionPanel.expanded'

const NO_SESSIONS: SessionPanelDockable = new Map()
const NO_PROBES: SessionPanelProbes = new Map()
const EMPTY_EXPANDED: ReadonlySet<SessionId> = new Set()
const UNSET = Symbol('unset')

/**
 * Read the expanded Session ids from a stored value. Anything but an array of
 * non-empty strings counts as no expansion, which ignores the boolean a former
 * version persisted and any damaged entry.
 * @param stored - value read from the store.
 * @returns the expanded Session ids.
 */
function parseExpanded(stored: unknown): ReadonlySet<SessionId> {
  if (!Array.isArray(stored)) return EMPTY_EXPANDED
  const ids = new Set<SessionId>()
  for (const entry of stored) {
    if (typeof entry === 'string' && entry !== '') ids.add(SessionId(entry))
  }
  return ids
}

/**
 * Decide how the overview shows for one mounted panel.
 * @param fits - whether the Conversation container can hold the docked overview.
 * @param visibility - shared visibility and every Session's expansion state.
 * @param sessionId - Session whose mounted panel asks.
 * @returns the expanded presentation, the summary capsule, or hidden.
 */
export function presentationOf(
  fits: boolean, visibility: SessionPanelVisibility, sessionId: SessionId,
): SessionPanelPresentation | 'capsule' | 'hidden' {
  if (visibility.hidden) return 'hidden'
  if (!visibility.expanded.has(sessionId)) return 'capsule'
  return fits ? 'docked' : 'overlay'
}

/**
 * Owns the shared hidden preference, each Session's expansion state, and
 * transient dock observations. Each mounted overview reports a CSS probe: 1px
 * means its container can dock the overview, and 0 means the expanded overview
 * covers the transcript. Resizing, switching Sessions, and detaching a probe
 * change where an expanded overview shows, never whether it is expanded.
 */
export class SessionPanelState {
  private readonly hidden = createSnapshotStore<unknown>(false, { persist: { name: HIDDEN_STORAGE_KEY } })
  private readonly expanded = createSnapshotStore<unknown>([], { persist: { name: EXPANDED_STORAGE_KEY } })
  private readonly room = createSnapshotStore<SessionPanelDockable>(NO_SESSIONS)
  private readonly fits = createSnapshotStore<SessionPanelProbes>(NO_PROBES)
  private readonly owners = new Map<string, SessionId>()
  private readonly detachers = new Set<() => void>()
  private rawExpanded: unknown = UNSET
  private parsedExpanded: ReadonlySet<SessionId> = EMPTY_EXPANDED
  private current: SessionPanelVisibility = { hidden: this.isHidden(), expanded: this.expandedSet() }

  /** Combined visibility; the snapshot keeps its identity until a member changes. */
  readonly visibility: ObservableSnapshot<SessionPanelVisibility> = {
    getSnapshot: () => {
      const hidden = this.isHidden()
      const expanded = this.expandedSet()
      if (hidden !== this.current.hidden || expanded !== this.current.expanded) {
        this.current = { hidden, expanded }
      }
      return this.current
    },
    subscribe: (listener) => {
      const offHidden = this.hidden.subscribe(listener)
      const offExpanded = this.expanded.subscribe(listener)
      return () => { offHidden(); offExpanded() }
    },
  }

  /** Whether any mounted overview for each Session has room to dock; absent Sessions have no mounted overview. */
  readonly dockable: ObservableSnapshot<SessionPanelDockable> = this.room

  /** CSS docking decision per mounted probe; identity changes only on attachment, detachment, or a decision change. */
  readonly probes: ObservableSnapshot<SessionPanelProbes> = this.fits

  /**
   * Create one mounted overview's probe ref. Detachment disconnects its observer;
   * late observer reports cannot restore it. Without ResizeObserver it remains narrow.
   * @param sessionId - Session the overview shows.
   * @param probe - identity of the overview within the page.
   * @returns the ref callback for the probe element.
   */
  createProbeRef(sessionId: SessionId, probe: string): (element: HTMLElement | null) => void {
    let detach: (() => void) | undefined
    return (element) => {
      detach?.()
      detach = element === null ? undefined : this.attach(sessionId, probe, element)
    }
  }

  /**
   * Show or hide all overviews without changing any expansion. No effect for an unmounted Session.
   * @param sessionId - Session whose header holds the toggle.
   */
  toggle(sessionId: SessionId): void {
    if (!this.room.getSnapshot().has(sessionId)) return
    this.hidden.set(!this.isHidden())
  }

  /**
   * Expand one Session's overview from its capsule. No effect for an unknown or
   * foreign probe, or for a Session that is already expanded.
   * @param sessionId - Session whose capsule was activated.
   * @param probe - mounted overview that owns the capsule; an unknown or foreign probe changes nothing.
   */
  expand(sessionId: SessionId, probe: string): void {
    if (this.fits.getSnapshot().get(probe) === undefined || this.owners.get(probe) !== sessionId) return
    const current = this.expandedSet()
    if (current.has(sessionId)) return
    this.expanded.set([...current, sessionId])
  }

  /**
   * Return one Session's overview to its capsule, leaving every other Session
   * expanded. No effect for an unmounted Session or an overview that is already
   * collapsed.
   * @param sessionId - Session whose overview collapses.
   */
  collapse(sessionId: SessionId): void {
    if (!this.room.getSnapshot().has(sessionId)) return
    const current = this.expandedSet()
    if (!current.has(sessionId)) return
    this.expanded.set([...current].filter(id => id !== sessionId))
  }

  /**
   * Collapse only a narrow Session's overlay, leaving a docked overview expanded
   * and every other Session as it was.
   * @param sessionId - Session whose overlay closes; another Session's overlay stays.
   */
  closeOverlay(sessionId: SessionId): void {
    if (!this.hasNarrowProbe(sessionId)) return
    this.collapse(sessionId)
  }

  /** Disconnect every probe observer and withdraw all docking reports. */
  dispose(): void {
    for (const detach of [...this.detachers]) detach()
  }

  private isHidden(): boolean {
    const stored = this.hidden.getSnapshot()
    return stored === true || stored === 1
  }

  /** The expanded Session ids, reparsed only when the stored value changes so readers keep one reference. */
  private expandedSet(): ReadonlySet<SessionId> {
    const stored = this.expanded.getSnapshot()
    if (stored !== this.rawExpanded) {
      this.rawExpanded = stored
      this.parsedExpanded = parseExpanded(stored)
    }
    return this.parsedExpanded
  }

  /** Whether any mounted overview of the Session is too narrow to dock, so it covers the transcript. */
  private hasNarrowProbe(sessionId: SessionId): boolean {
    const fits = this.fits.getSnapshot()
    for (const [probe, owner] of this.owners) {
      if (owner === sessionId && fits.get(probe) === false) return true
    }
    return false
  }

  private attach(sessionId: SessionId, probe: string, element: HTMLElement): () => void {
    this.report(sessionId, probe, false)
    let attached = true
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver((entries) => {
      if (!attached) return
      for (const entry of entries) this.report(sessionId, probe, entry.contentRect.width >= 1)
    })
    observer?.observe(element)
    const detach = (): void => {
      if (!attached) return
      attached = false
      this.detachers.delete(detach)
      observer?.disconnect()
      this.report(sessionId, probe, null)
    }
    this.detachers.add(detach)
    return detach
  }

  /** Publish a probe's docking decision or withdrawal, then its Session's aggregate room. */
  private report(sessionId: SessionId, probe: string, dockable: boolean | null): void {
    const fits = this.fits.getSnapshot()
    if (fits.get(probe) !== (dockable ?? undefined)) {
      const next = new Map(fits)
      if (dockable === null) {
        next.delete(probe)
        this.owners.delete(probe)
      } else {
        next.set(probe, dockable)
        this.owners.set(probe, sessionId)
      }
      this.fits.set(next)
    }
    let any: boolean | undefined
    for (const [id, owner] of this.owners) {
      if (owner === sessionId) any = any === true || this.fits.getSnapshot().get(id) === true
    }
    const room = this.room.getSnapshot()
    if (room.get(sessionId) === any) return
    const next = new Map(room)
    if (any === undefined) next.delete(sessionId)
    else next.set(sessionId, any)
    this.room.set(next)
  }
}
