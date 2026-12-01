/** Balanced inspection groups expose real parallel work while preserving every independent source-edge binding. */
import assert from 'node:assert/strict'
import test from 'node:test'
import { wallpaperSourceEdgeBatches, wallpaperSourceOutlineTargets } from '../src/host/wallpaper-source-edges.ts'
import { resolveWallpaperProcessing, wallpaperProcessingSchema } from '../src/shared/wallpaper-policy.ts'

const balanced = { grouping: 'balanced-workers-v1' as const, concurrency: 3 }
function targetsFor(subjects: number) {
  return wallpaperSourceOutlineTargets({ regions: [], objectRoles: Array.from({ length: subjects }, (_value, index) => ({
    entityId: `subject-${index}`, name: `Subject ${index}`, role: 'primary' as const, safetyClass: 'general' as const,
    rect: { x: 0.1 + index * 0.09, y: 0.3 + index * 0.02, width: 0.07, height: 0.2 }, sourceEdges: [], evidence: 'A separately requested complete source subject.',
  })) }, true)
}

function assertCompleteBindings(targets: ReturnType<typeof targetsFor>, batches: ReturnType<typeof wallpaperSourceEdgeBatches>, maxDetails: number) {
  assert.deepEqual(batches.flatMap(batch => batch.targets), targets)
  for (const batch of batches) {
    assert.ok(batch.targets.length > 0)
    assert.ok(batch.rects.length <= maxDetails)
    assert.equal(batch.cropIndexes.length, batch.targets.length)
    for (const [index, target] of batch.targets.entries()) {
      const cropIndex = batch.cropIndexes[index]
      assert.ok(cropIndex !== undefined)
      assert.deepEqual(batch.rects[cropIndex], target.rect)
    }
  }
  const counts = batches.map(batch => batch.targets.length)
  assert.ok(Math.max(...counts) - Math.min(...counts) <= 1, JSON.stringify(counts))
}

test('eight lipstick endpoints use three nonempty groups rather than one capacity-filled request', () => {
  const targets = targetsFor(2)
  const legacy = wallpaperSourceEdgeBatches(targets, 9, true)
  assert.deepEqual(legacy.map(batch => batch.targets.length), [8])
  const batches = wallpaperSourceEdgeBatches(targets, 9, true, balanced)
  assert.deepEqual(batches.map(batch => batch.targets.length), [3, 3, 2])
  assertCompleteBindings(targets, batches, 9)
  for (const entityId of ['subject-0', 'subject-1']) {
    assert.deepEqual(batches.flatMap(batch => batch.targets).filter(target => target.entityId === entityId).map(target => target.edge).sort(), ['bottom', 'left', 'right', 'top'])
  }
})

test('twenty-eight independent endpoints balance request loads and obey each model image-slot budget', () => {
  const targets = targetsFor(7)
  const batches = wallpaperSourceEdgeBatches(targets, 9, true, balanced)
  assert.deepEqual(batches.map(batch => batch.targets.length), [7, 7, 7, 7])
  assertCompleteBindings(targets, batches, 9)
  const smallSlots = wallpaperSourceEdgeBatches(targets, 3, true, balanced)
  assert.equal(smallSlots.length, 10)
  assertCompleteBindings(targets, smallSlots, 3)
  assert.deepEqual(wallpaperSourceEdgeBatches(targets, 9, true).map(batch => batch.targets.length), [9, 9, 9, 1])
})

test('shared crop pixels retain all entity sides and local crop indexes across balanced groups', () => {
  const targets = targetsFor(2).map(target => ({ ...target, rect: { x: 0, y: 0, width: 1, height: 1 } }))
  const batches = wallpaperSourceEdgeBatches(targets, 9, true, balanced)
  assert.deepEqual(batches.map(batch => batch.targets.length), [3, 3, 2])
  assert.ok(batches.every(batch => batch.rects.length === 1 && batch.cropIndexes.every(index => index === 0)))
  assertCompleteBindings(targets, batches, 9)
  const separateImages = wallpaperSourceEdgeBatches(targets, 9, false, balanced)
  assert.ok(separateImages.every(batch => batch.rects.length === batch.targets.length))
  assertCompleteBindings(targets, separateImages, 9)
})

test('capacity-constrained crop mixtures repartition without losing targets or requesting empty workers', () => {
  const targets = targetsFor(3).slice(0, 9).map((target, index) => ({ ...target,
    rect: { x: index < 6 ? 0 : index / 100, y: 0, width: 0.5, height: 1 },
  }))
  const batches = wallpaperSourceEdgeBatches(targets, 2, true, balanced)
  assert.deepEqual(batches.map(batch => batch.targets.length), [3, 2, 2, 2])
  assertCompleteBindings(targets, batches, 2)
  const fewer = targetsFor(1).slice(0, 2)
  assert.deepEqual(wallpaperSourceEdgeBatches(fewer, 9, true, balanced).map(batch => batch.targets.length), [1, 1])
  assert.deepEqual(wallpaperSourceEdgeBatches([], 9, true, balanced), [])
  assert.deepEqual(wallpaperSourceEdgeBatches(fewer, 0, true, balanced), [])
})

test('new task admission freezes risk-guided capacity grouping without upgrading saved legacy processing', () => {
  const current = resolveWallpaperProcessing(undefined, 'native')
  assert.equal(current.sourceInspectionExecution, 'native-subagents-v1')
  assert.equal(current.sourceInspectionConcurrency, 3)
  assert.equal(current.sourceInspectionGrouping, 'capacity-only-v2')
  assert.deepEqual(current.sourceInspection, { version: 'risk-guided-v1', edgeMarginPixels: 96 })
  assert.equal(current.sourceInspectionCoordinates, 'crop-local-v1')
  const saved = wallpaperProcessingSchema.parse({ sourceInspectionExecution: 'native-subagents-v1', sourceInspectionConcurrency: 2 })
  assert.equal(saved.sourceInspectionConcurrency, 2)
  assert.equal(Object.hasOwn(saved, 'sourceInspectionGrouping'), false)
  assert.equal(Object.hasOwn(saved, 'sourceInspection'), false)
  assert.equal(Object.hasOwn(saved, 'sourceInspectionCoordinates'), false)
  assert.equal(resolveWallpaperProcessing({ sourceInspectionConcurrency: 2 }, 'native').sourceInspectionConcurrency, 2)
})
