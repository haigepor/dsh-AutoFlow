/** Search quality v4 gating, native Unsplash filters, Stage 1 aesthetic screening and /related seed expansion. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { z } from 'zod'
import { DomainRepository, MemoryDomainAdapter } from '../src/domain/repository.ts'
import { CuratorDomain } from '../src/domain/curator.ts'
import { resolveConfig } from '../src/host/config.ts'
import { createSearchWorker } from '../src/host/search-workflow.ts'
import { searchQualityPolicySchema, searchCandidateEligible, rankSearchCandidates, reconcileSearchReviews } from '../src/host/search-quality.ts'
import { searchScreeningState } from '../src/host/search-screening-state.ts'
import { RunEngine, dataOf, toJson, type ExecutionSpec } from '../src/host/runtime.ts'
import { AssetFiles, CompatibleVisionProvider, type HttpClient } from '../src/media/index.ts'
import type { ImageSourceProvider, SourceQuery } from '../src/media/source.ts'
import { assessmentSchema, assetSchema, imageVersionSchema, modelProfileSchema, recipeSchema, referenceSchema, styleSchema, draftSchema } from '../src/shared/model.ts'
import { FixtureJobs } from './helpers/service-fixture.ts'
import { searchCropReadinessPolicySchema } from '../src/shared/search-crop-readiness.ts'

const base = { schemaVersion: 1, profileId: 'quality-v4-test', createdAt: '2026-11-28T00:00:00.000Z' }
const recipe = recipeSchema.parse({
  ...base, id: 'recipe-v4', kind: 'recipe', visionRevision: 'fixture', model: 'fixture', vendorVersion: 'fixture-v1',
  promptVersion: 'visual-curator-rules-v3', outputSchemaVersion: '1', preprocessingVersion: 'v1',
  referenceStrategy: { maxImages: 4, maxBytes: 2_000_000 },
  preferenceScale: { min: 0, max: 1, weights: { color: 0.34, lighting: 0.33, composition: 0.33 } },
  styleMatching: { version: 3, minSatisfiedRatio: 0.6 }, unknownPolicy: 'needs-review', tieBreak: 'stable-id',
})
const cropReadiness = searchCropReadinessPolicySchema.parse({ version: 'lockscreen-crop-v1', safeTopRatio: 1032 / 3280, targetAspectRatio: 1845 / 3280, directBonus: 0.08, preserveReferenceSubject: true })

function makeAssessment(id: string, overrides: Partial<{ verdict: 'pass' | 'reject' | 'needs-review'; cropPotential: 'direct' | 'crop-candidate' | 'infeasible' | 'unknown'; preferenceScores: Record<string, number> }>) {
  return assessmentSchema.parse({
    ...base, id: `assess-${id}`, kind: 'assessment', imageVersionId: id, runId: 'run-1', stage: 'final',
    standard: { kind: 'modelProfile', id: 'profile', contentDigest: `sha256-v1:${'a'.repeat(64)}` },
    recipeId: recipe.id, reviewBundleId: `bundle-${id}`, technicalStatus: 'completed',
    verdict: overrides.verdict ?? 'pass',
    ruleResults: [],
    cropPotential: overrides.cropPotential ?? 'direct',
    preferenceScores: overrides.preferenceScores ?? { color: 0.8, lighting: 0.8, composition: 0.8 },
    data: { reviewQueueReasons: [] },
  })
}

test('searchQuality v4 enforces infeasible crop rejection, similarity floor, core dimension veto and direct-crop ranking priority', () => {
  const quality = searchQualityPolicySchema.parse({
    version: 4, candidateMultiplier: 3, boundaryScore: 0.75, maxBoundaryReviews: 10,
    minSimilarity: 0.55, minCoreDimensionScore: 0.35, rejectInfeasibleCrop: true,
  })
  const infeasible = makeAssessment('img-infeasible', { cropPotential: 'infeasible', preferenceScores: { color: 0.9, lighting: 0.9, composition: 0.9 } })
  const lowColor = makeAssessment('img-bw', { cropPotential: 'direct', preferenceScores: { color: 0.08, lighting: 0.85, composition: 0.85 } })
  const lowOverall = makeAssessment('img-weak', { cropPotential: 'direct', preferenceScores: { color: 0.45, lighting: 0.45, composition: 0.45 } })
  const cropCand = makeAssessment('img-cand', { cropPotential: 'crop-candidate', preferenceScores: { color: 0.72, lighting: 0.72, composition: 0.72 } })
  const directGood = makeAssessment('img-direct', { cropPotential: 'direct', preferenceScores: { color: 0.71, lighting: 0.71, composition: 0.71 } })

  assert.equal(searchCandidateEligible(infeasible, recipe, quality), false)
  assert.equal(searchCandidateEligible(lowColor, recipe, quality), false)
  assert.equal(searchCandidateEligible(lowOverall, recipe, quality), false)
  assert.equal(searchCandidateEligible(cropCand, recipe, quality), true)
  assert.equal(searchCandidateEligible(directGood, recipe, quality), true)

  const ranked = rankSearchCandidates([infeasible, lowColor, lowOverall, cropCand, directGood], recipe, quality)
  assert.deepEqual(ranked.map(item => item.imageVersionId), ['img-direct', 'img-cand'])
})

test('linked v5 prioritizes direct crops after unchanged style floors and retains historical v4 ranking', () => {
  const legacy = { version: 4, candidateMultiplier: 3, boundaryScore: 0.75, maxBoundaryReviews: 10, minSimilarity: 0.55, minCoreDimensionScore: 0.35, rejectInfeasibleCrop: true }
  const v4 = searchQualityPolicySchema.parse(legacy), v5 = searchQualityPolicySchema.parse({ ...legacy, version: 5, cropReadiness })
  const direct = makeAssessment('direct', { preferenceScores: { color: 0.72, lighting: 0.72, composition: 0.72 } })
  const extension = makeAssessment('extension', { cropPotential: 'crop-candidate', preferenceScores: { color: 0.78, lighting: 0.78, composition: 0.78 } })
  const weak = makeAssessment('weak', { preferenceScores: { color: 0.5, lighting: 0.5, composition: 0.5 } })
  const impossible = makeAssessment('impossible', { cropPotential: 'infeasible', preferenceScores: { color: 0.99, lighting: 0.99, composition: 0.99 } })
  assert.deepEqual(rankSearchCandidates([direct, extension, weak, impossible], recipe, v4).map(row => row.imageVersionId), ['extension', 'direct'])
  assert.deepEqual(rankSearchCandidates([direct, extension, weak, impossible], recipe, v5).map(row => row.imageVersionId), ['direct', 'extension'])
  const disabledBonus = searchQualityPolicySchema.parse({ ...legacy, version: 5, cropReadiness: { ...cropReadiness, directBonus: 0 } })
  assert.deepEqual(rankSearchCandidates([direct, extension], recipe, disabledBonus).map(row => row.imageVersionId), ['extension', 'direct'])
  assert.equal(searchCandidateEligible(weak, recipe, v5), false)
  assert.equal(searchCandidateEligible(impossible, recipe, v5), false)
  assert.throws(() => searchQualityPolicySchema.parse({ ...legacy, version: 5 }))
  assert.deepEqual(searchQualityPolicySchema.parse(legacy), legacy)
})

for (const linked of [false, true]) test(`v${linked ? 5 : 4} search preserves filters and screening while linked tasks reject a style-matching empty scene`, async () => {
  const root = await mkdtemp(join(tmpdir(), 'visual-v4-'))
  const repository = new DomainRepository(base.profileId, new MemoryDomainAdapter())
  const domain = new CuratorDomain(base.profileId, repository)
  const jobs = new FixtureJobs(), engine = new RunEngine(repository, jobs)
  const config = resolveConfig({
    source: { provider: 'unsplash' },
    limits: { maxConcurrentRequests: 2, maxSearchPages: 4, maxCandidates: 50, maxVisionCalls: 40, maxDownloadBytes: 100_000_000, pageSize: 20 },
  })
  const files = new AssetFiles(root, { maxFileBytes: 2_000_000, maxPixels: 10_000_000, maxDimension: 5000, previewMaxDimension: 200, maxStorageBytes: 10_000_000 })

  const refPng = await sharp({ create: { width: 200, height: 320, channels: 3, background: '#228833' } }).png().toBuffer()
  const refStored = await files.importBytes(refPng, 'image/png', new AbortController().signal)
  const refAsset = assetSchema.parse({ ...base, id: 'ref-asset', kind: 'asset', familyId: 'ref-fam', source: { kind: 'local-import', description: 'ref.png' }, access: { kind: 'profile-library' }, exportPermission: 'references-only', groupingStatus: 'unreviewed' })
  const refImage = imageVersionSchema.parse({ ...base, id: 'ref-img', kind: 'imageVersion', assetId: refAsset.id, versionKind: 'normalized', blob: refStored.normalized.blob, geometry: { width: refStored.normalized.width, height: refStored.normalized.height, colorSpace: refStored.normalized.colorSpace, processorVersion: refStored.normalized.processorVersion } })
  const refRecord = referenceSchema.parse({ ...base, id: 'ref-1', kind: 'reference', styleId: 'style', imageVersionId: refImage.id, role: 'positive', intent: { kind: 'overall' }, context: {}, feedbackThreadIds: [] })

  const rules = [
    { ruleId: 'color', statement: 'Vibrant summer greens.', dimension: 'color' as const, condition: {}, strength: 'preferred' as const, stage: 'final' as const, check: { kind: 'visual' as const, criterion: 'Vibrant green palette.' }, exceptions: [], supportRefs: ['ref-img'], counterRefs: [], confirmation: { status: 'suggested' as const } },
    { ruleId: 'lighting', statement: 'Warm daylight.', dimension: 'lighting' as const, condition: {}, strength: 'preferred' as const, stage: 'final' as const, check: { kind: 'visual' as const, criterion: 'Warm daylight.' }, exceptions: [], supportRefs: ['ref-img'], counterRefs: [], confirmation: { status: 'suggested' as const } },
    { ruleId: 'composition', statement: 'Vertical framing.', dimension: 'composition' as const, condition: {}, strength: 'preferred' as const, stage: 'final' as const, check: { kind: 'visual' as const, criterion: 'Vertical subject.' }, exceptions: [], supportRefs: ['ref-img'], counterRefs: [], confirmation: { status: 'suggested' as const } },
  ]
  const style = styleSchema.parse({ ...base, id: 'style', kind: 'style', name: 'Meadow', archived: false, draftId: 'draft', revision: 1, committedReleaseIds: [], defaultReleaseId: null, nextReleaseNumber: 1 })
  const draft = draftSchema.parse({ ...base, id: 'draft', kind: 'draft', styleId: 'style', revision: 1, status: 'ready', rules, referenceIds: [refRecord.id], feedbackIds: [], conflicts: [] })
  const profile = modelProfileSchema.parse({
    ...base, id: 'profile', kind: 'modelProfile', styleId: 'style', draftId: 'draft', draftRevision: 1, access: { kind: 'profile-library' },
    analysisRunId: 'analysis-1', referenceDigest: `sha256-v1:${'a'.repeat(64)}`, contentDigest: `sha256-v1:${'b'.repeat(64)}`,
    revision: 1, model: 'fixture', matchingPrompt: 'Keep vibrant green daylight.', rules,
    references: [{ reference: refRecord, imageDigest: refImage.blob.digest, familyId: refAsset.familyId, feedbackIds: [] }],
    recipe, groups: [], options: rules.map(rule => ({ rule, enabled: true, groupId: null, selectionSource: 'model' as const, sourceStatement: rule.statement, reason: 'consistent' as const })),
  })
  await repository.commit({ aggregateId: 'seed-v4', expectedRevision: 0, operationId: 'seed-v4', request: {}, records: [refAsset, refImage, refRecord, style, draft, profile], state: {} })

  const redThumb = await sharp({ create: { width: 120, height: 180, channels: 3, background: '#cc2222' } }).png().toBuffer()
  const greenThumb = await sharp({ create: { width: 120, height: 180, channels: 3, background: '#22cc44' } }).png().toBuffer()

  const searchCalls: SourceQuery[] = []
  const relatedCalls: string[] = []
  const source: ImageSourceProvider = {
    config: {},
    async search(query) {
      searchCalls.push(query)
      return {
        items: [
          { providerAssetId: 'land-1', width: 1600, height: 1000, previewUrl: 'https://images.unsplash.com/land-1/reg', thumbnailUrl: 'https://images.unsplash.com/land-1/small', promoted: true },
          { providerAssetId: 'bad-thumb', width: 1000, height: 1600, previewUrl: 'https://images.unsplash.com/bad-thumb/reg', thumbnailUrl: 'https://images.unsplash.com/bad-thumb/small', promoted: false },
          { providerAssetId: 'good-seed', width: 1000, height: 1600, previewUrl: 'https://images.unsplash.com/good-seed/reg', thumbnailUrl: 'https://images.unsplash.com/good-seed/small', promoted: true },
          ...(linked ? [{ providerAssetId: 'empty-building', width: 1000, height: 1600, previewUrl: 'https://images.unsplash.com/empty-building/reg', thumbnailUrl: 'https://images.unsplash.com/empty-building/small', promoted: false }] : []),
        ],
        nextCursor: null,
      }
    },
    async lookup(id) {
      return { providerAssetId: id, width: 1000, height: 1600, previewUrl: `https://images.unsplash.com/${id}/reg`, originalUrl: `https://images.unsplash.com/${id}/orig` }
    },
    async related(photoId) {
      relatedCalls.push(photoId)
      return {
        items: [
          { providerAssetId: 'rel-land', width: 1600, height: 1000, previewUrl: 'https://images.unsplash.com/rel-land/reg', thumbnailUrl: 'https://images.unsplash.com/rel-land/small', promoted: true },
          { providerAssetId: 'rel-match', width: 1000, height: 1600, previewUrl: 'https://images.unsplash.com/rel-match/reg', thumbnailUrl: 'https://images.unsplash.com/rel-match/small', promoted: true },
        ],
        nextCursor: null,
      }
    },
  }

  let screenCalls = 0
  const reviewedUrls: string[] = []
  const reviewPhases = new Set<string>()
  const http: HttpClient = {
    async request(url, req) {
      if (url.startsWith('https://images.unsplash.com/')) {
        const bytes = url.includes('bad-thumb') ? redThumb : greenThumb
        return { status: 200, headers: { 'content-type': 'image/png' }, bytes }
      }
      const body = JSON.parse(Buffer.from(req.body ?? []).toString('utf8'))
      const userContent = body.messages.find((m: { role: string }) => m.role === 'user').content
      const parsed = z.object({ input: z.object({ operation: z.string(), cropReadiness: searchCropReadinessPolicySchema.optional(), screeningPolicy: z.object({ aestheticScreening: z.boolean().optional() }).optional(), searchReview: z.object({ phase: z.string(), evidenceVersion: z.number().optional() }).optional(), images: z.array(z.object({ imageVersionId: z.string(), role: z.string(), remoteUrl: z.string().optional() })), rules: z.array(z.object({ ruleId: z.string() })) }) }).parse(JSON.parse(userContent[0].text))
      assert.deepEqual(parsed.input.cropReadiness, linked ? cropReadiness : undefined)
      if (parsed.input.operation === 'screen') {
        screenCalls++
        assert.equal(parsed.input.screeningPolicy?.aestheticScreening, true)
        const candidates = parsed.input.images.filter(img => img.role === 'screening-candidate')
        // Verify naive response covering all images (including references) is cleanly handled too.
        const items = parsed.input.images.map(img => ({
          imageVersionId: img.imageVersionId,
          decision: img.imageVersionId.includes('screening-') && candidates.findIndex(c => c.imageVersionId === img.imageVersionId) === 1 ? 'obvious-reject' : 'deep-review',
          reason: 'Color mismatch vs vibrant green reference.',
          requiredViolations: [],
        }))
        return { status: 200, headers: { 'content-type': 'application/json' }, bytes: Buffer.from(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ items }) }, finish_reason: 'stop' }] })) }
      }
      const subject = parsed.input.images[0]!
      reviewedUrls.push(subject.remoteUrl ?? subject.imageVersionId)
      assert.equal(parsed.input.searchReview?.evidenceVersion, 3)
      if (parsed.input.searchReview) reviewPhases.add(parsed.input.searchReview.phase)
      const emptyScene = (subject.remoteUrl ?? '').includes('empty-building')
      const isGood = emptyScene || (subject.remoteUrl ?? '').includes('good-seed') || (subject.remoteUrl ?? '').includes('rel-match')
      const out = {
        ruleResults: parsed.input.rules.map(rule => ({ ruleId: rule.ruleId, status: isGood ? 'satisfied' : 'violated', source: 'inferred', reason: isGood ? 'Matches green daylight style.' : 'Mismatch.', evidenceImageVersionIds: [subject.imageVersionId] })),
        subjectFocus: [],
        cropPotential: isGood ? 'direct' : 'infeasible',
        preferenceScores: parsed.input.rules.map(rule => ({ dimension: rule.ruleId, score: isGood ? linked && !emptyScene ? 0.7 : 0.85 : 0.2 })),
        taskRelevance: emptyScene ? 'irrelevant' : 'relevant',
        searchEvidence: {
          referenceComparisons: parsed.input.images.slice(1).map(ref => ({ imageVersionId: ref.imageVersionId, observation: 'Compared with reference.' })),
          ruleAudits: parsed.input.rules.map(rule => ({ ruleId: rule.ruleId, criteria: [{ criterion: rule.ruleId, status: isGood ? 'satisfied' : 'violated', observation: 'Pixel check.' }], consistency: 'consistent', reason: 'Consistent.' })),
          imageConcerns: [{ kind: 'observation', observation: 'Clean photographic frame.' }],
        },
      }
      return { status: 200, headers: { 'content-type': 'application/json' }, bytes: Buffer.from(JSON.stringify({ choices: [{ message: { content: JSON.stringify(out) }, finish_reason: 'stop' }] })) }
    },
  }
  const vision = new CompatibleVisionProvider({ endpoint: 'https://vision.example.test/chat', model: 'fixture', supportsMultiImage: true, maxImages: 10, maxImageBytes: 2_000_000, maxRequestBytes: 5_000_000, maxOutputTokens: 2000, temperature: 0 }, http)
  const worker = createSearchWorker({ domain, files, source: async () => source, vision: async () => vision, media: () => http, crop: async () => {} })

  const spec: ExecutionSpec = {
    kind: 'search', config,
    input: { taskBrief: 'Summer green meadow portrait wallpaper.', queries: ['summer meadow woman'], targetCount: 2 },
    fixed: {
      release: toJson(profile),
      output: { kind: 'preview' },
      searchScreening: { version: 1, candidatePoolSize: 50, batchSize: 6, maxScreeningImageEdge: 384 },
      searchHardScreening: 1,
      searchScreeningSchedule: 1,
      searchSourceFilters: { orientation: 'portrait', orderBy: 'editorial' },
      searchQuality: { ...(linked ? { version: 5, cropReadiness } : { version: 4 }), candidateMultiplier: 3, boundaryScore: 0.75, maxBoundaryReviews: 10, minSimilarity: 0.55, minCoreDimensionScore: 0.35, rejectInfeasibleCrop: true },
    },
    specDigest: 'v4-fixture',
  }

  try {
    const created = await engine.create(spec, { kind: 'agent', id: 'sess', sessionId: 'sess', profileId: base.profileId }, worker, 'v4-run')
    await jobs.drain()
    const run = domain.require('run', created.id)
    assert.equal(run.outcome, 'target-met', JSON.stringify({ status: run.status, stage: run.stage, error: dataOf(run).error, budget: dataOf(run).budget, counts: dataOf(run).counts, ck: searchScreeningState(run), sels: repository.list('selection').length }))
    assert.equal(searchCalls[0]?.orientation, 'portrait')
    assert.equal(searchCalls[0]?.orderBy, 'editorial')
    assert.ok(screenCalls >= 1, 'Stage 1 screening must run even with zero required rules')
    assert.equal(dataOf(run).counts.screeningRejected, 1, 'bad-thumb rejected in Stage 1')
    assert.equal(reviewedUrls.some(url => url.includes('land-1') || url.includes('rel-land')), false, 'Landscape candidates skipped')
    assert.equal(reviewedUrls.some(url => url.includes('bad-thumb')), false, 'Coarse-rejected candidate not deep reviewed')
    assert.deepEqual(relatedCalls, ['good-seed'])
    const ck = searchScreeningState(run)!
    assert.deepEqual(ck.relatedExpandedIds, ['good-seed'])
    const selections = repository.list('selection').filter(s => s.runId === run.id && s.qualification === 'auto-qualified')
    assert.equal(selections.length, 2)
    if (linked) {
      assert.deepEqual([...reviewPhases].sort(), ['challenge', 'initial'])
      assert.ok(reviewedUrls.some(url => url.includes('empty-building')))
      assert.ok(repository.list('assessment').some(assessment => assessment.verdict === 'reject' && assessment.cropPotential === 'direct' && Object.values(assessment.preferenceScores).every(score => score === 0.85)), 'A matching style cannot compensate for missing the required task subject.')
    }
  } finally {
    await engine.dispose()
    await rm(root, { recursive: true, force: true })
  }
})

test('v4 reconciles challenged dimensions with symmetric mean, skips challenge on clean >=0.75 passes, and seeds Pool 0 via searchByImage', async () => {
  const first = makeAssessment('img-1', { preferenceScores: { color: 0.8, lighting: 0.6, composition: 0.7 } })
  const second = makeAssessment('img-1', { preferenceScores: { color: 0.6, lighting: 0.8, composition: 0.5 } })
  const v3Rec = reconcileSearchReviews(first, second, recipe)
  const v4Rec = reconcileSearchReviews(first, second, recipe, undefined, searchQualityPolicySchema.parse({ version: 4, candidateMultiplier: 3, boundaryScore: 0.75, maxBoundaryReviews: 10 }))
  assert.equal(v3Rec.preferenceScores.color, 0.6)
  assert.equal(v3Rec.preferenceScores.lighting, 0.6)
  assert.ok(Math.abs((v4Rec.preferenceScores.color ?? 0) - 0.7) < 1e-9)
  assert.ok(Math.abs((v4Rec.preferenceScores.lighting ?? 0) - 0.7) < 1e-9)
  assert.ok(Math.abs((v4Rec.preferenceScores.composition ?? 0) - 0.6) < 1e-9)

  const root = await mkdtemp(join(tmpdir(), 'visual-v4-hybrid-'))
  const repository = new DomainRepository(base.profileId, new MemoryDomainAdapter())
  const domain = new CuratorDomain(base.profileId, repository)
  const jobs = new FixtureJobs(), engine = new RunEngine(repository, jobs)
  const config = resolveConfig({
    source: { provider: 'unsplash' },
    limits: { maxConcurrentRequests: 2, maxSearchPages: 4, maxCandidates: 50, maxVisionCalls: 40, maxDownloadBytes: 100_000_000, pageSize: 20 },
  })
  const files = new AssetFiles(root, { maxFileBytes: 2_000_000, maxPixels: 10_000_000, maxDimension: 5000, previewMaxDimension: 200, maxStorageBytes: 10_000_000 })
  const refPng = await sharp({ create: { width: 320, height: 480, channels: 3, background: '#228833' } }).png().toBuffer()
  const refStored = await files.importBytes(refPng, 'image/png', new AbortController().signal)
  const refAsset = assetSchema.parse({ ...base, id: 'ref-asset', kind: 'asset', familyId: 'ref-fam', source: { kind: 'local-import', description: 'ref.png' }, access: { kind: 'profile-library' }, exportPermission: 'references-only', groupingStatus: 'unreviewed' })
  const refImage = imageVersionSchema.parse({ ...base, id: 'ref-img', kind: 'imageVersion', assetId: refAsset.id, versionKind: 'normalized', blob: refStored.normalized.blob, geometry: { width: refStored.normalized.width, height: refStored.normalized.height, colorSpace: refStored.normalized.colorSpace, processorVersion: refStored.normalized.processorVersion } })
  const refRecord = referenceSchema.parse({ ...base, id: 'ref-1', kind: 'reference', styleId: 'style', imageVersionId: refImage.id, role: 'positive', intent: { kind: 'overall' }, context: {}, feedbackThreadIds: [] })
  const rules = [
    { ruleId: 'color', statement: 'Vibrant summer greens.', dimension: 'color' as const, condition: {}, strength: 'preferred' as const, stage: 'final' as const, check: { kind: 'visual' as const, criterion: 'Vibrant green palette.' }, exceptions: [], supportRefs: ['ref-img'], counterRefs: [], confirmation: { status: 'suggested' as const } },
  ]
  const style = styleSchema.parse({ ...base, id: 'style', kind: 'style', name: 'Meadow', archived: false, draftId: 'draft', revision: 1, committedReleaseIds: [], defaultReleaseId: null, nextReleaseNumber: 1 })
  const draft = draftSchema.parse({ ...base, id: 'draft', kind: 'draft', styleId: 'style', revision: 1, status: 'ready', rules, referenceIds: [refRecord.id], feedbackIds: [], conflicts: [] })
  const singleRecipe = recipeSchema.parse({ ...recipe, preferenceScale: { min: 0, max: 1, weights: { color: 1 } } })
  const profile = modelProfileSchema.parse({
    ...base, id: 'profile', kind: 'modelProfile', styleId: 'style', draftId: 'draft', draftRevision: 1, access: { kind: 'profile-library' },
    analysisRunId: 'analysis-1', referenceDigest: `sha256-v1:${'a'.repeat(64)}`, contentDigest: `sha256-v1:${'b'.repeat(64)}`,
    revision: 1, model: 'fixture', matchingPrompt: 'Keep vibrant green.', rules,
    references: [{ reference: refRecord, imageDigest: refImage.blob.digest, familyId: refAsset.familyId, feedbackIds: [] }],
    recipe: singleRecipe, groups: [], options: [{ rule: rules[0]!, enabled: true, groupId: null, selectionSource: 'model' as const, sourceStatement: rules[0]!.statement, reason: 'consistent' as const }],
  })
  await repository.commit({ aggregateId: 'seed-hybrid', expectedRevision: 0, operationId: 'seed-hybrid', request: {}, records: [refAsset, refImage, refRecord, style, draft, profile], state: {} })

  const thumb = await sharp({ create: { width: 120, height: 180, channels: 3, background: '#22cc44' } }).png().toBuffer()
  let visualSearchCalls = 0
  let challengeCalls = 0
  const source: ImageSourceProvider = {
    config: {},
    async searchByImage(img) {
      visualSearchCalls++
      const meta = await sharp(img.bytes).metadata()
      assert.equal(img.mime, 'image/jpeg')
      assert.ok((meta.width ?? 0) >= 256 && (meta.height ?? 0) >= 256)
      return {
        items: [
          { providerAssetId: 'vis-land', width: 1600, height: 1000, previewUrl: 'https://images.unsplash.com/vis-land/reg', thumbnailUrl: 'https://images.unsplash.com/vis-land/small', photographer: 'https://unsplash.com/@alice' },
          { providerAssetId: 'vis-slam', width: 1000, height: 1600, previewUrl: 'https://images.unsplash.com/vis-slam/reg', thumbnailUrl: 'https://images.unsplash.com/vis-slam/small', promoted: true, photographer: 'https://unsplash.com/@alice' },
          { providerAssetId: 'vis-slam-burst', width: 1000, height: 1600, previewUrl: 'https://images.unsplash.com/vis-slam-burst/reg', thumbnailUrl: 'https://images.unsplash.com/vis-slam-burst/small', photographer: 'https://unsplash.com/@alice' },
        ],
        nextCursor: null,
      }
    },
    async search() {
      return {
        items: [{ providerAssetId: 'kw-border', width: 1000, height: 1600, previewUrl: 'https://images.unsplash.com/kw-border/reg', thumbnailUrl: 'https://images.unsplash.com/kw-border/small', photographer: 'https://unsplash.com/@bob' }],
        nextCursor: null,
      }
    },
    async lookup(id) { return { providerAssetId: id, width: 1000, height: 1600, previewUrl: `https://images.unsplash.com/${id}/reg`, originalUrl: `https://images.unsplash.com/${id}/orig` } },
  }
  const http: HttpClient = {
    async request(url, req) {
      if (url.startsWith('https://images.unsplash.com/')) return { status: 200, headers: { 'content-type': 'image/png' }, bytes: thumb }
      const body = JSON.parse(Buffer.from(req.body ?? []).toString('utf8'))
      const parsed = z.object({ input: z.object({ operation: z.string(), searchReview: z.object({ phase: z.string() }).optional(), images: z.array(z.object({ imageVersionId: z.string(), role: z.string(), remoteUrl: z.string().optional() })), rules: z.array(z.object({ ruleId: z.string() })) }) }).parse(JSON.parse(body.messages.find((m: { role: string }) => m.role === 'user').content[0].text))
      if (parsed.input.operation === 'screen') {
        const items = parsed.input.images.map(img => ({ imageVersionId: img.imageVersionId, decision: 'deep-review', reason: 'Keep.', requiredViolations: [] }))
        return { status: 200, headers: { 'content-type': 'application/json' }, bytes: Buffer.from(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ items }) }, finish_reason: 'stop' }] })) }
      }
      if (parsed.input.searchReview?.phase === 'challenge') challengeCalls++
      const subject = parsed.input.images[0]!
      const isSlam = (subject.remoteUrl ?? '').includes('vis-slam')
      const out = {
        ruleResults: [{ ruleId: 'color', status: 'satisfied', source: 'inferred', reason: 'Green.', evidenceImageVersionIds: [subject.imageVersionId] }],
        subjectFocus: [], cropPotential: 'direct',
        preferenceScores: [{ dimension: 'color', score: isSlam ? 0.88 : parsed.input.searchReview?.phase === 'challenge' ? 0.62 : 0.68 }],
        taskRelevance: 'relevant',
        searchEvidence: {
          referenceComparisons: parsed.input.images.slice(1).map(ref => ({ imageVersionId: ref.imageVersionId, observation: 'Matched.' })),
          ruleAudits: [{ ruleId: 'color', criteria: [{ criterion: 'color', status: 'satisfied', observation: 'Green.' }], consistency: 'consistent', reason: 'Consistent.' }],
          imageConcerns: [],
        },
      }
      return { status: 200, headers: { 'content-type': 'application/json' }, bytes: Buffer.from(JSON.stringify({ choices: [{ message: { content: JSON.stringify(out) }, finish_reason: 'stop' }] })) }
    },
  }
  const vision = new CompatibleVisionProvider({ endpoint: 'https://vision.example.test/chat', model: 'fixture', supportsMultiImage: true, maxImages: 10, maxImageBytes: 2_000_000, maxRequestBytes: 5_000_000, maxOutputTokens: 2000, temperature: 0 }, http)
  const worker = createSearchWorker({ domain, files, source: async () => source, vision: async () => vision, media: () => http, crop: async () => {} })
  const spec: ExecutionSpec = {
    kind: 'search', config,
    input: { taskBrief: 'Green meadow portrait.', queries: ['meadow portrait'], targetCount: 2 },
    fixed: {
      release: toJson(profile), output: { kind: 'preview' },
      searchScreening: { version: 1, candidatePoolSize: 50, batchSize: 6, maxScreeningImageEdge: 384 },
      searchHardScreening: 1, searchScreeningSchedule: 1,
      searchSourceFilters: { orientation: 'portrait', orderBy: 'editorial' },
      searchQuality: { version: 4, candidateMultiplier: 3, boundaryScore: 0.75, maxBoundaryReviews: 10, minSimilarity: 0.55, minCoreDimensionScore: 0.35, rejectInfeasibleCrop: true },
    },
    specDigest: 'v4-hybrid-fixture',
  }
  try {
    const created = await engine.create(spec, { kind: 'agent', id: 'sess', sessionId: 'sess', profileId: base.profileId }, worker, 'v4-hybrid-run')
    await jobs.drain()
    const run = domain.require('run', created.id)
    assert.equal(run.outcome, 'target-met')
    assert.equal(visualSearchCalls, 1)
    assert.equal(searchScreeningState(run)?.visualSearchDone, true)
    assert.equal(challengeCalls, 1, 'Slam-dunk vis-slam (>=0.75) skips challenge while borderline kw-border (<0.75) runs 1 challenge')
    const borderAssess = repository.list('assessment').find(a => a.runId === run.id && a.id.startsWith('search-quality-'))
    assert.ok(borderAssess && Math.abs((borderAssess.preferenceScores.color ?? 0) - 0.65) < 1e-9, 'Borderline score uses symmetric mean 0.65 rather than min 0.62')
    const selectedProviderIds = repository.list('selection').filter(s => s.runId === run.id && s.qualification === 'auto-qualified').map(s => repository.get('asset', repository.get('imageVersion', s.imageVersionId)!.assetId)!.source).map(src => src.kind === 'provider' ? src.providerAssetId : '')
    assert.equal(selectedProviderIds.includes('vis-slam-burst'), false, 'Same-photographer burst frame from by_image is skipped in favor of diverse photographer')
  } finally {
    await engine.dispose()
    await rm(root, { recursive: true, force: true })
  }
})
