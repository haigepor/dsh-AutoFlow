/** Keep the dock reserved until its last visible surface finishes sliding out, and coordinate cross-breakpoint frame transitions. */
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import type { SessionPanelSectionEntry } from './slots.ts'

const DURATION = 300
const MAX_DELAY = 420 - DURATION
/** Container width at which the overview docks (`SessionPanel.module.css`). */
const DOCK_MIN_WIDTH = 920
/** Clamped docked overview width range matching `clamp(264px, 24cqi, 304px)`. */
const RAIL_MIN_WIDTH = 264
const RAIL_MAX_WIDTH = 304
const RAIL_WIDTH_RATIO = 0.24
const CROSS_DURATION = 160
const CROSS_STEP = 30
const CROSS_OUTSIDE = { transform: 'translateX(8px)', opacity: 0 }
const CROSS_INSIDE = { transform: 'translateX(0)', opacity: 1 }

/** Discrete track-transition snapshot published by an enclosing AppFrame, if any. */
interface FrameTransition {
  readonly animating: boolean
  readonly centerTarget: number | null
}

const IDLE_FRAME: FrameTransition = { animating: false, centerTarget: null }

/** Read whether the enclosing AppFrame is running a discrete track transition and its target center width. */
function readFrameTransition(frame: Element | null): FrameTransition {
  if (frame === null) return IDLE_FRAME
  const animating = frame.hasAttribute('data-animating')
    && !frame.hasAttribute('data-dragging')
    && !frame.hasAttribute('data-rightbar-instant')
  if (!animating) return IDLE_FRAME
  const raw = frame.getAttribute('data-center-target')
  const parsed = raw === null ? Number.NaN : Number(raw)
  return { animating: true, centerTarget: Number.isFinite(parsed) ? parsed : null }
}

/** The slot CSS owns emptiness. Measure the resulting boxes, including shared row outlets. */
function observeSurfaces(panel: HTMLElement): () => void {
  const sections = [...panel.querySelectorAll<HTMLElement>('[data-session-panel-section]')]
  const groups = [...panel.querySelectorAll<HTMLElement>('[data-panel-group]')]
  const tasks = panel.querySelector<HTMLElement>('[data-panel-tasks]')
  const update = (): void => {
    const visible = sections.filter(section => section.offsetHeight > 0)
    const movable = visible.filter(section => section.querySelector('[data-session-panel-grip]'))
    const compact = !tasks?.offsetHeight && visible.length === 1 && movable.length === 0
    panel.toggleAttribute('data-reorderable', movable.length > 1)
    panel.toggleAttribute('data-compact', compact)
    for (const group of groups) {
      const populated = group.dataset['panelGroup'] === 'session' || visible.some(section => group.contains(section))
      group.toggleAttribute('data-panel-surface', populated)
      let seen = false
      for (const section of sections) {
        if (!group.contains(section)) continue
        const shown = section.offsetHeight > 0
        section.toggleAttribute('data-section-continued', shown && seen)
        if (shown) seen = true
      }
    }
  }
  update()
  const observer = new ResizeObserver(update)
  for (const section of sections) observer.observe(section)
  if (tasks) observer.observe(tasks)
  return () => { observer.disconnect() }
}

/** Motion state returned by {@link useSessionPanelMotion}. */
export interface SessionPanelMotionState {
  /** Whether to render the dock, including during its user-initiated exit. */
  readonly mounted: boolean
  /** Whether the dock dismissed early because a discrete frame transition will cross below 920px. */
  readonly narrowingOut: boolean
  /** Predicted docked rail width (px) when a discrete frame transition is widening past 920px and the overview will dock. */
  readonly incomingWidth: number | null
}

/** Visible card surface of `panel` when laid out, or empty when hidden from view. */
function visibleSurfaces(node: HTMLElement): HTMLElement[] {
  const box = node.getBoundingClientRect()
  return box.width > 0 && box.height > 0 ? [node] : []
}

/**
 * Retain the mounted sections during a user-initiated exit, dismiss the overview cleanly when a
 * discrete frame sidebar open will cross below 920px, and pre-reserve + stagger-enter when closing
 * the sidebar restores docking space. Dragging, continuous window resizing, initial mount, session
 * switch, and reduced motion remain immediate.
 * @param panel - mounted overview.
 * @param anchor - always-mounted probe element used to locate the enclosing AppFrame.
 * @param fits - whether the current container accepts a dock.
 * @param open - requested dock visibility at the current container width.
 * @param expanded - whether the user's overview preference is expanded (not hidden or collapsed to capsule).
 * @param sections - ordered registrations whose boxes determine grouping.
 * @returns mount flag, early-dismiss flag, and incoming width prediction.
 */
export function useSessionPanelMotion(
  panel: RefObject<HTMLElement | null>,
  anchor: RefObject<HTMLElement | null>,
  fits: boolean,
  open: boolean,
  expanded: boolean,
  sections: readonly SessionPanelSectionEntry[],
): SessionPanelMotionState {
  const [retained, setRetained] = useState(open)
  const [frameState, setFrameState] = useState<FrameTransition>(IDLE_FRAME)
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
  const narrowingOut = fits && open && frameState.animating
    && frameState.centerTarget !== null && frameState.centerTarget < DOCK_MIN_WIDTH
  const incomingWidth = !fits && expanded && frameState.animating
    && frameState.centerTarget !== null && frameState.centerTarget >= DOCK_MIN_WIDTH
    ? Math.round(Math.min(RAIL_MAX_WIDTH, Math.max(RAIL_MIN_WIDTH, frameState.centerTarget * RAIL_WIDTH_RATIO)))
    : null
  // Dismiss immediately when an incoming right sidebar will cross below 920px so the panel never fights for width.
  const mounted = fits && !narrowingOut && (open || retained)
  const previous = useRef({ fits, open, narrowingOut })
  const running = useRef<Animation[]>([])

  useEffect(() => {
    const frame = anchor.current?.closest('[data-app-frame]') ?? null
    if (frame === null) {
      setFrameState(IDLE_FRAME)
      return
    }
    const sync = (): void => {
      const next = readFrameTransition(frame)
      setFrameState(current => current.animating === next.animating && current.centerTarget === next.centerTarget ? current : next)
    }
    sync()
    const observer = new MutationObserver(sync)
    observer.observe(frame, {
      attributes: true,
      attributeFilter: ['data-animating', 'data-dragging', 'data-center-target', 'data-rightbar-instant'],
    })
    return () => { observer.disconnect() }
  }, [anchor])

  useLayoutEffect(() => {
    if (mounted && panel.current) return observeSurfaces(panel.current)
  }, [mounted, panel, sections])

  useLayoutEffect(() => () => {
    for (const animation of running.current) animation.cancel()
    running.current = []
  }, [])

  useLayoutEffect(() => {
    const before = previous.current
    previous.current = { fits, open, narrowingOut }
    const node = panel.current
    const interrupted = running.current
    const cancel = (): void => {
      running.current = []
      for (const animation of interrupted) animation.cancel()
    }
    if (!node || !fits || narrowingOut || reduced) {
      cancel()
      setRetained(open)
      return
    }
    const userToggle = before.fits && !before.narrowingOut && before.open !== open
    const crossEnter = open && frameState.animating && (!before.fits || before.narrowingOut)

    if (!userToggle && !crossEnter) {
      setRetained(open)
      return
    }

    const surfaces = visibleSurfaces(node)
    if (!surfaces.length) {
      cancel()
      setRetained(open)
      return
    }

    if (userToggle) {
      if (!open) surfaces.reverse()
      const step = Math.min(35, MAX_DELAY / Math.max(1, surfaces.length - 1))
      const outside = { transform: 'translateX(100%) scale(0.985)', opacity: 0 }
      const inside = { transform: 'translateX(0) scale(1)', opacity: 1 }
      const starts = surfaces.map((surface) => {
        if (!interrupted.length) return { surface, from: open ? outside : inside }
        const { transform, opacity } = getComputedStyle(surface)
        return { surface, from: { transform, opacity } }
      })
      cancel()
      if (open) setRetained(true)
      const animations = starts.map(({ surface, from }, index) => surface.animate([from, open ? inside : outside], {
        duration: DURATION, delay: index * step, fill: 'both',
        easing: open ? 'cubic-bezier(0.22, 1, 0.36, 1)' : 'cubic-bezier(0.32, 0, 0.24, 1)',
      }))
      running.current = animations
      void Promise.allSettled(animations.map(animation => animation.finished)).then(() => {
        if (running.current !== animations) return
        running.current = []
        if (open) {
          for (const animation of animations) animation.cancel()
        } else {
          setRetained(false)
        }
      })
      return
    }

    // Staggered entrance once space returns (or after rapid reverse toggle restores docking).
    cancel()
    setRetained(true)
    const animations = surfaces.map((surface, index) => surface.animate([CROSS_OUTSIDE, CROSS_INSIDE], {
      duration: CROSS_DURATION,
      delay: index * CROSS_STEP,
      fill: 'both',
      easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
    }))
    running.current = animations
    void Promise.allSettled(animations.map(animation => animation.finished)).then(() => {
      if (running.current !== animations) return
      running.current = []
      for (const animation of animations) animation.cancel()
    })
  }, [fits, open, narrowingOut, frameState.animating, reduced, panel])

  return { mounted, narrowingOut, incomingWidth }
}
