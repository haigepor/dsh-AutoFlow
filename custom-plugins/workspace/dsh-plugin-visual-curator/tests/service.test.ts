import { test } from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { serviceFixture } from './helpers/service-fixture.ts'
import { specOf } from '../src/host/runtime.ts'

test('service coalesces runtime orphan pruning across initialize and terminal workflow completion and drains on dispose', async () => {
  const f = await serviceFixture()
  const originalPrune = f.repository.pruneOrphanRecords.bind(f.repository)
  let pruneCalls = 0
  const releaseFirstPrune = Promise.withResolvers<void>()
  const firstPruneEntered = Promise.withResolvers<void>()
  const secondPruneEntered = Promise.withResolvers<void>()
  f.repository.pruneOrphanRecords = async (batchSize, signal) => {
    pruneCalls++
    if (pruneCalls === 1) {
      firstPruneEntered.resolve()
      await releaseFirstPrune.promise
    } else if (pruneCalls === 2) {
      secondPruneEntered.resolve()
    }
    return originalPrune(batchSize, signal)
  }
  try {
    await f.service.initialize()
    await firstPruneEntered.promise
    assert.equal(pruneCalls, 1)
    const path = join(f.root, 'orphan-prune.png')
    await writeFile(path, f.referenceImage)
    for (const operationId of ['orphan-crop-1', 'orphan-crop-2']) {
      const { runId } = z.object({ runId: z.string() }).parse(await f.action('direct-crop-start', { operationId, name: 'Orphan prune', source: { kind: 'local', files: [{ path, name: 'orphan-prune.png' }] } }))
      await f.jobs.drain()
      const run = f.domain.require('run', runId)
      assert.equal(specOf(run).input.workflow, 'wallpaper-direct-v1')
      assert.equal(run.status, 'completed')
    }
    assert.equal(pruneCalls, 1)
    // Coalesces multiple completions behind the in-flight prune pass, then runs one trailing pass on release.
    releaseFirstPrune.resolve()
    await secondPruneEntered.promise
    await f.service.dispose()
    assert.equal(pruneCalls, 2)
  } finally { releaseFirstPrune.resolve(); await f.cleanup() }
})
