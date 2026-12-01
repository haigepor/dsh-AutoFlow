import { SearchOriginals } from '../src/host/search-originals.ts'
/** Real search workers, image decoding and persistence with only external source/model boundaries scripted. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { z } from 'zod'
import { DomainRepository, MemoryDomainAdapter } from '../src/domain/repository.ts'
import { CuratorDomain } from '../src/domain/curator.ts'
import { resolveConfig } from '../src/host/config.ts'
import { createSearchWorker } from '../src/host/search-workflow.ts'
import { importedRecords } from '../src/host/imports.ts'
import { MediaError } from '../src/media/errors.ts'
import { RunEngine, dataOf, toJson, type ExecutionSpec, type Worker } from '../src/host/runtime.ts'
import { searchScreeningSummary, searchScreeningState } from '../src/host/search-screening-state.ts'
import { freezeSearchExclusions, searchSourceKey } from '../src/host/search-exclusions.ts'
import { AssetFiles, CompatibleVisionProvider, type HttpClient } from '../src/media/index.ts'
import type { SourceQuery } from '../src/media/source.ts'
import { modelProfileSchema, recipeSchema, styleSchema, draftSchema, type RunRecord } from '../src/shared/model.ts'
import { FixtureJobs } from './helpers/service-fixture.ts'
import { CuratorError } from '../src/shared/errors.ts'
import { searchReviewEvidenceSchema, classifiedSearchReviewEvidenceSchema, type SearchReviewEvidence } from '../src/media/search-review-evidence.ts'

const base = { schemaVersion: 1, profileId: 'screening-test', createdAt: '2026-11-04T00:00:00.000Z' }
const rule = { ruleId: 'green', statement: 'Use a green palette.', dimension: 'color', condition: {}, strength: 'preferred', stage: 'source', check: { kind: 'visual', criterion: 'Green colors dominate.' }, exceptions: [], supportRefs: [], counterRefs: [], confirmation: { status: 'suggested' } }
const recipe = recipeSchema.parse({ ...base, id: 'recipe', kind: 'recipe', visionRevision: 'fixture', model: 'fixture', vendorVersion: 'fixture-v1', promptVersion: 'visual-curator-rules-v3', outputSchemaVersion: 'v1', preprocessingVersion: 'v1', referenceStrategy: { maxImages: 4, maxBytes: 1000000 }, preferenceScale: { min: 0, max: 1, weights: { color: 1 } }, styleMatching: { version: 2, minSatisfiedRatio: 0.75 }, unknownPolicy: 'needs-review', tieBreak: 'stable-id' })
const profile = modelProfileSchema.parse({ ...base, id: 'profile', kind: 'modelProfile', styleId: 'style', draftId: 'draft', draftRevision: 1, access: { kind: 'profile-library' }, analysisRunId: 'analysis', referenceDigest: `sha256-v1:${'a'.repeat(64)}`, contentDigest: `sha256-v1:${'b'.repeat(64)}`, revision: 1, model: 'fixture', matchingPrompt: 'Inspect the green palette.', rules: [rule], references: [], recipe, groups: [], options: [{ rule, enabled: true, groupId: null, selectionSource: 'model', sourceStatement: rule.statement, reason: 'consistent' }] })
const requestSchema = z.object({ messages: z.array(z.object({ role: z.string(), content: z.union([z.string(), z.array(z.object({ type: z.string(), text: z.string().optional(), image_url: z.object({ url: z.string() }).optional() }))]) })) })
const payloadSchema = z.object({ input: z.object({ operation: z.string(), stage: z.string().optional(), requestId: z.string(), searchReview: z.object({ phase: z.enum(['initial', 'challenge']), evidenceVersion: z.union([z.literal(2), z.literal(3)]).optional(), firstReview: z.json().optional() }).optional(), images: z.array(z.object({ imageVersionId: z.string() })), rules: z.array(z.object({ ruleId: z.string() })) }) })

async function fixture(options: { originals?: SearchOriginals; count?: number; pool?: 50 | 100; target?: number; allReject?: boolean; rejectFinal?: boolean; malformed?: boolean; maxVisionCalls?: number; retryAttempts?: number; defaultLimits?: boolean; output?: 'preview' | 'original'; duplicatePages?: boolean; pauseScreen?: boolean; pauseReview?: boolean; overlapScreening?: boolean; restrictedOriginals?: boolean; lookupRestricted?: boolean; dimensions?(id: string): { width: number; height: number }; originalUrl?(id: string): string; ruleStatus?(ruleId: string, stage?: string): 'satisfied' | 'violated' | 'unknown'; queries?: string[]; color?(id: string): 'green' | 'red' | 'blue'; page?(query: string, page: number): { ids: string[]; nextCursor: string | null }; media?(id: string, signal: AbortSignal | undefined): Promise<void>; previews?: ReadonlyMap<string, Buffer>; score?(id: string, independent: boolean): number; independentReject?(id: string): boolean; related?(id: string): string[]; evidence?(id: string, independent: boolean, evidence: SearchReviewEvidence): SearchReviewEvidence; screen?(ids: string[]): Promise<void>; review?(id: string, independent: boolean): Promise<void>; violations?(index: number, imageVersionId: string): { ruleId: string; evidenceImageVersionId: string; visibility: 'visible' | 'unknown'; observation: string }[] } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'visual-screening-'))
  const repository = new DomainRepository(base.profileId, new MemoryDomainAdapter()), domain = new CuratorDomain(base.profileId, repository)
  const jobs = new FixtureJobs(), engine = new RunEngine(repository, jobs)
  const config = resolveConfig({ source: { provider: 'unsplash' }, ...(options.defaultLimits ? {} : {
    limits: { maxConcurrentRequests: 3, maxSearchPages: 12, maxCandidates: 300, maxVisionCalls: options.maxVisionCalls ?? 60, maxDownloadBytes: 50_000_000, maxRetryAttempts: options.retryAttempts ?? 0, retryDelayMs: 0, pageSize: 30 },
  }) })
  const files = new AssetFiles(root, { maxFileBytes: 1_000_000, maxPixels: 3_000_000, maxDimension: 2000, previewMaxDimension: 200, maxStorageBytes: 10_000_000 })
  const count = options.count ?? 12, ids = Array.from({ length: count }, (_, index) => `photo-${index}`)
  const green = await sharp({ create: { width: 1200, height: 800, channels: 3, background: '#00dd00' } }).png().toBuffer()
  const red = await sharp({ create: { width: 1200, height: 800, channels: 3, background: '#dd0000' } }).png().toBuffer()
  const blue = await sharp({ create: { width: 1200, height: 800, channels: 3, background: '#0000dd' } }).png().toBuffer()
  const pixels = (id: string) => ({ green, red, blue })[options.color?.(id) ?? (!options.allReject && id === ids.at(-1) ? 'green' : !options.allReject && id === ids.at(-2) ? 'blue' : 'red')]
  const item = (id: string) => ({ providerAssetId: id, ...(options.dimensions?.(id) ?? { width: 1200, height: 800 }), previewUrl: `https://images.unsplash.com/${id}/regular`, thumbnailUrl: `https://images.unsplash.com/${id}/small`, ...(options.restrictedOriginals ? { originalUnavailable: 'restricted' as const } : { originalUrl: options.originalUrl?.(id) ?? `https://images.unsplash.com/${id}/original` }) })
  const sourcePages: number[] = [], mediaRequests: string[] = [], calls: { operation: string; imageIds: string[]; requestId: string; reviewPhase?: string; evidenceVersion?: number; screeningDecisions?: string[] }[] = []
  const mediaBounds: { url: string; timeoutMs: number; idleTimeoutMs: number | undefined }[] = []
  const sourceQueries: { query: string; page: number }[] = [], sourceLookups: string[] = [], sourcePageSizes: number[] = []
  let activeModels = 0, peakModels = 0
  let active = 0, peak = 0, failCheckpoint = false, pauseScreen = options.pauseScreen === true, pauseReview = options.pauseReview === true
  const screeningEntered = Promise.withResolvers<void>(), reviewEntered = Promise.withResolvers<void>()
  const screeningOverlap = Promise.withResolvers<void>()
  let screeningArrivals = 0, overlapDeadline: ReturnType<typeof setTimeout> | undefined
  const originalCommit = repository.commit.bind(repository)
  repository.commit = async input => {
    if (failCheckpoint && input.records.some(record => record.kind === 'run' && searchScreeningSummary(record)?.screeningReviewed)) {
      failCheckpoint = false
      throw new Error('Simulated checkpoint interruption')
    }
    return originalCommit(input)
  }
  const http: HttpClient = { async request(url, request) {
    request.signal?.throwIfAborted()
    if (url.startsWith('https://images.unsplash.com/')) {
      mediaRequests.push(url)
      mediaBounds.push({ url, timeoutMs: request.timeoutMs, idleTimeoutMs: request.idleTimeoutMs })
      const id = new URL(url).pathname.split('/')[1]!
      await options.media?.(id, request.signal)
      request.signal?.throwIfAborted()
      return { status: 200, headers: { 'content-type': 'image/png' }, bytes: (url.endsWith('/regular') ? options.previews?.get(id) : undefined) ?? pixels(id) }
    }
    const messages = requestSchema.parse(JSON.parse(Buffer.from(request.body ?? []).toString('utf8'))).messages
    const content = messages.find(message => message.role === 'user')!.content
    assert.ok(Array.isArray(content))
    const input = payloadSchema.parse(JSON.parse(content[0]!.text!)).input
    const call: (typeof calls)[number] = { operation: input.operation, imageIds: input.images.map(image => image.imageVersionId), requestId: input.requestId, ...(input.searchReview ? { reviewPhase: input.searchReview.phase, ...(input.searchReview.evidenceVersion ? { evidenceVersion: input.searchReview.evidenceVersion } : {}) } : {}) }
    calls.push(call)
    const imageUrls = content.flatMap(part => part.image_url ? [part.image_url.url] : [])
    let result: unknown
    activeModels++; peakModels = Math.max(peakModels, activeModels)
    try {
    if (input.operation === 'screen') {
      screeningEntered.resolve()
      await options.screen?.(input.images.map(image => image.imageVersionId))
      if (pauseScreen) await new Promise<void>((_resolve, reject) => {
        if (request.signal?.aborted) reject(request.signal.reason)
        else request.signal?.addEventListener('abort', () => reject(request.signal!.reason), { once: true })
      })
      active++; peak = Math.max(peak, active)
      try {
        if (options.overlapScreening && screeningArrivals < 3) {
          screeningArrivals++
          if (screeningArrivals === 1) overlapDeadline = setTimeout(() => screeningOverlap.reject(new Error('Three screening requests did not enter the fixture')), 30_000)
          if (screeningArrivals === 3) { clearTimeout(overlapDeadline); screeningOverlap.resolve() }
          await screeningOverlap.promise
        }
        const colors = await Promise.all(imageUrls.map(async imageUrl => {
          assert.ok(imageUrl.startsWith('data:image/png;base64,'), 'Coarse screening receives actual independent thumbnail pixels')
          const bytes = Buffer.from(imageUrl.split(',')[1]!, 'base64'), image = sharp(bytes), metadata = await image.metadata(), stats = await image.stats()
          assert.ok(metadata.width! <= 384 && metadata.height! <= 384)
          return stats.channels[0]!.mean > 150 ? 'obvious-reject' : stats.channels[2]!.mean > 150 ? 'uncertain' : 'deep-review'
        }))
        call.screeningDecisions = colors
        result = { items: input.images.map((image, index) => ({ imageVersionId: image.imageVersionId, decision: colors[index], reason: 'Decision from the candidate thumbnail pixels.', ...(options.violations ? { requiredViolations: options.violations(index, image.imageVersionId) } : {}) })) }
        if (options.malformed) result = { items: [] }
      } finally { active-- }
    } else {
      reviewEntered.resolve()
      if (pauseReview) await new Promise<void>((_resolve, reject) => {
        if (request.signal?.aborted) reject(request.signal.reason)
        else request.signal?.addEventListener('abort', () => reject(request.signal!.reason), { once: true })
      })
      const sourceUrl = imageUrls[0]!
      const bytes = sourceUrl.startsWith('data:') ? Buffer.from(sourceUrl.split(',')[1]!, 'base64') : pixels(new URL(sourceUrl).pathname.split('/')[1]!)
      const reviewed = domain.require('imageVersion', input.images[0]!.imageVersionId), asset = domain.require('asset', reviewed.assetId)
      const id = asset.source.kind === 'provider' ? asset.source.providerAssetId : ''
      const independent = input.requestId.startsWith('search-independent-')
      await options.review?.(id, independent)
      const stats = await sharp(bytes).stats(), good = !options.rejectFinal && !(independent && options.independentReject?.(id)) && stats.channels[1]!.mean > 150
      const reviewedResult = { ruleResults: input.rules.map(rule => ({ ruleId: rule.ruleId, status: options.ruleStatus?.(rule.ruleId, input.stage) ?? (good ? 'satisfied' : 'violated'), source: 'inferred', reason: 'Full image color review.', evidenceImageVersionIds: [input.images[0]!.imageVersionId] })), cropPotential: 'direct', preferenceScores: [{ dimension: 'color', score: options.score?.(id, independent) ?? (good ? 0.9 : 0.1) }], taskRelevance: good ? 'relevant' : 'irrelevant', subjectFocus: [] }
      const evidence = searchReviewEvidenceSchema.parse({ referenceComparisons: input.images.slice(1).map(image => ({ imageVersionId: image.imageVersionId, observation: 'Compared actual reference pixels.' })), ruleAudits: reviewedResult.ruleResults.map(rule => ({ ruleId: rule.ruleId, criteria: [{ criterion: rule.ruleId, status: rule.status, observation: rule.reason }], consistency: 'consistent', reason: 'The observed color supports the label.' })), imageConcerns: [] })
      result = { ...reviewedResult, ...(input.searchReview ? { searchEvidence: options.evidence?.(id, independent, evidence) ?? evidence } : {}) }
    }
    } finally { activeModels-- }
    return { status: 200, headers: { 'content-type': 'application/json' }, bytes: Buffer.from(JSON.stringify({ choices: [{ message: { content: JSON.stringify(result) }, finish_reason: 'stop' }] })) }
  } }
  const vision = new CompatibleVisionProvider({ endpoint: 'https://vision.example.test/chat', model: 'fixture', supportsMultiImage: true, maxImages: 10, maxImageBytes: 1_000_000, maxRequestBytes: 10_000_000, maxOutputTokens: 3000, temperature: 0 }, http)
  const source = { config: { lookup: { endpoint: 'https://source.example.test/lookup', method: 'GET' as const, idField: 'id', response: { id: '/id', previewUrl: '/preview' } } }, async lookup(id: string) { sourceLookups.push(id); return options.lookupRestricted ? { ...item(id), originalUnavailable: 'restricted' as const } : item(id) }, async search(query: SourceQuery, cursor: string | null) {
    const page = Number(cursor ?? 0); sourcePages.push(page); sourceQueries.push({ query: query.query, page }); sourcePageSizes.push(query.pageSize)
    const end = (page + 1) * query.pageSize
    const found = options.page?.(query.query, page) ?? { ids: ids.slice(page * query.pageSize, end), nextCursor: end < ids.length ? String(page + 1) : null }
    return { items: [...(options.duplicatePages && page > 0 ? [item(ids[0]!)] : []), ...found.ids.map(item)], nextCursor: found.nextCursor }
  } }
  const worker = createSearchWorker({ domain, files, originals: options.originals, source: async () => options.related ? { ...source, related: async (id: string) => ({ items: options.related!(id).map(item), nextCursor: null }) } : source, media: () => http, vision: async () => vision, crop: async () => { throw new Error('This fixture does not crop') } })
  const actor = { kind: 'human' as const, id: 'owner', profileId: base.profileId }
  await repository.commit({ aggregateId: 'fixture', expectedRevision: 0, operationId: 'seed', request: {}, records: [styleSchema.parse({ ...base, id: 'style', kind: 'style', name: 'Green', archived: false, draftId: 'draft', revision: 1, committedReleaseIds: [], defaultReleaseId: null, nextReleaseNumber: 1 }), draftSchema.parse({ ...base, id: 'draft', kind: 'draft', styleId: 'style', revision: 1, status: 'editing', rules: [], referenceIds: [], feedbackIds: [], conflicts: [] }), profile], state: {} })
  const spec: ExecutionSpec = { kind: 'search', config, input: { taskBrief: 'Find green color samples.', queries: options.queries ?? ['color samples'], targetCount: options.target ?? 1 }, fixed: { release: toJson(profile), output: { kind: options.output ?? 'preview' }, executionRecipe: toJson(recipe), searchScreening: { version: 1, candidatePoolSize: options.pool ?? 50, batchSize: 6, maxScreeningImageEdge: 384 } }, specDigest: 'fixture' }
  return { root, repository, domain, files, jobs, engine, worker, actor, spec, ids, calls, sourcePages, sourceQueries, sourcePageSizes, sourceLookups, mediaRequests, mediaBounds, screeningEntered: screeningEntered.promise, reviewEntered: reviewEntered.promise, allowScreening() { pauseScreen = false }, allowReview() { pauseReview = false }, get peak() { return peak }, get peakModels() { return peakModels }, interruptCheckpoint() { failCheckpoint = true }, async run(id = 'search') { const started = await engine.create(spec, actor, worker, id); await jobs.drain(); return domain.require('run', started.id) }, async cleanup() { clearTimeout(overlapDeadline); screeningOverlap.resolve(); await engine.dispose(); await rm(root, { recursive: true, force: true }) } }
}

test('screened and legacy search originals use their transfer budget without extending previews', async () => {
  for (const screened of [true, false]) {
    const f = await fixture({ count: 1, color: () => 'green', output: 'original' })
    try {
      if (!screened) delete f.spec.fixed.searchScreening
      f.spec.config.limits.requestTimeoutMs = 1000
      f.spec.config.limits.originalDownloadTimeoutMs = 20_000
      f.spec.config.limits.originalDownloadIdleTimeoutMs = 9000
      f.spec.config.limits.deadlineMs = 60_000
      const run = await f.run('original-budget-' + screened)
      assert.equal(run.status, 'completed')
      assert.equal(f.repository.list('selection').length, 1)
      const originals = f.mediaBounds.filter(request => request.url.endsWith('/original'))
      assert.ok(originals.length > 0)
      assert.equal(originals.every(request => request.timeoutMs === 20_000 && request.idleTimeoutMs === 9000), true)
      const previews = f.mediaBounds.filter(request => !request.url.endsWith('/original'))
      if (screened) assert.ok(previews.length > 0)
      assert.equal(previews.every(request => request.timeoutMs === 1000 && request.idleTimeoutMs === undefined), true)
    } finally { await f.cleanup() }
  }
})

test('classified observations survive both reviews while an overlay from either reviewer prevents selection', async () => {
  const snapshots = []
  for (const overlayPhase of ['initial', 'challenge']) {
    const f = await fixture({ count: 2, target: 1, color: () => 'green', score: id => id === 'photo-0' ? 0.99 : 0.5,
      evidence: (id, independent, evidence) => classifiedSearchReviewEvidenceSchema.parse({ ...evidence, imageConcerns:
        id === 'photo-0' && independent === (overlayPhase === 'challenge')
          ? [{ kind: 'overlay', observation: 'A repeated watermark covers the image.' }]
          : [{ kind: 'observation', observation: 'Reference-like softness limits unrequested distant microdetail.' }],
      }),
    })
    try {
      f.spec.fixed.searchQuality = { version: 3, candidateMultiplier: 2, boundaryScore: 0.75, maxBoundaryReviews: 4 }
      const run = await f.run('classified-' + overlayPhase)
      const providerId = (imageVersionId: string) => {
        const asset = f.domain.require('asset', f.domain.require('imageVersion', imageVersionId).assetId)
        assert.equal(asset.source.kind, 'provider')
        return asset.source.kind === 'provider' ? asset.source.providerAssetId : ''
      }
      snapshots.push({ overlayPhase, outcome: run.outcome,
        selected: f.repository.list('selection').filter(item => item.runId === run.id).map(item => providerId(item.imageVersionId)),
        blocked: [...new Set(f.repository.list('assessment').filter(item => item.runId === run.id && item.verdict === 'needs-review').map(item => providerId(item.imageVersionId)))],
        reviews: f.calls.filter(call => call.operation === 'review').map(call => ({ phase: call.reviewPhase, evidenceVersion: call.evidenceVersion })).sort((a, b) => String(a.phase).localeCompare(String(b.phase))),
        cropCount: f.repository.list('cropCandidate').length,
      })
      assert.deepEqual(f.spec.fixed.release, profile)
      assert.deepEqual(recipe.styleMatching, { version: 2, minSatisfiedRatio: 0.75 })
    } finally { await f.cleanup() }
  }
  assert.deepEqual(snapshots, JSON.parse(await readFile(new URL('./expected/search-image-concerns.json', import.meta.url), 'utf8')))
})

test('every high-score search pass is challenged and a contradictory second audit cannot publish it', async () => {
  const f = await fixture({ count: 2, target: 1, color: () => 'green', score: id => id === 'photo-0' ? 0.99 : 0.9,
    evidence: (id, independent, evidence) => id === 'photo-0' && independent ? { ...evidence, ruleAudits: evidence.ruleAudits.map(audit => ({ ...audit, consistency: 'contradictory', reason: 'The repeated positive label does not resolve the first review contradiction.' })) } : evidence })
  try {
    f.spec.fixed.searchQuality = { version: 2, candidateMultiplier: 2, boundaryScore: 0.75, maxBoundaryReviews: 4 }
    const run = await f.run('challenged-search')
    const selected = f.repository.list('selection').filter(item => item.runId === run.id)
    const providerIds = selected.map(item => {
      const image = f.domain.require('imageVersion', item.imageVersionId), asset = f.domain.require('asset', image.assetId)
      assert.equal(asset.source.kind, 'provider')
      return asset.source.kind === 'provider' ? asset.source.providerAssetId : ''
    })
    const bad = f.repository.list('assessment').find(item => item.runId === run.id && z.object({ searchQuality: z.json().optional() }).parse(item.data).searchQuality !== undefined && item.verdict === 'needs-review')
    assert.ok(bad)
    const snapshot = { outcome: run.outcome, selectedProviderIds: providerIds, contradictorySecondReview: bad.verdict,
      retainedEvidenceConflict: z.object({ reviewQueueReasons: z.array(z.string()) }).parse(bad.data).reviewQueueReasons.includes('search-evidence-conflict:green'),
      highScoreWasChallenged: f.calls.some(call => call.reviewPhase === 'challenge'),
      reviewPhases: f.calls.filter(call => call.operation === 'review').map(call => call.reviewPhase).sort(),
      newCropCount: f.repository.list('cropCandidate').filter(item => item.runId === run.id).length }
    assert.deepEqual(snapshot, JSON.parse(await readFile(new URL('./expected/search-evidence-audit.json', import.meta.url), 'utf8')))
  } finally { await f.cleanup() }
})

test('an initial satisfied label with an explicitly failed clause is retained for review and never selected', async () => {
  const f = await fixture({ count: 2, target: 1, color: () => 'green', evidence: (id, _independent, evidence) => id === 'photo-0' ? { ...evidence, ruleAudits: evidence.ruleAudits.map(audit => ({ ...audit, criteria: [{ criterion: 'green palette', status: 'violated', observation: 'The required palette component is absent.' }] })) } : evidence })
  try {
    f.spec.fixed.searchQuality = { version: 2, candidateMultiplier: 2, boundaryScore: 0.75, maxBoundaryReviews: 4 }
    const run = await f.run('contradictory-initial')
    assert.equal(run.outcome, 'target-met', JSON.stringify(dataOf(run).error))
    const conflicted = f.repository.list('assessment').filter(item => item.runId === run.id && item.verdict === 'needs-review')
    assert.equal(conflicted.length, 1)
    const initial = conflicted[0]; assert.ok(initial)
    const result = initial.ruleResults[0]; assert.ok(result)
    assert.equal(result.result, 'satisfied')
    assert.ok(z.object({ reviewQueueReasons: z.array(z.string()) }).parse(initial.data).reviewQueueReasons.includes('search-evidence-conflict:green'))
    assert.ok(f.repository.list('selection').filter(item => item.runId === run.id).every(item => item.imageVersionId !== initial.imageVersionId))
  } finally { await f.cleanup() }
})

test('coherent independent search evidence retains the frozen matching policy without inventing a similarity floor', async () => {
  const f = await fixture({ count: 1, target: 1, color: () => 'green', score: () => 0.5 })
  try {
    f.spec.fixed.searchQuality = { version: 2, candidateMultiplier: 1, boundaryScore: 0.75, maxBoundaryReviews: 2 }
    const run = await f.run('same-standard')
    assert.equal(run.outcome, 'target-met', JSON.stringify(dataOf(run).error))
    assert.equal(f.repository.list('selection').filter(item => item.runId === run.id).length, 1)
    assert.deepEqual(f.calls.filter(call => call.operation === 'review').map(call => call.reviewPhase), ['initial', 'challenge'])
    assert.deepEqual(f.spec.fixed.release, profile)
  } finally { await f.cleanup() }
})

test('quality search compares later candidates before selecting its target', async () => {
  const f = await fixture({ count: 3, target: 1, color: () => 'green', score: id => ({ 'photo-0': 0.6, 'photo-1': 0.85, 'photo-2': 0.95 })[id]! })
  try {
    f.spec.fixed.searchQuality = { version: 1, candidateMultiplier: 3, boundaryScore: 0.75, maxBoundaryReviews: 2 }
    const run = await f.run('quality-ranked')
    assert.equal(run.outcome, 'target-met', JSON.stringify(dataOf(run).error))
    const selected = f.repository.list('selection').filter(item => item.runId === run.id)
    assert.equal(selected.length, 1)
    const image = f.domain.require('imageVersion', selected[0]!.imageVersionId)
    const asset = f.domain.require('asset', image.assetId)
    assert.equal(asset.source.kind === 'provider' && asset.source.providerAssetId, 'photo-2')
    assert.equal(searchScreeningState(run)?.deepDone.length, 3)
    assert.equal(f.calls.filter(call => call.requestId.startsWith('search-independent-')).length, 0)
  } finally { await f.cleanup() }
})

test('independent pixel evidence can reject the initial best candidate and backfill without exceeding the target', async () => {
  const f = await fixture({ count: 2, target: 1, color: () => 'green', score: id => id === 'photo-0' ? 0.65 : 0.6, independentReject: id => id === 'photo-0' })
  try {
    f.spec.fixed.searchQuality = { version: 1, candidateMultiplier: 2, boundaryScore: 0.75, maxBoundaryReviews: 2 }
    const run = await f.run('quality-independent')
    assert.equal(run.outcome, 'target-met', JSON.stringify(dataOf(run).error))
    const selected = f.repository.list('selection').filter(item => item.runId === run.id)
    assert.equal(selected.length, 1)
    const asset = f.domain.require('asset', f.domain.require('imageVersion', selected[0]!.imageVersionId).assetId)
    assert.equal(asset.source.kind === 'provider' && asset.source.providerAssetId, 'photo-1')
    assert.equal(f.calls.filter(call => call.requestId.startsWith('search-independent-')).length, 2)
    assert.ok(f.repository.list('assessment').some(item => item.runId === run.id && item.verdict === 'reject'))
  } finally { await f.cleanup() }
})

test('a failed independent review preserves published matches and backfills only the missing result', async () => {
  let visibleBeforeFailure = 0
  const f = await fixture({ count: 3, target: 2, color: () => 'green', score: id => id === 'photo-0' ? 0.9 : id === 'photo-1' ? 0.65 : 0.6, async review(id, independent) {
    if (!independent || id !== 'photo-1') return
    visibleBeforeFailure = f.repository.list('selection').length
    throw new MediaError('vision-invalid-output', 'wallpaper-batch-agent', false, 'The evidence contains a string instead of a ruleResults array.', 'Inspect the saved evidence submission.')
  } })
  try {
    f.spec.fixed.searchQuality = { version: 1, candidateMultiplier: 2, boundaryScore: 0.75, maxBoundaryReviews: 3 }
    const run = await f.run('quality-image-failure')
    assert.equal(run.status, 'completed', JSON.stringify(dataOf(run).error))
    assert.equal(run.outcome, 'target-met', JSON.stringify(dataOf(run).error))
    const selected = f.repository.list('selection').filter(item => item.runId === run.id).map(selection => {
      const source = f.domain.require('asset', f.domain.require('imageVersion', selection.imageVersionId).assetId).source
      assert.equal(source.kind, 'provider')
      return source.kind === 'provider' ? source.providerAssetId : ''
    }).sort()
    const failed = f.repository.list('assessment').filter(item => item.runId === run.id && item.technicalStatus === 'failed')
    const recorded = { selected, visibleBeforeFailure, qualified: dataOf(run).counts.qualified, technicalFailed: dataOf(run).counts.technicalFailed,
      failures: failed.map(item => ({ verdict: item.verdict ?? null, code: z.object({ error: z.object({ code: z.string() }) }).parse(item.data).error.code })),
      threshold: z.object({ styleMatching: z.object({ minSatisfiedRatio: z.number() }) }).parse(f.spec.fixed.executionRecipe).styleMatching.minSatisfiedRatio }
    assert.deepEqual(recorded, JSON.parse(await readFile(new URL('./expected/search-progress.json', import.meta.url), 'utf8')))
  } finally { await f.cleanup() }
})

test('independent reviewers publish a completed match and refill its slot while an earlier image is still running', async () => {
  const reachedThird = Promise.withResolvers<void>()
  const timer = setTimeout(() => reachedThird.reject(new Error('The free independent reviewer did not take another image')), 30_000)
  let publishedWhileFirstPending = false
  const f = await fixture({ count: 6, target: 3, color: () => 'green', score: id => 0.7 - Number(id.slice(6)) * 0.01, async review(id, independent) {
    if (!independent) return
    if (id === 'photo-2') {
      publishedWhileFirstPending = f.repository.list('selection').length > 0
      reachedThird.resolve()
    }
    if (id === 'photo-0') await reachedThird.promise
  } })
  try {
    f.spec.config.limits.maxConcurrentRequests = 2
    f.spec.fixed.searchQuality = { version: 1, candidateMultiplier: 2, boundaryScore: 0.75, maxBoundaryReviews: 6 }
    const run = await f.run('quality-independent-pipeline')
    assert.equal(run.outcome, 'target-met', JSON.stringify(dataOf(run).error))
    assert.equal(publishedWhileFirstPending, true)
    assert.equal(f.repository.list('selection').filter(item => item.runId === run.id).length, 3)
  } finally { clearTimeout(timer); reachedThird.resolve(); await f.cleanup() }
})

test('a failed independent review consumes the compatible-provider allowance across candidate windows', async () => {
  const f = await fixture({ count: 3, target: 1, color: () => 'green', score: id => 0.7 - Number(id.slice(6)) * 0.01, async review(_id, independent) {
    if (independent) throw new MediaError('vision-invalid-output', 'vision-review', false, 'The evidence is invalid.', 'Inspect the saved submission.')
  } })
  try {
    f.spec.fixed.searchQuality = { version: 1, candidateMultiplier: 1, boundaryScore: 0.75, maxBoundaryReviews: 1 }
    const run = await f.run('quality-independent-allowance')
    assert.equal(run.status, 'completed', JSON.stringify(dataOf(run).error))
    assert.equal(dataOf(run).counts.deepReviewed, 3)
    assert.equal(dataOf(run).counts.qualified, 0)
    assert.equal(dataOf(run).counts.technicalFailed, 1)
    assert.equal(f.calls.filter(call => call.requestId.startsWith('search-independent-')).length, 1)
  } finally { await f.cleanup() }
})

test('a settled screening prefix starts deep review without waiting for a later screen and still ranks the complete window', async () => {
  const deep = Promise.withResolvers<void>(), release = Promise.withResolvers<void>(), coarse = Promise.withResolvers<void>()
  const timer = setTimeout(() => deep.reject(new Error('Deep review remained behind the coarse-screen barrier')), 10_000)
  let held = false, challenged = false, screens = 0
  const f = await fixture({ count: 4, color: () => 'green', score: id => id === 'photo-3' ? 0.99 : 0.8,
    async screen() { screens++; if (screens === 1) { await coarse.promise; return } held = true; coarse.resolve(); await release.promise },
    async review(id, independent) { if (independent) challenged = true; if (id === 'photo-0') deep.resolve() },
  })
  f.spec.config.limits.maxConcurrentRequests = 2
  f.spec.fixed.searchScreening = { version: 1, candidatePoolSize: 50, batchSize: 2, maxScreeningImageEdge: 384 }
  f.spec.fixed.searchQuality = { version: 2, candidateMultiplier: 4, boundaryScore: 0.75, maxBoundaryReviews: 8 }
  const running = f.run('screen-review-overlap')
  try {
    await Promise.race([deep.promise, running.then(() => { throw new Error('Search ended before the overlap was observed') })])
    assert.equal(held, true)
    assert.equal(challenged, false, 'Independent ranking waits for the complete candidate window')
    assert.equal(f.repository.list('selection').length, 0)
    release.resolve()
    const run = await running
    assert.equal(run.outcome, 'target-met', JSON.stringify(dataOf(run).error))
    const selected = f.repository.list('selection').filter(item => item.runId === run.id)
    assert.equal(selected.length, 1)
    const chosen = f.domain.require('asset', f.domain.require('imageVersion', selected[0]!.imageVersionId).assetId)
    assert.equal(chosen.source.kind === 'provider' && chosen.source.providerAssetId, 'photo-3')
    assert.equal(f.calls.filter(call => call.reviewPhase === 'initial').length, 4)
    assert.equal(f.calls.filter(call => call.reviewPhase === 'challenge').length, 1)
    assert.ok(f.peakModels <= 2)
  } finally { clearTimeout(timer); coarse.resolve(); release.resolve(); await running; await f.cleanup() }
})

test('quality reviewers take the next candidate while an earlier review is still running', async () => {
  const reachedThird = Promise.withResolvers<void>()
  const timer = setTimeout(() => reachedThird.reject(new Error('The free reviewer did not take the third candidate')), 10_000)
  const seen: string[] = []
  const f = await fixture({ count: 4, target: 2, color: () => 'green', async review(id) {
    seen.push(id)
    if (id === 'photo-2') reachedThird.resolve()
    if (id === 'photo-0') await reachedThird.promise
  } })
  try {
    f.spec.config.limits.maxConcurrentRequests = 2
    f.spec.fixed.searchQuality = { version: 1, candidateMultiplier: 2, boundaryScore: 0.75, maxBoundaryReviews: 2 }
    const run = await f.run('quality-pipeline')
    assert.equal(run.outcome, 'target-met', JSON.stringify(dataOf(run).error))
    assert.equal(seen.length, 4)
    assert.equal(f.repository.list('selection').filter(item => item.runId === run.id).length, 2)
  } finally { clearTimeout(timer); reachedThird.resolve(); await f.cleanup() }
})

test('budget exhaustion drains admitted independent reviews and retains their verified partial results', async () => {
  const secondEntered = Promise.withResolvers<void>()
  const timer = setTimeout(() => secondEntered.reject(new Error('The second admitted independent review did not start')), 30_000)
  const f = await fixture({ count: 3, target: 3, color: () => 'green', score: id => id === 'photo-0' ? 0.9 : id === 'photo-1' ? 0.65 : 0.6, async review(id, independent) {
    if (!independent) return
    if (id === 'photo-2') secondEntered.resolve()
    if (id === 'photo-1') {
      await secondEntered.promise
      throw new CuratorError('budget-exhausted', 'search-independent', 'The shared model budget was exhausted.')
    }
  } })
  try {
    f.spec.fixed.searchQuality = { version: 1, candidateMultiplier: 2, boundaryScore: 0.75, maxBoundaryReviews: 3 }
    const run = await f.run('quality-independent-budget')
    assert.equal(run.status, 'completed')
    assert.equal(run.outcome, 'budget-exhausted')
    assert.equal(dataOf(run).counts.qualified, 2)
    assert.equal(f.calls.filter(call => call.requestId.startsWith('search-independent-')).length, 2)
    assert.equal(f.repository.list('assessment').filter(item => item.runId === run.id && z.object({ searchQuality: z.object({ independentReview: z.string().nullable() }).optional() }).parse(item.data).searchQuality?.independentReview).length, 1)
  } finally { clearTimeout(timer); secondEntered.resolve(); await f.cleanup() }
})

test('quality replanning receives actual rule failures before the next retrieval window', async () => {
  const ids = Array.from({ length: 8 }, (_, index) => `photo-${index}`)
  const f = await fixture({ count: 8, target: 4, queries: ['seed'], color: id => id === 'photo-0' ? 'red' : 'green', page: query => ({ ids: query === 'seed' ? ids.slice(0, 6) : ids.slice(6), nextCursor: null }) })
  const feedback: unknown[] = []
  try {
    f.spec.fixed.searchQuality = { version: 1, candidateMultiplier: 2, boundaryScore: 0.75, maxBoundaryReviews: 2 }
    f.spec.fixed.searchScreeningSchedule = 1
    f.spec.fixed.searchHardScreening = 1
    const started = await f.engine.create(f.spec, f.actor, ctx => f.worker({ ...ctx,
      async visualOperation(_request, execute) { await execute(ctx.signal) },
      async refineSearch(value) { feedback.push(value); return feedback.length === 1 ? ['corrected'] : [] },
    }), 'quality-feedback')
    await f.jobs.drain()
    const run = f.domain.require('run', started.id)
    assert.equal(run.outcome, 'target-met', JSON.stringify(dataOf(run).error))
    const first = z.object({ directions: z.array(z.object({ query: z.string(), reviewed: z.number(), failures: z.array(z.object({ ruleId: z.string(), result: z.string(), reason: z.string() })) })) }).parse(feedback[0])
    assert.equal(first.directions[0]!.reviewed, 6)
    assert.ok(first.directions[0]!.failures.some(item => item.ruleId === 'green' && item.result === 'violated' && item.reason === 'Full image color review.'))
    assert.ok(f.sourceQueries.some(item => item.query === 'corrected'))
  } finally { await f.cleanup() }
})

test('native quality search uses challenge losses before spending its last pages, and can explore a rejected seed', async () => {
  const seeds: string[] = [], feedback: unknown[] = []
  const f = await fixture({ count: 4, target: 2, queries: ['empty baseline', 'original'], color: () => 'green',
    score: id => id === 'photo-0' ? 0.70 : id === 'photo-1' ? 0.57 : 0.92,
    independentReject: id => id === 'photo-0',
    page: query => ({ ids: query === 'original' ? ['photo-0', 'photo-1'] : [], nextCursor: null }),
    related: id => { seeds.push(id); return ['photo-3'] },
  })
  try {
    f.spec.config.limits.maxSearchPages = 4
    f.spec.fixed.searchScreeningSchedule = 1
    f.spec.fixed.searchQuality = { version: 4, candidateMultiplier: 1, boundaryScore: 0.75, maxBoundaryReviews: 8, minSimilarity: 0.55 }
    const started = await f.engine.create(f.spec, f.actor, ctx => f.worker({ ...ctx,
      async visualOperation(_request, work) { await work(ctx.signal) },
      async refineSearch(value) { feedback.push(value); return ['revised', 'another'] },
    }), 'feedback-before-last-pages')
    await f.jobs.drain()
    const run = f.domain.require('run', started.id), state = searchScreeningState(run)!
    assert.equal(run.outcome, 'target-met', JSON.stringify({ error: dataOf(run).error, feedback, seeds, queries: f.sourceQueries, failed: f.repository.list('assessment').filter(row => row.technicalStatus === 'failed').map(row => row.data) }))
    assert.deepEqual(f.sourceQueries.map(row => row.query), ['empty baseline', 'original', 'revised'])
    assert.deepEqual(seeds, ['photo-0'])
    assert.equal(feedback.length, 1)
    assert.deepEqual(z.object({ qualified: z.number(), remainingPages: z.number() }).parse(feedback[0]), { qualified: 1, remainingPages: 2 })
    assert.equal(state.sourceRoots?.['photo-3'], 1)
    assert.ok(state.queryCandidates.every(ids => !ids.includes('photo-3')))
    assert.equal(dataOf(run).budget.search, 4)
  } finally { await f.cleanup() }
})

for (const [neighbourWins, seedMeetsFloor] of [[true, true], [false, true], [false, false]] as const) test(`after a revised query use the selected seed's final score: eligible=${seedMeetsFloor}, neighbour qualifies=${neighbourWins}`, async () => {
  const pages: string[] = []
  const entered = Promise.withResolvers<void>()
  let pauseNeighbour = neighbourWins
  const f = await fixture({ count: 6, target: 2, queries: ['original'], color: () => 'green',
    score: (id, independent) => ({ 'photo-0': 0.73, 'photo-1': independent && !seedMeetsFloor ? 0.52 : 0.64, 'photo-2': 0.30, 'photo-3': neighbourWins ? 0.95 : 0.30 }[id] ?? 0.95),
    independentReject: id => id === 'photo-0',
    async media(id, signal) {
      if (id !== 'photo-3' || !pauseNeighbour) return
      entered.resolve()
      await new Promise<void>((_, reject) => signal!.addEventListener('abort', () => reject(signal!.reason), { once: true }))
    },
    page: query => { pages.push(query); return { ids: query === 'original' ? ['photo-0', 'photo-1'] : query === 'remaining' ? ['photo-4'] : [], nextCursor: null } },
    related: id => { pages.push(id); return id === 'photo-0' ? ['photo-2'] : ['photo-3'] },
  })
  try {
    f.spec.config.limits.maxSearchPages = 5
    f.spec.fixed.searchScreeningSchedule = 1
    f.spec.fixed.searchQuality = { version: 4, candidateMultiplier: 1, boundaryScore: 0.75, maxBoundaryReviews: 8, minSimilarity: 0.55 }
    const queries = ['original']
    const worker: Worker = ctx => f.worker({ ...ctx, spec: { ...ctx.spec, input: { ...ctx.spec.input, queries: [...queries] } },
      async visualOperation(_request, execute) { await execute(ctx.signal) },
      async refineSearch() { queries.push('revised', 'remaining'); return ['revised', 'remaining'] },
    })
    const started = await f.engine.create(f.spec, f.actor, worker, 'mixed-search')
    if (pauseNeighbour) {
      await Promise.race([entered.promise, f.jobs.drain().then(() => { throw new Error('Selected seed never reached screening') })])
      await f.engine.control(started.id, 'pause', f.actor)
      assert.equal(searchScreeningState(f.domain.require('run', started.id))?.revisedFollowup, 'review-neighbours')
      pauseNeighbour = false
      await f.engine.control(started.id, 'resume', f.actor, worker)
    }
    await f.jobs.drain()
    const run = f.domain.require('run', started.id)
    assert.deepEqual(pages, ['original', 'revised', 'photo-0', ...(seedMeetsFloor ? ['photo-1'] : []), ...(neighbourWins ? [] : ['remaining'])])
    assert.equal(run.outcome, 'target-met')
    const cp = searchScreeningState(run)!
    const selected = f.repository.list('selection').map(item => item.imageVersionId)
    assert.ok(selected.includes(cp.importedImages['photo-1']!))
    assert.ok(!selected.includes(cp.importedImages['photo-0']!))
    assert.equal(selected.includes(cp.importedImages['photo-3']!), neighbourWins)
    assert.equal(dataOf(run).budget.search, pages.length)
  } finally { await f.cleanup() }
})

test('quality probing keeps full stable source pages while bounding its reviewed candidate window', async () => {
  const f = await fixture({ count: 36, target: 5, color: () => 'green', queries: ['first', 'second', 'third'], score: id => Number(id.slice(6)) < 12 ? 0.6 : 0.95,
    page: query => ({ ids: Array.from({ length: 12 }, (_, index) => `photo-${index + ['first', 'second', 'third'].indexOf(query) * 12}`), nextCursor: null }) })
  try {
    f.spec.config.limits.pageSize = 12
    f.spec.fixed.searchQuality = { version: 1, candidateMultiplier: 2, boundaryScore: 0.75, maxBoundaryReviews: 2 }
    f.spec.fixed.searchScreeningSchedule = 1
    f.spec.fixed.searchHardScreening = 1
    const started = await f.engine.create(f.spec, f.actor, ctx => f.worker({ ...ctx, async visualOperation(_request, execute) { await execute(ctx.signal) } }), 'quality-full-pages')
    await f.jobs.drain()
    const run = f.domain.require('run', started.id)
    assert.equal(run.outcome, 'target-met', JSON.stringify(dataOf(run).error))
    assert.deepEqual(f.sourcePageSizes, [12, 12, 12])
    assert.equal(searchScreeningState(run)?.deepDone.length, 10)
    assert.equal(f.repository.list('selection').length, 5)
    for (const selected of f.repository.list('selection')) {
      const asset = f.domain.require('asset', f.domain.require('imageVersion', selected.imageVersionId).assetId)
      assert.ok(asset.source.kind === 'provider' && Number(asset.source.providerAssetId.slice(6)) >= 12, 'Later directions must compete with the first buffered source page')
    }
    assert.equal(f.calls.filter(call => call.requestId.startsWith('search-independent-')).length, 0)
  } finally { await f.cleanup() }
})

test('native search keeps independent review beyond its compatible-provider review allowance', async () => {
  const f = await fixture({ count: 2, target: 2, color: () => 'green', score: () => 0.6 })
  try {
    f.spec.config.vision.backend = 'native'
    f.spec.config.limits.maxVisionCalls = 1
    f.spec.fixed.searchQuality = { version: 1, candidateMultiplier: 2, boundaryScore: 0.75, maxBoundaryReviews: 1 }
    const run = await f.run('quality-native-unlimited-reviews')
    assert.equal(run.outcome, 'target-met', JSON.stringify(dataOf(run).error))
    assert.equal(f.repository.list('selection').filter(item => item.runId === run.id).length, 2)
    assert.equal(f.calls.filter(call => call.requestId.startsWith('search-independent-')).length, 2)
    assert.ok(dataOf(run).budget.vision > 1)
  } finally { await f.cleanup() }
})

test('exhausted independent-review quota leaves uncertain candidates unselected', async () => {
  const f = await fixture({ count: 2, target: 1, color: () => 'green', score: () => 0.6, independentReject: () => true })
  try {
    f.spec.fixed.searchQuality = { version: 1, candidateMultiplier: 2, boundaryScore: 0.75, maxBoundaryReviews: 1 }
    const run = await f.run('quality-boundary-quota')
    assert.equal(run.outcome, 'source-exhausted')
    assert.equal(f.repository.list('selection').filter(item => item.runId === run.id).length, 0)
    assert.equal(f.calls.filter(call => call.requestId.startsWith('search-independent-')).length, 1)
    assert.ok(f.repository.list('assessment').some(item => item.runId === run.id && item.verdict === 'needs-review'))
  } finally { await f.cleanup() }
})

test('native retrieval consumes buffered and untried directions before requesting another model plan', async () => {
  const queries = ['first', 'second', 'third', 'fourth']
  const f = await fixture({ count: 22, target: 1, queries, color: id => Number(id.slice(6)) < 18 ? 'red' : 'green', score: () => 0.95,
    page: query => { const start = queries.indexOf(query) * 6; return { ids: Array.from({ length: query === 'fourth' ? 4 : 6 }, (_, index) => `photo-${start + index}`), nextCursor: null } } })
  try {
    f.spec.fixed.searchQuality = { version: 1, candidateMultiplier: 1, boundaryScore: 0.75, maxBoundaryReviews: 2 }
    f.spec.fixed.searchHardScreening = 1
    let replans = 0
    const run = await f.engine.create(f.spec, f.actor, ctx => f.worker({ ...ctx,
      visualOperation: async (_request, execute) => { await execute(ctx.signal) },
      refineSearch: async () => { replans++; return [] },
    }), 'quality-existing-directions')
    await f.jobs.drain()
    const completed = f.domain.require('run', run.id)
    assert.equal(completed.outcome, 'target-met', JSON.stringify(dataOf(completed).error))
    assert.equal(replans, 0)
    assert.ok(f.sourceQueries.some(query => query.query === 'fourth'))
    assert.equal(f.repository.list('selection').filter(item => item.runId === run.id).length, 1)
  } finally { await f.cleanup() }
})

test('unpublished confirmed matches reduce the next review window without changing qualification', async () => {
  const f = await fixture({ count: 30, target: 10, color: id => Number(id.slice(6)) < 3 ? 'red' : 'green', score: () => 0.95 })
  try {
    f.spec.fixed.searchQuality = { version: 1, candidateMultiplier: 1, boundaryScore: 0.75, maxBoundaryReviews: 2 }
    f.spec.fixed.searchHardScreening = 1
    const run = await f.run('quality-shortfall-window')
    assert.equal(run.outcome, 'target-met', JSON.stringify(dataOf(run).error))
    assert.equal(dataOf(run).counts.deepReviewed, 16)
    const selected = f.repository.list('selection').filter(item => item.runId === run.id)
    assert.equal(selected.length, 10)
    for (const item of selected) {
      const image = f.domain.require('imageVersion', item.imageVersionId), asset = f.domain.require('asset', image.assetId)
      assert.ok(asset.source.kind === 'provider' && Number(asset.source.providerAssetId.slice(6)) >= 3)
    }
    assert.equal(f.calls.filter(call => call.requestId.startsWith('search-independent-')).length, 0)
  } finally { await f.cleanup() }
})

test('quality search continues past an underfilled candidate window within its original budgets', async () => {
  const f = await fixture({ count: 6, target: 2, color: id => Number(id.slice(6)) < 2 ? 'red' : 'green' })
  try {
    f.spec.fixed.searchQuality = { version: 1, candidateMultiplier: 1, boundaryScore: 0.75, maxBoundaryReviews: 2 }
    f.spec.fixed.searchHardScreening = 1
    const run = await f.run('quality-more-windows')
    assert.equal(run.outcome, 'target-met', JSON.stringify(dataOf(run).error))
    assert.equal(f.repository.list('selection').length, 2)
    assert.ok((searchScreeningState(run)?.deepDone.length ?? 0) > 2)
  } finally { await f.cleanup() }
})

test('coarse-only rejections advance quality windows without repeatedly inspecting the same pool', async () => {
  const f = await fixture({ count: 6, target: 2, color: () => 'red' })
  try {
    f.spec.fixed.searchQuality = { version: 1, candidateMultiplier: 2, boundaryScore: 0.75, maxBoundaryReviews: 2 }
    const run = await f.run('quality-coarse-exhaustion')
    assert.equal(run.outcome, 'source-exhausted')
    assert.equal(f.repository.list('selection').length, 0)
    assert.equal(searchScreeningState(run)?.deepReviewed, 0)
    assert.equal(Object.keys(searchScreeningState(run)!.screened).length, 6)
  } finally { await f.cleanup() }
})

test('a paused quality search resumes its saved candidates and publishes only the final ranked target', async () => {
  const f = await fixture({ count: 4, target: 2, pauseReview: true, color: () => 'green' })
  try {
    f.spec.fixed.searchQuality = { version: 1, candidateMultiplier: 2, boundaryScore: 0.75, maxBoundaryReviews: 2 }
    f.spec.fixed.searchHardScreening = 1
    const started = await f.engine.create(f.spec, f.actor, f.worker, 'quality-resume')
    await f.reviewEntered
    await f.engine.control(started.id, 'pause', f.actor)
    assert.equal(f.domain.require('run', started.id).status, 'paused')
    assert.equal(f.repository.list('selection').length, 0)
    const pages = [...f.sourceQueries]
    f.allowReview()
    await f.engine.control(started.id, 'resume', f.actor, f.worker); await f.jobs.drain()
    const run = f.domain.require('run', started.id)
    assert.equal(run.outcome, 'target-met', JSON.stringify(dataOf(run).error))
    assert.deepEqual(f.sourceQueries, pages)
    assert.equal(f.repository.list('selection').length, 2)
    assert.equal(searchScreeningState(run)?.deepDone.length, 4)
  } finally { f.allowReview(); await f.cleanup() }
})

test('model-budget exhaustion retains already verified strong candidates without approving unchecked boundaries', async () => {
  const f = await fixture({ count: 4, target: 2, maxVisionCalls: 1, color: () => 'green' })
  try {
    f.spec.fixed.searchQuality = { version: 1, candidateMultiplier: 2, boundaryScore: 0.75, maxBoundaryReviews: 2 }
    f.spec.fixed.searchHardScreening = 1
    const run = await f.run('quality-model-budget')
    assert.equal(run.outcome, 'budget-exhausted')
    assert.equal(dataOf(run).budget.vision, 1)
    assert.equal(f.repository.list('selection').filter(item => item.runId === run.id).length, 1)
    assert.equal(f.calls.filter(call => call.requestId.startsWith('search-independent-')).length, 0)
  } finally { await f.cleanup() }
})

test('parallel direction operations share source quota, deduplicate overlapping pages and stop at one target', async () => {
  const f = await fixture({ target: 1, queries: ['meadow', 'texture'], color: () => 'green', page: query => ({ ids: query === 'meadow' ? ['shared', 'first'] : ['shared', 'second'], nextCursor: null }) })
  try {
    f.spec.config.limits.maxSearchPages = 2
    const entered = Promise.withResolvers<void>(), operations: string[] = []
    let active = 0, peak = 0
    const started = await f.engine.create(f.spec, f.actor, ctx => f.worker({ ...ctx, async visualOperation(request, work) {
      operations.push(request.requestId); active++; peak = Math.max(peak, active)
      if (active === 2) entered.resolve()
      await entered.promise
      try { await work(ctx.signal) } finally { active-- }
    } }), 'parallel-directions')
    await f.jobs.drain()
    const run = f.domain.require('run', started.id)
    assert.equal(run.outcome, 'target-met', JSON.stringify(dataOf(run).error))
    assert.equal(peak, 2)
    assert.equal(operations.length, 2)
    assert.equal(f.sourceQueries.length, 2)
    assert.deepEqual(new Set(f.sourceQueries.map(item => item.query)), new Set(['meadow', 'texture']))
    assert.equal(f.repository.list('selection').filter(item => item.runId === run.id).length, 1)
    assert.equal(dataOf(run).counts.candidates, 3)
    assert.equal(dataOf(run).budget.search, 2)
    const state = searchScreeningState(run); assert.ok(state)
    assert.equal(state.version, 2)
    assert.equal(new Set(state.seenIds).size, state.seenIds.length)
  } finally { await f.cleanup() }
})

for (const screening of [true, false]) test(`preview keeps one representative per exact pixel image ${screening ? 'with' : 'without'} screening`, async () => {
  const rgba = Buffer.from(Array.from({ length: 12 * 8 }, () => [0, 221, 0, 255]).flat())
  const options = { raw: { width: 12, height: 8, channels: 4 as const } }
  const first = await sharp(rgba, options).png().toBuffer()
  const alias = await sharp(rgba, options).removeAlpha().png({ compressionLevel: 0 }).toBuffer()
  const changed = Buffer.from(rgba)
  changed[0] = 1
  const near = await sharp(changed, options).png().toBuffer()
  assert.notDeepEqual(alias, first)
  const f = await fixture({ count: 3, target: 3, defaultLimits: true, previews: new Map([['photo-0', first], ['photo-1', alias], ['photo-2', near]]) })
  try {
    f.spec.fixed.previewPixelIdentity = 1
    if (screening) Object.assign(f.spec.fixed, { searchHardScreening: 1, searchScreeningSchedule: 1 })
    else delete f.spec.fixed.searchScreening
    const run = await f.run()
    assert.equal(run.outcome, 'source-exhausted')
    const picks = f.repository.list('selection').filter(row => row.runId === run.id).sort((a, b) => a.rank - b.rank)
    const selected = picks.map(pick => f.domain.authorizedImage(pick.imageVersionId, f.actor).image.blob.remoteSource!.photoId)
    assert.deepEqual(selected, ['photo-0', 'photo-2'])
    assert.equal(dataOf(run).counts.qualified, 2)
    assert.deepEqual(f.mediaRequests.map(url => new URL(url).pathname).sort(), ['/photo-0/regular', '/photo-1/regular', '/photo-2/regular'])
    assert.ok(f.calls.every(call => call.operation === 'review'), 'A profile with only preferences has no usable thumbnail exclusions')
  } finally { await f.cleanup() }
})

test('only visible evidence for an applicable hard rule can exclude a thumbnail from deep preview review', async () => {
  const green = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#00dd00' } }).png().toBuffer()
  const lighter = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#00de00' } }).png().toBuffer()
  const f = await fixture({ count: 3, target: 2, defaultLimits: true, color: () => 'red', previews: new Map([['photo-1', green], ['photo-2', lighter]]),
    violations: (index, evidenceImageVersionId) => [{ ruleId: index === 1 ? 'green' : 'hard-green', evidenceImageVersionId, visibility: index === 2 ? 'unknown' : 'visible', observation: 'Visible red area contradicts the required color.' }],
  })
  try {
    const hard = { ...profile.rules[0]!, ruleId: 'hard-green', strength: 'required' as const }
    Object.assign(f.spec.fixed, { previewPixelIdentity: 1, searchHardScreening: 1, searchScreeningSchedule: 1,
      release: toJson(modelProfileSchema.parse({ ...profile, rules: [...profile.rules, hard], options: [...profile.options, { ...profile.options[0]!, rule: hard }] })) })
    const run = await f.run()
    assert.equal(run.outcome, 'target-met', JSON.stringify(dataOf(run).error))
    const decisions = searchScreeningSummary(run)!.screenedSources
    assert.deepEqual(decisions.map(({ providerAssetId, decision }) => [providerAssetId, decision]), [['photo-0', 'obvious-reject'], ['photo-1', 'deep-review'], ['photo-2', 'deep-review']])
    assert.equal(dataOf(run).counts.deepReviewed, 2)
    assert.equal(dataOf(run).counts.qualified, 2)
    assert.deepEqual(f.mediaRequests.filter(url => url.endsWith('/regular')).sort(), ['https://images.unsplash.com/photo-1/regular', 'https://images.unsplash.com/photo-2/regular'])
  } finally { await f.cleanup() }
})

test('resumes preview review from the committed pixels without fetching the URL again', async () => {
  const f = await fixture({ count: 1, defaultLimits: true, pauseReview: true })
  try {
    Object.assign(f.spec.fixed, { previewPixelIdentity: 1, searchHardScreening: 1, searchScreeningSchedule: 1 })
    const started = await f.engine.create(f.spec, f.actor, f.worker, 'pause-preview-pixels')
    await f.reviewEntered
    await f.engine.control(started.id, 'pause', f.actor)
    assert.equal(f.domain.require('run', started.id).status, 'paused')
    f.allowReview()
    await f.engine.control(started.id, 'resume', f.actor, f.worker); await f.jobs.drain()
    const result = f.domain.require('run', started.id)
    assert.equal(result.outcome, 'target-met')
    assert.deepEqual(f.mediaRequests, ['https://images.unsplash.com/photo-0/regular'])
    assert.equal(f.calls[0]!.requestId, f.calls[1]!.requestId)
  } finally { f.allowReview(); await f.cleanup() }
})

test('competing preview downloads wait for the return of unused byte reservations', async () => {
  const green = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#00dd00' } }).png().toBuffer()
  const lighter = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#00de00' } }).png().toBuffer()
  const f = await fixture({ count: 2, target: 2, defaultLimits: true, previews: new Map([['photo-0', green], ['photo-1', lighter]]) })
  try {
    Object.assign(f.spec.fixed, { previewPixelIdentity: 1, searchHardScreening: 1, searchScreeningSchedule: 1 })
    f.spec.config.limits.maxDownloadBytes = green.length + lighter.length
    const run = await f.run()
    assert.equal(run.outcome, 'target-met', JSON.stringify(dataOf(run).error))
    assert.equal(dataOf(run).counts.qualified, 2)
    assert.equal(dataOf(run).budget.downloadBytes, green.length + lighter.length)
  } finally { await f.cleanup() }
})

for (const downstream of ['wallpaperAuto', 'directCropAuto']) test(`${downstream} searches exclude restricted originals while ordinary preview searches retain their preview-only behavior`, async () => {
  const f = await fixture({ count: 6, restrictedOriginals: true })
  try {
    f.spec.fixed[downstream] = true
    const run = await f.run()
    assert.equal(dataOf(run).counts.qualified, 0)
    assert.ok((dataOf(run).counts.unavailable ?? 0) > 0)
    assert.equal(f.repository.list('selection').filter(row => row.runId === run.id).length, 0)
  } finally { await f.cleanup() }
})

test('automatic direct cropping verifies original access even when search pages expose an original URL', async () => {
  for (const direct of [false, true]) {
    const f = await fixture({ count: 3, lookupRestricted: true })
    try {
      if (direct) f.spec.fixed.directCropAuto = true
      const run = await f.run()
      assert.equal(dataOf(run).counts.qualified, direct ? 0 : 1)
      assert.equal(f.sourceLookups.length > 0, direct)
      if (direct) assert.ok((dataOf(run).counts.unavailable ?? 0) > 0)
    } finally { await f.cleanup() }
  }
})

test('automatic search hands the checked original of a selected preview to the matching crop only', async () => {
  const originals = new SearchOriginals('auto-search', 'public')
  const f = await fixture({ count: 4, originals })
  try {
    f.spec.fixed.directCropAuto = true
    await f.run()
    const [selected] = f.repository.list('selection')
    assert.ok(selected)
    const image = f.domain.require('imageVersion', selected.imageVersionId), asset = f.domain.require('asset', image.assetId)
    assert.ok(asset.source.kind === 'provider')
    const photo = asset.source.providerAssetId
    assert.ok(f.sourceLookups.includes(photo))
    originals.remember('not-selected', 'other', 'https://images.unsplash.com/other')
    assert.ok(originals.retainSelected(new Set([image.id])))
    assert.equal(originals.take('auto-search', 'public', 'not-selected', 'other'), undefined)
    assert.equal(originals.take('another-search', 'public', image.id, photo), undefined)
    assert.equal(originals.take('auto-search', 'another-account', image.id, photo), undefined)
    assert.equal(originals.take('auto-search', 'public', image.id, 'wrong-photo'), undefined)
    assert.equal(originals.take('auto-search', 'public', image.id, photo), 'https://images.unsplash.com/' + photo + '/original')
    assert.equal(originals.take('auto-search', 'public', image.id, photo), undefined)
  } finally { await f.cleanup() }
})

test('automatic direct cropping spends original lookups only on candidates that pass visual review', async () => {
  const f = await fixture({ count: 6, rejectFinal: true })
  try {
    f.spec.fixed.directCropAuto = true
    f.spec.config.limits.maxSearchPages = 1
    const run = await f.run()
    assert.equal(dataOf(run).counts.qualified, 0)
    assert.ok(f.calls.some(call => call.operation === 'review'))
    assert.deepEqual(f.sourceLookups, [])
    assert.equal(dataOf(run).budget.search, 1)
  } finally { await f.cleanup() }
})

test('thumbnail preparation overlaps within one batch, retains pixel order and shares three slots across the Run', async () => {
  const gates = Array.from({ length: 3 }, () => Promise.withResolvers<void>()), entered = Promise.withResolvers<void>()
  const starts: string[] = [], finishes: string[] = [], palette = ['red', 'green', 'blue'] as const
  let active = 0, peak = 0
  const f = await fixture({ count: 18, color: id => palette[Number(id.slice(6)) % 3]!, async media(id) {
    starts.push(id); active++; peak = Math.max(peak, active)
    try { if (starts.length === 3) entered.resolve(); const gate = gates[Number(id.slice(6))]; if (gate) await gate.promise }
    finally { active--; finishes.push(id) }
  } })
  const running = f.run(), timeout = setTimeout(() => entered.reject(new Error('The first thumbnail batch did not overlap')), 30_000)
  try {
    await entered.promise
    assert.deepEqual(starts, ['photo-0', 'photo-1', 'photo-2'])
    for (const gate of gates.slice().reverse()) gate.resolve()
    const run = await running
    assert.equal(run.outcome, 'target-met', JSON.stringify(dataOf(run).error))
    assert.deepEqual(finishes.slice(0, 3), ['photo-2', 'photo-1', 'photo-0'])
    assert.equal(peak, 3, 'All batches share the configured preparation limit')
    assert.equal(dataOf(run).counts.screeningReviewed, 18)
    const screens = f.calls.filter(call => call.operation === 'screen')
    assert.equal(screens.length, 3)
    for (const screen of screens) assert.deepEqual(screen.screeningDecisions, ['obvious-reject', 'deep-review', 'uncertain', 'obvious-reject', 'deep-review', 'uncertain'])
  } finally { clearTimeout(timeout); for (const gate of gates) gate.resolve(); await running; await f.cleanup() }
})

test('failed or cancelled preparation drains started thumbnails before the Run settles and never dispatches a partial batch', async () => {
  for (const cancel of [false, true]) {
    const gates = Array.from({ length: 3 }, () => Promise.withResolvers<void>()), entered = Promise.withResolvers<void>(), failed = Promise.withResolvers<void>()
    let arrivals = 0, settled = false
    const f = await fixture({ count: 6, async media(id) {
      const index = Number(id.slice(6)); if (++arrivals === 3) entered.resolve()
      await gates[index]?.promise
      if (!cancel && index === 0) { failed.resolve(); throw new CuratorError('reference-unavailable', 'fixture-thumbnail', 'The source thumbnail is unavailable.') }
    } })
    const timeout = setTimeout(() => entered.reject(new Error('The draining fixture did not reach three thumbnails')), 30_000)
    try {
      const started = await f.engine.create(f.spec, f.actor, f.worker, `drain-${cancel}`)
      await entered.promise
      const settlement = cancel ? f.engine.control(started.id, 'cancel', f.actor) : f.jobs.drain()
      void settlement.then(() => { settled = true }, () => { settled = true })
      if (!cancel) { gates[0]!.resolve(); await failed.promise }
      await setImmediate()
      assert.equal(settled, false, 'An admitted sibling thumbnail still owns unfinished work')
      for (const gate of gates) gate.resolve()
      await settlement; await f.jobs.drain()
      assert.equal(f.domain.require('run', started.id).status, cancel ? 'cancelled' : 'failed')
      assert.equal(f.mediaRequests.length, 3, 'Queued preparation does not start after failure or cancellation')
      assert.equal(f.calls.length, 0)
      const revision = f.repository.revisionDigest()
      await setImmediate()
      assert.equal(f.repository.revisionDigest(), revision)
    } finally { clearTimeout(timeout); for (const gate of gates) gate.resolve(); await f.cleanup() }
  }
})

test('collects 50 and 100 unique candidates across real source pages and only final review qualifies a result', async () => {
  for (const count of [50, 100] as const) {
    const f = await fixture({ count, pool: count, duplicatePages: true, overlapScreening: true })
    try {
      const run = await f.run()
      assert.equal(run.outcome, 'target-met', JSON.stringify(dataOf(run).error))
      assert.equal(dataOf(run).counts.qualified, 1)
      assert.equal(dataOf(run).counts.candidates, count)
      assert.equal(dataOf(run).counts.screeningReviewed, count)
      assert.equal(dataOf(run).counts.screeningRejected, count - 2)
      assert.equal(dataOf(run).counts.deepReviewed, 2, 'An uncertain thumbnail is fully reviewed, never silently discarded')
      assert.equal(f.calls.filter(call => call.operation === 'screen').length, Math.ceil(count / 6))
      assert.equal(f.calls.filter(call => call.operation === 'review').length, 2)
      assert.deepEqual(f.sourcePages, Array.from({ length: Math.ceil(count / 30) }, (_, index) => index))
      assert.equal(f.peak, 3, 'Screening fills the configured request slots while the first group is held')
      const selection = f.repository.list('selection')[0]!
      assert.equal(f.domain.require('assessment', selection.assessmentId).stage, 'final')
      assert.equal(f.domain.require('assessment', selection.assessmentId).verdict, 'pass')
      assert.equal(f.repository.list('assessment').length, 2, 'Coarse rejections never become final assessments')
      assert.ok(f.repository.list('request').filter(row => row.state === 'committed').every(row => dataOf(run).requestIds.includes(row.id)))
      const imagesSchema = z.object({ bundle: z.object({ operation: z.literal('screen'), images: z.array(z.object({ digest: z.string(), mime: z.string(), storedImage: z.object({ storageRef: z.string(), byteLength: z.number() }) })) }) })
      const logged = f.repository.list('request').map(row => imagesSchema.safeParse(row.data)).find(parsed => parsed.success)
      assert.ok(logged?.success)
      for (const image of logged.data.bundle.images) assert.equal((await f.files.read({ ...image.storedImage, digest: image.digest, mime: image.mime })).byteLength, image.storedImage.byteLength, 'Logged coarse pixels remain reconstructable for compatible and native providers')
    } finally { await f.cleanup() }
  }
})

test('a plausible coarse result cannot replace a rejecting deep review', async () => {
  const f = await fixture({ count: 6, rejectFinal: true })
  try {
    const run = await f.run()
    assert.equal(run.outcome, 'source-exhausted')
    assert.equal(f.repository.list('selection').length, 0)
    assert.equal(dataOf(run).counts.screeningRejected, 4)
    assert.equal(dataOf(run).counts.deepReviewed, 2)
  } finally { await f.cleanup() }
})

test('malformed batch output retries within the shared budget then falls back to full single-image reviews', async () => {
  const f = await fixture({ count: 6, malformed: true, retryAttempts: 1 })
  try {
    const run = await f.run()
    assert.equal(run.outcome, 'target-met', JSON.stringify(dataOf(run).error))
    assert.equal(dataOf(run).counts.screeningReviewed, 0)
    assert.equal(dataOf(run).counts.screeningRejected, 0)
    assert.equal(dataOf(run).counts.screeningFallback, 6)
    assert.equal(f.calls.filter(call => call.operation === 'screen').length, 2)
    assert.equal(dataOf(run).budget.vision, 8)
    assert.equal(dataOf(run).counts.technicalFailed, 0)
    assert.equal(f.repository.list('selection').length, 1)
  } finally { await f.cleanup() }
})

test('original searches discard obvious mismatches before downloading source originals', async () => {
  const f = await fixture({ count: 6, output: 'original' })
  try {
    const run = await f.run()
    assert.equal(run.outcome, 'target-met', JSON.stringify(dataOf(run).error))
    assert.deepEqual(f.mediaRequests.filter(url => url.endsWith('/original')).map(url => new URL(url).pathname.split('/')[1]).sort(), ['photo-4', 'photo-5'])
    assert.equal(f.repository.list('selection').length, 1)
    assert.equal(f.calls.filter(call => call.operation === 'review').length, 3, 'One rejected source and one source/final pair retain the original qualification path')
  } finally { await f.cleanup() }
})

test('a shared vision limit cannot turn successful coarse screening into a qualified image', async () => {
  const f = await fixture({ count: 6, maxVisionCalls: 1 })
  try {
    const run = await f.run()
    assert.equal(run.outcome, 'budget-exhausted')
    assert.equal(dataOf(run).budget.vision, 1)
    assert.equal(f.repository.list('selection').length, 0)
  } finally { await f.cleanup() }
})

test('coarse rejections retain only source positions and never masquerade as final visual history', async () => {
  const f = await fixture({ count: 6, allReject: true })
  try {
    const run = await f.run()
    assert.equal(run.outcome, 'source-exhausted')
    const summary = searchScreeningSummary(run)!
    assert.equal(summary.screeningRejected, 6)
    assert.equal(summary.deepReviewed, 0)
    assert.equal(f.repository.list('assessment').length, 0)
    assert.equal(f.repository.list('imageVersion').length, 0)
    assert.ok(!JSON.stringify(dataOf(run).checkpoint.searchScreening).includes('https://'))
    const policy = freezeSearchExclusions(f.domain, profile, f.actor, [], f.spec)
    assert.equal(Object.keys(policy.sources).length, 0)
    assert.equal(searchScreeningSummary({ ...run, data: {} }), undefined)
  } finally { await f.cleanup() }
})

test('exact source exclusions precede thumbnail downloads and model admission', async () => {
  const f = await fixture({ count: 6 })
  try {
    f.spec.fixed.searchExclusions = { version: 1, sources: { [searchSourceKey({ providerId: 'unsplash', accountIdentity: 'public', providerAssetId: 'photo-0' })]: 'negative-reference' }, digests: {} }
    const run = await f.run()
    assert.equal(run.outcome, 'target-met', JSON.stringify(dataOf(run).error))
    assert.equal(dataOf(run).counts.excludedNegative, 1)
    assert.equal(dataOf(run).counts.screeningReviewed, 5)
    assert.ok(f.mediaRequests.every(url => !url.includes('/photo-0/')))
    assert.equal(f.calls[0]!.imageIds.length, 5)
  } finally { await f.cleanup() }
})

test('pausing an in-flight batch preserves its pool and spent quota, then resumes only the unfinished work', async () => {
  const f = await fixture({ count: 6, pauseScreen: true })
  try {
    const started = await f.engine.create(f.spec, f.actor, f.worker, 'pause-screening')
    await f.screeningEntered
    await f.engine.control(started.id, 'pause', f.actor)
    const paused = f.domain.require('run', started.id)
    assert.equal(paused.status, 'paused')
    assert.equal(dataOf(paused).budget.vision, 1)
    assert.equal(searchScreeningSummary(paused)!.pendingSourceIds.length, 6)
    f.allowScreening()
    await f.engine.control(started.id, 'resume', f.actor, f.worker); await f.jobs.drain()
    const completed = f.domain.require('run', started.id)
    assert.equal(completed.outcome, 'target-met')
    assert.equal(dataOf(completed).budget.vision, 4)
    assert.equal(dataOf(completed).counts.deepReviewed, 2)
    assert.equal(f.calls.filter(call => call.operation === 'screen').length, 2)
    assert.deepEqual(f.sourcePages, [0], 'The durable candidate pool is not retrieved again')
    assert.equal(f.repository.list('selection').length, 1)
  } finally { f.allowScreening(); await f.cleanup() }
})

test('a new Unsplash search can qualify the first result before fetching another page', async () => {
  const f = await fixture({ count: 50, defaultLimits: true, color: id => id === 'photo-0' ? 'green' : 'red' })
  try {
    f.spec.fixed.searchScreeningSchedule = 1
    const run = await f.run('early-first-result')
    assert.equal(run.outcome, 'target-met', JSON.stringify(dataOf(run).error))
    assert.deepEqual(f.sourcePages, [0])
    assert.deepEqual(f.calls.map(call => call.operation), ['screen', 'review'])
    assert.equal(dataOf(run).counts.screeningReviewed, 6)
    assert.equal(dataOf(run).counts.qualified, 1)
  } finally { await f.cleanup() }
})

test('resumes the first Unsplash batch and finishes filling its pool when more results are needed', async () => {
  const f = await fixture({ count: 50, target: 2, defaultLimits: true, pauseScreen: true, color: id => id === 'photo-0' || id === 'photo-49' ? 'green' : 'red' })
  try {
    f.spec.fixed.searchScreeningSchedule = 1
    const started = await f.engine.create(f.spec, f.actor, f.worker, 'pause-first-batch')
    await f.screeningEntered
    await f.engine.control(started.id, 'pause', f.actor)
    const paused = f.domain.require('run', started.id)
    assert.equal(paused.status, 'paused')
    assert.equal(searchScreeningSummary(paused)!.pendingSourceIds.length, 6)
    assert.deepEqual(dataOf(paused).checkpoint.searchSourceYields, [{ examinedPages: 0, eligibleCandidates: 0, lastPageEligible: 0, pendingEligible: 6 }])

    f.allowScreening()
    await f.engine.control(started.id, 'resume', f.actor, f.worker); await f.jobs.drain()
    const run = f.domain.require('run', started.id)
    assert.equal(run.outcome, 'target-met', JSON.stringify(dataOf(run).error))
    assert.deepEqual(f.sourcePages, [0, 1, 2])
    assert.deepEqual(f.sourceLookups, [])
    assert.equal(f.calls[0]!.requestId, f.calls[1]!.requestId)
    assert.deepEqual(f.calls.slice(0, 3).map(call => call.operation), ['screen', 'screen', 'review'])
    assert.equal(dataOf(run).counts.screeningReviewed, 50)
    assert.equal(dataOf(run).counts.qualified, 2)
    assert.deepEqual(dataOf(run).checkpoint.searchSourceYields, [{ examinedPages: 3, eligibleCandidates: 50, lastPageEligible: 10, pendingEligible: 0 }])
  } finally { f.allowScreening(); await f.cleanup() }
})

test('a duplicate-only Unsplash page loses priority to pages with newly admitted candidates', async () => {
  const queries = ['green subject', 'green setting']
  const ids = Array.from({ length: 50 }, (_, index) => `photo-${index}`)
  const f = await fixture({ count: 50, defaultLimits: true, queries, page(query, page) {
    if (query === queries[1]) return { ids: ids.slice(0, 20), nextCursor: page === 0 ? '1' : null }
    return { ids: ids.slice(page * 20, (page + 1) * 20), nextCursor: page < 2 ? String(page + 1) : null }
  } })
  try {
    f.spec.fixed.searchScreeningSchedule = 1
    const run = await f.run('productive-pages')
    assert.equal(run.outcome, 'target-met', JSON.stringify(dataOf(run).error))
    assert.deepEqual(f.sourceQueries, [
      { query: queries[0], page: 0 }, { query: queries[1], page: 0 }, { query: queries[0], page: 1 }, { query: queries[0], page: 2 },
    ])
    assert.deepEqual(dataOf(run).checkpoint.searchSourceYields, [
      { examinedPages: 3, eligibleCandidates: 50, lastPageEligible: 10, pendingEligible: 0 },
      { examinedPages: 1, eligibleCandidates: 0, lastPageEligible: 0, pendingEligible: 0 },
    ])
  } finally { await f.cleanup() }
})

for (const legacy of [false, true]) test(`resumes a 50-candidate Unsplash pool under default budgets ${legacy ? 'from an older checkpoint' : 'using saved public addresses'}`, async () => {
  const f = await fixture({ count: 50, defaultLimits: true, pauseScreen: true, originalUrl: id => `https://delivery.unsplash.com/${id}?expires=2147483647&s=fixture` })
  try {
    const started = await f.engine.create(f.spec, f.actor, f.worker, 'pause-default-pool')
    await f.screeningEntered
    await f.engine.control(started.id, 'pause', f.actor)
    const paused = f.domain.require('run', started.id)
    assert.equal(paused.status, 'paused')
    assert.equal(searchScreeningSummary(paused)!.pendingSourceIds.length, 50)
    const before = dataOf(paused)
    assert.equal(before.budget.search, 3)
    assert.equal(f.spec.config.limits.maxSearchPages, 10)
    const { searchUnsplashLocations, ...checkpoint } = before.checkpoint
    assert.equal(Object.keys(z.record(z.string(), z.json()).parse(searchUnsplashLocations)).length, 50)
    const addresses = JSON.stringify(searchUnsplashLocations)
    assert.match(addresses, /https:\/\/images\.unsplash\.com\/photo-0\/small/)
    assert.doesNotMatch(addresses, /delivery\.unsplash\.com|expires|fixture/)
    if (legacy) {
      const revision = f.repository.manifest(`run:${started.id}`)!.revision
      await f.repository.commit({ aggregateId: `run:${started.id}`, expectedRevision: revision, operationId: 'legacy-screening-checkpoint', request: {}, records: [
        { ...paused, revision: revision + 1, data: toJson({ ...before, checkpoint }) },
      ], state: { runId: started.id } })
    }

    f.allowScreening()
    await f.engine.control(started.id, 'resume', f.actor, f.worker); await f.jobs.drain()
    const completed = f.domain.require('run', started.id)
    assert.equal(completed.status, 'completed')
    assert.equal(completed.outcome, 'target-met')
    assert.equal(dataOf(completed).counts.screeningReviewed, 50)
    assert.equal(dataOf(completed).counts.deepReviewed, 2)
    assert.equal(dataOf(completed).counts.qualified, 1)
    assert.equal(dataOf(completed).budget.search, legacy ? 6 : 3)
    assert.equal(dataOf(completed).checkpoint.searchUnsplashLocations, undefined)
    assert.deepEqual(f.sourcePages.slice(0, 3), [0, 1, 2])
    assert.deepEqual(f.sourcePages.slice(3).sort(), legacy ? [0, 1, 2] : [])
    assert.deepEqual(f.sourceLookups, [])
  } finally { f.allowScreening(); await f.cleanup() }
})

test('a committed coarse response is replayed after interruption before its pool checkpoint', async () => {
  const f = await fixture({ count: 6 })
  try {
    f.interruptCheckpoint()
    const failed = await f.run('checkpoint-gap')
    assert.equal(failed.status, 'failed')
    assert.equal(dataOf(failed).counts.screeningReviewed, 0)
    assert.equal(f.calls.filter(call => call.operation === 'screen').length, 1)
    // A process restart retains the same committed request and marks its unsettled Run interrupted.
    const revision = f.repository.manifest(`run:${failed.id}`)!.revision
    const interrupted: RunRecord = { ...failed, revision: revision + 1, status: 'interrupted' }
    await f.repository.commit({ aggregateId: `run:${failed.id}`, expectedRevision: revision, operationId: 'recover-gap', request: {}, records: [interrupted], state: { runId: failed.id } })
    await f.engine.control(failed.id, 'resume', f.actor, f.worker); await f.jobs.drain()
    const completed = f.domain.require('run', failed.id)
    assert.equal(completed.outcome, 'target-met')
    assert.equal(f.calls.filter(call => call.operation === 'screen').length, 1, 'Committed coarse output never incurs another model call')
    assert.equal(dataOf(completed).budget.vision, 3)
    assert.equal(dataOf(completed).counts.screeningReviewed, 6)
  } finally { await f.cleanup() }
})

test('source-stage required visual rules are rechecked on final original pixels', async () => {
  const f = await fixture({ count: 1, output: 'original', ruleStatus: (id, stage) => id === 'required-exclusion' && stage === 'final' ? 'violated' : 'satisfied' })
  try {
    const required = { ...profile.rules[0]!, ruleId: 'required-exclusion', strength: 'required' as const }
    const frozen = modelProfileSchema.parse({ ...profile, rules: [...profile.rules, required], options: [...profile.options, { ...profile.options[0]!, rule: required }] })
    f.spec.fixed.release = toJson(frozen)
    const run = await f.run()
    assert.equal(run.outcome, 'source-exhausted')
    assert.equal(f.repository.list('selection').length, 0)
    const source = f.repository.list('assessment').find(row => row.stage === 'source')!, final = f.repository.list('assessment').find(row => row.stage === 'final')!
    assert.equal(source.verdict, 'pass')
    assert.equal(final.verdict, 'reject')
    assert.equal(final.ruleResults.find(row => row.ruleId === required.ruleId)?.result, 'violated')
  } finally { await f.cleanup() }
})

test('a required violation in one alternative group does not veto another fully satisfied group', async () => {
  const f = await fixture({ count: 1, output: 'original', ruleStatus: id => id === 'required-a' ? 'violated' : 'satisfied' })
  try {
    const a = { ...profile.rules[0]!, ruleId: 'required-a', strength: 'required' as const }, b = { ...a, ruleId: 'required-b' }
    const frozen = modelProfileSchema.parse({ ...profile, rules: [...profile.rules, a, b], groups: [{ groupId: 'a', name: 'A', description: '', imageVersionIds: [] }, { groupId: 'b', name: 'B', description: '', imageVersionIds: [] }], options: [...profile.options, { ...profile.options[0]!, rule: a, groupId: 'a' }, { ...profile.options[0]!, rule: b, groupId: 'b' }] })
    f.spec.fixed.release = toJson(frozen)
    const run = await f.run()
    assert.equal(run.outcome, 'target-met', JSON.stringify(dataOf(run).error))
    const selection = f.repository.list('selection')[0]!, final = f.domain.require('assessment', selection.assessmentId)
    assert.equal(final.verdict, 'pass')
    assert.equal(final.ruleResults.find(row => row.ruleId === a.ruleId)?.result, 'violated')
    assert.equal(final.ruleResults.find(row => row.ruleId === b.ruleId)?.result, 'satisfied')
  } finally { await f.cleanup() }
})

test('later candidate pools deepen a productive query using committed coarse and final results', async () => {
  const f = await fixture({ target: 3, queries: ['broad direction', 'focused direction'], color: id => ['focused-0', 'focused-1', 'focused-30'].includes(id) ? 'green' : 'red',
    page: (query, page) => ({ ids: Array.from({ length: 30 }, (_, offset) => `${query === 'focused direction' ? 'focused' : 'broad'}-${page * 30 + offset}`), nextCursor: page < 3 ? String(page + 1) : null }) })
  try {
    const run = await f.run()
    assert.equal(run.outcome, 'target-met', JSON.stringify(dataOf(run).error))
    assert.deepEqual(f.sourceQueries.slice(0, 2), [{ query: 'broad direction', page: 0 }, { query: 'focused direction', page: 0 }])
    assert.deepEqual(f.sourceQueries.slice(2), [{ query: 'focused direction', page: 1 }, { query: 'focused direction', page: 2 }], 'The first pool proves the broad query low-yield before the second pool chooses deeper source pages')
    assert.equal(f.repository.list('selection').length, 3)
    assert.equal(dataOf(run).counts.screeningReviewed, 100)
  } finally { await f.cleanup() }
})

for (const managed of [false, true]) test(`source access denial stops further directions in ${managed ? 'managed' : 'direct'} screening`, async () => {
  const f = await fixture({ queries: ['first', 'second', 'third', 'fourth'], page() { throw new MediaError('source-access-denied', 'gallery', false, 'Unsplash denied this request (HTTP 403).', 'Verify source access before retrying.') } })
  try {
    const admitted = await f.engine.create(f.spec, f.actor, ctx => f.worker({ ...ctx, ...(managed ? { visualOperation: async (_request, work) => { await work(ctx.signal) } } : {}) }), 'denied-search')
    await f.jobs.drain()
    const run = f.domain.require('run', admitted.id)
    assert.equal(run.status, 'failed')
    assert.equal(dataOf(run).error?.code, 'source-access-denied')
    assert.equal(dataOf(run).counts.failedQueries, managed ? 3 : 1)
    assert.equal(f.sourceQueries.length, managed ? 3 : 1)
    assert.deepEqual(f.calls, [])
    assert.deepEqual(f.mediaRequests, [])
  } finally { await f.cleanup() }
})

test('all query transport failures fail the run while a successful empty source remains exhausted', async () => {
  const failed = await fixture({ queries: ['first', 'second'], page() { throw new MediaError('source-network-failed', 'gallery', true, 'Connection failed.', 'Retry after checking the connection.') } })
  try {
    const run = await failed.run()
    assert.equal(run.status, 'failed')
    assert.equal(dataOf(run).error?.code, 'SOURCE_SEARCH_FAILED')
    assert.equal(dataOf(run).counts.failedQueries, 2)
  } finally { await failed.cleanup() }
  const empty = await fixture({ count: 0 })
  try {
    const run = await empty.run()
    assert.equal(run.status, 'completed')
    assert.equal(run.outcome, 'source-exhausted')
    assert.equal(dataOf(run).counts.failedQueries, 0)
  } finally { await empty.cleanup() }
})

test('known restricted originals consume no image downloads or visual calls', async () => {
  const f = await fixture({ count: 3, output: 'original', restrictedOriginals: true })
  try {
    const run = await f.run()
    assert.equal(run.outcome, 'source-exhausted')
    assert.equal(dataOf(run).counts.unavailable, 3)
    assert.equal(dataOf(run).counts.technicalFailed, 0)
    assert.equal(dataOf(run).budget.vision, 0)
    assert.deepEqual(f.mediaRequests, [])
  } finally { await f.cleanup() }
})

test('automatic direct cropping excludes candidates whose original dimensions exceed maxPixels or maxDimension', async () => {
  const f = await fixture({
    count: 2,
    color: () => 'green',
    dimensions: id => id === 'photo-0' ? { width: 8166, height: 12249 } : { width: 1200, height: 800 },
  })
  try {
    f.spec.fixed.directCropAuto = true
    f.spec.config.limits.maxPixels = 3_000_000
    f.spec.config.limits.maxDimension = 2000
    const run = await f.run()
    assert.equal(dataOf(run).counts.unavailable, 1)
    assert.equal(dataOf(run).counts.deepReviewed, 1)
    assert.equal(dataOf(run).counts.qualified, 1)
  } finally { await f.cleanup() }
})

test('hybrid v4 search seeds visual search on positive reference, keeps queryCandidates isolated, runs keyword queries with visual slots, and diversifies photographers', async () => {
  const f = await fixture({ count: 0, queries: ['sunlit meadow'], target: 4 })
  try {
    const greenPng = await sharp({ create: { width: 320, height: 480, channels: 3, background: '#00dd00' } }).png().toBuffer()
    const redPng = await sharp({ create: { width: 320, height: 480, channels: 3, background: '#dd0000' } }).png().toBuffer()
    const posImported = await f.files.importBytes(greenPng, 'image/png')
    const negImported = await f.files.importBytes(redPng, 'image/png')
    const posRec = importedRecords(base.profileId, f.actor, posImported, { kind: 'local-import', description: 'pos' })
    const negRec = importedRecords(base.profileId, f.actor, negImported, { kind: 'local-import', description: 'neg' })
    await f.repository.commit({ aggregateId: 'hybrid-refs', expectedRevision: 0, operationId: 'seed-refs', request: {}, records: [...posRec.records, ...negRec.records], state: {} })

    const refEntry = (id: string, rec: typeof posRec, role: 'positive' | 'negative') => ({
      reference: { schemaVersion: 1 as const, profileId: base.profileId, id, kind: 'reference' as const, createdAt: base.createdAt, styleId: 'style', imageVersionId: rec.image.id, role, intent: { kind: 'overall' as const }, context: {}, feedbackThreadIds: [] },
      familyId: rec.asset.familyId,
      feedbackIds: [],
      imageDigest: rec.image.blob.digest,
      judgments: [],
    })
    const profileWithRefs = modelProfileSchema.parse({
      ...profile,
      references: [refEntry('ref-0-neg', negRec, 'negative'), refEntry('ref-1-pos', posRec, 'positive')],
    })

    let pauseVisual = false
    const visualScreen = Promise.withResolvers<void>()
    const visualCalls: Buffer[] = []
    const keywordCalls: string[] = []
    const mkItem = (providerAssetId: string, photographer: string) => ({
      providerAssetId, width: 1200, height: 1800, photographer,
      previewUrl: `https://images.unsplash.com/${providerAssetId}/regular`,
      thumbnailUrl: `https://images.unsplash.com/${providerAssetId}/small`,
      originalUrl: `https://images.unsplash.com/${providerAssetId}/original`,
    })
    const httpMock: HttpClient = {
      async request(url, request) {
        if (url.startsWith('https://images.unsplash.com/')) return { status: 200, headers: { 'content-type': 'image/png' }, bytes: greenPng }
        const messages = requestSchema.parse(JSON.parse(Buffer.from(request.body ?? []).toString('utf8'))).messages
        const content = messages.find(m => m.role === 'user')!.content
        assert.ok(Array.isArray(content))
        const parsed = z.object({ input: z.object({ operation: z.string(), images: z.array(z.object({ imageVersionId: z.string() })), rules: z.array(z.object({ ruleId: z.string() })) }) }).parse(JSON.parse(content[0]!.text!)).input
        if (parsed.operation === 'screen') {
          if (pauseVisual) {
            visualScreen.resolve()
            await new Promise<never>((_, reject) => request.signal!.addEventListener('abort', () => reject(request.signal!.reason), { once: true }))
          }
          const candidates = parsed.images.filter(i => i.imageVersionId.startsWith('screening-'))
          return { status: 200, headers: { 'content-type': 'application/json' }, bytes: Buffer.from(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ items: candidates.map(c => ({ imageVersionId: c.imageVersionId, decision: 'deep-review', reason: 'Keep candidate.' })) }) }, finish_reason: 'stop' }] })) }
        }
        return {
          status: 200, headers: { 'content-type': 'application/json' },
          bytes: Buffer.from(JSON.stringify({ choices: [{ message: { content: JSON.stringify({
            ruleResults: parsed.rules.map(r => ({ ruleId: r.ruleId, status: 'satisfied', source: 'inferred', reason: 'Clean.', evidenceImageVersionIds: [parsed.images[0]!.imageVersionId] })),
            cropPotential: 'direct', preferenceScores: [{ dimension: 'color', score: 0.9 }], taskRelevance: 'relevant', subjectFocus: [],
            searchEvidence: { referenceComparisons: parsed.images.slice(1).map(i => ({ imageVersionId: i.imageVersionId, observation: 'Matches.' })), ruleAudits: parsed.rules.map(r => ({ ruleId: r.ruleId, criteria: [{ criterion: r.ruleId, status: 'satisfied', observation: 'Clean.' }], consistency: 'consistent', reason: 'Matches.' })), imageConcerns: [] },
          }) }, finish_reason: 'stop' }] })),
        }
      },
    }
    const hybridVision = new CompatibleVisionProvider({ endpoint: 'https://vision.example.test/chat', model: 'fixture', supportsMultiImage: true, maxImages: 12, maxImageBytes: 2_000_000, maxRequestBytes: 10_000_000, maxOutputTokens: 3000, temperature: 0 }, httpMock)
    const hybridSource = {
      config: { lookup: { endpoint: 'https://source.example.test/lookup', method: 'GET' as const, idField: 'id', response: { id: '/id', previewUrl: '/preview' } } },
      async lookup(id: string) { return mkItem(id, 'lookup-author') },
      async search(query: SourceQuery) {
        keywordCalls.push(query.query)
        return {
          items: [mkItem('kw-alice-1', 'Alice'), mkItem('kw-alice-2', 'Alice'), mkItem('kw-alice-3', 'Alice'), mkItem('kw-bob-1', 'Bob')],
          nextCursor: null,
        }
      },
      async searchByImage(image: { bytes: Uint8Array; mime: string }) {
        visualCalls.push(Buffer.from(image.bytes))
        return { items: [...Array.from({ length: 10 }, (_, i) => mkItem('excluded-' + i, i === 0 ? 'Carol' : 'excluded-' + i)), mkItem('vis-1', 'Carol'), mkItem('vis-duplicate', 'Carol'), mkItem('vis-2', 'Dave'), ...(pauseVisual ? Array.from({ length: 12 }, (_, i) => mkItem('tail-' + i, 'Tail-' + i)) : [])], nextCursor: null }
      },
    }
    const hybridWorker = createSearchWorker({ domain: f.domain, files: f.files, source: async () => hybridSource, media: () => httpMock, vision: async () => hybridVision, crop: async () => { throw new Error('no crop') } })
    const hybridSpec: ExecutionSpec = {
      ...f.spec,
      config: { ...f.spec.config, limits: { ...f.spec.config.limits, pageSize: 50 } },
      fixed: {
        ...f.spec.fixed,
        release: toJson(profileWithRefs),
        searchExclusions: { version: 1, sources: Object.fromEntries(Array.from({ length: 10 }, (_, i) => [searchSourceKey({ providerId: 'unsplash', accountIdentity: 'public', providerAssetId: 'excluded-' + i }), 'previous-rejection'])), digests: {} },
        searchQuality: { version: 4, candidateMultiplier: 2, boundaryScore: 0.5, maxBoundaryReviews: 1, minSimilarity: 0.1 },
        searchScreening: { version: 1, candidatePoolSize: 50, batchSize: 6, maxScreeningImageEdge: 384 },
      },
    }
    const nativeWorker: typeof hybridWorker = ctx => hybridWorker({ ...ctx, visualOperation: async (_req, work) => { await work(ctx.signal) } })
    const started = await f.engine.create(hybridSpec, f.actor, nativeWorker, 'hybrid-v4')
    await f.jobs.drain()
    const run = f.domain.require('run', started.id)
    const state = searchScreeningState(run)!
    const diag = { error: dataOf(run).error, issues: state.issues, assessments: f.repository.list('assessment').filter(a => a.runId === run.id).map(a => ({ verdict: a.verdict, tech: a.technicalStatus, data: a.data })) }
    assert.equal(run.outcome, 'target-met', JSON.stringify(diag))
    assert.equal(visualCalls.length, 1)
    const stat = await sharp(visualCalls[0]!).stats()
    assert.ok(stat.channels[1]!.mean > stat.channels[0]!.mean, 'Visual search must seed from the positive green reference, not negative red')
    assert.deepEqual(keywordCalls, ['sunlit meadow'], 'Keyword search must still run alongside visual search when room < pageSize')
    assert.equal(state.queryCandidates[0]!.some(id => id.startsWith('vis-')), false, 'Visual candidates must not pollute queryCandidates[0]')
    assert.equal(state.photographerByAssetId?.['vis-1'], 'Carol')
    assert.equal(Object.keys(state.excluded).length, 10)
    assert.ok(state.seenIds.includes('vis-1') && state.seenIds.includes('vis-2'))
    assert.ok(!state.seenIds.includes('vis-duplicate'))
    const pickedAssets = f.repository.list('selection').filter(s => s.runId === run.id).map(s => {
      const a = f.domain.require('asset', f.domain.require('imageVersion', s.imageVersionId).assetId)
      return a.source.kind === 'provider' ? a.source.providerAssetId : ''
    })
    assert.equal(pickedAssets.includes('kw-alice-3'), false, 'Per-pool <=2 photographer cap excludes 3rd Alice candidate')

    pauseVisual = true
    const resumed = await f.engine.create({ ...hybridSpec, input: { ...hybridSpec.input, targetCount: 10 }, fixed: { ...hybridSpec.fixed, searchScreeningSchedule: 1 } }, f.actor, nativeWorker, 'hybrid-resume')
    await visualScreen.promise
    await f.engine.control(resumed.id, 'pause', f.actor)
    await f.jobs.drain()
    assert.equal(searchScreeningState(f.domain.require('run', resumed.id))?.visualAllowance?.remaining, 4)
    pauseVisual = false
    await f.engine.control(resumed.id, 'resume', f.actor, nativeWorker)
    await f.jobs.drain()
    const restored = f.domain.require('run', resumed.id), checkpoint = searchScreeningState(restored)!
    assert.equal(restored.outcome, 'target-met')
    assert.equal(visualCalls.length, 2, 'Each Run buys one visual page; resume uses its saved positions')
    assert.equal(checkpoint.visualAllowance?.remaining, 0)
    assert.equal(checkpoint.visualAllowance?.photographers.length, 10)
    assert.ok(checkpoint.seenIds.includes('tail-7') && !checkpoint.seenIds.includes('tail-8'))
  } finally { await f.cleanup() }
})
