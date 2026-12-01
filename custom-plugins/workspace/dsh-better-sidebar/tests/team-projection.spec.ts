/** Current agentTeam wire data and native catalog membership share one Tasks view. */
import { describe, expect, it } from 'vitest'
import { teamMembersOf, teamProjectionOf } from '../src/client/team-projection.ts'
import type { SubagentCatalogView } from '../src/client/subagent-catalog.ts'
import type {
  SidebarChildLiveView,
  SidebarSessionList,
  SidebarSessionSummary,
  SidebarSubagentCatalogEntry,
  SidebarTeamProjection,
} from '../src/context-types.ts'

function team(over: Partial<SidebarTeamProjection> = {}): SidebarTeamProjection {
  return { enabled: true, tasks: [], ...over }
}

function projections(value: SidebarTeamProjection): SidebarSessionList['projectionsBySession'] {
  return { root: { values: { agentTeam: value }, state: 'ready', error: null } }
}

function summary(id: string, over: Partial<SidebarSessionSummary> = {}): SidebarSessionSummary {
  return { id, displayTitle: id, ...over }
}

function catalog(entries: SidebarSubagentCatalogEntry[]): SubagentCatalogView {
  return { entries, state: 'ready', error: null }
}

function child(id: string, name?: string, mode: SidebarSubagentCatalogEntry['mode'] = 'continuable'): SidebarSubagentCatalogEntry {
  return { id, createdAt: 1, mode, label: `description for ${id}`, ...(name === undefined ? {} : { name }) }
}

const nativeCatalogs = { root: catalog([child('w', 'writer')]) }
const noLive: Record<string, SidebarChildLiveView | undefined> = {}

function members(live = noLive, byId: Record<string, SidebarSessionSummary | undefined> = {}) {
  return teamMembersOf(team(), live, byId, nativeCatalogs, 'root')
}

describe('teamProjectionOf', () => {
  it('reads an enabled board by reference without requiring a removed roster field', () => {
    const value = team({ failure: 'invalid historical task' })
    expect(teamProjectionOf(projections(value), 'root')).toBe(value)
    expect(teamProjectionOf(projections(value), 'root')?.failure).toBe('invalid historical task')
    expect(members().map(row => row.id)).toEqual(['root', 'w'])
  })

  it('hides a disabled board and handles absent projection snapshots', () => {
    expect(teamProjectionOf(projections(team({ enabled: false })), 'root')).toBeUndefined()
    expect(teamProjectionOf(projections(team()), undefined)).toBeUndefined()
    expect(teamProjectionOf(undefined, 'root')).toBeUndefined()
    expect(teamProjectionOf({ root: { values: {}, state: 'ready', error: null } }, 'root')).toBeUndefined()
    expect(teamProjectionOf(projections(team()), 'someone-else')).toBeUndefined()
  })
})

describe('teamMembersOf', () => {
  it('returns no members when the tree has no enabled Team or selected root', () => {
    expect(teamMembersOf(undefined, noLive, {}, nativeCatalogs, 'root')).toEqual([])
    expect(teamMembersOf(team(), noLive, {}, nativeCatalogs, undefined)).toEqual([])
  })

  it('derives the lead and continuable descendants from current native catalogs', () => {
    expect(members()).toEqual([
      { id: 'root', name: 'lead', role: 'lead', phase: 'active', status: 'idle', diagnostics: [] },
      { id: 'w', name: 'writer', role: 'teammate', phase: 'active', status: 'idle', diagnostics: [] },
    ])
  })

  it('uses complete native name paths and Session ids for unnamed ancestry', () => {
    const catalogs = {
      root: catalog([child('writer-id', 'writer'), child('old-id'), child('one', undefined, 'one-shot'), child('opaque', undefined, 'unknown')]),
      'writer-id': catalog([child('check-id', 'check'), child('unnamed')]),
      'old-id': catalog([child('named-under-old', 'check')]),
      one: catalog([child('after-one', 'child')]),
    }
    expect(teamMembersOf(team(), noLive, {}, catalogs, 'root').map(row => [row.id, row.name])).toEqual([
      ['root', 'lead'], ['writer-id', 'writer'], ['check-id', 'writer/check'], ['unnamed', 'unnamed'],
      ['old-id', 'old-id'], ['named-under-old', 'named-under-old'], ['after-one', 'after-one'],
    ])
  })

  it('keeps Side Chat separate and visits duplicate catalog identities once', () => {
    const catalogs = {
      root: catalog([child('w', 'writer'), child('side', 'side')]),
      w: catalog([child('root', 'cycle'), child('w', 'duplicate')]),
    }
    const byId = { side: summary('side', { origin: 'subagent', displayTitle: 'Side: note' }) }
    expect(teamMembersOf(team(), noLive, byId, catalogs, 'root').map(row => row.id)).toEqual(['root', 'w'])
  })

  it('reads activity from the live channel when no summary flag exists', () => {
    expect(members({ w: { running: true } })[1]?.status).toBe('running')
  })

  it('uses the root summary when the lead is not a live child', () => {
    expect(members(noLive, { root: summary('root', { running: true }) })[0]?.status).toBe('running')
  })

  it('ignores retained live residency when the summary says settled (issue #800)', () => {
    expect(members({ w: { running: true } }, { w: summary('w', { running: false }) })[1]?.status).toBe('idle')
  })

  it('takes an active summary even if the live channel says otherwise', () => {
    expect(members({ w: { running: false } }, { w: summary('w', { running: true }) })[1]?.status).toBe('running')
  })

  it('does not invent a running turn or provisioning failure without native evidence', () => {
    expect(members({ other: { running: true } })[1]?.status).toBe('idle')
    expect(members()[1]?.diagnostics).toEqual([])
  })
})
