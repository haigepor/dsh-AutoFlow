/** Deals newly discovered candidates from the source deck without replacing their mounted media. */
type Position = { left: number; top: number; width: number; height: number }
type CardMotion = {
  element: HTMLElement; flight: HTMLElement; front: HTMLElement; back: HTMLElement; sheen: HTMLElement
  x: number; y: number; fromX: number; fromY: number; start: number; born: number; flipStart: number; entry: boolean
}
/** A selected run and its current gallery presentation. */
export type SourcingMotionView = { runId: string | undefined; context: string; active: boolean }
/** Owns the transient transforms and browser listeners of one mounted gallery. */
export type SourcingCardMotion = { update(view: SourcingMotionView): void; dispose(): void }
const smoothstep = (from: number, to: number, value: number) => {
  const q = Math.min(1, Math.max(0, (value - from) / (to - from)))
  return q * q * (3 - 2 * q)
}
const springRemainder = (seconds: number) => {
  const frequency = Math.sqrt(215), damping = 0.90, damped = frequency * Math.sqrt(1 - damping * damping)
  return Math.exp(-damping * frequency * seconds) * (Math.cos(damped * seconds) + damping * frequency / damped * Math.sin(damped * seconds))
}
/**
 * Measures committed source/target positions before paint; CSS cannot infer the previous grid cells.
 * @param grid Mounted candidate grid; absent browser motion APIs leave the gallery static.
 * @returns Gallery motion update and teardown operations.
 */
export function createSourcingCardMotion(grid: HTMLUListElement): SourcingCardMotion {
  const win = grid.ownerDocument.defaultView
  if (!win || typeof win.matchMedia !== 'function' || typeof win.requestAnimationFrame !== 'function') return { update() {}, dispose() {} }
  const reduced = win.matchMedia('(prefers-reduced-motion: reduce)'), document = grid.ownerDocument
  const states = new Map<string, CardMotion>()
  let previous = new Map<string, Position>(), known = new Set<string>(), previousView: SourcingMotionView | undefined
  let frame: number | undefined, deadline: ReturnType<typeof setTimeout> | undefined, disposed = false
  function clean(state: CardMotion) {
    state.element.removeAttribute('data-dealing')
    for (const property of ['transform', 'z-index', 'will-change', 'opacity', 'visibility']) state.element.style.removeProperty(property)
    for (const property of ['transform', 'will-change']) state.flight.style.removeProperty(property)
    state.front.style.removeProperty('visibility'); state.back.style.removeProperty('visibility')
    state.sheen.style.removeProperty('opacity'); state.sheen.style.removeProperty('--vc-deal-sweep')
  }
  function finish() {
    if (frame !== undefined) win!.cancelAnimationFrame(frame)
    if (deadline !== undefined) clearTimeout(deadline)
    frame = undefined; deadline = undefined
    for (const state of states.values()) clean(state)
    states.clear()
  }
  function paint(state: CardMotion, now: number) {
    const seconds = Math.max(0, now - state.start) / 1000, remainder = springRemainder(seconds)
    const q = Math.min(1, Math.max(0, now - state.flipStart) / 680)
    state.x = state.fromX * remainder; state.y = state.fromY * remainder
    state.element.style.transform = `translate3d(${state.x}px,${state.y}px,0)`
    if (state.entry) {
      const hump = Math.sin(Math.PI * q), angle = 176 * (1 - smoothstep(.10, .86, q))
      state.flight.style.transform = `perspective(840px) translateY(${-20 * hump}px) rotateX(${2.4 * hump}deg) rotateZ(${-4 * (1 - q)}deg) rotateY(${angle}deg) scale(${.95 + .05 * q})`
      state.front.style.visibility = angle > 90 ? 'hidden' : 'visible'
      state.back.style.visibility = angle > 90 ? 'visible' : 'hidden'
      state.sheen.style.opacity = String(Math.sin(Math.PI * smoothstep(.50, .90, q)) * .45)
      state.sheen.style.setProperty('--vc-deal-sweep', `${-65 + 130 * smoothstep(.50, .90, q)}%`)
    }
    return now - state.born > 3000 || (seconds > .68 && Math.hypot(state.x, state.y) < .35 && (!state.entry || q === 1))
  }
  function tick(now: number) {
    frame = undefined
    for (const [id, state] of states) {
      if (!state.element.isConnected || state.element.hidden || paint(state, now)) { clean(state); states.delete(id) }
    }
    if (states.size) frame = win!.requestAnimationFrame(tick)
    else if (deadline !== undefined) { clearTimeout(deadline); deadline = undefined }
  }
  function cancelForResize() { finish(); previous.clear() }
  function cancelForVisibility() { if (document.hidden) finish() }
  function cancelForPreference() { if (reduced.matches) finish() }
  win.addEventListener('resize', cancelForResize)
  document.addEventListener('visibilitychange', cancelForVisibility)
  reduced.addEventListener('change', cancelForPreference)
  let width = grid.clientWidth
  const observer = typeof win.ResizeObserver === 'function' ? new win.ResizeObserver(() => {
    if (grid.clientWidth !== width) { width = grid.clientWidth; cancelForResize() }
  }) : undefined
  observer?.observe(grid)
  return {
    update(view) {
      if (disposed) return
      const cards = [...grid.querySelectorAll<HTMLElement>('[data-candidate-id]')]
      const ids = new Set(cards.map(card => card.dataset.candidateId!))
      const sameContext = !!previousView && previousView.runId === view.runId && previousView.context === view.context && previousView.active && view.active
      const newIds = sameContext ? new Set([...ids].filter(id => !known.has(id))) : new Set<string>()
      const canAnimate = sameContext && !reduced.matches && !document.hidden
      if (!canAnimate) finish()
      const next = new Map<string, Position>()
      if (view.active && !reduced.matches && !document.hidden) {
        for (const card of cards) {
          if (card.hidden) continue
          const rect = card.getBoundingClientRect(), state = states.get(card.dataset.candidateId!)
          next.set(card.dataset.candidateId!, { left: rect.left - (state?.x ?? 0), top: rect.top - (state?.y ?? 0), width: rect.width, height: rect.height })
        }
      }
      const deck = canAnimate && newIds.size ? grid.querySelector<HTMLElement>('[data-sourcing-deck]')?.getBoundingClientRect() : undefined
      const now = win!.performance.now()
      let entering = 0
      for (const card of cards) {
        const id = card.dataset.candidateId!, target = next.get(id), old = previous.get(id), state = states.get(id)
        if (!target || !canAnimate) { if (state) { clean(state); states.delete(id) }; continue }
        if (state) {
          if (old && Math.hypot(old.left - target.left, old.top - target.top) > .1) {
            state.fromX = state.x + old.left - target.left; state.fromY = state.y + old.top - target.top; state.start = now
          }
          paint(state, now)
          continue
        }
        const entry = newIds.has(id) && deck !== undefined && entering < 8
        if (!entry && (!newIds.size || !old)) continue
        const fromX = entry ? deck!.left + (deck!.width - target.width) / 2 - target.left : old!.left - target.left
        const fromY = entry ? deck!.top + (deck!.height - target.height) / 2 - target.top : old!.top - target.top
        if (!entry && Math.hypot(fromX, fromY) < .5) continue
        const flight = card.querySelector<HTMLElement>('.vc-sourcing-card-flight')!, front = card.querySelector<HTMLElement>('.vc-sourcing-card-front')!, back = card.querySelector<HTMLElement>('.vc-sourcing-card-back')!, sheen = card.querySelector<HTMLElement>('.vc-sourcing-card-sheen')!
        const start = now + (entry ? entering++ * 68 : 0)
        const motion = { element: card, flight, front, back, sheen, x: fromX, y: fromY, fromX, fromY, start, born: now, flipStart: start, entry }
        states.set(id, motion); card.dataset.dealing = entry ? 'entry' : 'shift'
        card.style.zIndex = String(entry ? 30 - entering : 2); card.style.willChange = 'transform'
        if (entry) flight.style.willChange = 'transform'
        paint(motion, now)
      }
      for (const [id, state] of states) if (!ids.has(id)) { clean(state); states.delete(id) }
      previous = next; known = ids; previousView = view
      if (states.size && frame === undefined) frame = win!.requestAnimationFrame(tick)
      if (states.size && deadline === undefined) deadline = setTimeout(finish, 3000)
    },
    dispose() {
      disposed = true; finish(); observer?.disconnect()
      win!.removeEventListener('resize', cancelForResize)
      document.removeEventListener('visibilitychange', cancelForVisibility)
      reduced.removeEventListener('change', cancelForPreference)
    },
  }
}
