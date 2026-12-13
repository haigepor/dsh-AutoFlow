/** Keep the dock reserved until its last visible surface finishes sliding out. */
import { useLayoutEffect, useRef, useState, type RefObject } from 'react'
import type { SessionPanelSectionEntry } from './slots.ts'

const DURATION = 300
const MAX_DELAY = 420 - DURATION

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
      group.toggleAttribute('data-panel-surface', group.dataset['panelGroup'] === 'session'
        || (!compact && visible.some(section => group.contains(section))))
    }
  }
  update()
  const observer = new ResizeObserver(update)
  for (const section of sections) observer.observe(section)
  if (tasks) observer.observe(tasks)
  return () => { observer.disconnect() }
}

/**
 * Retain the mounted sections during a user-initiated exit. A width probe
 * change or a new Session adopts the current preference without replaying it.
 * @param panel - mounted overview.
 * @param fits - whether the current container accepts a dock.
 * @param open - requested dock visibility.
 * @param sections - ordered registrations whose boxes determine grouping.
 * @returns whether to render the dock, including during its exit.
 */
export function useSessionPanelMotion(
  panel: RefObject<HTMLElement | null>, fits: boolean, open: boolean, sections: readonly SessionPanelSectionEntry[],
): boolean {
  const [retained, setRetained] = useState(open)
  const mounted = fits && (open || retained)
  const previous = useRef({ fits, open })
  const running = useRef<Animation[]>([])

  useLayoutEffect(() => {
    if (mounted && panel.current) return observeSurfaces(panel.current)
  }, [mounted, panel, sections])

  useLayoutEffect(() => () => {
    for (const animation of running.current) animation.cancel()
    running.current = []
  }, [])

  useLayoutEffect(() => {
    const before = previous.current
    previous.current = { fits, open }
    const node = panel.current
    const interrupted = running.current
    const cancel = (): void => {
      running.current = []
      for (const animation of interrupted) animation.cancel()
    }
    if (!node || !before.fits || !fits || before.open === open || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      cancel()
      setRetained(open)
      return
    }
    const viewport = node.getBoundingClientRect()
    const groups = node.hasAttribute('data-compact') ? [node] : [...node.querySelectorAll<HTMLElement>('[data-panel-surface]')]
    const surfaces = groups.filter((surface) => {
      const box = surface.getBoundingClientRect()
      return box.bottom > viewport.top && box.top < viewport.bottom
    })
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
    if (!surfaces.length) {
      setRetained(open)
      return
    }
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
  }, [fits, open, panel])
  return mounted
}
