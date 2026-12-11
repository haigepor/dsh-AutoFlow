/** Shared overview visibility, expansion state, and CSS docking probes. */
import { createSnapshotStore, type ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import { SessionId } from '@deepseek-ai/dsh-session/types'
import type { SessionPanelDockable, SessionPanelPresentation, SessionPanelProbes, SessionPanelVisibility } from './slots.ts'

/** localStorage key of the shared hidden preference, including the former task rail's numeric value. */
export const HIDDEN_STORAGE_KEY = 'dsh:conversation-task-rail-hidden'

/** localStorage key of the shared expansion preference. */
export const EXPANDED_STORAGE_KEY = 'dsh.sessionPanel.expanded'

const NO_SESSIONS: SessionPanelDockable = new Map()
const NO_PROBES: SessionPanelProbes = new Map()
const UNSET = Symbol('unset')

/**
 * Read the shared expansion preference. A stored array is the per-Session form
 * an earlier version wrote; any non-empty id in it carries over as expanded.
 * Booleans are the current form, and anything else counts as collapsed.
 * @param stored - value read from the store.
 * @returns whether the overview is expanded.
 */
function parseExpanded(stored: unknown): boolean {
  if (Array.isArray(stored)) return stored.some(entry => typeof entry === 'string' && entry !== '')
  return stored === true || stored === 1
}

/**
 * Decide how the overview shows for one mounted panel.
 * @param fits - whether the Conversation container can hold the docked overview.
 * @param visibility - shared visibility and expansion state.
 * @returns the expanded presentation, the summary capsule, or hidden.
 */
export function presentationOf(
  fits: boolean, visibility: SessionPanelVisibility,
): SessionPanelPresentation | 'capsule' | 'hidden' {
  if (visibility.hidden || !fits) return 'hidden'
  return visibility.expanded ? 'docked' : 'capsule'
}

/**
 * Owns the shared hidden and expansion preferences and transient dock
 * observations. Each mounted overview reports a CSS probe: 1px means its
 * container can dock the overview, and 0 means the overview is hidden at that
 * width. Resizing, switching Sessions, and detaching a probe change where an
 * expanded overview shows, never whether it is expanded.
 */
export class SessionPanelState {
  private readonly hidden = createSnapshotStore<unknown>(false, { persist: { name: HIDDEN_STORAGE_KEY } })
  private readonly expanded = createSnapshotStore<unknown>(true, { persist: { name: EXPANDED_STORAGE_KEY } })
  private readonly room = createSnapshotStore<SessionPanelDockable>(NO_SESSIONS)
  private readonly fits = createSnapshotStore<SessionPanelProbes>(NO_PROBES)
  private readonly owners = new Map<string, SessionId>()
  private readonly detachers = new Set<() => void>()
  private rawExpanded: unknown = UNSET
  private parsedExpanded = false
  private current: SessionPanelVisibility = { hidden: this.isHidden(), expanded: this.isExpanded() }

  /** Combined visibility; the snapshot keeps its identity until a member changes. */
  readonly visibility: ObservableSnapshot<SessionPanelVisibility> = {
    getSnapshot: () => {
      const hidden = this.isHidden()
      const expanded = this.isExpanded()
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
   * Create one mounted overview's probe ref. The first report measures the
   * attached element synchronously, so a wide panel docks before its first
   * paint; later deliveries follow its size. Detachment disconnects its
   * observer; late observer reports cannot restore it.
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
   * Expand every overview from its capsule. No effect for an unknown or
   * foreign probe, or while the overview is already expanded.
   * @param sessionId - Session whose capsule was activated.
   * @param probe - mounted overview that owns the capsule; an unknown or foreign probe changes nothing.
   */
  expand(sessionId: SessionId, probe: string): void {
    if (this.fits.getSnapshot().get(probe) === undefined || this.owners.get(probe) !== sessionId) return
    if (this.isExpanded()) return
    this.expanded.set(true)
  }

  /**
   * Return every overview to its capsule. No effect for an unmounted Session
   * or an overview that is already collapsed.
   * @param sessionId - Session whose overview collapses.
   */
  collapse(sessionId: SessionId): void {
    if (!this.room.getSnapshot().has(sessionId)) return
    if (!this.isExpanded()) return
    this.expanded.set(false)
  }

  /** Disconnect every probe observer and withdraw all docking reports. */
  dispose(): void {
    for (const detach of [...this.detachers]) detach()
  }

  private isHidden(): boolean {
    const stored = this.hidden.getSnapshot()
    return stored === true || stored === 1
  }

  /** The shared expansion, reparsed only when the stored value changes. */
  private isExpanded(): boolean {
    const stored = this.expanded.getSnapshot()
    if (stored !== this.rawExpanded) {
      this.rawExpanded = stored
      this.parsedExpanded = parseExpanded(stored)
    }
    return this.parsedExpanded
  }

  private attach(sessionId: SessionId, probe: string, element: HTMLElement): () => void {
    const width = typeof element.getBoundingClientRect === 'function'
      ? element.getBoundingClientRect().width
      : 0
    this.report(sessionId, probe, width >= 1)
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
