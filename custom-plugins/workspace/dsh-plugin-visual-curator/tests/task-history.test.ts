import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DomainRepository, MemoryDomainAdapter } from '../src/domain/repository.ts'
import { deleteTaskHistory, hiddenTaskIds } from '../src/host/task-history.ts'
import { runSchema } from '../src/shared/model.ts'

test('deletion rejects unsettled tasks and retains its receipt across repository reopening', async () => {
  const adapter = new MemoryDomainAdapter(), repository = new DomainRepository('profile', adapter)
  const base = { schemaVersion: 1, profileId: 'profile', id: 'run', kind: 'run', createdAt: '2026-10-26T00:00:00.000Z', owner: { kind: 'profile' }, revision: 1, stage: null, spec: {}, data: {} }
  for (const status of ['created', 'running', 'pausing', 'paused', 'interrupted', 'cancelling']) await assert.rejects(deleteTaskHistory(repository, runSchema.parse({ ...base, status }), status), { code: 'constraint-conflict' })
  assert.equal(repository.manifests().length, 0)
  for (const status of ['completed', 'failed', 'cancelled']) await deleteTaskHistory(repository, runSchema.parse({ ...base, id: status, status }), status)
  assert.deepEqual([...hiddenTaskIds(new DomainRepository('profile', adapter))].sort(), ['cancelled', 'completed', 'failed'])
  adapter.failNextManifest = true
  await assert.rejects(deleteTaskHistory(repository, runSchema.parse({ ...base, status: 'failed' }), 'failed-write'), { code: 'storage-commit-failed' })
  assert.equal(hiddenTaskIds(repository).has('run'), false)
})
