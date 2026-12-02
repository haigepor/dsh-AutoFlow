import assert from 'node:assert/strict'
import { test } from 'node:test'
import { defineDomain } from '@deepseek-ai/dsh-storage-domain'
import { StorageError } from '@deepseek-ai/dsh-storage'
import { z } from 'zod'
import { contentDigest, DomainRepository, MemoryDomainAdapter, StorageDomainAdapter } from '../src/domain/repository.ts'
import { requestSchema, selectionSchema, suggestionSchema, type CuratorRecord } from '../src/shared/model.ts'
import { storageFixture } from './helpers/storage-fixture.ts'

const createdAt = '2026-01-01T00:00:00.000Z'
const profileId = 'repository-scopes'
const aggregateId = 'run:target'

function request(owner: string, id: string, runId = 'target') {
  return requestSchema.parse({ schemaVersion: 1, profileId: owner, id, createdAt, kind: 'request', runId,
    state: 'committed', requestDigest: contentDigest(id), data: { texts: [id] } })
}

function suggestion(owner: string, text: string) {
  return suggestionSchema.parse({ schemaVersion: 1, profileId: owner, createdAt, id: 'revision', kind: 'suggestion', status: 'pending',
    author: { kind: 'agent', sourceId: 'fixture' }, text, feedbackIds: [] })
}

function recordKey(record: CuratorRecord): string {
  return `${record.kind}-${contentDigest(record).slice(10)}`
}

test('scoped reads return ascending independent results and skip other runs', async t => {
  const adapter = new MemoryDomainAdapter(), repository = new DomainRepository(profileId, adapter)
  t.after(() => repository.close())
  const records = [request(profileId, 'z-target'), request(profileId, 'a-target'), request(profileId, 'b-target')]
  const unrelated = Array.from({ length: 149 }, (_, index) => request(profileId, `unrelated-${index}`, `other-${index}`))
  await repository.commit({ aggregateId, expectedRevision: 0, operationId: 'seed-target', request: {}, records, state: {} })
  for (const row of unrelated) {
    await repository.commit({ aggregateId: `run:${row.runId}`, expectedRevision: 0, operationId: row.id, request: {}, records: [row], state: {} })
  }
  const readRecord = t.mock.method(adapter, 'readRecord')
  assert.equal(repository.ownerOf('request', 'a-target'), aggregateId)
  assert.equal(repository.ownerOf('request', 'absent'), undefined)
  assert.deepEqual(repository.recordIdsIn(aggregateId, 'request'), ['a-target', 'b-target', 'z-target'])
  assert.deepEqual(repository.recordIdsIn('run:absent', 'request'), [])
  assert.deepEqual(repository.listIn('run:absent', 'request'), [])
  assert.equal(repository.findIn('run:absent', 'request', () => true), undefined)
  assert.deepEqual(repository.projectIn('run:absent', 'request', row => row.data), [])
  assert.equal(readRecord.mock.callCount(), 0)
  repository.readSnapshot(() => {
    const first = repository.findIn(aggregateId, 'request', () => true)
    assert.equal(first?.id, 'a-target')
    assert.equal(readRecord.mock.callCount(), 1)
    assert.ok(first)
    first.data = 'mutated clone'
    const projected = repository.projectIn(aggregateId, 'request', (row, digest) => row.id === 'z-target' ? undefined : { data: row.data, digest })
    assert.deepEqual(projected.map(row => row.data), [{ texts: ['a-target'] }, { texts: ['b-target'] }])
    assert.equal(projected[0]?.digest, contentDigest(records[1]))
    projected[0]!.data = 'mutated projection'
    assert.deepEqual(repository.listIn(aggregateId, 'request'), [records[1], records[2], records[0]])
    assert.equal(readRecord.mock.callCount(), 3)
  })
  assert.deepEqual(readRecord.mock.calls.map(call => call.arguments[0]), [records[1], records[2], records[0]].map(row => recordKey(row!)))
  adapter.records.delete(recordKey(records[1]!))
  assert.throws(() => repository.findIn(aggregateId, 'request', () => true), { code: 'reference-unavailable' })
})

test('scoped lazy reads verify bodies without reading unrelated physical files', async t => {
  const f = await storageFixture()
  t.after(f.cleanup)
  const reads: string[] = []
  const openUnit = f.backend.kv.open.bind(f.backend.kv)
  f.backend.kv.open = async descriptor => {
    const unit = await openUnit(descriptor)
    const read = unit.readRecordSync?.bind(unit)
    if (read && descriptor.name.endsWith('_delta_v1')) {
      unit.readRecordSync = (table, key) => {
        if (table === 'records') reads.push(key)
        return read(table, key)
      }
    }
    return unit
  }
  const target = [request(f.profileId, 'b'), request(f.profileId, 'a')]
  let opened = await f.open()
  await opened.repository.commit({ aggregateId, expectedRevision: 0, operationId: 'target', request: {}, records: target, state: {} })
  await opened.repository.commit({ aggregateId: 'run:other', expectedRevision: 0, operationId: 'other', request: {}, records: [request(f.profileId, 'other', 'other')], state: {} })
  await opened.close()
  reads.length = 0
  opened = await f.open()
  assert.equal(opened.repository.ownerOf('request', 'a'), aggregateId)
  assert.deepEqual(opened.repository.recordIdsIn(aggregateId, 'request'), ['a', 'b'])
  assert.deepEqual(reads, [])
  const first = opened.repository.findIn(aggregateId, 'request', () => true)
  assert.deepEqual(first, target[1])
  assert.deepEqual(reads, [recordKey(target[1]!)])
  assert.deepEqual(opened.repository.projectIn(aggregateId, 'request', row => row.data), [{ texts: ['a'] }, { texts: ['b'] }])
  assert.deepEqual(opened.repository.listIn(aggregateId, 'request'), [target[1], target[0]])
  assert.deepEqual(reads, [recordKey(target[1]!), recordKey(target[0]!)])
})

test('indexed checkpoints publish after acknowledgment and retire pruned receipts', async t => {
  const f = await storageFixture()
  t.after(f.cleanup)
  const openUnit = f.backend.kv.open.bind(f.backend.kv)
  let failManifest = false
  f.backend.kv.open = async descriptor => {
    const unit = await openUnit(descriptor), put = unit.putRecord.bind(unit)
    unit.putRecord = async (table, key, value) => {
      if (failManifest && table === 'manifests') throw Object.assign(new Error('temporarily unavailable'), { code: 'EPERM' })
      return put(table, key, value)
    }
    return unit
  }
  const { repository } = await f.open()
  const first = suggestion(f.profileId, 'initial'), second = suggestion(f.profileId, 'next')
  const chosen = selectionSchema.parse({ schemaVersion: 1, profileId: f.profileId, createdAt, id: 'chosen', kind: 'selection', runId: 'target',
    imageVersionId: 'image', assessmentId: 'review', qualification: 'auto-qualified', rank: 0, warnings: [] })
  const commit = (expectedRevision: number, operationId: string, records: CuratorRecord[], pruneReceipts = false) =>
    repository.commit({ aggregateId, expectedRevision, operationId, request: { operationId }, records, state: { operationId }, pruneReceipts })
  const initialDigest = repository.revisionDigest()
  assert.deepEqual(await commit(0, 'first', [first, chosen]), { revision: 1, state: { operationId: 'first' } })
  const firstDigest = repository.revisionDigest()
  assert.notEqual(initialDigest, firstDigest)
  assert.deepEqual(repository.recordIds('selection'), [chosen.id])
  assert.deepEqual(await commit(0, 'first', [first]), { revision: 1, state: { operationId: 'first' } })
  await assert.rejects(commit(1, 'replace-immutable', [{ ...chosen, rank: 1 }]), { code: 'constraint-conflict' })
  await assert.rejects(repository.commit({ aggregateId: 'another-owner', expectedRevision: 0, operationId: 'wrong-owner', request: {}, records: [first], state: {} }), { code: 'constraint-conflict' })
  failManifest = true
  await assert.rejects(commit(1, 'next', [second], true), { code: 'storage-commit-failed' })
  assert.equal(repository.revisionDigest(), firstDigest)
  assert.equal(repository.receipt('next'), undefined)
  assert.equal(repository.get('suggestion', first.id)?.text, 'initial')
  failManifest = false
  assert.deepEqual(await commit(1, 'next', [second], true), { revision: 2, state: { operationId: 'next' } })
  assert.notEqual(repository.revisionDigest(), firstDigest)
  assert.equal(repository.receipt('next')?.revision, 2)
  assert.equal(repository.receipt('first'), undefined)
  assert.equal(repository.get('suggestion', first.id)?.text, 'next')
  assert.equal(repository.ownerOf('selection', chosen.id), aggregateId)
})

test('cached history honors unknown durable state and closed storage', async t => {
  const f = await storageFixture()
  t.after(f.cleanup)
  const openUnit = f.backend.kv.open.bind(f.backend.kv)
  let failManifest = false
  f.backend.kv.open = async descriptor => {
    const unit = await openUnit(descriptor), put = unit.putRecord.bind(unit)
    unit.putRecord = async (table, key, value) => {
      if (failManifest && table === 'manifests') throw new StorageError('unknown-state', 'injected unknown durable state')
      return put(table, key, value)
    }
    return unit
  }
  const opened = await f.open(), repository = opened.repository
  const commit = (expectedRevision: number, operationId: string) => repository.commit({ aggregateId, expectedRevision, operationId, request: {}, records: [], state: {} })
  await commit(0, 'initial')
  assert.equal(repository.manifestState(aggregateId)?.revision, 1)
  failManifest = true
  await assert.rejects(commit(1, 'unknown'), { code: 'storage-commit-failed' })
  assert.throws(() => repository.manifestState(aggregateId), { code: 'unknown-state' })
  assert.throws(() => repository.recordIdsIn(aggregateId, 'request'), { code: 'unknown-state' })
  await assert.rejects(commit(1, 'another'), { code: 'unknown-state' })
  await opened.close()
  assert.throws(() => repository.recordIdsIn(aggregateId, 'request'), { code: 'closed' })
})

test('failed record eviction after manifest durability keeps the commit visible and replayable', async t => {
  const f = await storageFixture()
  t.after(f.cleanup)
  const base = await f.facility.open(f.source)
  const incremental = await f.facility.open(defineDomain({ name: `${f.source.name}_delta_v1`, version: 1, layout: 'per-record',
    global: { schema: z.strictObject({ profileId: z.literal(f.profileId), baseDigest: z.string().nullable() }), initial: { profileId: f.profileId, baseDigest: null as string | null } },
    tables: { ...f.source.tables, records: { ...f.source.tables.records, loading: 'manual' } } }))
  const records = incremental.table('records')
  const repository = new DomainRepository(f.profileId, new StorageDomainAdapter(base, incremental))
  const first = suggestion(f.profileId, 'initial'), next = suggestion(f.profileId, 'next')
  const commit = (expectedRevision: number, record: typeof first) => repository.commit({ aggregateId, expectedRevision, operationId: record.text,
    request: { text: record.text }, state: { text: record.text }, records: [record] })
  await commit(0, first)
  const release = t.mock.method(records, 'release', async (_keys: string[]) => { throw new Error('injected cache eviction failure') })
  assert.deepEqual(await commit(1, next), { revision: 2, state: { text: 'next' } })
  assert.deepEqual(release.mock.calls.map(call => call.arguments[0]), [[recordKey(first)]])
  assert.equal(repository.get('suggestion', next.id)?.text, 'next')
  assert.equal(repository.receipt('next')?.revision, 2)
  assert.deepEqual(await commit(1, next), { revision: 2, state: { text: 'next' } })
  assert.equal(release.mock.callCount(), 1)
  await repository.close()
})

test('filtered reads clone matches and short-circuit in stable ID order', async t => {
  const adapter = new MemoryDomainAdapter(), repository = new DomainRepository(profileId, adapter)
  t.after(() => repository.close())
  const rows = ['c', 'a', 'b'].map(id => request(profileId, id))
  await repository.commit({ aggregateId, expectedRevision: 0, operationId: 'filter', request: {}, records: rows, state: {} })
  const read = t.mock.method(adapter, 'readRecord')
  assert.equal(repository.some('request', row => row.id === 'a'), true)
  assert.equal(read.mock.callCount(), 1)
  const match = repository.find('request', row => row.id >= 'b')
  assert.equal(match?.id, 'b')
  assert.equal(read.mock.callCount(), 3)
  assert.ok(match)
  match.data = 'changed'
  assert.deepEqual(repository.filter('request', row => row.id !== 'a'), [rows[2], rows[0]])
  assert.deepEqual(repository.projectAll('request', (row, digest) => row.id === 'b' ? digest : undefined), [contentDigest(rows[2])])
})

test('overlapping prefetches hold cold records until the last reader releases them', async t => {
  const f = await storageFixture()
  t.after(f.cleanup)
  const openUnit = f.backend.kv.open.bind(f.backend.kv)
  let synchronousReads = 0
  const firstLoad = Promise.withResolvers<void>(), continueLoad = Promise.withResolvers<void>()
  let gate = false
  f.backend.kv.open = async descriptor => {
    const unit = await openUnit(descriptor)
    if (!descriptor.name.endsWith('_delta_v1')) return unit
    const load = unit.loadSelected?.bind(unit), read = unit.readRecordSync?.bind(unit)
    if (load) unit.loadSelected = async selection => {
      if (gate && selection.records?.length) {
        gate = false
        firstLoad.resolve()
        await continueLoad.promise
      }
      return load(selection)
    }
    if (read) unit.readRecordSync = (table, key) => {
      if (table === 'records') synchronousReads++
      return read(table, key)
    }
    return unit
  }
  let opened = await f.open()
  const rows = ['cold', 'warm'].map(id => request(f.profileId, id))
  await opened.repository.commit({ aggregateId, expectedRevision: 0, operationId: 'shared-lease', request: {}, records: rows, state: {} })
  await opened.close()
  opened = await f.open()
  const { repository } = opened
  assert.equal(repository.get('request', 'warm')?.id, 'warm')
  const baseline = synchronousReads
  gate = true
  const first = repository.hydrateAggregates([aggregateId], ['request'])
  await firstLoad.promise
  const second = repository.hydrateAggregates([aggregateId], ['request'])
  continueLoad.resolve()
  const [firstKeys, secondKeys] = await Promise.all([first, second])
  assert.deepEqual(firstKeys, [recordKey(rows[0]!)])
  assert.deepEqual(secondKeys, firstKeys)
  await repository.releaseRecordKeys(firstKeys)
  assert.equal(repository.get('request', 'cold')?.id, 'cold')
  assert.equal(synchronousReads, baseline)
  await repository.releaseRecordKeys(secondKeys)
  assert.equal(repository.get('request', 'warm')?.id, 'warm')
  assert.equal(synchronousReads, baseline)
  assert.equal(repository.get('request', 'cold')?.id, 'cold')
  assert.equal(synchronousReads, baseline + 1)
})

test('a cancelled or failed prefetch releases records read by earlier chunks', async t => {
  const f = await storageFixture()
  t.after(f.cleanup)
  const openUnit = f.backend.kv.open.bind(f.backend.kv)
  const controller = new AbortController()
  const fault = new Error('fixture prefetch failure')
  let mode: 'abort' | 'fail' | undefined
  let selectedReads = 0, synchronousReads = 0
  f.backend.kv.open = async descriptor => {
    const unit = await openUnit(descriptor)
    if (!descriptor.name.endsWith('_delta_v1')) return unit
    const load = unit.loadSelected?.bind(unit), read = unit.readRecordSync?.bind(unit)
    if (load) unit.loadSelected = async selection => {
      if (selection.records?.length && mode) {
        selectedReads++
        if (mode === 'fail' && selectedReads === 2) throw fault
        if (mode === 'abort') controller.abort()
      }
      return load(selection)
    }
    if (read) unit.readRecordSync = (table, key) => {
      if (table === 'records') synchronousReads++
      return read(table, key)
    }
    return unit
  }
  let opened = await f.open()
  const rows = ['a', 'b'].map(id => request(f.profileId, id))
  await opened.repository.commit({ aggregateId, expectedRevision: 0, operationId: 'cancel-prefetch', request: {}, records: rows, state: {} })
  await opened.close()
  for (const failure of ['abort', 'fail'] as const) {
    opened = await f.open()
    mode = failure; selectedReads = 0
    const baseline = synchronousReads
    await assert.rejects(opened.repository.hydrateAggregates([aggregateId], ['request'], 1, failure === 'abort' ? controller.signal : undefined), failure === 'abort' ? { name: 'AbortError' } : fault)
    assert.equal(selectedReads, failure === 'abort' ? 1 : 2)
    assert.equal(opened.repository.get('request', 'a')?.id, 'a')
    assert.equal(synchronousReads, baseline + 1)
    await opened.close()
  }
})
