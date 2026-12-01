/** Real isolated files verify quota ownership and intentional saved-image removal. */
import test from 'node:test'
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { serviceFixture } from './helpers/service-fixture.ts'
import { importedRecords } from '../src/host/imports.ts'
import { imageStorageCatalogSchema, imageStorageCleanedSchema, imageStorageViewSchema } from '../src/shared/image-storage.ts'

test('the saved image quota becomes the live storage quota without restarting', async () => {
  const f = await serviceFixture()
  try {
    await f.service.initialize()
    await f.files.importBytes(f.referenceImage)
    f.service.updateConfiguration({ ...f.service.config, limits: { ...f.service.config.limits, maxStorageBytes: 20 * 1024 ** 3 } })
    const view = imageStorageViewSchema.parse(await f.action('image-storage-read'))
    assert.equal(view.limitBytes, 20 * 1024 ** 3)
    assert.equal(f.files.limits.maxStorageBytes, f.service.config.limits.maxStorageBytes)
    assert.equal(f.files.limits.maxFileBytes, f.service.config.limits.maxImportBytes)
  } finally { await f.cleanup() }
})

test('saved originals require both confirmations and a current inventory before selected deletion', async () => {
  const f = await serviceFixture()
  try {
    await f.service.initialize()
    const first = await f.files.importBytes(f.referenceImage), second = await f.files.importBytes(f.http.image)
    const records = importedRecords(f.profileId, f.actor, first, { kind: 'local-import', description: 'Confirmed original' }, 'bytes-allowed')
    await f.repository.commit({ aggregateId: 'kept-history', expectedRevision: 0, operationId: 'kept-history', request: {}, records: records.records, state: {} })
    const catalog = imageStorageCatalogSchema.parse(await f.action('image-storage-files', {}))
    const selected = catalog.items.find(file => file.id === first.originalBlob.digest)
    assert(selected?.original)
    await assert.rejects(f.action('image-storage-delete', { revision: catalog.revision, ids: [selected.id], confirm: true }))
    await assert.rejects(f.action('image-storage-delete', { revision: catalog.revision, ids: [selected.id], confirm: true, confirmation: 'cancel' }))
    await assert.rejects(f.action('image-storage-delete', { revision: catalog.revision, ids: ['0'.repeat(64)], confirm: true, confirmation: 'DELETE' }))
    assert.deepEqual(await f.files.read(first.originalBlob), f.referenceImage)
    const after = imageStorageCleanedSchema.parse(await f.action('image-storage-delete', { revision: catalog.revision, ids: [selected.id], confirm: true, confirmation: 'DELETE' }))
    assert.equal(after.freedFiles, 1)
    await assert.rejects(f.files.read(first.originalBlob))
    assert.deepEqual(await f.files.read(second.originalBlob), f.http.image)
    assert.equal(f.repository.list('imageVersion').length, records.records.filter(record => record.kind === 'imageVersion').length)
    await assert.rejects(f.action('image-storage-delete', { revision: catalog.revision, all: true, confirm: true, confirmation: 'DELETE' }))
  } finally { await f.cleanup() }
})

test('full clear removes only configured-directory image blobs and preserves owner and history records', async () => {
  const f = await serviceFixture()
  try {
    await f.service.initialize()
    const image = await f.files.importBytes(f.referenceImage)
    const records = importedRecords(f.profileId, f.actor, image, { kind: 'local-import', description: 'Clear consent' }, 'bytes-allowed')
    await f.repository.commit({ aggregateId: 'clear-history', expectedRevision: 0, operationId: 'clear-history', request: {}, records: records.records, state: {} })
    const before = imageStorageCatalogSchema.parse(await f.action('image-storage-files', {}))
    const after = imageStorageCleanedSchema.parse(await f.action('image-storage-delete', { revision: before.revision, all: true, confirm: true, confirmation: 'DELETE' }))
    assert.equal(after.freedFiles, before.total)
    assert.equal((await f.files.storageFiles()).length, 0)
    assert(f.repository.manifest('clear-history'))
    assert.equal(imageStorageCatalogSchema.parse(await f.action('image-storage-files', {})).total, 0)
    const imported = await f.files.importBytes(f.referenceImage)
    assert.deepEqual(await f.files.read(imported.originalBlob), f.referenceImage)
  } finally { await f.cleanup() }
})

test('profile storage previews include unreferenced saved images without borrowing a Session grant', async () => {
  const f = await serviceFixture()
  try {
    await f.service.initialize()
    const image = await f.files.importBytes(f.referenceImage)
    const url = `https://local.example/api/visual-curator/resource?storageFileId=${image.originalBlob.digest}`
    const full = await f.service.resource(new Request(url))
    assert.equal(full.status, 200)
    assert.equal(full.headers.get('content-type'), 'image/png')
    assert.deepEqual(Buffer.from(await full.arrayBuffer()), f.referenceImage)
    const thumbnail = await f.service.resource(new Request(`${url}&preview=thumbnail`))
    assert.equal(thumbnail.status, 200)
    const metadata = await sharp(Buffer.from(await thumbnail.arrayBuffer())).metadata()
    assert.equal(metadata.format, 'webp')
    assert.equal(metadata.width, 400)
    assert.equal((await f.service.resource(new Request(`${url}&sessionToken=not-a-storage-grant`))).status, 400)
    assert.equal((await f.service.resource(new Request(`${url}&imageVersionId=other-session`))).status, 400)
    assert.equal((await f.service.resource(new Request('https://local.example/api/visual-curator/resource?storageFileId=../../outside'))).status, 404)
    assert.equal((await f.service.resource(new Request(`https://local.example/api/visual-curator/resource?storageFileId=${'0'.repeat(64)}`))).status, 404)
  } finally { await f.cleanup() }
})

test('whole-library selection can exclude a saved original while removing the other files', async () => {
  const f = await serviceFixture()
  try {
    await f.service.initialize()
    const kept = await f.files.importBytes(f.referenceImage)
    await f.files.importBytes(f.http.image)
    const catalog = imageStorageCatalogSchema.parse(await f.action('image-storage-files'))
    const result = imageStorageCleanedSchema.parse(await f.action('image-storage-delete', { revision: catalog.revision, all: true, excludeIds: [kept.originalBlob.digest], confirm: true, confirmation: 'DELETE' }))
    assert.equal(result.freedFiles, catalog.total - 1)
    assert.deepEqual(await f.files.read(kept.originalBlob), f.referenceImage)
    assert.equal((await f.files.storageFiles()).length, 1)
  } finally { await f.cleanup() }
})
