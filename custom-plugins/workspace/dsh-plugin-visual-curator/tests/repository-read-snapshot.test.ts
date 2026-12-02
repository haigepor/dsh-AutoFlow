import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DomainRepository, MemoryDomainAdapter } from '../src/domain/repository.ts'
import { suggestionSchema } from '../src/shared/model.ts'

class ObservedAdapter extends MemoryDomainAdapter {
  recordReads = 0
  manifestReads = 0
  override readRecord(key: string) { this.recordReads++; return super.readRecord(key) }
  override manifests() { this.manifestReads++; return super.manifests() }
  resetReads(): void { this.recordReads = 0; this.manifestReads = 0 }
}

function suggestion(text = 'Saved content') {
  return suggestionSchema.parse({ schemaVersion: 1, profileId: 'snapshot-profile', createdAt: '2026-10-25T00:00:00.000Z', kind: 'suggestion', id: 'suggestion-one', status: 'pending', author: { kind: 'agent', sourceId: 'fixture' }, text, feedbackIds: [] })
}

function setup() {
  const adapter = new ObservedAdapter()
  const repository = new DomainRepository('snapshot-profile', adapter)
  const commit = async (expectedRevision: number, operationId: string, text = 'Saved content') => repository.commit({ aggregateId: 'suggestions', expectedRevision, operationId, request: { text }, records: [suggestion(text)], state: { id: 'suggestion-one' } })
  return { adapter, repository, commit }
}

test('small projections verify the committed body and return independent data without cloning the whole record', async context => {
  const { adapter, repository, commit } = setup()
  try {
    await commit(0, 'initial')
    const originalClone = structuredClone, clonedKinds: string[] = []
    context.mock.method(globalThis, 'structuredClone', <T>(value: T): T => {
      if (value && typeof value === 'object' && 'kind' in value && typeof value.kind === 'string') clonedKinds.push(value.kind)
      return originalClone(value)
    })
    adapter.resetReads()
    const projected = repository.project('suggestion', 'suggestion-one', (record, revision) => ({ text: record.text, feedbackIds: record.feedbackIds, revision }))
    assert.ok(projected); assert.equal(projected.text, 'Saved content'); assert.ok(projected.revision.length > 0)
    assert.deepEqual(clonedKinds, [], 'Only the selected fields are copied')
    assert.equal(adapter.recordReads, 1)
    projected.feedbackIds.push('local-only')
    assert.deepEqual(repository.project('suggestion', 'suggestion-one', record => record.feedbackIds), [])
    const [key, original] = [...adapter.records.entries()][0]!
    assert.ok(original.kind === 'suggestion')
    adapter.records.set(key, { ...original, text: 'Uncommitted content' })
    assert.throws(() => repository.project('suggestion', 'suggestion-one', record => record.text), { code: 'reference-unavailable' })
    adapter.records.set(key, original)
    await commit(1, 'updated', 'Updated content')
    const updated = repository.project('suggestion', 'suggestion-one', (record, revision) => ({ text: record.text, revision }))
    assert.equal(updated?.text, 'Updated content'); assert.notEqual(updated?.revision, projected.revision)
  } finally { await repository.close() }
})

test('record identities avoid body reads and synchronous scope identities cannot escape into the next read', async () => {
  const { adapter, repository, commit } = setup()
  try {
    await commit(0, 'initial'); adapter.resetReads()
    assert.deepEqual(repository.recordIds('suggestion'), ['suggestion-one']); assert.equal(adapter.recordReads, 0)
    assert.equal(repository.readSnapshotIdentity(), undefined)
    const identity = repository.readSnapshot(() => {
      const current = repository.readSnapshotIdentity(); assert.ok(current); assert.deepEqual(Object.keys(current), [])
      assert.equal(repository.readSnapshot(() => repository.readSnapshotIdentity()), current)
      const ids = repository.recordIds('suggestion'); ids.length = 0; assert.deepEqual(repository.recordIds('suggestion'), ['suggestion-one'])
      return current
    })
    assert.equal(repository.readSnapshotIdentity(), undefined)
    assert.notEqual(repository.readSnapshot(() => repository.readSnapshotIdentity()), identity)
    assert.throws(() => repository.project('suggestion', 'suggestion-one', () => { throw new Error('Failed projection') }), /Failed projection/)
    assert.equal(repository.readSnapshotIdentity(), undefined)
  } finally { await repository.close() }
})

test('one synchronous read scope verifies each record once and returns independent clones from get and list', async () => {
  const { adapter, repository, commit } = setup()
  try {
    await commit(0, 'initial')
    adapter.resetReads()
    const result = repository.readSnapshot(() => {
      const first = repository.get('suggestion', 'suggestion-one')
      const second = repository.list('suggestion')[0]
      const third = repository.get('suggestion', 'suggestion-one')
      assert.ok(first && second && third)
      assert.equal(adapter.recordReads, 1)
      assert.equal(adapter.manifestReads, 1)
      assert.notEqual(first, second)
      assert.notEqual(second, third)
      assert.notEqual(first.feedbackIds, second.feedbackIds)
      first.text = 'Local read mutation'
      first.feedbackIds.push('local-only')
      assert.equal(second.text, 'Saved content')
      assert.deepEqual(third.feedbackIds, [])
      const manifest = repository.manifest('suggestions')
      assert.ok(manifest)
      manifest.records.length = 0
      assert.equal(repository.manifests()[0]?.records.length, 1)
      return second.text
    })
    assert.equal(result, 'Saved content')
    assert.equal(adapter.recordReads, 1)
  } finally { await repository.close() }
})

test('list outside a caller scope reads manifests once while verifying records', async () => {
  const { adapter, repository, commit } = setup()
  try {
    await commit(0, 'initial')
    adapter.resetReads()
    assert.equal(repository.list('suggestion')[0]?.text, 'Saved content')
    assert.equal(adapter.manifestReads, 1)
    assert.equal(adapter.recordReads, 1)
  } finally { await repository.close() }
})

test('nested read scopes share a snapshot and an exception releases only the scope that owns it', async () => {
  const { adapter, repository, commit } = setup()
  try {
    await commit(0, 'initial')
    adapter.resetReads()
    const failure = new Error('Projection failed')
    repository.readSnapshot(() => {
      assert.ok(repository.get('suggestion', 'suggestion-one'))
      assert.throws(() => repository.readSnapshot(() => { repository.list('suggestion'); throw failure }), error => error === failure)
      assert.equal(repository.get('suggestion', 'suggestion-one')?.text, 'Saved content')
    })
    assert.equal(adapter.recordReads, 1)
    assert.equal(adapter.manifestReads, 1)
    assert.throws(() => repository.readSnapshot(() => { repository.get('suggestion', 'suggestion-one'); throw failure }), error => error === failure)
    assert.equal(adapter.recordReads, 2)
    repository.readSnapshot(() => assert.equal(repository.get('suggestion', 'suggestion-one')?.text, 'Saved content'))
    assert.equal(adapter.recordReads, 3)
    assert.equal(adapter.manifestReads, 3)
  } finally { await repository.close() }
})

test('the next read scope observes a newly committed revision rather than the previous projection cache', async () => {
  const { adapter, repository, commit } = setup()
  try {
    await commit(0, 'initial')
    repository.readSnapshot(() => assert.equal(repository.get('suggestion', 'suggestion-one')?.text, 'Saved content'))
    await commit(1, 'updated', 'New committed content')
    adapter.resetReads()
    repository.readSnapshot(() => {
      assert.equal(repository.get('suggestion', 'suggestion-one')?.text, 'New committed content')
      assert.equal(repository.list('suggestion')[0]?.text, 'New committed content')
    })
    assert.equal(adapter.recordReads, 1)
    assert.equal(adapter.manifestReads, 1)
    assert.equal(repository.manifest('suggestions')?.revision, 2)
  } finally { await repository.close() }
})

test('a later projection detects externally changed physical content after a previous successful read', async () => {
  const { adapter, repository, commit } = setup()
  try {
    await commit(0, 'initial')
    repository.readSnapshot(() => assert.ok(repository.get('suggestion', 'suggestion-one')))
    const [key, record] = [...adapter.records.entries()][0]!
    assert.ok(record.kind === 'suggestion')
    adapter.records.set(key, { ...record, text: 'Changed without a committed manifest' })
    assert.throws(() => repository.readSnapshot(() => repository.get('suggestion', 'suggestion-one')), { code: 'reference-unavailable' })
    adapter.records.set(key, record)
    assert.equal(repository.readSnapshot(() => repository.get('suggestion', 'suggestion-one'))?.text, 'Saved content')
  } finally { await repository.close() }
})

test('a failed manifest keeps physical dependencies invisible to read scopes until the original commit succeeds', async () => {
  const { adapter, repository, commit } = setup()
  try {
    adapter.failNextManifest = true
    await assert.rejects(commit(0, 'retryable'), { code: 'storage-commit-failed' })
    assert.equal(adapter.records.size, 1)
    repository.readSnapshot(() => {
      assert.equal(repository.get('suggestion', 'suggestion-one'), undefined)
      assert.deepEqual(repository.list('suggestion'), [])
      assert.equal(repository.manifest('suggestions'), undefined)
    })
    await commit(0, 'retryable')
    assert.equal(repository.readSnapshot(() => repository.get('suggestion', 'suggestion-one'))?.text, 'Saved content')
  } finally { await repository.close() }
})

test('manifest retries publish after a temporary EPERM and preserve the checkpoint on exhaustion', async t => {
  const adapter = new MemoryDomainAdapter()
  const repository = new DomainRepository('snapshot-profile', adapter, () => ({ attempts: 3, delayMs: 1 }))
  t.after(() => repository.close())
  const writeManifest = adapter.writeManifest.bind(adapter)
  let failures = 2
  const writes = t.mock.method(adapter, 'writeManifest', async (manifest: Parameters<typeof writeManifest>[0]) => {
    if (failures > 0) {
      failures--
      throw Object.assign(new Error('Injected replacement failure'), { code: 'EPERM' })
    }
    await writeManifest(manifest)
  })
  const commit = (expectedRevision: number, text: string) => repository.commit({ aggregateId: 'suggestions', expectedRevision, operationId: text, request: { text }, records: [suggestion(text)], state: { text } })
  assert.deepEqual(await commit(0, 'acknowledged'), { revision: 1, state: { text: 'acknowledged' } })
  assert.equal(writes.mock.callCount(), 3)

  failures = 4
  await assert.rejects(commit(1, 'unacknowledged'), { code: 'storage-commit-failed', retryable: true, storage: { operation: 'manifest', code: 'EPERM', attempts: 4, disposition: 'retryable' } })
  assert.equal(writes.mock.callCount(), 7)
  assert.equal(repository.receipt('unacknowledged'), undefined)
  assert.equal(repository.get('suggestion', 'suggestion-one')?.text, 'acknowledged')
  assert.equal(adapter.commits.get('suggestions')?.revision, 1)
  assert.deepEqual(adapter.commits.get('suggestions')?.state, { text: 'acknowledged' })
})

test('absence in an empty read scope does not hide a record published before the next scope', async () => {
  const { repository, commit } = setup()
  try {
    repository.readSnapshot(() => {
      assert.equal(repository.get('suggestion', 'suggestion-one'), undefined)
      assert.deepEqual(repository.list('suggestion'), [])
    })
    await commit(0, 'now-present')
    assert.equal(repository.readSnapshot(() => repository.get('suggestion', 'suggestion-one'))?.text, 'Saved content')
    assert.equal(repository.get('suggestion', 'suggestion-one')?.text, 'Saved content')
  } finally { await repository.close() }
})

test('revision reads reuse the current snapshot without another manifest enumeration', async () => {
  const { adapter, repository, commit } = setup()
  try {
    await commit(0, 'initial')
    const expected = repository.revisionDigest()
    adapter.resetReads()
    repository.readSnapshot(() => {
      assert.equal(repository.revisionDigest(), expected)
      assert.equal(repository.readSnapshot(() => repository.revisionDigest()), expected)
      assert.equal(adapter.manifestReads, 1)
    })
    assert.equal(repository.revisionDigest(), expected)
    assert.equal(adapter.manifestReads, 2, 'the revision identity is retained only inside its synchronous read')
  } finally { await repository.close() }
})

test('snapshot exit and exceptions release revision identities before the next commit is observed', async () => {
  const { adapter, repository, commit } = setup()
  try {
    await commit(0, 'initial')
    const initial = repository.readSnapshot(() => repository.revisionDigest()), failure = new Error('Failed revision read')
    assert.throws(() => repository.readSnapshot(() => { assert.equal(repository.revisionDigest(), initial); throw failure }), error => error === failure)
    await commit(1, 'next-revision', 'Updated content')
    const expected = repository.revisionDigest()
    assert.notEqual(expected, initial)
    adapter.resetReads()
    repository.readSnapshot(() => {
      assert.equal(repository.revisionDigest(), expected)
      assert.equal(repository.get('suggestion', 'suggestion-one')?.text, 'Updated content')
      assert.equal(adapter.manifestReads, 1)
    })
  } finally { await repository.close() }
})

test('filtered manifest reads clone only matching aggregates and keep unfiltered reads complete', async context => {
  const { adapter, repository, commit } = setup()
  try {
    await commit(0, 'initial')
    adapter.commits.set('task-history-hidden:example', { schemaVersion: 1, profileId: 'snapshot-profile', aggregateId: 'task-history-hidden:example', revision: 1, records: [], state: { runId: 'example', hidden: true }, receipts: {} })
    const originalClone = structuredClone, clonedArrays: number[] = []
    context.mock.method(globalThis, 'structuredClone', <T>(value: T): T => { if (Array.isArray(value)) clonedArrays.push(value.length); return originalClone(value) })
    const filtered = repository.manifests('task-history-hidden:')
    assert.deepEqual(clonedArrays, [1], 'unrelated record pointers and request receipts must be filtered before cloning')
    assert.deepEqual(filtered.map(row => row.aggregateId), ['task-history-hidden:example'])
    filtered[0]!.state = {}
    assert.deepEqual(repository.manifest('task-history-hidden:example')?.state, { runId: 'example', hidden: true })
    assert.equal(repository.manifests().length, 2)
  } finally { await repository.close() }
})
