import { describe, it, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  DomainRepository, MemoryDomainAdapter, contentDigest, curatorDomainSpecFor, acquireProfileWriter, type CommitInput,
} from '../src/domain/repository.ts'
import { recordSchema, assetSchema, imageVersionSchema, suggestionSchema } from '../src/shared/model.ts'
import { CuratorDomain } from '../src/domain/curator.ts'
import { storageFixture } from './helpers/storage-fixture.ts'

const now = '2026-10-23T00:00:00.000Z'
const base = { schemaVersion: 1 as const, profileId: 'profile-a', createdAt: now }
function setup() {
  const adapter = new MemoryDomainAdapter()
  const repository = new DomainRepository('profile-a', adapter)
  return { adapter, repository }
}
async function addImage(repository: DomainRepository, name = 'a', sessionId?: string) {
  const asset = assetSchema.parse({ ...base, kind: 'asset', id: `asset-${name}`, familyId: `family-${name}`, source: { kind: 'local-import', description: name }, access: sessionId ? { kind: 'session-run', sessionId } : { kind: 'profile-library' }, exportPermission: 'references-only', groupingStatus: 'confirmed' })
  const image = imageVersionSchema.parse({ ...base, kind: 'imageVersion', id: `image-${name}`, assetId: asset.id, versionKind: 'normalized', blob: { digest: 'a'.repeat(64), byteLength: 5, mime: 'image/png', storageRef: `blob-${name}` }, geometry: { width: 2000, height: 2000, colorSpace: 'srgb', processorVersion: 'fixture-1' } })
  await repository.commit({ aggregateId: `media:${name}`, expectedRevision: 0, operationId: `import-${name}`, request: { name }, records: [asset, image], state: { imageId: image.id } })
  return { asset, image }
}
describe('aggregate publication', () => {
  it('hides dependencies after a failed manifest and retries exactly once', async () => {
    const { adapter, repository } = setup()
    adapter.failNextManifest = true
    const command: CommitInput = { aggregateId: 'test', expectedRevision: 0, operationId: 'operation-a', request: { name: 'A' }, records: [suggestionSchema.parse({ ...base, kind: 'suggestion', id: 'suggestion-a', status: 'pending', author: { kind: 'agent', sourceId: 'agent-a' }, text: 'A', feedbackIds: [] })], state: { resultId: 'suggestion-a' } }
    await assert.rejects(repository.commit(command), { code: 'storage-commit-failed' })
    assert.deepEqual(repository.list('suggestion'), [])
    const reopened = new DomainRepository('profile-a', adapter)
    assert.deepEqual(reopened.list('suggestion'), [])
    const first = await reopened.commit(command)
    assert.deepEqual(await reopened.commit(command), first)
    assert.equal(reopened.list('suggestion').length, 1)
    await assert.rejects(reopened.commit({ ...command, request: { name: 'B' } }), { code: 'operation-conflict' })
  })
  it('admits only one writer at an expected revision', async () => {
    const { repository } = setup()
    const results = await Promise.allSettled(['a', 'b'].map(operationId => repository.commit({ aggregateId: 'test', expectedRevision: 0, operationId, request: { operationId }, records: [], state: {} })))
    assert.equal(results.filter(result => result.status === 'fulfilled').length, 1)
    assert.equal(results.filter(result => result.status === 'rejected').length, 1)
  })
  it('hashes objects canonically without ignoring array order', () => {
    assert.equal(contentDigest({ a: 1, b: 2 }), contentDigest({ b: 2, a: 1 }))
    assert.notEqual(contentDigest([1, 2]), contentDigest([2, 1]))
    assert.match(curatorDomainSpecFor('profile-a').name, /^[a-z][a-z0-9_]*$/)
    assert.notEqual(curatorDomainSpecFor('profile-a').name, curatorDomainSpecFor('profile-b').name)
  })
  it('rejects cross-profile records, unknown schemas and unknown tagged values', async () => {
    const { repository } = setup()
    const invalid: CommitInput = { aggregateId: 'a', operationId: 'a', expectedRevision: 0, request: {}, records: [suggestionSchema.parse({ ...base, profileId: 'other', kind: 'suggestion', id: 'a', status: 'pending', author: { kind: 'agent', sourceId: 'a' }, text: 'a', feedbackIds: [] })], state: {} }
    await assert.rejects(repository.commit(invalid), { code: 'owner-denied' })
    assert.equal(recordSchema.safeParse({ ...invalid.records[0], profileId: 'profile-a', schemaVersion: 2 }).success, false)
    assert.equal(recordSchema.safeParse({ ...invalid.records[0], profileId: 'profile-a', status: 'invented' }).success, false)
  })
  it('refuses replacing immutable asset ownership while preserving committed bytes', async () => {
    const { repository } = setup()
    const { asset } = await addImage(repository)
    await assert.rejects(repository.commit({ aggregateId: 'media:a', expectedRevision: 1, operationId: 'rewrite-asset', request: {}, records: [{ ...asset, access: { kind: 'session-run', sessionId: 'other' } }], state: {} }), { code: 'constraint-conflict' })
    assert.deepEqual(repository.get('asset', asset.id), asset)
  })
  it('rejects a second profile writer and allows takeover after release', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'visual-curator-domain-'))
    try {
      const first = await acquireProfileWriter(join(directory, 'writer'))
      await assert.rejects(acquireProfileWriter(join(directory, 'writer')), { code: 'writer-occupied' })
      await first()
      const second = await acquireProfileWriter(join(directory, 'writer'))
      await second()
    } finally { await rm(directory, { recursive: true, force: true }) }
  })
  it('prunes superseded receipts on request and reads manifest state without cloning receipt history', async () => {
    const { repository } = setup()
    await repository.commit({ aggregateId: 'checkpoint:a', expectedRevision: 0, operationId: 'op-1', request: { step: 1 }, records: [], state: { step: 1 }, pruneReceipts: true })
    await repository.commit({ aggregateId: 'checkpoint:a', expectedRevision: 1, operationId: 'op-2', request: { step: 2 }, records: [], state: { step: 2 }, pruneReceipts: true })
    const manifest = repository.manifest('checkpoint:a')
    assert.deepEqual(Object.keys(manifest?.receipts ?? {}), ['op-2'])
    assert.deepEqual(await repository.commit({ aggregateId: 'checkpoint:a', expectedRevision: 1, operationId: 'op-2', request: { step: 2 }, records: [], state: { step: 2 }, pruneReceipts: true }), { revision: 2, state: { step: 2 } })
    await assert.rejects(repository.commit({ aggregateId: 'checkpoint:a', expectedRevision: 1, operationId: 'op-2', request: { step: 9 }, records: [], state: { step: 9 }, pruneReceipts: true }), { code: 'operation-conflict' })
    const state = repository.manifestState('checkpoint:a')
    assert.deepEqual(state, { aggregateId: 'checkpoint:a', revision: 2, state: { step: 2 } })
    ;(state!.state as { step: number }).step = 999
    assert.deepEqual(repository.manifestState('checkpoint:a')?.state, { step: 2 })
    assert.deepEqual(repository.manifestStates('checkpoint:').map(item => item.aggregateId), ['checkpoint:a'])
  })
  it('prunes replaced incremental record files on demand and serves verified reads after reopen', async () => {
    const fixture = await storageFixture('json')
    try {
      const opened = await fixture.open()
      const first = suggestionSchema.parse({ schemaVersion: 1, profileId: fixture.profileId, createdAt: now, kind: 'suggestion', id: 'sug-1', status: 'pending', author: { kind: 'agent', sourceId: 'agent-a' }, text: 'v1', feedbackIds: [] })
      const second = suggestionSchema.parse({ ...first, text: 'v2' })
      await opened.repository.commit({ aggregateId: 'sug:1', expectedRevision: 0, operationId: 'op-v1', request: { v: 1 }, records: [first], state: { v: 1 }, pruneReceipts: true })
      await opened.repository.commit({ aggregateId: 'sug:1', expectedRevision: 1, operationId: 'op-v2', request: { v: 2 }, records: [second], state: { v: 2 }, pruneReceipts: true })
      assert.equal(opened.repository.get('suggestion', 'sug-1')?.text, 'v2')
      assert.equal(opened.repository.project('suggestion', 'sug-1', record => record.text), 'v2')
      assert.equal(await opened.repository.pruneOrphanRecords(), 1)
      const recordsDir = join(fixture.root, `${fixture.source.name}_delta_v1`, 'records')
      const files = (await readdir(recordsDir)).filter(name => name.endsWith('.json'))
      assert.equal(files.length, 1)
      await opened.close()
      const reopened = await fixture.open()
      assert.equal(reopened.repository.get('suggestion', 'sug-1')?.text, 'v2')
      assert.deepEqual(Object.keys(reopened.repository.manifest('sug:1')?.receipts ?? {}), ['op-v2'])
      await reopened.close()
    } finally { await fixture.cleanup() }
  })
})


test('historical Session image reads require matching ownership', async () => {
  const { repository } = setup()
  const { image, asset } = await addImage(repository, 'private', 'session-a')
  const domain = new CuratorDomain('profile-a', repository)
  const owner = { kind: 'human' as const, id: 'human-a', profileId: 'profile-a', sessionId: 'session-a' }
  assert.deepEqual(domain.authorizedImage(image.id, owner), { image, asset })
  assert.throws(() => domain.authorizedImage(image.id, { ...owner, sessionId: 'session-b' }), { code: 'owner-denied' })
  assert.throws(() => domain.authorizedImage(image.id, { ...owner, profileId: 'profile-b' }), { code: 'owner-denied' })
  await domain.close()
})
