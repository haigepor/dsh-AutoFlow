/** Deals newly discovered AFP candidates from the source deck with spring physics and 3D card flip. */
type Position = { left: number; top: number; width: number; height: number }
type CardMotion = {
  element: HTMLElement
  flight: HTMLElement
  front: HTMLElement
  back: HTMLElement
  sheen: HTMLElement
  x: number
  y: number
  fromX: number
  fromY: number
  start: number
  born: number
  flipStart: number
  entry: boolean
}

/** Active gallery context for card-dealing transitions. */
export type AfpMotionView = { runId: string | undefined; context: string; active: boolean }

/** Owns transient dealing transforms and browser listeners for one mounted gallery grid. */
export type AfpCardMotion = { update(view: AfpMotionView): void; dispose(): void }

const smoothstep = (from: number, to: number, value: number) => {
  const q = Math.min(1, Math.max(0, (value - from) / (to - from)))
  return q * q * (3 - 2 * q)
}

const springRemainder = (seconds: number) => {
  const frequency = Math.sqrt(215)
  const damping = 0.90
  const damped = frequency * Math.sqrt(1 - damping * damping)
  return Math.exp(-damping * frequency * seconds) * (
    Math.cos(damped * seconds) + (damping * frequency / damped) * Math.sin(damped * seconds)
  )
}

/**
 * Measures committed source/target positions before paint and deals entering cards from `[data-afp-deck]`.
 * @param grid Mounted candidate list element; absent browser motion APIs leave the gallery static.
 * @returns Gallery motion update and teardown operations.
 */
export function createAfpCardMotion(grid: HTMLUListElement): AfpCardMotion {
  const win = grid.ownerDocument.defaultView
  if (!win || typeof win.matchMedia !== 'function' || typeof win.requestAnimationFrame !== 'function') {
    return { update() {}, dispose() {} }
  }
  const reduced = win.matchMedia('(prefers-reduced-motion: reduce)')
  const document = grid.ownerDocument
  const states = new Map<string, CardMotion>()
  let previous = new Map<string, Position>()
  let known = new Set<string>()
  let previousView: AfpMotionView | undefined
  let frame: number | undefined
  let deadline: ReturnType<typeof setTimeout> | undefined
  let disposed = false

  function clean(state: CardMotion) {
    state.element.removeAttribute('data-dealing')
    for (const property of ['transform', 'z-index', 'will-change', 'opacity', 'visibility']) {
      state.element.style.removeProperty(property)
    }
    for (const property of ['transform', 'will-change']) {
      state.flight.style.removeProperty(property)
    }
    state.front.style.removeProperty('visibility')
    state.back.style.removeProperty('visibility')
    state.sheen.style.removeProperty('opacity')
    state.sheen.style.removeProperty('--afp-deal-sweep')
  }

  function finish() {
    if (frame !== undefined) win!.cancelAnimationFrame(frame)
    if (deadline !== undefined) clearTimeout(deadline)
    frame = undefined
    deadline = undefined
    for (const state of states.values()) clean(state)
    states.clear()
  }

  function paint(state: CardMotion, now: number) {
    const seconds = Math.max(0, now - state.start) / 1000
    const remainder = springRemainder(seconds)
    const q = Math.min(1, Math.max(0, now - state.flipStart) / 680)
    state.x = state.fromX * remainder
    state.y = state.fromY * remainder
    state.element.style.transform = `translate3d(${state.x}px,${state.y}px,0)`
    if (state.entry) {
      const hump = Math.sin(Math.PI * q)
      const angle = 176 * (1 - smoothstep(0.10, 0.86, q))
      state.flight.style.transform = `perspective(840px) translateY(${-20 * hump}px) rotateX(${2.4 * hump}deg) rotateZ(${-4 * (1 - q)}deg) rotateY(${angle}deg) scale(${0.95 + 0.05 * q})`
      state.front.style.visibility = angle > 90 ? 'hidden' : 'visible'
      state.back.style.visibility = angle > 90 ? 'visible' : 'hidden'
      state.sheen.style.opacity = String(Math.sin(Math.PI * smoothstep(0.50, 0.90, q)) * 0.45)
      state.sheen.style.setProperty('--afp-deal-sweep', `${-65 + 130 * smoothstep(0.50, 0.90, q)}%`)
    }
    return now - state.born > 3000 || (seconds > 0.68 && Math.hypot(state.x, state.y) < 0.35 && (!state.entry || q === 1))
  }

  function tick(now: number) {
    frame = undefined
    for (const [id, state] of states) {
      if (!state.element.isConnected || state.element.hidden || paint(state, now)) {
        clean(state)
        states.delete(id)
      }
    }
    if (states.size) frame = win!.requestAnimationFrame(tick)
    else if (deadline !== undefined) {
      clearTimeout(deadline)
      deadline = undefined
    }
  }

  function cancelForResize() {
    finish()
    previous.clear()
  }
  function cancelForVisibility() {
    if (document.hidden) finish()
  }
  function cancelForPreference() {
    if (reduced.matches) finish()
  }

  win.addEventListener('resize', cancelForResize)
  document.addEventListener('visibilitychange', cancelForVisibility)
  reduced.addEventListener('change', cancelForPreference)

  let width = grid.clientWidth
  const observer = typeof win.ResizeObserver === 'function' ? new win.ResizeObserver(() => {
    if (grid.clientWidth !== width) {
      width = grid.clientWidth
      cancelForResize()
    }
  }) : undefined
  observer?.observe(grid)

  return {
    update(view) {
      if (disposed) return
      const cards = [...grid.querySelectorAll<HTMLElement>('[data-candidate-id]')]
      const ids = new Set(cards.map(card => card.dataset.candidateId!))
      const sameContext = !!previousView
        && previousView.runId === view.runId
        && previousView.context === view.context
        && previousView.active
        && view.active
      const newIds = sameContext ? new Set([...ids].filter(id => !known.has(id))) : new Set<string>()
      const canAnimate = sameContext && !reduced.matches && !document.hidden
      if (!canAnimate) finish()
      const next = new Map<string, Position>()
      if (view.active && !reduced.matches && !document.hidden) {
        for (const card of cards) {
          if (card.hidden) continue
          const rect = card.getBoundingClientRect()
          const state = states.get(card.dataset.candidateId!)
          next.set(card.dataset.candidateId!, {
            left: rect.left - (state?.x ?? 0),
            top: rect.top - (state?.y ?? 0),
            width: rect.width,
            height: rect.height,
          })
        }
      }
      const deckEl = grid.querySelector<HTMLElement>('[data-afp-deck]')
      const deck = canAnimate && newIds.size
        ? (deckEl?.getBoundingClientRect() ?? (() => {
          const gridRect = grid.getBoundingClientRect()
          const sample = cards[0] ? next.get(cards[0].dataset.candidateId!) : undefined
          return {
            left: gridRect.left,
            top: gridRect.top,
            width: sample?.width ?? 202,
            height: sample?.height ?? 280,
          }
        })())
        : undefined
      const now = win!.performance.now()
      let entering = 0
      for (const card of cards) {
        const id = card.dataset.candidateId!
        const target = next.get(id)
        const old = previous.get(id)
        const state = states.get(id)
        if (!target || !canAnimate) {
          if (state) {
            clean(state)
            states.delete(id)
          }
          continue
        }
        if (state) {
          if (old && Math.hypot(old.left - target.left, old.top - target.top) > 0.1) {
            state.fromX = state.x + old.left - target.left
            state.fromY = state.y + old.top - target.top
            state.start = now
          }
          paint(state, now)
          continue
        }
        const entry = newIds.has(id) && deck !== undefined && entering < 8
        if (!entry && (!newIds.size || !old)) continue
        const fromX = entry ? deck!.left + (deck!.width - target.width) / 2 - target.left : old!.left - target.left
        const fromY = entry ? deck!.top + (deck!.height - target.height) / 2 - target.top : old!.top - target.top
        if (!entry && Math.hypot(fromX, fromY) < 0.5) continue
        const flight = card.querySelector<HTMLElement>('.afp-card-flight')
        const front = card.querySelector<HTMLElement>('.afp-card-front')
        const back = card.querySelector<HTMLElement>('.afp-card-back')
        const sheen = card.querySelector<HTMLElement>('.afp-card-sheen')
        if (!flight || !front || !back || !sheen) continue
        const start = now + (entry ? entering++ * 68 : 0)
        const motion: CardMotion = {
          element: card,
          flight,
          front,
          back,
          sheen,
          x: fromX,
          y: fromY,
          fromX,
          fromY,
          start,
          born: now,
          flipStart: start,
          entry,
        }
        states.set(id, motion)
        card.dataset.dealing = entry ? 'entry' : 'shift'
        card.style.zIndex = String(entry ? 30 - entering : 2)
        card.style.willChange = 'transform'
        if (entry) flight.style.willChange = 'transform'
        paint(motion, now)
      }
      for (const [id, state] of states) {
        if (!ids.has(id)) {
          clean(state)
          states.delete(id)
        }
      }
      previous = next
      known = ids
      previousView = view
      if (states.size && frame === undefined) frame = win!.requestAnimationFrame(tick)
      if (states.size && deadline === undefined) deadline = setTimeout(finish, 3000)
    },
    dispose() {
      disposed = true
      finish()
      observer?.disconnect()
      win!.removeEventListener('resize', cancelForResize)
      document.removeEventListener('visibilitychange', cancelForVisibility)
      reduced.removeEventListener('change', cancelForPreference)
    },
  }
}
