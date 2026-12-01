/** Deterministic staggered DAG positioning and parallel-branch deck partitioning. */

/** Maximum number of parallel tasks rendered side-by-side in a stage before collapsing into a deck. */
export const STACK_COLLAPSE_THRESHOLD = 3
/** Initial cap on parallel branches rendered when a stage is expanded so wide batches remain responsive. */
export const MAX_EXPANDED_BRANCHES = 3
/** Additional branches revealed per click on the overflow deck card. */
export const EXPAND_BRANCH_STEP = 3

/** Minimal node descriptor required for DAG column placement. */
export interface DagLayoutNode {
  readonly id: string
  readonly width: number
  readonly height?: number | undefined
  readonly column?: number | undefined
  readonly group?: string | undefined
}

/** Minimal directed edge for topological column assignment. */
export interface DagLayoutEdge {
  readonly source: string
  readonly target: string
}

/** Layout tuning options for staggered multi-branch columns. */
export interface StaggeredDagOptions {
  readonly colSpacing?: number | undefined
  readonly groupSpacing?: number | undefined
  readonly rowGap?: number | undefined
  readonly branchStaggerY?: number | undefined
  readonly baseY?: number | undefined
}

/** Result of partitioning stage tasks between expanded branches and a stacked deck. */
export type StageBranchPartition<T> =
  | { readonly mode: 'branches'; readonly items: readonly T[]; readonly overflow: readonly T[] }
  | { readonly mode: 'stacked'; readonly lead: T; readonly hidden: number; readonly items: readonly T[] }

/**
 * Partition stage tasks into either a priority-capped set of branches (`<= threshold` or expanded)
 * with any remaining items surfaced as a single overflow deck, or a collapsed stacked deck.
 * @param items Parallel items belonging to one workflow stage.
 * @param options Threshold, priority sorting, and windowed-expansion cap overrides.
 * @returns Partition descriptor for canvas node synthesis.
 */
export function partitionStageBranches<T>(
  items: readonly T[],
  options: {
    readonly expanded?: boolean | undefined
    readonly threshold?: number | undefined
    readonly maxExpanded?: number | undefined
    readonly isPrimary?: ((item: T) => boolean) | undefined
    readonly comparePriority?: ((a: T, b: T) => number) | undefined
  } = {},
): StageBranchPartition<T> {
  const threshold = options.threshold ?? STACK_COLLAPSE_THRESHOLD
  const ordered = options.comparePriority ? [...items].sort(options.comparePriority) : items
  if (ordered.length <= threshold) return { mode: 'branches', items: ordered, overflow: [] }
  if (!options.expanded) {
    const lead = (options.isPrimary ? ordered.find(options.isPrimary) : undefined) ?? ordered[0]!
    return { mode: 'stacked', lead, hidden: ordered.length - 1, items: ordered }
  }
  const cap = Math.max(1, options.maxExpanded ?? MAX_EXPANDED_BRANCHES)
  return {
    mode: 'branches',
    items: ordered.slice(0, cap),
    overflow: ordered.slice(cap),
  }
}

/**
 * Build sparse $O(\max(M, N))$ lane-preserving connections between adjacent workflow stage columns
 * so multi-branch stages avoid an $M \times N$ crossing-edge explosion.
 * @param stageGroups Ordered columns of node IDs from left to right.
 * @returns Directed DAG edges connecting adjacent stages.
 */
export function buildStageEdges(stageGroups: readonly (readonly string[])[]): DagLayoutEdge[] {
  const edges: DagLayoutEdge[] = []
  for (let g = 1; g < stageGroups.length; g++) {
    const prev = stageGroups[g - 1]!
    const curr = stageGroups[g]!
    if (!prev.length || !curr.length) continue
    if (prev.length === 1) {
      for (const target of curr) edges.push({ source: prev[0]!, target })
    } else if (curr.length === 1) {
      for (const source of prev) edges.push({ source, target: curr[0]! })
    } else {
      const count = Math.max(prev.length, curr.length)
      for (let i = 0; i < count; i++) {
        edges.push({
          source: prev[Math.floor((i * prev.length) / count)]!,
          target: curr[Math.floor((i * curr.length) / count)]!,
        })
      }
    }
  }
  return edges
}

/**
 * Compute normalized horizontal gutter trunk positions keyed by `${source}->${target}`
 * so adjacent multi-branch columns stagger cleanly instead of overlapping a single vertical trunk.
 * @param stageGroups Ordered columns of node IDs from left to right.
 * @returns Map from edge key (`source->target`) to gutter trunk ratio in `[0.38, 0.62]`.
 */
export function computeStageTrunkRatios(stageGroups: readonly (readonly string[])[]): Map<string, number> {
  const ratios = new Map<string, number>()
  const multiPairPalette = [0.38, 0.62]
  for (let g = 1; g < stageGroups.length; g++) {
    const prev = stageGroups[g - 1]!
    const curr = stageGroups[g]!
    if (!prev.length || !curr.length) continue
    if (prev.length === 1) {
      for (const target of curr) ratios.set(`${prev[0]!}->${target}`, 0.5)
    } else if (curr.length === 1) {
      for (const source of prev) ratios.set(`${source}->${curr[0]!}`, 0.5)
    } else if (prev.length === curr.length) {
      for (let i = 0; i < curr.length; i++) ratios.set(`${prev[i]!}->${curr[i]!}`, 0.5)
    } else {
      const count = Math.max(prev.length, curr.length)
      for (let i = 0; i < count; i++) {
        const source = prev[Math.floor((i * prev.length) / count)]!
        const target = curr[Math.floor((i * curr.length) / count)]!
        ratios.set(`${source}->${target}`, multiPairPalette[i % multiPairPalette.length]!)
      }
    }
  }
  return ratios
}

/**
 * Assign 2D coordinates across topological DAG columns, centering multi-branch columns
 * vertically with configurable row gaps and staggering alternating single-node columns.
 * @param nodes Nodes with explicit or topological column membership and dimensions.
 * @param edges Directed dependency edges used when `column` is not preset.
 * @param options Spacing and stagger parameters.
 * @returns Map from node ID to top-left `{ x, y }` position.
 */
export function computeStaggeredDagLayout(
  nodes: readonly DagLayoutNode[],
  edges: readonly DagLayoutEdge[],
  options: StaggeredDagOptions = {},
): Record<string, { x: number; y: number }> {
  if (!nodes.length) return {}
  const colSpacing = options.colSpacing ?? 88
  const groupSpacing = options.groupSpacing ?? 112
  const rowGap = options.rowGap ?? 28
  const branchStaggerY = options.branchStaggerY ?? 0
  const baseY = options.baseY ?? 0

  const byId = new Map(nodes.map(node => [node.id, node]))
  const incoming = new Map<string, string[]>()
  for (const node of nodes) incoming.set(node.id, [])
  for (const edge of edges) {
    if (byId.has(edge.source) && byId.has(edge.target) && edge.source !== edge.target) {
      incoming.get(edge.target)!.push(edge.source)
    }
  }

  const memo = new Map<string, number>()
  const visiting = new Set<string>()
  const depthOf = (id: string): number => {
    const preset = byId.get(id)?.column
    if (preset !== undefined) return preset
    const cached = memo.get(id)
    if (cached !== undefined) return cached
    if (visiting.has(id)) return 0
    visiting.add(id)
    const preds = incoming.get(id) ?? []
    const col = preds.length ? Math.max(...preds.map(source => depthOf(source) + 1)) : 0
    visiting.delete(id)
    memo.set(id, col)
    return col
  }

  const columns = new Map<number, DagLayoutNode[]>()
  for (const node of nodes) {
    const col = depthOf(node.id)
    const list = columns.get(col)
    if (list) list.push(node)
    else columns.set(col, [node])
  }

  const sortedCols = [...columns.keys()].sort((a, b) => a - b)
  const positions: Record<string, { x: number; y: number }> = {}
  let cursorX = 0

  for (let i = 0; i < sortedCols.length; i++) {
    const col = sortedCols[i]!
    const colNodes = columns.get(col)!
    const maxWidth = Math.max(...colNodes.map(node => node.width))
    const colGroup = colNodes[0]?.group
    const nextColNodes = i + 1 < sortedCols.length ? columns.get(sortedCols[i + 1]!) : undefined
    const nextGroup = nextColNodes?.[0]?.group
    const colHeights = colNodes.map(node => node.height ?? 220)
    const totalHeight = colHeights.reduce((sum, h) => sum + h, 0) + Math.max(0, colNodes.length - 1) * rowGap
    const stagger = colNodes.length === 1 && col > 0 && i % 2 === 1 ? branchStaggerY : 0
    let cursorY = baseY - totalHeight / 2 + stagger

    for (let rowIndex = 0; rowIndex < colNodes.length; rowIndex++) {
      const node = colNodes[rowIndex]!
      positions[node.id] = { x: Math.round(cursorX), y: Math.round(cursorY) }
      cursorY += colHeights[rowIndex]! + rowGap
    }

    const gap = colGroup !== undefined && nextGroup !== undefined && colGroup !== nextGroup ? groupSpacing : colSpacing
    cursorX += maxWidth + gap
  }

  return positions
}
