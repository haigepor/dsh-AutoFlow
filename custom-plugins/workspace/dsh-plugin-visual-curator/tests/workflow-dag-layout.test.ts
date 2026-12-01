import assert from 'node:assert/strict'
import test from 'node:test'
import { buildStageEdges, computeStageTrunkRatios, computeStaggeredDagLayout, MAX_EXPANDED_BRANCHES, partitionStageBranches, STACK_COLLAPSE_THRESHOLD } from '../src/client/workflow-dag-layout.ts'

test('partitionStageBranches keeps up to 3 parallel branches expanded and collapses >3 around primary active/failed item', () => {
  assert.equal(STACK_COLLAPSE_THRESHOLD, 3)
  const three = [
    { id: '1', status: 'completed' },
    { id: '2', status: 'running' },
    { id: '3', status: 'queued' },
  ]
  const expandedThree = partitionStageBranches(three, { isPrimary: item => item.status === 'running' })
  assert.equal(expandedThree.mode, 'branches')
  assert.equal(expandedThree.items.length, 3)

  const five = [
    { id: '1', status: 'completed' },
    { id: '2', status: 'failed' },
    { id: '3', status: 'queued' },
    { id: '4', status: 'queued' },
    { id: '5', status: 'queued' },
  ]
  const stacked = partitionStageBranches(five, { isPrimary: item => item.status === 'running' || item.status === 'failed' })
  assert.equal(stacked.mode, 'stacked')
  if (stacked.mode === 'stacked') {
    assert.equal(stacked.lead.id, '2')
    assert.equal(stacked.hidden, 4)
  }

  const forcedOpen = partitionStageBranches(five, { expanded: true, isPrimary: item => item.status === 'running' })
  assert.equal(forcedOpen.mode, 'branches')
  if (forcedOpen.mode === 'branches') {
    assert.equal(forcedOpen.items.length, MAX_EXPANDED_BRANCHES)
    assert.equal(forcedOpen.overflow.length, 5 - MAX_EXPANDED_BRANCHES)
  }
})

test('computeStaggeredDagLayout assigns topological columns, centers every column on baseY, and aligns branches vertically', () => {
  const positions = computeStaggeredDagLayout(
    [
      { id: 'plan', width: 300, height: 200 },
      { id: 'b1', width: 300, height: 180 },
      { id: 'b2', width: 300, height: 180 },
      { id: 'merge', width: 300, height: 200 },
    ],
    [
      { source: 'plan', target: 'b1' },
      { source: 'plan', target: 'b2' },
      { source: 'b1', target: 'merge' },
      { source: 'b2', target: 'merge' },
    ],
    { colSpacing: 100, rowGap: 40, branchStaggerY: 0, baseY: 0 },
  )

  assert.equal(positions.plan!.x, 0)
  assert.equal(positions.plan!.y, -100)
  assert.equal(positions.b1!.x, 400)
  assert.equal(positions.b2!.x, 400)
  assert.ok(positions.b1!.y < 0 && positions.b2!.y > 0)
  assert.ok(positions.b2!.y - positions.b1!.y >= 220)
  assert.equal(positions.merge!.x, 800)
  assert.equal(positions.merge!.y, -100)
})

test('partitionStageBranches sorts by priority and caps expanded branches with overflow remainder', () => {
  const twenty = Array.from({ length: 20 }, (_, i) => ({
    id: `t-${i}`,
    status: i === 18 ? 'failed' : i === 15 ? 'running' : i % 2 === 0 ? 'completed' : 'queued',
  }))
  const priority = (status: string) => status === 'running' ? 0 : status === 'failed' ? 1 : status === 'queued' ? 2 : 3
  const capped = partitionStageBranches(twenty, {
    expanded: true,
    isPrimary: item => item.status === 'running' || item.status === 'failed',
    comparePriority: (a, b) => priority(a.status) - priority(b.status),
  })
  assert.equal(capped.mode, 'branches')
  if (capped.mode === 'branches') {
    assert.equal(capped.items.length, MAX_EXPANDED_BRANCHES)
    assert.equal(capped.items[0]!.id, 't-15')
    assert.equal(capped.items[1]!.id, 't-18')
    assert.equal(capped.overflow.length, 20 - MAX_EXPANDED_BRANCHES)
  }

  const widened = partitionStageBranches(twenty, {
    expanded: true,
    maxExpanded: 12,
    comparePriority: (a, b) => priority(a.status) - priority(b.status),
  })
  assert.equal(widened.mode, 'branches')
  if (widened.mode === 'branches') {
    assert.equal(widened.items.length, 12)
    assert.equal(widened.overflow.length, 8)
  }
})

test('buildStageEdges routes multi-branch stage connections in linear O(max(M, N)) edges without Cartesian blowup', () => {
  const s1 = Array.from({ length: 20 }, (_, i) => `s1-${i}`)
  const s2 = Array.from({ length: 95 }, (_, i) => `s2-${i}`)
  const s3 = ['s3-0']
  const edges = buildStageEdges([['plan'], s1, s2, s3])

  // 1->20 (20) + 20->95 (95) + 95->1 (95) = 210 instead of 20 + 1900 + 95
  assert.equal(edges.length, 20 + 95 + 95)
  assert.deepEqual(edges.slice(0, 2), [
    { source: 'plan', target: 's1-0' },
    { source: 'plan', target: 's1-1' },
  ])
  const crossEdges = edges.filter(edge => edge.source.startsWith('s1-') && edge.target.startsWith('s2-'))
  assert.equal(crossEdges.length, 95)
  assert.equal(new Set(crossEdges.map(edge => edge.source)).size, 20)
  assert.equal(new Set(crossEdges.map(edge => edge.target)).size, 95)
})

test('computeStageTrunkRatios centers 1->N, N->1, and equal stages while staggering uneven multi-branch pairs', () => {
  const ratios = computeStageTrunkRatios([
    ['s4'],
    ['s5-0', 's5-1', 's5-2'],
    ['s6-0', 's6-1', 's6-2', 's6-3'],
    ['s7'],
  ])
  assert.equal(ratios.get('s4->s5-0'), 0.5)
  assert.equal(ratios.get('s4->s5-2'), 0.5)
  assert.equal(ratios.get('s6-0->s7'), 0.5)
  assert.equal(ratios.get('s6-3->s7'), 0.5)
  assert.equal(ratios.get('s5-0->s6-0'), 0.38)
  assert.equal(ratios.get('s5-0->s6-1'), 0.62)
  assert.equal(ratios.get('s5-1->s6-2'), 0.38)
  assert.equal(ratios.get('s5-2->s6-3'), 0.62)

  const equalRatios = computeStageTrunkRatios([['a0', 'a1'], ['b0', 'b1']])
  assert.equal(equalRatios.get('a0->b0'), 0.5)
  assert.equal(equalRatios.get('a1->b1'), 0.5)
})
