/**
 * Rolling window over the running Turn's process runs.
 *
 * A Turn stays expanded while it runs, and one process run per step means a long
 * Turn stacks a hundred disclosure rows on screen. The window keeps the latest
 * runs in place and offers the earlier ones behind one row. It is a pure fold
 * over the rendered entries so the rule is testable without the renderer.
 *
 * @module @deepseek-ai/dsh-client-ui-chat/process-window
 */

import type { RenderEntry } from '@deepseek-ai/dsh-client-ui-conversation/client'

/** Process runs kept visible at the end of an open Turn. */
export const OPEN_TURN_RUN_LIMIT = 8

/** Inputs of the rolling window. */
export interface OpenTurnWindowInput {
  /** Root entries in transcript order. */
  readonly entries: readonly RenderEntry[]
  /**
   * Owning Turn of one entry.
   * @param index - entry position.
   * @returns the Turn, or undefined for an entry that is not a Node.
   */
  turnAt(index: number): number | undefined
  /** The Turn still running; undefined when the latest Turn is closed. */
  readonly openTurn: number | undefined
  /** Runs kept visible; defaults to {@link OPEN_TURN_RUN_LIMIT}. */
  readonly limit?: number | undefined
}

/** Positions the caller folds and the count its row reports. */
export interface OpenTurnWindow {
  /** Entry positions hidden while the reader keeps the window collapsed. */
  readonly hidden: ReadonlySet<number>
  /** Entry position that carries the earlier-runs row, or undefined. */
  readonly foldAt: number | undefined
  /** Number of hidden entries. */
  readonly count: number
}

const EMPTY: OpenTurnWindow = { hidden: new Set(), foldAt: undefined, count: 0 }

/**
 * Select the earlier process runs of the running Turn.
 *
 * Entries are read backwards from the transcript tail: a Node of another Turn
 * ends the span, a group entry belongs to the Turn around it, and a group seen
 * before any open-Turn Node is outside the span. Replies are Node entries and
 * never join the window, so folding earlier runs cannot hide what the model
 * said.
 * @param input - entries, Turn lookup, and the running Turn.
 * @returns the hidden positions and the row that restores them.
 */
export function openTurnWindow({ entries, turnAt, openTurn, limit = OPEN_TURN_RUN_LIMIT }: OpenTurnWindowInput): OpenTurnWindow {
  if (openTurn === undefined || limit < 1) return EMPTY
  // The running Turn starts at its leftmost Node: a group before that Node
  // belongs to the previous Turn, and one after it belongs to this Turn.
  let spanStart = -1
  for (let index = entries.length - 1; index >= 0; index--) {
    const entry = entries[index]
    if (entry === undefined) break
    if (entry.kind !== 'node') continue
    if (turnAt(index) !== openTurn) break
    spanStart = index
  }
  if (spanStart < 0) return EMPTY
  const runs: number[] = []
  for (let index = spanStart + 1; index < entries.length; index++) {
    if (entries[index]?.kind === 'group') runs.push(index)
  }
  if (runs.length <= limit) return EMPTY
  const hidden = runs.slice(0, runs.length - limit)
  return { hidden: new Set(hidden), foldAt: hidden[0], count: hidden.length }
}
