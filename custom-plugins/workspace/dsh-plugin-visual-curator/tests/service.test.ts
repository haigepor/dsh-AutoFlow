import { test } from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import sharp from 'sharp'
import { serviceFixture } from './helpers/service-fixture.ts'
import { specOf, dataOf } from '../src/host/runtime.ts'

test('service coalesces runtime orphan pruning across initialize and terminal workflow completion and drains on dispose', async () => {
  const f = await serviceFixture()
  const originalPrune = f.repository.pruneOrphanRecords.bind(f.repository)
  let pruneCalls = 0
  let releaseFirstPrune: (() => void) | undefined
  const firstPruneEntered = Promise.withResolvers<void>()
  const secondPruneEntered = Promise.withResolvers<void>()
  f.repository.pruneOrphanRecords = async (batchSize, signal) => {
    pruneCalls++
    if (pruneCalls === 1) {
      firstPruneEntered.resolve()
      await new Promise<void>(resolve => { releaseFirstPrune = resolve })
    } else if (pruneCalls === 2) {
      secondPruneEntered.resolve()
    }
    return originalPrune(batchSize, signal)
  }
  try {
    await f.service.initialize()
    await firstPruneEntered.promise
    assert.equal(pruneCalls, 1)
    const style = z.object({ id: z.string() }).parse(await f.action('style-create', { name: 'Orphan prune', operationId: 'orphan-style' }))
    await f.action('reference-import', { operationId: 'orphan-import', styleId: style.id, expectedRevision: 1, bytesAllowed: true, files: [{ name: 'reference.png', mime: 'image/png', base64: f.referenceImage.toString('base64'), role: 'positive', intent: 'overall', dimensions: [] }] })
    await f.action('reference-analyze', { styleId: style.id, operationId: 'orphan-analyze-1' })
    await f.jobs.drain()
    await f.action('reference-analyze', { styleId: style.id, operationId: 'orphan-analyze-2' })
    await f.jobs.drain()
    // Coalesces multiple completions behind the in-flight prune pass, then runs one trailing pass on release.
    releaseFirstPrune?.()
    await secondPruneEntered.promise
    await f.service.dispose()
    assert.equal(pruneCalls, 2)
  } finally { await f.cleanup() }
})
