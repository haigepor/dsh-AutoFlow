/** Rework routing uses card bounds and ports in flow coordinates. */
export type WorkflowReturnCard = { x: number; y: number; width: number; height: number }

/** The side is also the port position at both ends of the return edge. */
export type WorkflowReturnCorridor = { side: 'top' | 'left' | 'right'; offset: number }

/** @param source Review card bounds. @param target Production card bounds. @param cards Visible card bounds including both endpoints. @returns The lane for the return edge above or beside the cards. */
export function workflowReturnCorridor(source: WorkflowReturnCard, target: WorkflowReturnCard, cards: readonly WorkflowReturnCard[]): WorkflowReturnCorridor {
  const centerX = (card: WorkflowReturnCard) => card.x + card.width / 2
  const centerY = (card: WorkflowReturnCard) => card.y + card.height / 2
  const xMin = Math.min(centerX(source), centerX(target)), xMax = Math.max(centerX(source), centerX(target))
  const above = cards.filter(card => card.x <= xMax && card.x + card.width >= xMin)
  const clearTop = (end: WorkflowReturnCard) => !above.some(card => card.y < end.y && card.x <= centerX(end) && card.x + card.width >= centerX(end))
  if (clearTop(source) && clearTop(target)) return { side: 'top', offset: Math.min(...above.map(card => card.y)) - 44 }

  // A stacked card can obstruct the top port of the lower card. Use the clearer outside edge of the stack.
  const yMin = Math.min(centerY(source), centerY(target)), yMax = Math.max(centerY(source), centerY(target))
  const beside = cards.filter(card => card.y <= yMax && card.y + card.height >= yMin)
  const right = Math.max(...beside.map(card => card.x + card.width)), left = Math.min(...beside.map(card => card.x))
  const reachRight = right - source.x - source.width + right - target.x - target.width
  const reachLeft = source.x - left + target.x - left
  return reachLeft < reachRight ? { side: 'left', offset: left - 44 } : { side: 'right', offset: right + 44 }
}

/** @param source Review return port. @param target Production return port. @param corridor Clear lane and port orientation. @returns SVG path and its label anchor. */
export function workflowReturnPath(source: { x: number; y: number }, target: { x: number; y: number }, corridor: WorkflowReturnCorridor): readonly [string, number, number] {
  const vertical = corridor.side === 'top', lane = corridor.offset
  const a = vertical ? source.x : source.y, b = vertical ? target.x : target.y
  const start = vertical ? source.y : source.x, end = vertical ? target.y : target.x
  const radius = Math.min(24, Math.abs(b - a) / 2, Math.abs(start - lane) / 2, Math.abs(end - lane) / 2)
  const reach = Math.sign(start - lane) * radius, turn = Math.sign(b - a) * radius
  const point = (across: number, along: number) => vertical ? `${across},${along}` : `${along},${across}`
  const path = `M${point(a, start)} L${point(a, lane + reach)} C${point(a, lane)} ${point(a, lane)} ${point(a + turn, lane)} L${point(b - turn, lane)} C${point(b, lane)} ${point(b, lane)} ${point(b, lane + reach)} L${point(b, end)}`
  return [path, vertical ? (a + b) / 2 : lane, vertical ? lane : (a + b) / 2]
}
