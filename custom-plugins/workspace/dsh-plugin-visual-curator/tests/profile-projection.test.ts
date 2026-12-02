import { test } from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { profileProjectionFixture } from './helpers/profile-projection-fixture.ts'
import { createCuratorStore } from '../src/client/store.ts'
import { assessmentSchema, assetSchema, imageVersionSchema, runSchema, requestSchema, selectionSchema, type RecordKind } from '../src/shared/model.ts'
import { contentDigest } from '../src/domain/repository.ts'
import { dataOf, specOf, toJson } from '../src/host/runtime.ts'

const samples = z.object({ samples: z.array(z.json()) })
const style = z.object({ styleId: z.string(), evidenceLoaded: z.boolean().optional(), analysis: samples.optional(), modelProfile: samples.optional() })

test('workspace task summaries do not read unrelated model history for completed continuations', async context => {
  const f = await profileProjectionFixture(1)
  try {
    const seed = f.repository.list('run')[0]!, spec = specOf(seed)
    const runs = Array.from({ length: 10 }, (_, index) => runSchema.parse({ ...seed, id: `completed-summary-${index}`, owner: { kind: 'profile' }, status: 'completed', outcome: 'target-met', spec: toJson({ ...spec, kind: 'search', input: { targetCount: 1 }, fixed: {} }), data: toJson({ ...dataOf(seed), requestIds: [] }) }))
    const request = requestSchema.parse({ schemaVersion: 1, profileId: f.profileId, id: 'heavy-unrelated-review', createdAt: seed.createdAt, kind: 'request', runId: 'unrelated-history', state: 'committed', requestDigest: contentDigest('unrelated'), data: { bundle: { operation: 'review', inputText: 'Saved synthetic context. '.repeat(8192) }, output: {} } })
    await f.repository.commit({ aggregateId: 'summary-fixture', expectedRevision: 0, operationId: 'summary-fixture', request: {}, records: [...runs, request], state: {} })
    let requestClones = 0
    const clone = structuredClone
    context.mock.method(globalThis, 'structuredClone', <T>(value: T): T => { if (value && typeof value === 'object' && 'kind' in value && value.kind === 'request') requestClones++; return clone(value) })
    const snapshot = z.object({ runs: z.array(z.object({ runId: z.string(), continuation: z.object({ allowed: z.boolean(), reason: z.string() }) })) }).parse(await f.action('snapshot', { includeStyleSamples: false, includeRunResults: false }))
    assert.equal(snapshot.runs.filter(run => run.runId.startsWith('completed-summary-')).length, 10)
    assert.ok(snapshot.runs.filter(run => run.runId.startsWith('completed-summary-')).every(run => run.continuation.reason === 'completed' && !run.continuation.allowed))
    assert.equal(requestClones, 0)
  } finally { await f.cleanup() }
})

test('a compact workspace snapshot reads profile and feedback directories once and leaves unrelated result bodies untouched', async context => {
  const f = await profileProjectionFixture(3, 2)
  try {
    const seed = f.repository.list('run')[0]!, profile = f.repository.list('modelProfile')[0]!, baseImage = f.domain.require('imageVersion', profile.references[0]!.reference.imageVersionId)
    const asset = assetSchema.parse({ ...f.domain.require('asset', baseImage.assetId), id: 'snapshot-result-asset' })
    const image = imageVersionSchema.parse({ ...baseImage, id: 'snapshot-result-image', assetId: asset.id })
    const request = requestSchema.parse({ schemaVersion: 1, profileId: f.profileId, id: 'snapshot-result-request', createdAt: seed.createdAt, kind: 'request',
      runId: 'snapshot-result-run', state: 'reserved', requestDigest: contentDigest('fixture-review'), data: { operation: 'review' } })
    const data = dataOf(seed)
    const run = runSchema.parse({ ...seed, id: request.runId, owner: { kind: 'profile' }, status: 'paused', outcome: undefined,
      spec: toJson({ ...specOf(seed), kind: 'search', input: { targetCount: 1, taskBrief: 'Retain run metadata' }, fixed: {} }),
      data: toJson({ ...data, budget: { ...data.budget, deadlineAt: Date.now() + 60_000 }, checkpoint: {}, counts: { qualified: 1 }, requestIds: [request.id] }) })
    const assessment = assessmentSchema.parse({ schemaVersion: 1, profileId: f.profileId, id: 'snapshot-result-assessment', createdAt: seed.createdAt, kind: 'assessment',
      runId: run.id, imageVersionId: image.id, stage: 'final', releaseId: profile.id, recipeId: profile.recipe.id, reviewBundleId: 'fixture-review', technicalStatus: 'completed', verdict: 'pass', ruleResults: [], cropPotential: 'direct', preferenceScores: {}, data: {} })
    const selection = selectionSchema.parse({ schemaVersion: 1, profileId: f.profileId, id: 'snapshot-result-selection', createdAt: seed.createdAt, kind: 'selection',
      runId: run.id, imageVersionId: image.id, assessmentId: assessment.id, qualification: 'auto-qualified', rank: 0, warnings: [] })
    await f.repository.commit({ aggregateId: 'compact-snapshot-fixture', expectedRevision: 0, operationId: 'seed', request: {}, records: [asset, image, run, request, assessment, selection], state: {} })
    const historicalImage = imageVersionSchema.parse({ ...image, id: 'historical-result-image' })
    const historicalAssessment = assessmentSchema.parse({ ...assessment, id: 'historical-result-assessment', runId: 'historical-run', imageVersionId: historicalImage.id })
    const historicalSelection = selectionSchema.parse({ ...selection, id: 'historical-result-selection', runId: 'historical-run', imageVersionId: historicalImage.id, assessmentId: historicalAssessment.id })
    const historicalRecords = [historicalImage, historicalAssessment, historicalSelection]
    await f.repository.commit({ aggregateId: 'run:historical-run', expectedRevision: 0, operationId: 'seed-history', request: {}, records: historicalRecords, state: {} })
    const scans: RecordKind[] = [], touched: string[] = [], recordIds = f.repository.recordIds.bind(f.repository), read = f.adapter.readRecord.bind(f.adapter)
    context.mock.method(f.repository, 'recordIds', (kind: RecordKind) => { scans.push(kind); return recordIds(kind) })
    context.mock.method(f.adapter, 'readRecord', (key: string) => { const value = read(key); if (value) touched.push(value.id); return value })
    const feedback = context.mock.method(f.domain, 'currentFeedback'), familyStatuses = context.mock.method(f.domain, 'familyConfirmationStatuses')
    const snapshot = z.object({ collectionPaging: z.literal(true), images: z.array(z.json()), nextPageToken: z.string().optional(),
      styles: z.array(z.object({ styleId: z.string(), modelProfile: z.object({ stale: z.boolean() }).optional() })),
      runs: z.array(z.object({ runId: z.string(), status: z.string(), taskBrief: z.string(), counts: z.record(z.string(), z.number()), results: z.array(z.json()), resultSummary: z.json().optional(), continuation: z.json().optional() })) })
    const compact = snapshot.parse(await f.action('snapshot', { includeStyleSamples: false, includeImages: false, includeRunSummaries: false, pageToken: 'unused' }))
    assert.deepEqual(compact.images, [])
    assert.equal(compact.nextPageToken, undefined)
    assert.ok(compact.styles.filter(item => f.styleIds.includes(item.styleId)).every(item => item.modelProfile?.stale === false))
    assert.deepEqual(compact.runs.find(item => item.runId === run.id), { runId: run.id, status: 'paused', taskBrief: 'Retain run metadata', counts: { qualified: 1 }, results: [] })
    assert.equal(scans.filter(kind => kind === 'modelProfile').length, 1)
    assert.equal(feedback.mock.callCount(), 1)
    assert.equal(familyStatuses.mock.callCount(), 0)
    assert.deepEqual(scans.filter(kind => ['assessment', 'imageVersion', 'asset', 'cropCandidate', 'selection', 'request'].includes(kind)), [])
    const resultIds = [asset.id, image.id, request.id, assessment.id, selection.id]
    assert.deepEqual(touched.filter(id => resultIds.some(resultId => resultId === id)), [])
    const detail = z.object({ resultSummary: z.object({ selected: z.literal(1) }), continuation: z.object({ reason: z.literal('outcome-unknown'), allowed: z.literal(false) }), results: z.tuple([z.object({ imageVersionId: z.literal(image.id) })]) })
    touched.length = 0
    detail.parse(await f.action('run-get', { runId: run.id }))
    assert.deepEqual(touched.filter(id => historicalRecords.some(record => record.id === id)), [])
  } finally { await f.cleanup() }
})

test('workspace summaries omit image observations while style details retain every positive and negative sample', async () => {
  const f = await profileProjectionFixture(40, 2)
  try {
    const full = z.object({ styles: z.array(style) }).parse(await f.action('snapshot'))
    const reads: string[] = [], get = f.repository.get.bind(f.repository)
    f.repository.get = (...args) => { if (args[0] === 'observation') reads.push(args[1]); return get(...args) }
    const compact = z.object({ styles: z.array(style) }).parse(await f.action('snapshot', { includeStyleSamples: false }))
    assert.deepEqual(compact.styles.map(item => item.styleId), full.styles.map(item => item.styleId))
    assert.ok(compact.styles.every(item => item.evidenceLoaded === false && !item.analysis?.samples.length && !item.modelProfile?.samples.length))
    assert.equal(reads.length, 0, 'A summary must not decode observations that are not requested')
    const detail = style.parse(await f.action('style-get', { styleId: f.styleIds[0]! }))
    assert.equal(detail.modelProfile!.samples.length, 40)
    assert.deepEqual(detail, full.styles.find(item => item.styleId === detail.styleId))
  } finally { await f.cleanup() }
})

test('style listing projects only the requested page and preserves full detail fields', async () => {
  const f = await profileProjectionFixture(16, 3)
  try {
    const get = f.repository.get.bind(f.repository), observationIds = new Set<string>()
    f.repository.get = (...args) => { if (args[0] === 'observation') observationIds.add(args[1]); return get(...args) }
    const page = z.object({ items: z.array(style), pageToken: z.string() }).parse(await f.action('style-list', { pageSize: 1 }))
    assert.equal(page.items[0]!.styleId, f.styleIds[0])
    assert.equal(observationIds.size, 16, 'Other collection pages must not decode their observations')
    assert.deepEqual(page.items[0], style.parse(await f.action('style-get', { styleId: f.styleIds[0]! })))
    const next = z.object({ items: z.array(style) }).parse(await f.action('style-list', { pageSize: 1, pageToken: page.pageToken }))
    assert.equal(next.items[0]!.styleId, f.styleIds[1])
  } finally { await f.cleanup() }
})

test('opening a profile loads evidence once and later workspace refreshes retain it for the same analysis', async () => {
  const f = await profileProjectionFixture(30)
  const reads: string[] = [], store = createCuratorStore({ invoke: (operation, args) => { reads.push(operation); return f.action(operation, args) } })
  try {
    await store.reload()
    const styleId = f.styleIds[0]!, summary = store.getSnapshot().snapshot!.styles.find(item => item.styleId === styleId)!
    assert.equal(summary.evidenceLoaded, false)
    assert.equal(summary.modelProfile!.samples.length, 0)
    reads.length = 0
    await store.reconcileProfile(styleId)
    const loaded = store.getSnapshot().snapshot!.styles.find(item => item.styleId === styleId)!
    assert.deepEqual(reads, ['style-get'])
    assert.equal(loaded.modelProfile!.samples.length, 30)
    assert.equal(loaded.modelProfile!.samples.filter(item => item.role === 'negative').length, 3)
    await store.reload()
    const refreshed = store.getSnapshot().snapshot!.styles.find(item => item.styleId === styleId)!
    assert.strictEqual(refreshed.modelProfile!.samples, loaded.modelProfile!.samples)
    reads.length = 0
    await store.reconcileProfile(styleId)
    assert.deepEqual(reads, ['profile-current'])
    assert.strictEqual(store.getSnapshot().snapshot!.styles.find(item => item.styleId === styleId)!.modelProfile!.samples, loaded.modelProfile!.samples)
  } finally { store.dispose(); await f.cleanup() }
})

test('a new completed analysis invalidates previously loaded evidence before reopening the dialog', async () => {
  const f = await profileProjectionFixture(12), store = createCuratorStore({ invoke: f.action })
  try {
    const styleId = f.styleIds[0]!
    await store.reload(); await store.reconcileProfile(styleId)
    const original = store.getSnapshot().snapshot!.styles.find(item => item.styleId === styleId)!
    await f.action('reference-analyze', { operationId: 'new-projection-analysis', styleId, buildDataset: true }); await f.jobs.drain()
    await store.reload()
    const summary = store.getSnapshot().snapshot!.styles.find(item => item.styleId === styleId)!
    assert.notEqual(summary.modelProfile!.analysisRunId, original.modelProfile!.analysisRunId)
    assert.equal(summary.evidenceLoaded, false)
    assert.equal(summary.modelProfile!.samples.length, 0)
    await store.reconcileProfile(styleId)
    assert.equal(store.getSnapshot().snapshot!.styles.find(item => item.styleId === styleId)!.modelProfile!.samples.length, 12)
  } finally { store.dispose(); await f.cleanup() }
})

test('a delayed profile detail cannot overwrite newer collection metadata', async () => {
  const f = await profileProjectionFixture(8)
  let release!: () => void, ready!: () => void, hold = true
  const gate = new Promise<void>(resolve => { release = resolve }), waiting = new Promise<void>(resolve => { ready = resolve })
  const store = createCuratorStore({ invoke: async (operation, args) => {
    const value = await f.action(operation, args)
    if (operation === 'style-get' && hold) { ready(); await gate }
    return value
  } })
  let loading: Promise<void> | undefined
  try {
    const styleId = f.styleIds[0]!
    await store.reload(); loading = store.reconcileProfile(styleId); await waiting
    await f.action('style-rename', { operationId: 'projection-rename', styleId, expectedRevision: 1, name: 'Newer collection name' })
    await store.reload(); release()
    await assert.rejects(loading, /revision-conflict/)
    const current = store.getSnapshot().snapshot!.styles.find(item => item.styleId === styleId)!
    assert.equal(current.name, 'Newer collection name')
    assert.equal(current.evidenceLoaded, false)
    hold = false; await store.reconcileProfile(styleId)
    assert.equal(store.getSnapshot().snapshot!.styles.find(item => item.styleId === styleId)!.modelProfile!.samples.length, 8)
  } finally { release(); await loading?.catch(() => {}); store.dispose(); await f.cleanup() }
})
