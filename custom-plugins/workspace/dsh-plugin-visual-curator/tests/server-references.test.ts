/** The real workbench data and resource routes consume an isolated rating service. */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readFile, readdir, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { z } from 'zod'
import { contentDigest } from '../src/domain/repository.ts'
import { ServerReferences } from '../src/host/server-references.ts'
import type { HttpClient } from '../src/media/network.ts'
import { imageVersionSchema, type Json } from '../src/shared/model.ts'
import { groupServerReferences, serverReferenceCatalogSchema, serverReferenceCredential, serverReferenceReceiptSchema } from '../src/shared/server-references.ts'
import { serviceFixture } from './helpers/service-fixture.ts'
import { storageFixture } from './helpers/storage-fixture.ts'

const bucket = 'https://shengbo-xjp.oss-ap-southeast-1.aliyuncs.com'
const host = 'https://workbench.example.test'
const token = 'fixture-feedback-token'
const row = (id: string, grade: string | null, score: string) => ({ item_id: id, type_name: 'Fixture', img_url: bucket + '/' + id + '.png', grade, avg_score: score })
const reply = (value: unknown) => ({ status: 200, headers: {}, bytes: Buffer.from(JSON.stringify(value)) })

async function fixture() {
  const rows = [
    row('selected', 'S', '9.5'), row('broken', 'A', '7.1'), row('unrated', null, ''),
    ...Array.from({ length: 197 }, (_, index) => row('catalog-' + index, 'A', '8.6')),
    row('selected', 'S', '9.5'), { ...row('unsafe', 'A', '2.5'), img_url: 'https://unapproved.example.test/image.png' },
    row('higher-score', 'S', '10.25'),
  ]
  const pages: number[] = [], reads: string[] = []
  let movedWindow = false, image = Buffer.alloc(0)
  const http: HttpClient = { async request(raw, request) {
    const url = new URL(raw)
    assert.equal(request.method, 'GET')
    assert.equal(request.body, undefined)
    assert.equal(request.maxRedirects, 0)
    if (url.origin === bucket) {
      assert.equal(url.search, '')
      reads.push(url.pathname)
      return { status: 200, headers: { 'content-type': 'application/octet-stream' }, bytes: url.pathname === '/broken.png' ? Buffer.from('Not an image') : image }
    }
    assert.equal(url.origin, 'https://api.palmmobi.com')
    assert.equal(url.pathname, '/Customerfeedback/index.html')
    assert.equal(url.searchParams.get('token'), token)
    assert.equal(url.searchParams.get('language'), 'en')
    assert.equal(url.searchParams.get('pageSize'), '200')
    const page = Number(url.searchParams.get('page'))
    pages.push(page)
    return reply({ code: 200, data: {
      page, pageSize: 200, total: rows.length, language: 'en', start_time: '2026-10-21',
      end_time: movedWindow && page === 2 ? '2026-11-20' : '2026-11-19', rows: rows.slice((page - 1) * 200, page * 200),
    } })
  } }
  const f = await serviceFixture(undefined, {}, { serverReferenceHttp: http })
  await f.service.initialize()
  image = Buffer.from(f.referenceImage)
  const data = (operation: string, args: Record<string, Json> = {}) => f.service.data(new Request(host + '/api/visual-curator/data', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ operation, args }),
  }))
  const authorize = () => { f.host.credentials.resolve = async ref => ref === serverReferenceCredential ? { value: token, source: 'fixture' } : undefined }
  return { ...f, data, pages, reads, authorize, moveWindow: () => { movedWindow = true }, replaceSourceImage: (bytes: Buffer) => { image = Buffer.from(bytes) } }
}

test('rating groups cover all pages and only selected approved-host bytes become references', async () => {
  const f = await fixture()
  try {
    const denied = await f.data('server-reference-list')
    assert.equal(z.object({ error: z.object({ code: z.string() }) }).parse(await denied.json()).error.code, 'configuration-required')
    assert.deepEqual(f.pages, [])
    f.authorize()
    const catalogResponse = z.object({ ok: z.literal(true), value: serverReferenceCatalogSchema }).parse(await (await f.data('server-reference-list')).json())
    const catalog = catalogResponse.value
    assert.deepEqual(f.pages, [1, 2])
    assert.deepEqual(f.reads, [])
    assert.equal(catalog.ignored, 1)
    assert.equal(catalog.items.length, 201)
    assert.deepEqual(groupServerReferences(catalog.items).map(group => [group.grade, group.items.length]), [['S', 2], ['A', 198], [null, 1]])
    assert.deepEqual(groupServerReferences(catalog.items).find(group => group.grade === 'S')?.items.map(image => image.score), [10.25, 9.5])
    assert.doesNotMatch(JSON.stringify(catalog), /fixture-feedback-token|aliyuncs|unapproved/)

    const good = catalog.items.find(item => item.itemId === 'selected'), broken = catalog.items.find(item => item.itemId === 'broken')
    assert.ok(good && broken)
    const preview = await f.service.resource(new Request(host + good.previewPath))
    assert.equal(preview.headers.get('content-type'), 'image/png')
    assert.deepEqual(Buffer.from(await preview.arrayBuffer()), f.referenceImage)
    const unknown = await f.service.resource(new Request(host + good.previewPath.replace(good.key, '0'.repeat(64))))
    assert.equal(unknown.status, 404)
    assert.deepEqual(f.reads, ['/selected.png'])

    const style = z.object({ id: z.string() }).parse(await f.action('style-create', { operationId: 'rated-collection', name: 'Rated collection' }))
    const args = { styleId: style.id, expectedRevision: 1, snapshotId: catalog.snapshotId, keys: [good.key, broken.key], role: 'negative', operationId: randomUUID() }
    const parseReceipt = z.object({ ok: z.literal(true), value: serverReferenceReceiptSchema })
    const added = parseReceipt.parse(await (await f.data('server-reference-import', args)).json())
    assert.deepEqual(added.value.results.map(result => result.status), ['added', 'failed'])
    assert.deepEqual(f.reads, ['/selected.png', '/broken.png'])
    assert.equal(f.repository.list('asset')[0]?.exportPermission, 'references-only')
    assert.equal(f.repository.list('reference')[0]?.role, 'negative')
    assert.equal(f.repository.list('run').length, 0)

    const revisit = { ...args, keys: [good.key], expectedRevision: f.domain.require('style', style.id).revision }
    const retry = parseReceipt.parse(await (await f.data('server-reference-import', { ...revisit, operationId: randomUUID() })).json())
    assert.equal(retry.value.results[0]?.status, 'skipped')
    const changedRole = parseReceipt.parse(await (await f.data('server-reference-import', { ...revisit, role: 'positive', operationId: randomUUID() })).json())
    assert.equal(changedRole.value.results[0]?.code, 'constraint-conflict')
    assert.equal(changedRole.value.results[0]?.failure?.stage, 'server-reference')
    assert.equal(changedRole.value.results[0]?.failure?.safeMessage, 'This image already has a different reference role.')
    assert.equal(f.repository.list('reference').length, 1)
    assert.equal(f.reads.length, 2)
  } finally { await f.cleanup() }
})

test('a changed pagination window cannot produce misleading grade counts', async () => {
  const f = await fixture()
  try {
    f.authorize()
    f.moveWindow()
    const response = await f.data('server-reference-list')
    assert.equal(z.object({ error: z.object({ code: z.string() }) }).parse(await response.json()).error.code, 'source-protocol-error')
    assert.deepEqual(f.pages, [1, 2])
    assert.deepEqual(f.reads, [])
  } finally { await f.cleanup() }
})

test('server reference listing retries retryable page timeouts up to maxRetryAttempts and stops on 401', async () => {
  let failFirstPage = true
  let forceUnauthorized = false
  const requestedPages: number[] = []
  const rows = [row('selected', 'S', '9.5')]
  const http: HttpClient = {
    async request(raw) {
      const url = new URL(raw)
      const page = Number(url.searchParams.get('page'))
      requestedPages.push(page)
      if (forceUnauthorized) return reply({ code: 401, data: {} })
      if (failFirstPage) {
        failFirstPage = false
        throw Object.assign(new Error('The remote request timed out.'), { code: 'remote-timeout', retryable: true })
      }
      return reply({ code: 200, data: { page, pageSize: 200, total: rows.length, language: 'en', start_time: '2026-10-21', end_time: '2026-11-27', rows } })
    },
  }
  const f = await serviceFixture(undefined, { maxRetryAttempts: 1, retryDelayMs: 1 }, { serverReferenceHttp: http })
  try {
    await f.service.initialize()
    f.host.credentials.resolve = async ref => ref === serverReferenceCredential ? { value: token, source: 'fixture' } : undefined
    const response = await f.service.data(new Request(host + '/api/visual-curator/data', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ operation: 'server-reference-list', args: {} }),
    }))
    const catalog = z.object({ ok: z.literal(true), value: serverReferenceCatalogSchema }).parse(await response.json()).value
    assert.equal(catalog.items.length, 1)
    assert.deepEqual(requestedPages, [1, 1])

    requestedPages.length = 0
    forceUnauthorized = true
    const denied = await f.service.data(new Request(host + '/api/visual-curator/data', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ operation: 'server-reference-list', args: {} }),
    }))
    assert.equal(z.object({ error: z.object({ code: z.string() }) }).parse(await denied.json()).error.code, 'configuration-required')
    assert.deepEqual(requestedPages, [1])
  } finally { await f.cleanup() }
})

test('permanent serverReferenceKey resource serves from disk LRU cache with immutable cache-control and single HTTP fetch', async () => {
  const f = await fixture()
  try {
    f.authorize()
    const listResponse = await f.data('server-reference-list')
    const catalog = z.object({ ok: z.literal(true), value: serverReferenceCatalogSchema }).parse(await listResponse.json()).value
    const good = catalog.items.find(item => item.itemId === 'selected')
    assert.ok(good)

    const first = await f.service.resource(new Request(`${host}/api/visual-curator/resource?serverReferenceKey=${encodeURIComponent(good.key)}`))
    assert.equal(first.status, 200)
    assert.equal(first.headers.get('cache-control'), 'private, max-age=86400, immutable')
    assert.deepEqual(Buffer.from(await first.arrayBuffer()), f.referenceImage)
    assert.deepEqual(f.reads, ['/selected.png'])

    const second = await f.service.resource(new Request(`${host}/api/visual-curator/resource?serverReferenceKey=${encodeURIComponent(good.key)}`))
    assert.equal(second.status, 200)
    assert.deepEqual(Buffer.from(await second.arrayBuffer()), f.referenceImage)
    assert.deepEqual(f.reads, ['/selected.png'])

    const style = z.object({ id: z.string() }).parse(await f.action('style-create', { operationId: 'cache-style', name: 'Cache Style' }))
    const imported = await (await f.data('server-reference-import', {
      styleId: style.id, expectedRevision: 1, snapshotId: catalog.snapshotId, keys: [good.key], role: 'positive', operationId: randomUUID(),
    })).json()
    assert.equal(z.object({ ok: z.literal(true), value: serverReferenceReceiptSchema }).parse(imported).value.results[0]?.status, 'added')
    assert.deepEqual(f.reads, ['/selected.png'])
  } finally { await f.cleanup() }
})

for (const deletion of ['all', 'selected', 'external'] as const) {
  test(`server references restore missing ${deletion} image bytes without duplicating history or reference bindings`, async () => {
    const f = await fixture()
    try {
      f.authorize()
      const catalog = serverReferenceCatalogSchema.parse(await f.action('server-reference-list'))
      const selected = catalog.items.find(item => item.itemId === 'selected')!
      const style = z.object({ id: z.string() }).parse(await f.action('style-create', { operationId: randomUUID(), name: 'Recovery fixture' }))
      const args = { styleId: style.id, expectedRevision: 1, snapshotId: catalog.snapshotId, keys: [selected.key], role: 'positive', operationId: randomUUID() }
      assert.equal(serverReferenceReceiptSchema.parse(await f.action('server-reference-import', args)).results[0]?.status, 'added')
      const references = f.repository.list('reference'), versions = f.repository.list('imageVersion'), assets = f.repository.list('asset')
      const image = f.domain.require('imageVersion', references[0]!.imageVersionId)
      const key = `server-reference-image:${selected.key}`
      if (deletion === 'external') await unlink(join(f.files.root, image.blob.storageRef))
      if (deletion !== 'external') {
        const usage = z.object({ revision: z.string() }).parse(await f.action('image-storage-read'))
        await f.action('image-storage-delete', { revision: usage.revision, confirm: true, confirmation: 'DELETE', ...(deletion === 'all' ? { all: true } : { ids: [image.blob.digest] }) })
        assert.equal(z.object({ available: z.boolean() }).parse(f.repository.manifest(key)!.state).available, false)
      }
      await assert.rejects(f.files.read(image.blob))
      const recovered = serverReferenceReceiptSchema.parse(await f.action('server-reference-import', { ...args, expectedRevision: f.domain.require('style', style.id).revision }))
      assert.equal(recovered.results[0]?.status, 'skipped')
      assert.equal(z.object({ available: z.boolean() }).parse(f.repository.manifest(key)!.state).available, true)
      assert.deepEqual(f.repository.list('reference'), references)
      assert.deepEqual(f.repository.list('imageVersion'), versions)
      assert.deepEqual(f.repository.list('asset'), assets)
      for (const version of versions) await f.files.verifyReference(version.blob)
      assert.deepEqual(await f.files.read(assets[0]!.originalBlob!), f.referenceImage)
      const view = await f.service.resource(new Request(`${host}/api/visual-curator/resource?imageVersionId=${image.id}&preview=thumbnail`))
      assert.equal(view.status, 200)
      const expected = z.object({ recoveredStatus: z.string(), retainedRecords: z.boolean(), previewStatus: z.number() }).parse(JSON.parse(await readFile(new URL('./fixtures/server-reference-recovery.expected.json', import.meta.url), 'utf8')))
      assert.deepEqual({ recoveredStatus: recovered.results[0]?.status, retainedRecords: f.repository.list('reference')[0]?.imageVersionId === image.id, previewStatus: view.status }, expected)
      const secondStyle = z.object({ id: z.string() }).parse(await f.action('style-create', { operationId: randomUUID(), name: 'Next run' }))
      assert.equal(serverReferenceReceiptSchema.parse(await f.action('server-reference-import', { ...args, styleId: secondStyle.id, expectedRevision: 1, operationId: randomUUID() })).results[0]?.status, 'added')
      assert.equal(f.repository.list('asset').length, assets.length)
    } finally { await f.cleanup() }
  })
}

test('a changed upstream image cannot silently replace missing bytes of a historical image identity', async () => {
  const f = await fixture()
  try {
    f.authorize()
    const catalog = serverReferenceCatalogSchema.parse(await f.action('server-reference-list'))
    const selected = catalog.items.find(item => item.itemId === 'selected')!
    const style = z.object({ id: z.string() }).parse(await f.action('style-create', { operationId: randomUUID(), name: 'Unchanged identity' }))
    const args = { styleId: style.id, expectedRevision: 1, snapshotId: catalog.snapshotId, keys: [selected.key], role: 'positive', operationId: randomUUID() }
    await f.action('server-reference-import', args)
    const reference = f.repository.list('reference')[0]!, image = f.domain.require('imageVersion', reference.imageVersionId)
    await unlink(join(f.files.root, image.blob.storageRef))
    const cache = join(f.root, 'visual-curator-preview-cache')
    for (const file of await readdir(cache)) await unlink(join(cache, file))
    f.replaceSourceImage(f.http.image)
    const result = serverReferenceReceiptSchema.parse(await f.action('server-reference-import', { ...args, expectedRevision: f.domain.require('style', style.id).revision }))
    assert.equal(result.results[0]?.status, 'failed')
    assert.equal(result.results[0]?.failure?.code, 'reference-unavailable')
    assert.equal(result.results[0]?.failure?.stage, 'media')
    assert.equal(f.repository.list('reference')[0]?.imageVersionId, image.id)
    assert.equal(f.repository.list('asset').length, 1)
  } finally { await f.cleanup() }
})

test('previewByKey survives Host restart via key-indexed disk cache and persisted AssetFiles fallback', async () => {
  const f = await fixture()
  try {
    f.authorize()
    const catalog = serverReferenceCatalogSchema.parse(await f.action('server-reference-list'))
    const selected = catalog.items.find(item => item.itemId === 'selected')!
    const style = z.object({ id: z.string() }).parse(await f.action('style-create', { operationId: randomUUID(), name: 'Restart preview' }))
    await f.action('server-reference-import', { styleId: style.id, expectedRevision: 1, snapshotId: catalog.snapshotId, keys: [selected.key], role: 'positive', operationId: randomUUID() })

    const cacheDir = join(f.root, 'visual-curator-preview-cache')
    const restarted = new ServerReferences(() => f.domain, f.files, f.host.credentials, () => f.service.config, undefined, cacheDir)
    const fromCache = await restarted.previewByKey(selected.key, f.actor, new AbortController().signal)
    assert.deepEqual(fromCache.bytes, f.referenceImage)

    // Remove the disk cache and verify fallback to persisted AssetFiles writes to preview-*, never key-*.
    for (const file of await readdir(cacheDir)) await unlink(join(cacheDir, file))
    const readsBefore = f.reads.length
    const fromAssets = await restarted.previewByKey(selected.key, f.actor, new AbortController().signal)
    assert.equal(f.reads.length, readsBefore)
    assert.ok(fromAssets.bytes.byteLength > 0)
    const keyCacheFile = join(cacheDir, `key-${selected.key}.bin`)
    const previewCacheFile = join(cacheDir, `preview-${selected.key}.bin`)
    assert.equal(existsSync(keyCacheFile), false)
    assert.deepEqual(await readFile(previewCacheFile), fromAssets.bytes)

    // Corrupt or zero-byte disk cache files self-heal into preview-* from AssetFiles with zero network reads.
    for (const targetFile of [keyCacheFile, previewCacheFile]) {
      for (const badBytes of [Buffer.alloc(0), Buffer.from('not-an-image')]) {
        await writeFile(targetFile, badBytes)
        const healed = await restarted.previewByKey(selected.key, f.actor, new AbortController().signal)
        assert.equal(f.reads.length, readsBefore)
        assert.deepEqual(healed.bytes, fromAssets.bytes)
        assert.deepEqual(await readFile(previewCacheFile), fromAssets.bytes)
      }
      if (targetFile === keyCacheFile && existsSync(keyCacheFile)) await unlink(keyCacheFile)
    }
  } finally { await f.cleanup() }
})

test('server references isolate preview fallback cache and self-heal poisoned key cache on restore', async () => {
  const f = await fixture()
  try {
    f.authorize()
    const catalog = serverReferenceCatalogSchema.parse(await f.action('server-reference-list'))
    const selected = catalog.items.find(item => item.itemId === 'selected')!
    const style = z.object({ id: z.string() }).parse(await f.action('style-create', { operationId: randomUUID(), name: 'Poisoned cache recovery' }))
    const args = { styleId: style.id, expectedRevision: 1, snapshotId: catalog.snapshotId, keys: [selected.key], role: 'positive', operationId: randomUUID() }
    assert.equal(serverReferenceReceiptSchema.parse(await f.action('server-reference-import', args)).results[0]?.status, 'added')

    const cacheDir = join(f.root, 'visual-curator-preview-cache')
    for (const file of await readdir(cacheDir)) await unlink(join(cacheDir, file))
    const restarted = new ServerReferences(() => f.domain, f.files, f.host.credentials, () => f.service.config, undefined, cacheDir)
    const derivedPreview = await restarted.previewByKey(selected.key, f.actor, new AbortController().signal)
    const keyCacheFile = join(cacheDir, `key-${selected.key}.bin`)
    const previewCacheFile = join(cacheDir, `preview-${selected.key}.bin`)
    assert.equal(existsSync(keyCacheFile), false)
    assert.deepEqual(await readFile(previewCacheFile), derivedPreview.bytes)

    // Simulate a legacy poisoned key-*.bin containing derived preview bytes instead of server original bytes.
    await writeFile(keyCacheFile, derivedPreview.bytes)

    const usage = z.object({ revision: z.string() }).parse(await f.action('image-storage-read'))
    await f.action('image-storage-delete', { revision: usage.revision, confirm: true, confirmation: 'DELETE', all: true })
    const manifestKey = `server-reference-image:${selected.key}`
    assert.equal(z.object({ available: z.boolean() }).parse(f.repository.manifest(manifestKey)!.state).available, false)

    const readsBeforeRestore = f.reads.length
    const restored = serverReferenceReceiptSchema.parse(await f.action('server-reference-import', {
      ...args,
      expectedRevision: f.domain.require('style', style.id).revision,
    }))
    assert.equal(restored.results[0]?.status, 'skipped')
    assert.equal(z.object({ available: z.boolean() }).parse(f.repository.manifest(manifestKey)!.state).available, true)
    assert.equal(f.reads.length, readsBeforeRestore + 1)
    assert.equal(f.reads.at(-1), '/selected.png')

    const assets = f.repository.list('asset'), versions = f.repository.list('imageVersion')
    for (const version of versions) await f.files.verifyReference(version.blob)
    assert.deepEqual(await f.files.read(assets[0]!.originalBlob!), f.referenceImage)
    assert.deepEqual(await readFile(keyCacheFile), f.referenceImage)
  } finally { await f.cleanup() }
})

test('saved server references verify local blobs without opening an unrelated version file', async t => {
  const f = await fixture()
  t.after(f.cleanup)
  const storage = await storageFixture()
  t.after(storage.cleanup)
  const reads: string[] = []
  const openUnit = storage.backend.kv.open.bind(storage.backend.kv)
  storage.backend.kv.open = async descriptor => {
    const unit = await openUnit(descriptor), read = unit.readRecordSync?.bind(unit)
    if (read && descriptor.name.endsWith('_delta_v1')) unit.readRecordSync = (table, key) => {
      if (table === 'records') reads.push(key)
      return read(table, key)
    }
    return unit
  }
  f.authorize()
  const catalog = z.object({ value: serverReferenceCatalogSchema }).parse(await (await f.data('server-reference-list')).json()).value
  const selected = catalog.items.find(item => item.itemId === 'selected')!
  const style = z.object({ id: z.string() }).parse(await f.action('style-create', { operationId: 'scope-style', name: 'Scoped reads' }))
  await f.action('server-reference-import', { styleId: style.id, expectedRevision: 1, snapshotId: catalog.snapshotId, keys: [selected.key], role: 'positive', operationId: randomUUID() })
  const aggregateId = 'server-reference-image:' + selected.key
  const manifest = f.repository.manifestState(aggregateId)!
  const images = f.repository.listIn(aggregateId, 'imageVersion').map(image => ({ ...image, profileId: storage.profileId }))
  const assets = f.repository.listIn(aggregateId, 'asset').map(asset => ({ ...asset, profileId: storage.profileId }))
  const unrelated = imageVersionSchema.parse({ ...images[0], id: 'unrelated', assetId: 'other-asset' })
  const coldKey = 'imageVersion-' + contentDigest(unrelated).slice(10)
  let opened = await storage.open()
  await opened.repository.commit({ aggregateId, expectedRevision: 0, operationId: 'server-image', request: {}, records: [...assets, ...images], state: manifest.state })
  await opened.repository.commit({ aggregateId: 'other', expectedRevision: 0, operationId: 'other-image', request: {}, records: [unrelated], state: {} })
  await opened.close()
  const signal = new AbortController().signal
  for (const purpose of ['availability', 'preview']) {
    reads.length = 0
    opened = await storage.open()
    const domain = storage.domain(opened.repository)
    const saved = new ServerReferences(() => domain, f.files, f.host.credentials, () => f.service.config)
    if (purpose === 'availability') assert.equal(await saved.hasAvailableImage(selected.key, signal), true)
    else assert.ok((await saved.previewByKey(selected.key, storage.actor, signal)).bytes.length > 0)
    assert.ok(reads.some(key => key.startsWith('imageVersion-')))
    assert.ok(!reads.includes(coldKey))
    await opened.close()
  }
})
