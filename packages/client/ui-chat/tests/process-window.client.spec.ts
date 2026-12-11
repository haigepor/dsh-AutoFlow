/**
 * Rolling window over the running Turn's process runs.
 *
 * jsdom renders no layout, so the rule lives in a pure fold: given root entries,
 * a Turn lookup, and the running Turn, it answers which earlier runs fold behind
 * one row. The renderer only applies the answer.
 */

import { describe, expect, it } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { GroupKey, NodeKey, RenderEntry } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { OPEN_TURN_RUN_LIMIT, openTurnWindow } from '../src/client/chat/process-window.ts'

/** A Node entry carrying the Turn the renderer reads back from its Node. */
type NodeEntry = Extract<RenderEntry, { kind: 'node' }> & { turn?: number }

/** One Node entry of the named Turn. */
function node(turn: number, name: string): NodeEntry {
  return { kind: 'node', key: brandString<NodeKey>(name), turn }
}

/** One process-run entry, which carries no Turn of its own. */
function run(name: string): RenderEntry {
  return { kind: 'group', key: brandString<GroupKey>(name) }
}

/** Read the Turn a Node entry recorded, mirroring the renderer's lookup. */
function turnAt(entries: readonly RenderEntry[], index: number): number | undefined {
  const entry = entries[index] as NodeEntry
  return entry.kind === 'node' ? entry.turn : undefined
}

/** Answer the window for a transcript and the running Turn. */
function windowOf(entries: readonly RenderEntry[], openTurn: number | undefined, limit?: number) {
  return openTurnWindow({ entries, openTurn, turnAt: index => turnAt(entries, index), limit })
}

describe('open Turn process window', () => {
  it('does nothing while the latest Turn is closed', () => {
    const entries = [node(1, 'user'), run('a'), run('b')]
    expect(windowOf(entries, undefined)).toEqual({ hidden: new Set(), foldAt: undefined, count: 0 })
  })

  it('keeps every run until the count passes the limit', () => {
    const entries = [node(1, 'user'), ...Array.from({ length: OPEN_TURN_RUN_LIMIT }, (_, index) => run(`r${index}`))]
    expect(windowOf(entries, 1).count).toBe(0)
  })

  it('folds the earliest runs and keeps the newest ones in place', () => {
    const runs = Array.from({ length: 12 }, (_, index) => run(`r${index}`))
    const entries = [node(1, 'user'), ...runs]
    const result = windowOf(entries, 1, 4)

    expect(result.count).toBe(8)
    expect(result.foldAt).toBe(1)
    expect([...result.hidden]).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
    expect(result.hidden.has(9)).toBe(false)
    expect(result.hidden.has(12)).toBe(false)
  })

  it('never folds a previous Turn or the entries outside the running Turn', () => {
    const entries = [node(1, 'user'), run('old-a'), run('old-b'), node(2, 'user'), run('new-a'), run('new-b'), run('new-c')]
    const result = windowOf(entries, 2, 1)

    expect(result.count).toBe(2)
    expect([...result.hidden]).toEqual([4, 5])
    expect(result.hidden.has(2)).toBe(false)
    expect(result.hidden.has(3)).toBe(false)
  })

  it('counts runs after the turn marker, including a trailing run', () => {
    const entries = [node(1, 'user'), run('a'), node(1, 'reply'), run('b'), node(1, 'reply-2'), run('c')]
    const result = windowOf(entries, 1, 1)

    expect(result.count).toBe(2)
    expect([...result.hidden]).toEqual([1, 3])
    expect(result.foldAt).toBe(1)
  })

  it('ignores a run that appears before the running Turn has any entry', () => {
    const entries = [run('orphan'), node(2, 'user'), run('a'), run('b'), run('c')]
    expect(windowOf(entries, 2, 1).hidden.has(0)).toBe(false)
  })

  it('treats a limit below one as no window', () => {
    const entries = [node(1, 'user'), run('a'), run('b')]
    expect(windowOf(entries, 1, 0).count).toBe(0)
  })
})
