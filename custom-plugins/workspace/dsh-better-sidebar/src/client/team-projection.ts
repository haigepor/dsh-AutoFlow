/** Team selection and tasks come from agentTeam; membership comes from native subagent catalogs. */
import type {
  SidebarChildLiveView,
  SidebarSessionList,
  SidebarSessionSummary,
  SidebarTeamProjection,
} from '../context-types.ts'
import type { SubagentCatalogView } from './subagent-catalog.ts'
import { isSideThreadSummary } from './subagent-detect.ts'

/** One displayed Team member, with current activity resolved from its Session. */
export interface TeamMemberRow {
  id: string
  /** Native assignment name, or the Session id when the ancestry is unnamed. */
  name: string
  role: 'lead' | 'teammate'
  /** Presentation states; current native catalog members are active. */
  phase: 'provisioning' | 'active' | 'failed'
  status: 'running' | 'idle' | 'provisioning' | 'failed'
  diagnostics: string[]
}

/**
 * Read the enabled board of the requested tree root.
 * @param projections - shared Session projection snapshots.
 * @param rootId - root Session identity, if selected.
 * @returns the enabled Team board, otherwise undefined.
 */
export function teamProjectionOf(
  projections: SidebarSessionList['projectionsBySession'],
  rootId: string | undefined,
): SidebarTeamProjection | undefined {
  if (rootId === undefined) return undefined
  const team = projections?.[rootId]?.values.agentTeam
  return team?.enabled === true ? team : undefined
}

/**
 * Derive Team members from the native tree, including continuable descendants at any depth.
 * @param team - enabled root Team board.
 * @param live - per-Session live activity when no authoritative summary flag exists.
 * @param byId - Session summaries carrying authoritative running flags.
 * @param catalogs - published direct-child catalogs for the tree.
 * @param rootId - tree root identity.
 * @returns the lead and reachable continuable descendants in catalog order.
 */
export function teamMembersOf(
  team: SidebarTeamProjection | undefined,
  live: Readonly<Record<string, SidebarChildLiveView | undefined>>,
  byId: Readonly<Record<string, SidebarSessionSummary | undefined>>,
  catalogs: Readonly<Record<string, SubagentCatalogView>>,
  rootId: string | undefined,
): TeamMemberRow[] {
  if (team === undefined || rootId === undefined) return []
  const rows: TeamMemberRow[] = []
  const seen = new Set<string>([rootId])
  const add = (id: string, name: string, role: TeamMemberRow['role']): void => {
    // A retained Session's live residency does not override a settled turn (#800).
    const running = byId[id]?.running ?? live[id]?.running
    rows.push({ id, name, role, phase: 'active', status: running === true ? 'running' : 'idle', diagnostics: [] })
  }
  const visit = (parentId: string, parentPath: string | undefined): void => {
    const catalog = catalogs[parentId]
    if (catalog === undefined) return
    for (const entry of catalog.entries) {
      if (seen.has(entry.id)) continue
      seen.add(entry.id)
      const summary = byId[entry.id]
      if (summary !== undefined && isSideThreadSummary(summary)) continue
      const path = parentPath === undefined || entry.name === undefined
        ? undefined
        : parentPath === '' ? entry.name : `${parentPath}/${entry.name}`
      if (entry.mode === 'continuable') add(entry.id, path ?? entry.id, 'teammate')
      visit(entry.id, path)
    }
  }
  add(rootId, 'lead', 'lead')
  visit(rootId, '')
  return rows
}
