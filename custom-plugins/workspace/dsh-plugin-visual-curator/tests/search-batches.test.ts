import assert from 'node:assert/strict'
import { test } from 'node:test'
import { z } from 'zod'
import sharp from 'sharp'
import { serviceFixture } from './helpers/service-fixture.ts'
import { readSearchBatches } from '../src/host/search-batches.ts'
import { projectRun } from '../src/host/projection.ts'
import { dataOf, specOf, toJson } from '../src/host/runtime.ts'
import { searchBatchPageSchema } from '../src/shared/search-batches.ts'
import { wallpaperSettingsSchema, wallpaperStateSchema, wallpaperViewSchema } from '../src/shared/wallpaper.ts'
import { recordSchema, runSchema, selectionSchema } from '../src/shared/model.ts'
import { SessionStore, type SessionId } from '@deepseek-ai/dsh-session'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'

async function fixture() {
  const f = await serviceFixture()
  await f.service.initialize()
  const style = z.object({ id: z.string() }).parse(await f.action('style-create', { operationId: 'style-a', name: 'A' }))
  const reference = await sharp({ create: { width: 400, height: 200, channels: 3, background: '#314f77' } }).png().toBuffer()
  await f.action('reference-import', { operationId: 'reference-a', styleId: style.id, expectedRevision: 1, files: [{ name: 'reference.png', mime: 'image/png', base64: reference.toString('base64'), role: 'positive', intent: 'overall', dimensions: [] }] })
  await f.action('reference-analyze', { operationId: 'analysis-a', styleId: style.id, buildDataset: true }); await f.jobs.drain()
  const profile = f.repository.list('modelProfile')[0]!
  assert.ok(profile)
  const prepared = z.object({ normalizedInput: z.record(z.string(), z.json()), preparationDigest: z.string() }).parse(await f.action('task-prepare', { kind: 'search', releaseId: profile.id, output: { kind: 'original' }, taskBrief: 'Green landscape', queries: ['forest'], targetCount: 1 }))
  const started = z.object({ runId: z.string() }).parse(await f.action('search-start', { operationId: 'search-a', ...prepared.normalizedInput, preparationDigest: prepared.preparationDigest }))
  await f.jobs.drain()
  const original = f.domain.require('run', started.runId), selection = f.repository.list('selection').find(item => item.runId === original.id)!
  assert.ok(selection)
  const other = z.object({ id: z.string() }).parse(await f.action('style-create', { operationId: 'style-b', name: 'B' }))
  for (const [id, styleId] of [['session-batch', style.id], ['foreign-collection', other.id]]) {
    const spec = specOf(original), standard = z.object({ styleId: z.string() }).passthrough().parse(spec.fixed.release)
    const run = runSchema.parse({ ...original, id, createdAt: '2026-10-29T01:00:00.000Z', owner: { kind: 'session', sessionId: `session-${id}` }, spec: toJson({ ...spec, fixed: { ...spec.fixed, release: { ...standard, styleId } } }) })
    await f.repository.commit({ aggregateId: `fixture:${id}`, expectedRevision: 0, operationId: `copy:${id}`, request: {}, state: {}, records: [run, selectionSchema.parse({ ...selection, id: `selection-${id}`, runId: id })] })
  }
  const read = (run: typeof original) => ({ actor: { ...f.actor, ...(run.owner.kind === 'session' ? { sessionId: run.owner.sessionId } : {}) } })
  return { ...f, styleId: style.id, otherStyleId: other.id, original, read }
}

test('collection batches retain both profile and Session results without mixing another collection', async () => {
  const f = await fixture()
  try {
    const page = readSearchBatches(f.domain, f.actor, { styleId: f.styleId }, 20, f.read)
    assert.equal(page.totalBatches, 2); assert.equal(page.totalMatches, 2)
    assert.deepEqual(page.batches.map(batch => batch.runId).sort(), [f.original.id, 'session-batch'].sort())
    assert.equal(page.batches.every(batch => batch.images.length === 1), true)
    const live = searchBatchPageSchema.parse(await f.action('search-batches', { styleId: f.styleId }))
    assert.equal(live.batches.find(batch => batch.runId === 'session-batch')?.unavailable, true)
    assert.equal(live.batches.find(batch => batch.runId === 'session-batch')?.progress, undefined)
    assert.deepEqual(live.batches.find(batch => batch.runId === f.original.id)?.progress, { stage: f.original.stage, counts: dataOf(f.original).counts, requests: dataOf(f.original).requestIds.length })
    assert.equal(live.batches.find(batch => batch.runId === f.original.id)?.images.length, 1)
    const sessions = new SessionStore(new Context())
    sessions.create(brandString<SessionId>('session-session-batch'), { meta: { cwd: f.root } })
    f.host.sessions = sessions
    const authorized = searchBatchPageSchema.parse(await f.action('search-batches', { styleId: f.styleId }))
    const restored = authorized.batches.find(batch => batch.runId === 'session-batch')!
    assert.equal(restored.unavailable, false); assert.equal(restored.images.length, 1)
    const token = new URL(restored.images[0]!.previewPath, 'http://fixture.test').searchParams.get('sessionToken')
    assert.ok(token)
    await f.action('run-get', { runId: 'session-batch', sessionToken: token })
    await assert.rejects(f.action('run-get', { runId: 'foreign-collection', sessionToken: token }), /another Session|another owner/)
    assert.equal(dataOf(f.domain.require('run', f.original.id)).counts.qualified, 1)
  } finally { await f.cleanup() }
})

test('batch and cursor filters stay in the selected collection and Agent reads stay denied', async () => {
  const f = await fixture()
  try {
    const first = readSearchBatches(f.domain, f.actor, { styleId: f.styleId }, 1, f.read)
    assert.ok(first.nextPageToken)
    const second = readSearchBatches(f.domain, f.actor, { styleId: f.styleId, pageToken: first.nextPageToken }, 1, f.read)
    assert.notEqual(first.batches[0]?.runId, second.batches[0]?.runId)
    assert.throws(() => readSearchBatches(f.domain, f.actor, { styleId: f.otherStyleId, pageToken: first.nextPageToken }, 1, f.read), /Refresh the batch list/)
    assert.throws(() => readSearchBatches(f.domain, f.actor, { styleId: f.styleId, batchId: 'foreign-collection' }, 1, f.read), /unavailable/)
    await assert.rejects(f.service.action({ operation: 'search-batches', args: { styleId: f.styleId } }, { kind: 'agent', id: 'agent', profileId: f.profileId, sessionId: 'session-session-batch' }, new AbortController().signal), /unavailable to Agent tools/)
  } finally { await f.cleanup() }
})

test('the owner can hide an ended batch with an unavailable Session without granting access to its saved Run', async () => {
  const f = await fixture()
  try {
    await assert.rejects(f.action('run-delete', { styleId: f.otherStyleId, runId: 'session-batch', operationId: 'wrong-collection' }), { code: 'owner-denied' })
    const args = { styleId: f.styleId, runId: 'session-batch', operationId: 'hide-unavailable' }
    await assert.rejects(f.service.action({ operation: 'run-delete', args }, { ...f.actor, kind: 'agent', sessionId: 'session-session-batch' }, new AbortController().signal), { code: 'owner-denied' })
    assert.deepEqual(await f.action('run-delete', args), { runId: 'session-batch', deleted: true })
    assert.deepEqual(await f.action('run-delete', args), { runId: 'session-batch', deleted: true })
    const page = searchBatchPageSchema.parse(await f.action('search-batches', { styleId: f.styleId }))
    assert.equal(page.totalBatches, 1)
    assert.equal(page.batches.some(batch => batch.runId === 'session-batch'), false)
    assert.ok(f.repository.get('run', 'session-batch'))
    assert.ok(f.repository.list('selection').some(item => item.runId === 'session-batch'))
    await assert.rejects(f.action('run-get', { runId: 'session-batch' }), { code: 'owner-denied' })
  } finally { await f.cleanup() }
})

test('batch browsing assembles selected metadata without image review projections or media requests', async () => {
  const f = await fixture()
  try {
    const listed: string[] = [], originalList = f.repository.list.bind(f.repository)
    f.repository.list = kind => { listed.push(kind); return originalList(kind) }
    let mediaRequests = 0
    const originalRequest = f.http.request.bind(f.http)
    f.http.request = async (...args) => { mediaRequests++; return await originalRequest(...args) }
    const page = searchBatchPageSchema.parse(await f.action('search-batches', { styleId: f.styleId }))
    assert.equal(page.totalMatches, 2)
    assert.equal(page.batches.find(batch => batch.runId === f.original.id)?.images.length, 1)
    assert.equal(mediaRequests, 0)
    assert.equal(listed.includes('feedback'), false)
    assert.equal(listed.includes('feedbackThread'), false)
    assert.equal(listed.includes('cropCandidate'), false)
    assert.equal(listed.includes('assessment'), false)
  } finally { await f.cleanup() }
})

test('a large selected batch reads only the current image page', async context => {
  const f = await fixture()
  try {
    const selection = f.repository.list('selection').find(item => item.runId === f.original.id)!
    const image = f.domain.require('imageVersion', selection.imageVersionId)
    const records = Array.from({ length: 1024 }, (_, index) => [
      recordSchema.parse({ ...image, id: `large-image-${String(index).padStart(4, '0')}` }),
      recordSchema.parse({ ...selection, id: `large-selection-${index}`, imageVersionId: `large-image-${String(index).padStart(4, '0')}` }),
    ]).flat()
    await f.repository.commit({ aggregateId: 'fixture:large-batch', expectedRevision: 0, operationId: 'large-batch', request: {}, state: {}, records })
    const authorize = f.domain.authorizedImage.bind(f.domain)
    let reads = 0
    f.domain.authorizedImage = (id, actor) => { reads++; return authorize(id, actor) }
    const samples: number[] = [], heapBefore = process.memoryUsage().heapUsed
    let first!: ReturnType<typeof readSearchBatches>
    for (let index = 0; index < 5; index++) {
      const started = performance.now()
      first = readSearchBatches(f.domain, f.actor, { styleId: f.styleId, batchId: f.original.id }, 20, f.read)
      samples.push(performance.now() - started)
    }
    context.diagnostic(JSON.stringify({ selectedImages: 1025, pageSize: 20, samplesMs: samples, authorizationReads: reads, retainedHeapDelta: process.memoryUsage().heapUsed - heapBefore }))
    assert.equal(first.batches[0]!.images.length, 20)
    assert.equal(reads, 100, 'five twenty-image reads must not authorize the unseen thousand-image tail')
    const second = readSearchBatches(f.domain, f.actor, { styleId: f.styleId, batchId: f.original.id, pageToken: first.batches[0]!.nextImagePageToken }, 20, f.read)
    assert.equal(new Set([...first.batches[0]!.images, ...second.batches[0]!.images].map(item => item.imageVersionId)).size, 40)
  } finally { await f.cleanup() }
})

test('batch thumbnails use saved local previews and retain Session grants without media requests', async () => {
  const f = await fixture()
  try {
    const selection = f.repository.list('selection').find(item => item.runId === f.original.id)!
    const image = f.domain.require('imageVersion', selection.imageVersionId), asset = f.domain.require('asset', image.assetId)
    const digest = 'c'.repeat(64)
    await f.repository.commit({ aggregateId: 'fixture:remote-thumbnail', expectedRevision: 0, operationId: 'remote-thumbnail', request: {}, state: {}, records: [
      recordSchema.parse({ ...asset, id: 'remote-thumbnail-asset', access: { kind: 'session-run', sessionId: 'session-session-batch' } }),
      recordSchema.parse({ ...image, id: 'remote-thumbnail-image', assetId: 'remote-thumbnail-asset', versionKind: 'remote-reference', blob: { digest: `remote-url-v1:${digest}`, byteLength: 0, mime: 'image/jpeg', storageRef: `remote-links/${digest}`, remoteSource: { providerId: 'unsplash', photoId: 'synthetic-thumbnail', accountId: 'synthetic-account', url: 'https://images.unsplash.com/photo-synthetic?w=1200', thumbnailUrl: 'https://images.unsplash.com/photo-synthetic?w=240' } } }),
      recordSchema.parse({ ...selection, id: 'remote-thumbnail-selection', runId: 'session-batch', imageVersionId: 'remote-thumbnail-image' }),
    ] })
    const sessions = new SessionStore(new Context())
    sessions.create(brandString<SessionId>('session-session-batch'), { meta: { cwd: f.root } }); f.host.sessions = sessions
    let mediaRequests = 0
    const originalRequest = f.http.request.bind(f.http)
    f.http.request = async (...args) => { mediaRequests++; return await originalRequest(...args) }
    const page = searchBatchPageSchema.parse(await f.action('search-batches', { styleId: f.styleId, batchId: 'session-batch' }))
    const remote = page.batches[0]!.images.find(item => item.imageVersionId === 'remote-thumbnail-image')!
    assert.ok(remote.thumbnailPath)
    const preview = new URL(remote.previewPath, 'http://fixture.test'), thumbnail = new URL(remote.thumbnailPath, 'http://fixture.test')
    assert.equal(preview.searchParams.get('imageVersionId'), 'remote-thumbnail-image')
    assert.equal(preview.searchParams.get('preview'), null)
    assert.equal(thumbnail.searchParams.get('preview'), 'thumbnail')
    assert.equal(thumbnail.searchParams.get('imageVersionId'), preview.searchParams.get('imageVersionId'))
    assert.ok(preview.searchParams.get('sessionToken'))
    assert.equal(thumbnail.searchParams.get('sessionToken'), preview.searchParams.get('sessionToken'))
    const local = page.batches[0]!.images.find(item => item.imageVersionId === image.id)!
    assert.ok(local.thumbnailPath)
    const localPreview = f.domain.require('imageVersion', new URL(local.thumbnailPath, 'http://fixture.test').searchParams.get('imageVersionId')!)
    assert.equal(localPreview.versionKind, 'preview')
    assert.equal(localPreview.parentImageVersionId, image.id)
    assert.equal(localPreview.assetId, image.assetId)
    assert.equal(new URL(local.previewPath, 'http://fixture.test').searchParams.get('imageVersionId'), image.id)
    assert.equal(new URL(local.thumbnailPath, 'http://fixture.test').searchParams.get('sessionToken'), preview.searchParams.get('sessionToken'))
    assert.equal(mediaRequests, 0)
  } finally { await f.cleanup() }
})

test('Run result pages retain global summaries and order while review tables are read once per page', async () => {
  const f = await fixture()
  try {
    const selected = f.repository.list('selection').find(item => item.runId === f.original.id)!
    const image = f.domain.require('imageVersion', selected.imageVersionId), assessment = f.domain.require('assessment', selected.assessmentId)
    const records = Array.from({ length: 7 }, (_, index) => {
      const id = `extra-image-${index}`, assessmentId = `extra-assessment-${index}`
      return [recordSchema.parse({ ...image, id }), recordSchema.parse({ ...assessment, id: assessmentId, imageVersionId: id }),
        recordSchema.parse({ ...selected, id: `extra-selection-${index}`, imageVersionId: id, assessmentId })]
    }).flat()
    await f.repository.commit({ aggregateId: 'fixture:extra-results', expectedRevision: 0, operationId: 'extra-results', request: {}, state: {}, records })
    const expected = projectRun(f.domain, f.domain.require('run', f.original.id), f.actor).results.filter(item => item.selection?.kind === 'selected').map(item => item.imageVersionId)
    const tableReads = new Map<string, number>(), originalList = f.repository.list.bind(f.repository)
    f.repository.list = kind => { tableReads.set(kind, (tableReads.get(kind) ?? 0) + 1); return originalList(kind) }
    let imageReads = 0
    const authorizedImage = f.domain.authorizedImage.bind(f.domain)
    f.domain.authorizedImage = (id, actor) => { imageReads++; return authorizedImage(id, actor) }
    const page = z.object({ results: z.array(z.object({ imageVersionId: z.string() })), pageToken: z.string(), resultSummary: z.object({ selected: z.number() }) }).parse(await f.action('run-get', { runId: f.original.id, resultFilter: 'selected', pageSize: 2 }))
    assert.deepEqual(page.results.map(item => item.imageVersionId), expected.slice(0, 2))
    assert.equal(page.resultSummary.selected, 8)
    const pageHasSavedPreview = page.results.some(row => row.imageVersionId === image.id)
    assert.equal(imageReads, 10 + Number(pageHasSavedPreview), 'eight sources and two cards need authorization; only the original fixture image has a saved thumbnail')
    for (const kind of ['assessment', 'selection', 'cropCandidate', 'feedback', 'feedbackThread']) assert.ok((tableReads.get(kind) ?? 0) <= 1, `${kind} was enumerated ${tableReads.get(kind)} times for a two-image page`)
    const next = z.object({ results: z.array(z.object({ imageVersionId: z.string() })), resultSummary: z.object({ selected: z.number() }) }).parse(await f.action('run-get', { runId: f.original.id, resultFilter: 'selected', pageSize: 2, pageToken: page.pageToken }))
    assert.deepEqual(next.results.map(item => item.imageVersionId), expected.slice(2, 4))
    assert.equal(next.resultSummary.selected, 8)
    const batches = readSearchBatches(f.domain, f.actor, { styleId: f.styleId, batchId: f.original.id }, 2, f.read)
    assert.deepEqual(batches.batches[0]?.images.map(item => item.imageVersionId), expected.slice(0, 2))
    assert.ok(batches.batches[0]?.nextImagePageToken)
    const nextImages = readSearchBatches(f.domain, f.actor, { styleId: f.styleId, batchId: f.original.id, pageToken: batches.batches[0].nextImagePageToken }, 2, f.read)
    assert.deepEqual(nextImages.batches[0]?.images.map(item => item.imageVersionId), expected.slice(2, 4))
  } finally { await f.cleanup() }
})

test('filtered result pages keep rejected, unknown, technical, source and pending totals independent', async () => {
  const f = await fixture()
  try {
    const selected = f.repository.list('selection').find(item => item.runId === f.original.id)!
    const image = f.domain.require('imageVersion', selected.imageVersionId), assessment = f.domain.require('assessment', selected.assessmentId)
    const records = ['rejected', 'review', 'failed', 'pending', 'source'].flatMap(category => {
      const { verdict, ...fields } = assessment
      return [recordSchema.parse({ ...image, id: `${category}-image` }), recordSchema.parse({ ...fields, id: `${category}-assessment`, imageVersionId: `${category}-image`, technicalStatus: category === 'failed' ? 'failed' : 'completed', ...(category !== 'failed' ? { verdict: category === 'rejected' ? 'reject' : category === 'review' ? 'needs-review' : 'pass' } : {}) })]
    })
    records.push(recordSchema.parse({ schemaVersion: 1, profileId: f.profileId, createdAt: f.original.createdAt, kind: 'cropCandidate', id: 'source-crop', parentImageVersionId: 'source-image', derivedImageVersionId: image.id, runId: f.original.id, releaseId: assessment.releaseId ?? 'fixed-profile', usageRevisionId: 'fixed-usage', recipeId: assessment.recipeId, requestedRect: { x: 0, y: 0, width: 1, height: 1 }, geometryResult: 'pass', origin: 'model', data: {} }))
    await f.repository.commit({ aggregateId: 'fixture:result-categories', expectedRevision: 0, operationId: 'result-categories', request: {}, state: {}, records })
    for (const category of ['rejected', 'review', 'failed', 'pending', 'source']) {
      const page = z.object({ results: z.array(z.object({ imageVersionId: z.string() })), resultSummary: z.object({ selected: z.number(), needsReview: z.number(), rejected: z.number(), failedImages: z.number(), pending: z.number(), sourceImages: z.number(), candidates: z.number() }) }).parse(await f.action('run-get', { runId: f.original.id, resultFilter: category, pageSize: 1 }))
      assert.deepEqual(page.results.map(item => item.imageVersionId), [`${category}-image`])
      assert.deepEqual(page.resultSummary, { selected: 1, needsReview: 1, rejected: 1, failedImages: 1, pending: 1, sourceImages: 1, candidates: 6 })
    }
    const running = projectRun(f.domain, { ...f.domain.require('run', f.original.id), status: 'running' }, f.actor, undefined, true, { resultFilter: 'processing', imageWindow: () => ({ offset: 0, size: 1 }) })
    assert.deepEqual(running.results.map(item => item.imageVersionId), ['pending-image'])
    assert.equal(running.resultSummary?.processing, 1)
    assert.equal(running.resultSummary?.pending, 0)
  } finally { await f.cleanup() }
})

test('preview-only search batches report only referenced expansion artifacts without inflating final passes', async () => {
  const f = await fixture()
  try {
    const selection = f.repository.list('selection').find(item => item.runId === f.original.id)
    assert.ok(selection)
    const image = f.domain.require('imageVersion', selection.imageVersionId)
    const plan = { version: 1, imageVersionId: image.id, mode: 'single', subject: 'Landscape', evidence: 'Saved source pixels.', priorities: [], anchors: [], truncations: [], uncertainties: [], regions: [], placement: { scale: 1, left: 0, top: 0 }, reason: 'Keep the original subject.' }
    const cases = [
      { status: 'expansion-ready', expansionPreview: { imageVersionId: 'preview-a', kind: 'expansion' } },
      { status: 'expansion-ready', expansionPreview: { imageVersionId: 'preview-b', kind: 'expansion' } },
      { status: 'expansion-ready', expansionPreview: { imageVersionId: 'absent-preview', kind: 'expansion' } },
      { status: 'expansion-ready', expansionPreview: { imageVersionId: 'crop-artifact', kind: 'crop' } },
      { status: 'expansion-ready', outputId: 'preview-a' },
      { status: 'rendering', expansionPreview: { imageVersionId: 'preview-a', kind: 'expansion' } },
      { status: 'needs-review', expansionPreview: { imageVersionId: 'preview-a', kind: 'expansion' } },
      { status: 'passed', expansionPreview: { imageVersionId: 'preview-a', kind: 'expansion' } },
    ]
    const artifacts = ['preview-a', 'preview-b', 'crop-artifact'].map(id => recordSchema.parse({ ...image, id, processing: { recipeDigest: 'summary-fixture', processorVersion: 'fixture', encoding: 'png', outputWidth: image.geometry.width, outputHeight: image.geometry.height, wallpaperArtifact: id === 'crop-artifact' ? 'analysis' : 'expansion-preview' } }))
    const children = [f.original.id, 'session-batch'].map((sourceRunId, index) => runSchema.parse({
      ...f.original, id: `wallpaper-summary-${index}`, status: 'completed',
      spec: toJson({ ...specOf(f.original), kind: 'crop', input: { workflow: 'wallpaper-v1', sourceRunId }, fixed: { wallpaper: toJson(wallpaperSettingsSchema.parse({})), ...(index === 0 ? { expansionTest: true } : {}) } }),
      data: toJson({ ...dataOf(f.original), checkpoint: { wallpaper: wallpaperStateSchema.parse({ version: 1, sourceRunId, skillVersion: 'summary-fixture', items: cases.map(({ status, ...artifact }, itemIndex) => ({ imageVersionId: `summary-source-${itemIndex}`, originalId: image.id, familyId: 'summary-family', status, attempts: [{ revision: 1, plan, checks: [], needsOutpaint: false, ...artifact }] })) }) } }),
    }))
    await f.repository.commit({ aggregateId: 'fixture:wallpaper-summaries', expectedRevision: 0, operationId: 'wallpaper-summaries', request: {}, state: {}, records: [...artifacts, ...cases.map((_, index) => recordSchema.parse({ ...image, id: `summary-source-${index}` })), ...children] })
    const page = searchBatchPageSchema.parse(readSearchBatches(f.domain, f.actor, { styleId: f.styleId }, 20, f.read))
    const preview = page.batches.find(batch => batch.runId === f.original.id)?.wallpaper
    assert.ok(preview)
    assert.equal(preview.stopAfter, 'expansion-preview')
    assert.equal(preview.previewReady, 2)
    assert.equal(preview.total, 8)
    assert.equal(preview.passed, 1)
    assert.equal(preview.attention, 1)
    const legacy = page.batches.find(batch => batch.runId === 'session-batch')?.wallpaper
    assert.ok(legacy)
    assert.equal(Object.hasOwn(legacy, 'stopAfter'), false)
    assert.equal(Object.hasOwn(legacy, 'previewReady'), false)
    assert.equal(legacy.passed, 1)
    const current = children[0]
    assert.ok(current)
    const first = wallpaperViewSchema.parse(await f.action('wallpaper-read', { sourceRunId: f.original.id, runId: current.id, offset: 0, limit: 1 }))
    const second = wallpaperViewSchema.parse(await f.action('wallpaper-read', { sourceRunId: f.original.id, runId: current.id, offset: 1, limit: 1 }))
    for (const view of [first, second]) {
      assert.equal(view.state.items.length, 1)
      assert.equal(view.total, 8)
      assert.equal(view.previewReady, 2)
      assert.equal(view.counts['expansion-ready'], 5)
    }
    const reportSchema = z.object({ wallpaper: z.object({ total: z.number(), previewReady: z.number(), passed: z.number(), complete: z.boolean(), outputs: z.array(z.object({ imageVersionId: z.string(), previewReady: z.boolean() })) }) })
    const report = reportSchema.parse(await f.action('run-get', { runId: current.id, pageSize: 1 }))
    assert.equal(report.wallpaper.previewReady, 2)
    assert.equal(report.wallpaper.outputs.length, 1)
    assert.equal(report.wallpaper.passed, 0)
    assert.equal(report.wallpaper.complete, false)
    const sessions = new SessionStore(new Context())
    sessions.create(brandString<SessionId>('session-session-batch'), { meta: { cwd: f.root } })
    f.host.sessions = sessions
    const historical = wallpaperViewSchema.parse(await f.action('wallpaper-read', { sourceRunId: 'session-batch', runId: 'wallpaper-summary-1', offset: 0, limit: 1 }))
    assert.equal(Object.hasOwn(historical, 'previewReady'), false)
    const state = wallpaperStateSchema.parse(dataOf(current).checkpoint.wallpaper)
    const zero = runSchema.parse({ ...current, id: 'wallpaper-summary-zero', data: toJson({ ...dataOf(current), checkpoint: { wallpaper: { ...state, items: state.items.slice(2) } } }) })
    await f.repository.commit({ aggregateId: 'fixture:wallpaper-no-previews', expectedRevision: 0, operationId: 'wallpaper-no-previews', request: {}, state: {}, records: [zero] })
    const empty = wallpaperViewSchema.parse(await f.action('wallpaper-read', { sourceRunId: f.original.id, runId: zero.id, offset: 1, limit: 1 }))
    assert.equal(empty.previewReady, 0)
    assert.equal(empty.counts['expansion-ready'], 3)
    const emptyReport = reportSchema.parse(await f.action('run-get', { runId: zero.id, pageSize: 20 }))
    assert.equal(emptyReport.wallpaper.previewReady, 0)
    assert.equal(emptyReport.wallpaper.complete, false)
    assert.equal(emptyReport.wallpaper.outputs.some(output => output.imageVersionId === 'absent-preview'), false)
    assert.equal(searchBatchPageSchema.safeParse({ ...page, batches: [{ ...page.batches[0], wallpaper: { ...preview, previewReady: -1 } }] }).success, false)
  } finally { await f.cleanup() }
})
