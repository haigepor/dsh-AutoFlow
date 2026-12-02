import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createHash } from 'node:crypto'
import { Context } from '@deepseek-ai/cordis'
import { SessionStore, SessionId } from '@deepseek-ai/dsh-session'
import sharp from 'sharp'
import { z } from 'zod'
import { CuratorDomain } from '../src/domain/curator.ts'
import { contentDigest, DomainRepository, MemoryDomainAdapter } from '../src/domain/repository.ts'
import { remoteReferenceBlob } from '../src/media/remote-reference.ts'
import { assetSchema, imageVersionSchema, modelProfileSchema, recipeSchema, referenceSnapshotSchema, runSchema, selectionSchema, assessmentSchema, type DomainActor, type CuratorRecord } from '../src/shared/model.ts'
import { freezeSearchExclusions, imageExclusion, searchHistoryRuns, searchSourceKey, sourceExclusion } from '../src/host/search-exclusions.ts'
import { storageFixture } from './helpers/storage-fixture.ts'
import { serviceFixture } from './helpers/service-fixture.ts'
import { sourceIdentity } from '../src/host/providers.ts'
import { dataOf, toJson } from '../src/host/runtime.ts'
import { resolveConfig } from '../src/host/config.ts'
import { searchScreeningCheckpointSchema } from '../src/host/search-screening-state.ts'

const base = { schemaVersion: 1, profileId: 'exclusion-test', createdAt: '2026-11-02T00:00:00.000Z' }
const actor: DomainActor = { kind: 'human', id: 'owner', profileId: base.profileId }
const recipe = recipeSchema.parse({ ...base, id: 'recipe', kind: 'recipe', visionRevision: 'test', model: 'test', vendorVersion: null, promptVersion: 'test', outputSchemaVersion: '1', preprocessingVersion: '1', referenceStrategy: { maxImages: 4, maxBytes: 1000 }, preferenceScale: { min: 0, max: 1, weights: {} }, unknownPolicy: 'needs-review', tieBreak: 'stable-id' })
const profile = modelProfileSchema.parse({ ...base, id: 'profile', kind: 'modelProfile', styleId: 'style', draftId: 'draft', draftRevision: 1, access: { kind: 'profile-library' }, analysisRunId: 'analysis', referenceDigest: `sha256-v1:${'a'.repeat(64)}`, contentDigest: `sha256-v1:${'b'.repeat(64)}`, revision: 1, model: 'test', matchingPrompt: '', rules: [], references: [], recipe, groups: [], options: [] })
const search = { config: resolveConfig({ source: { provider: 'unsplash' } }), input: { taskBrief: 'Find complete vehicle portraits.' }, fixed: { release: toJson(profile), output: { kind: 'original' } } }

test('source identity distinguishes exact providers and photo ids while Unsplash stays stable across account changes', () => {
  const one = { providerId: 'unsplash', providerAssetId: 'photo-a', accountIdentity: 'account-a' }
  assert.equal(searchSourceKey(one), searchSourceKey({ ...one, accountIdentity: 'account-b' }))
  assert.notEqual(searchSourceKey(one), searchSourceKey({ ...one, providerAssetId: 'photo-b' }))
  assert.notEqual(searchSourceKey(one), searchSourceKey({ ...one, providerId: 'other-provider' }))
  const privateSource = { ...one, providerId: 'private-provider' }
  assert.notEqual(searchSourceKey(privateSource), searchSourceKey({ ...privateSource, accountIdentity: 'account-b' }))
})

test('frozen references cover both roles and never treat a remote URL descriptor as a pixel digest', async () => {
  const domain = new CuratorDomain(base.profileId, new DomainRepository(base.profileId, new MemoryDomainAdapter()))
  const source = { kind: 'provider' as const, providerId: 'unsplash', providerAssetId: 'negative-photo', accountIdentity: 'account-a', description: 'Negative', obtainedAt: base.createdAt }
  const negativeAsset = assetSchema.parse({ ...base, id: 'negative-asset', kind: 'asset', familyId: 'negative', source, access: { kind: 'profile-library' }, exportPermission: 'references-only', groupingStatus: 'unreviewed' })
  const blob = remoteReferenceBlob({ providerId: 'unsplash', photoId: source.providerAssetId, accountId: source.accountIdentity, url: 'https://images.unsplash.com/photo-negative?w=900', thumbnailUrl: 'https://images.unsplash.com/photo-negative?w=320' })
  const negative = imageVersionSchema.parse({ ...base, id: 'negative-image', kind: 'imageVersion', assetId: negativeAsset.id, versionKind: 'remote-reference', blob, geometry: { width: 900, height: 600, colorSpace: 'unverified', processorVersion: 'test' } })
  const positiveAsset = assetSchema.parse({ ...negativeAsset, id: 'positive-asset', familyId: 'positive', source: { kind: 'local-import', description: 'Positive pixels' } })
  const positive = imageVersionSchema.parse({ ...negative, id: 'positive-image', assetId: positiveAsset.id, versionKind: 'normalized', blob: { digest: 'c'.repeat(64), byteLength: 10, mime: 'image/png', storageRef: 'blobs/positive' } })
  await domain.repository.commit({ aggregateId: 'images', expectedRevision: 0, operationId: 'images', request: {}, records: [negativeAsset, negative, positiveAsset, positive], state: {} })
  const snapshot = (image: typeof negative, role: 'positive' | 'negative') => referenceSnapshotSchema.parse({ reference: { ...base, id: `reference-${role}`, kind: 'reference', styleId: 'style', imageVersionId: image.id, role, intent: { kind: 'overall' }, context: {}, feedbackThreadIds: [] }, imageDigest: image.blob.digest, familyId: role, feedbackIds: [] })
  const original = modelProfileSchema.parse({ ...profile, references: [snapshot(negative, 'negative'), snapshot(positive, 'positive')] })
  const policy = freezeSearchExclusions(domain, original, actor, [])
  assert.equal(sourceExclusion(policy, { ...source, accountIdentity: 'account-b' }), 'negative-reference')
  assert.equal(policy.digests[blob.digest], undefined)
  assert.equal(policy.digests[positive.blob.digest], 'reference')
  const changed = modelProfileSchema.parse({ ...original, references: [snapshot(positive, 'positive')] })
  assert.equal(Object.keys(freezeSearchExclusions(domain, changed, actor, []).sources).length, 0)
  assert.equal(Object.keys(policy.sources).length, 1, 'A later reference edit must not mutate an accepted policy')
  assert.equal(imageExclusion(policy, positive, positiveAsset), 'reference')
  assert.equal(sourceExclusion(undefined, source), undefined)
})

test('history is collection scoped, ignores unreviewed candidates and requires the original image reader', async () => {
  const domain = new CuratorDomain(base.profileId, new DomainRepository(base.profileId, new MemoryDomainAdapter()))
  const asset = assetSchema.parse({ ...base, id: 'private-asset', kind: 'asset', familyId: 'private', source: { kind: 'provider', providerId: 'unsplash', providerAssetId: 'private-photo', accountIdentity: 'private-account', description: 'Private photo', obtainedAt: base.createdAt }, access: { kind: 'session-run', sessionId: 'original-session' }, exportPermission: 'references-only', groupingStatus: 'unreviewed' })
  const image = imageVersionSchema.parse({ ...base, id: 'private-image', kind: 'imageVersion', assetId: asset.id, versionKind: 'normalized', blob: { digest: 'd'.repeat(64), byteLength: 20, mime: 'image/png', storageRef: 'blobs/private' }, geometry: { width: 100, height: 100, colorSpace: 'srgb', processorVersion: 'test' } })
  const run = runSchema.parse({ ...base, id: 'prior-run', kind: 'run', owner: { kind: 'session', sessionId: 'original-session' }, revision: 1, status: 'completed', stage: 'finalizing', spec: { kind: 'search', fixed: { release: { styleId: 'style' } } }, data: {} })
  const unselected = runSchema.parse({ ...run, id: 'unselected-run' })
  const selected = selectionSchema.parse({ ...base, id: 'selected', kind: 'selection', runId: run.id, imageVersionId: image.id, assessmentId: 'assessment', qualification: 'auto-qualified', rank: 0, warnings: [] })
  await domain.repository.commit({ aggregateId: 'prior', expectedRevision: 0, operationId: 'prior', request: {}, records: [asset, image, run, unselected, selected], state: {} })
  assert.deepEqual(searchHistoryRuns(domain, 'style').map(item => item.id), [run.id])
  assert.deepEqual(searchHistoryRuns(domain, 'other-style'), [])
  assert.throws(() => freezeSearchExclusions(domain, profile, actor, [{ run, actor }], search), { code: 'owner-denied' })
  const policy = freezeSearchExclusions(domain, profile, actor, [{ run, actor: { ...actor, sessionId: 'original-session' } }], search)
  assert.equal(sourceExclusion(policy, { providerId: 'unsplash', providerAssetId: 'private-photo', accountIdentity: 'new-account' }), 'previous-selection')
  assert.equal(policy.digests[image.blob.digest], 'previous-selection')
})

test('Unsplash source rejections read matching assessments without opening other review histories', async t => {
  const f = await storageFixture()
  t.after(f.cleanup)
  const reads: string[] = []
  const openUnit = f.backend.kv.open.bind(f.backend.kv)
  f.backend.kv.open = async descriptor => {
    const unit = await openUnit(descriptor), read = unit.readRecordSync?.bind(unit)
    if (read && descriptor.name.endsWith('_delta_v1')) unit.readRecordSync = (table, key) => {
      if (table === 'records') reads.push(key)
      return read(table, key)
    }
    return unit
  }
  const identity = { ...base, profileId: f.profileId }
  const reader = f.actor
  let opened = await f.open()
  const keys = new Map<string, string>()
  const cases = [
    { id: 'source-rejected', technicalStatus: 'completed', verdict: 'reject', styleId: profile.styleId },
    { id: 'unknown', technicalStatus: 'completed', verdict: 'needs-review', styleId: profile.styleId },
    { id: 'technical', technicalStatus: 'failed', styleId: profile.styleId },
    { id: 'other-style', technicalStatus: 'completed', verdict: 'reject', styleId: 'other-style' },
    { id: 'legacy-unknown', technicalStatus: 'completed', verdict: 'reject', styleId: profile.styleId, legacy: true },
    { id: 'different-review', technicalStatus: 'completed', verdict: 'reject', styleId: profile.styleId, recipeId: 'another-recipe' },
  ]
  for (const [index, item] of cases.entries()) {
    const asset = assetSchema.parse({ ...identity, id: `asset-${item.id}`, kind: 'asset', familyId: item.id, source: { kind: 'provider', providerId: 'unsplash', providerAssetId: item.id, accountIdentity: 'old-account', description: 'Synthetic photo', obtainedAt: base.createdAt }, access: { kind: 'profile-library' }, exportPermission: 'references-only', groupingStatus: 'unreviewed' })
    const image = imageVersionSchema.parse({ ...identity, id: `image-${item.id}`, kind: 'imageVersion', assetId: asset.id, versionKind: 'normalized', blob: { digest: String(index + 1).repeat(64), byteLength: 1, mime: 'image/png', storageRef: `synthetic-${index}` }, geometry: { width: 1, height: 1, colorSpace: 'srgb', processorVersion: 'fixture' } })
    const run = runSchema.parse({ ...identity, id: `run-${item.id}`, kind: 'run', owner: { kind: 'profile' }, revision: 1, status: 'completed', stage: 'finalizing', spec: { kind: 'search', ...search, fixed: { ...(item.legacy ? {} : search.fixed), release: { ...profile, styleId: item.styleId } } }, data: {} })
    const assessment = assessmentSchema.parse({ ...identity, id: `assessment-${item.id}`, kind: 'assessment', imageVersionId: image.id, runId: run.id, stage: 'source', standard: { kind: profile.kind, id: profile.id, contentDigest: profile.contentDigest }, recipeId: item.recipeId ?? recipe.id, reviewBundleId: item.id, technicalStatus: item.technicalStatus, ...(item.verdict ? { verdict: item.verdict } : {}), ruleResults: [], cropPotential: 'unknown', preferenceScores: {}, data: {} })
    const records: CuratorRecord[] = [asset, image, run, assessment]
    if (item.id === 'source-rejected' || item.id === 'other-style') {
      const selectedAsset = assetSchema.parse({ ...asset, id: `asset-selected-${item.id}`, familyId: `selected-${item.id}`, source: { ...asset.source, providerAssetId: `selected-${item.id}` } })
      const selectedImage = imageVersionSchema.parse({ ...image, id: `image-selected-${item.id}`, assetId: selectedAsset.id, blob: { ...image.blob, digest: (index + 10).toString(16).repeat(64), storageRef: `synthetic-selected-${index}` } })
      records.push(selectedAsset, selectedImage, selectionSchema.parse({ ...identity, id: 'selected-' + item.id, kind: 'selection', runId: run.id, imageVersionId: selectedImage.id, assessmentId: assessment.id, qualification: 'auto-qualified', rank: 0, warnings: [] }))
    }
    for (const record of records) keys.set(record.id, `${record.kind}-${contentDigest(record).slice(10)}`)
    await opened.repository.commit({ aggregateId: 'run:' + run.id, expectedRevision: 0, operationId: item.id, request: {}, records, state: {} })
  }
  await opened.close()
  reads.length = 0
  opened = await f.open()
  const domain = f.domain(opened.repository)
  const scopedHistory = searchHistoryRuns(domain, profile.styleId, search).map(run => ({ run, actor: reader }))
  const scoped = freezeSearchExclusions(domain, profile, reader, scopedHistory, search)
  assert.equal(sourceExclusion(scoped, { providerId: 'unsplash', providerAssetId: 'source-rejected', accountIdentity: 'new-account' }), 'previous-rejection')
  assert.ok(reads.includes(keys.get('assessment-source-rejected')!))
  for (const id of ['assessment-other-style', 'selected-other-style', 'assessment-legacy-unknown']) assert.ok(!reads.includes(keys.get(id)!), id)
  const history = searchHistoryRuns(domain, profile.styleId).map(run => ({ run, actor: reader }))
  assert.deepEqual(new Set(history.map(({ run }) => run.id)), new Set(['run-source-rejected', 'run-legacy-unknown', 'run-different-review']))
  const reason = (id: string, current = search) => sourceExclusion(freezeSearchExclusions(domain, profile, reader, history, current), { providerId: 'unsplash', providerAssetId: id, accountIdentity: 'new-account' })
  assert.equal(reason('source-rejected'), 'previous-rejection')
  assert.equal(reason('selected-source-rejected'), 'previous-selection')
  for (const id of ['unknown', 'technical', 'other-style', 'selected-other-style', 'legacy-unknown', 'different-review']) assert.equal(reason(id), undefined)
  assert.equal(reason('source-rejected', { ...search, input: { taskBrief: 'Find distant vehicles.' } }), undefined)
  assert.equal(reason('source-rejected', { ...search, fixed: { ...search.fixed, output: { kind: 'preview' } } }), undefined)
  assert.equal(reason('source-rejected', { ...search, config: { ...search.config, vision: { ...search.config.vision, model: 'different-model' } } }), undefined)
  assert.equal(reason('source-rejected', { ...search, config: resolveConfig({ source: { provider: 'generic' } }) }), 'previous-rejection', 'Generic searches retain their existing history policy')
  const image = domain.require('imageVersion', 'image-source-rejected')
  const accepted = referenceSnapshotSchema.parse({ reference: { ...identity, id: 'accepted-reference', kind: 'reference', styleId: profile.styleId, imageVersionId: image.id, role: 'negative', intent: { kind: 'overall' }, context: {}, feedbackThreadIds: [] }, imageDigest: image.blob.digest, familyId: 'accepted', feedbackIds: ['accepted'], judgments: [{ feedbackId: 'accepted', value: 'accept' }] })
  const revised = freezeSearchExclusions(domain, modelProfileSchema.parse({ ...profile, references: [accepted] }), reader, history, search)
  assert.equal(sourceExclusion(revised, { providerId: 'unsplash', providerAssetId: 'source-rejected', accountIdentity: 'new-account' }), 'reference')
})

test('coarse exclusions require equivalent Unsplash review and screening inputs', async () => {
  const domain = new CuratorDomain(base.profileId, new DomainRepository(base.profileId, new MemoryDomainAdapter()))
  const checkpoint = searchScreeningCheckpointSchema.parse({ version: 1, nextQuery: 0, nextPool: 1, pages: [], queryCandidates: [], seenIds: ['obvious', 'uncertain', 'deep'], candidateCount: 3, seenDigests: [], excluded: {}, screened: { obvious: { decision: 'obvious-reject', reason: 'A supported visual mismatch.' }, uncertain: { decision: 'uncertain', reason: 'Insufficient evidence.' }, deep: { decision: 'deep-review', reason: 'Requires full review.' } }, fallbacks: {}, importedImages: {}, deepDone: [], deepReviewed: 0, failedQueries: 0, sourceLimited: false, issues: [] })
  const searchScreening = { version: 1, candidatePoolSize: 50, batchSize: 6, maxScreeningImageEdge: 384 }
  const scoped = { ...search, fixed: { ...search.fixed, searchScreening } }
  const run = runSchema.parse({ ...base, id: 'coarse-run', kind: 'run', owner: { kind: 'profile' }, revision: 1, status: 'completed', stage: 'finalizing', spec: { kind: 'search', ...scoped }, data: { checkpoint: { searchScreening: checkpoint } } })
  await domain.repository.commit({ aggregateId: 'coarse', expectedRevision: 0, operationId: 'coarse', request: {}, records: [run], state: {} })
  assert.deepEqual(searchHistoryRuns(domain, profile.styleId).map(item => item.id), [run.id])
  const history = [{ run, actor }]
  const policy = freezeSearchExclusions(domain, profile, actor, history, scoped)
  const reason = (id: string, exclusions = policy) => sourceExclusion(exclusions, { providerId: 'unsplash', providerAssetId: id, accountIdentity: 'another-account' })
  assert.equal(reason('obvious'), 'previous-rejection')
  assert.equal(reason('uncertain'), undefined)
  assert.equal(reason('deep'), undefined)
  assert.equal(reason('obvious', freezeSearchExclusions(domain, profile, actor, history, search)), undefined)
  assert.equal(reason('obvious', freezeSearchExclusions(domain, profile, actor, history, { ...scoped, input: { taskBrief: 'A new task.' } })), undefined)
  assert.equal(reason('obvious', freezeSearchExclusions(domain, profile, actor, history, { ...scoped, fixed: { ...scoped.fixed, searchScreening: { ...searchScreening, maxScreeningImageEdge: 512 } } })), undefined)
  const oldCheckpoint = runSchema.parse({ ...run, data: { checkpoint: { searchScreening: { ...checkpoint, version: 0 } } } })
  assert.equal(reason('obvious', freezeSearchExclusions(domain, profile, actor, [{ run: oldCheckpoint, actor }], scoped)), undefined)
  assert.equal(domain.repository.list('assessment').length, 0)
  assert.equal(Object.keys(policy.digests).length, 0)
})

test('new Unsplash runs freeze equivalent rejections and review the same photo when the task changes', async () => {
  const f = await serviceFixture(undefined, {}, {}, { provider: 'unsplash' })
  try {
    await f.service.initialize()
    const style = z.object({ id: z.string() }).parse(await f.action('style-create', { operationId: 'style', name: 'Search histories' }))
    await f.action('reference-import', { operationId: 'reference', styleId: style.id, expectedRevision: 1, files: [{ name: 'reference.png', mime: 'image/png', base64: f.referenceImage.toString('base64'), role: 'positive', intent: 'overall', dimensions: [] }] })
    await f.action('reference-analyze', { operationId: 'analysis', styleId: style.id }); await f.jobs.drain()
    const standard = f.repository.list('modelProfile')[0]!
    const start = async (operationId: string, taskBrief: string) => {
      const { runId } = z.object({ runId: z.string() }).parse(await f.action('search-start', { operationId, releaseId: standard.id, sourceId: 'unsplash', taskBrief, queries: ['landscape forest road'], targetCount: 1, output: { kind: 'original' } }))
      await f.jobs.drain()
      return f.domain.require('run', runId)
    }
    const brief = 'Find a forest photograph with a dominant road.'
    f.http.mode = 'reject-final'
    const rejected = await start('rejected', brief)
    assert.ok(f.repository.list('assessment').some(item => item.runId === rejected.id && item.stage === 'final' && item.verdict === 'reject'))
    f.http.mode = 'pass'
    const equivalent = await start('equivalent', brief)
    assert.equal(dataOf(equivalent).counts.excludedPrevious, 1)
    assert.equal(dataOf(equivalent).budget.vision, 0)
    const changed = await start('changed', 'Find a forest photograph with a distant road.')
    assert.equal(changed.outcome, 'target-met')
    assert.equal(dataOf(changed).counts.excludedPrevious, 0)
    assert.equal(f.repository.list('selection').filter(item => item.runId === changed.id).length, 1)
  } finally { await f.cleanup() }
})

test('the human preparation path may exclude readable collection history while a free Agent cannot acquire another Session’s images', async () => {
  const f = await serviceFixture(), context = new Context(), sessions = new SessionStore(context)
  try {
    await f.service.initialize()
    for (const id of ['private-session', 'agent-session']) sessions.create(SessionId(id), { meta: { cwd: f.root } })
    f.host.sessions.get = id => sessions.get(id)
    const style = z.object({ id: z.string() }).parse(await f.action('style-create', { operationId: 'style', name: 'History access' }))
    const reference = await sharp({ create: { width: 400, height: 200, channels: 3, background: '#314f77' } }).png().toBuffer()
    await f.action('reference-import', { operationId: 'reference', styleId: style.id, expectedRevision: 1, files: [{ name: 'reference.png', mime: 'image/png', base64: reference.toString('base64'), role: 'positive', intent: 'overall', dimensions: [] }] })
    await f.action('reference-analyze', { operationId: 'analysis', styleId: style.id, buildDataset: true }); await f.jobs.drain()
    const standard = f.repository.list('modelProfile')[0]!, analysis = f.domain.require('run', standard.analysisRunId), source = sourceIdentity(f.service.config)
    const blob = { digest: createHash('sha256').update(f.http.image).digest('hex'), byteLength: f.http.image.length, mime: 'image/png', storageRef: 'private-history-not-read' }
    const asset = assetSchema.parse({ schemaVersion: 1, profileId: f.profileId, createdAt: base.createdAt, id: 'history-asset', kind: 'asset', familyId: 'history', source: { kind: 'provider', ...source, providerAssetId: 'one', description: 'Prior selection', obtainedAt: base.createdAt }, access: { kind: 'session-run', sessionId: 'private-session' }, originalBlob: blob, exportPermission: 'references-only', groupingStatus: 'unreviewed' })
    const image = imageVersionSchema.parse({ schemaVersion: 1, profileId: f.profileId, createdAt: base.createdAt, id: 'history-image', kind: 'imageVersion', assetId: asset.id, versionKind: 'normalized', blob, geometry: { width: 400, height: 200, colorSpace: 'srgb', processorVersion: 'fixture' } })
    const run = runSchema.parse({ ...analysis, id: 'history-search', owner: { kind: 'session', sessionId: 'private-session' }, status: 'completed', spec: { kind: 'search', config: f.service.config, input: {}, fixed: { release: toJson(standard) }, specDigest: 'history' } })
    const selection = selectionSchema.parse({ schemaVersion: 1, profileId: f.profileId, createdAt: base.createdAt, id: 'history-selection', kind: 'selection', runId: run.id, imageVersionId: image.id, assessmentId: 'history-assessment', qualification: 'auto-qualified', rank: 0, warnings: [] })
    await f.repository.commit({ aggregateId: 'history', expectedRevision: 0, operationId: 'history', request: {}, records: [asset, image, run, selection], state: {} })
    const args = { releaseId: standard.id, sourceId: source.providerId, taskBrief: 'Find a different image.', targetCount: 1, output: { kind: 'original' } }
    const human = z.object({ runId: z.string() }).parse(await f.action('search-start', { ...args, operationId: 'human-search' })); await f.jobs.drain()
    assert.equal(dataOf(f.domain.require('run', human.runId)).counts.excludedPrevious, 1)
    assert.equal(f.repository.list('selection').filter(item => item.runId === human.runId).length, 0)
    const agent = z.object({ runId: z.string() }).parse(await f.service.action({ operation: 'search-start', args: { ...args, operationId: 'agent-search' } }, { kind: 'agent', id: 'agent-session', sessionId: 'agent-session', profileId: f.profileId }, new AbortController().signal)); await f.jobs.drain()
    assert.equal(dataOf(f.domain.require('run', agent.runId)).counts.excludedPrevious, 0)
    assert.equal(f.repository.list('selection').filter(item => item.runId === agent.runId).length, 1)
  } finally { await f.cleanup(); await context.fiber.dispose() }
})
