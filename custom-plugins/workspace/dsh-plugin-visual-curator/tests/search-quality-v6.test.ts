/** New searches enforce reference-subject evidence, bound expansion and rank finalized selections. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, stat, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { z } from 'zod'
import { DomainRepository, MemoryDomainAdapter, contentDigest } from '../src/domain/repository.ts'
import { CuratorDomain } from '../src/domain/curator.ts'
import { resolveConfig } from '../src/host/config.ts'
import { projectRun, rankedRunSelections } from '../src/host/projection.ts'
import { RunEngine, dataOf, readRunContinuation, runAggregateId, toJson, type ExecutionSpec, type Worker } from '../src/host/runtime.ts'
import { composeSearchContactSheet } from '../src/host/search-contact-sheet.ts'
import { deliverSearchResults } from '../src/host/search-results.ts'
import { readSearchPotential } from '../src/host/search-potential.ts'
import { searchScreeningState } from '../src/host/search-screening-state.ts'
import { createSearchWorker } from '../src/host/search-workflow.ts'
import { AssetFiles, CompatibleVisionProvider, type HttpClient } from '../src/media/index.ts'
import { readReferenceSubjectStatus, type SearchReviewEvidence } from '../src/media/search-review-evidence.ts'
import type { ImageSourceProvider, SourceQuery } from '../src/media/source.ts'
import { assessmentSchema, assetSchema, draftSchema, imageVersionSchema, modelProfileSchema, referenceSchema, requestSchema, styleSchema } from '../src/shared/model.ts'
import { FixtureJobs } from './helpers/service-fixture.ts'
import { CuratorError } from '../src/shared/errors.ts'
import type { ContactSheetCalibrationResult, ContactSheetStyleGateResult } from '../src/media/contact-sheet-calibration.ts'

type StyleGateFixture = Omit<ContactSheetStyleGateResult['items'][number], 'slot' | 'imageVersionId'>

interface Photo {
  id: string
  score: number
  subject?: 'matched' | 'mismatched' | 'unknown'
  challenge?: 'mismatched'
  photographer?: string
  direct?: boolean
}

interface Scenario {
  target: number
  pages: Photo[][]
  revisedPages?: Photo[][]
  visual?: Photo[]
  visualLimit?: number
  related?: Record<string, Photo[]>
  preserveReferenceSubject?: boolean
  boundaryScore?: number
  maxSearchPages?: number
  candidateMultiplier?: number
  qualityVersion?: 8
  contactSheetCap?: number
  maxVisionCalls?: number
  maxBoundaryReviews?: number
  calibrationFailureAt?: number
  previewHost?: string
  previewPathPrefix?: string
  outputKind?: 'original'
  deliver?: boolean
  referenceRole?: 'negative'
  missingCandidatePixels?: boolean
  corruptCommittedCalibration?: 'missing-blob' | 'tampered-digest' | 'corrupt-output'
  projectionPotential?: boolean
  feedback?: 'accept' | 'reject'
  reviewSampleRate?: number
  styleGate?: (id: string) => StyleGateFixture
  refineSearch?: NonNullable<Parameters<Worker>[0]['refineSearch']>
  calibrate?: (id: string) => Pick<ContactSheetCalibrationResult['items'][number], 'tier' | 'styleCoherence' | 'wallpaperCraft'>
  calibrationFailure?: 'model' | 'cancelled' | 'storage-commit-failed' | 'owner-denied' | 'reference-unavailable'
  interruptCalibrationCheckpoint?: boolean
  scopedUnreadableCriteria?: boolean
  reviewConcern?: 'local' | 'low-coverage' | 'required' | 'focus' | 'quality-blocker'
}

async function findPhotos(scenario: Scenario) {
  const root = await mkdtemp(join(tmpdir(), 'visual-search-v6-'))
  const base = { schemaVersion: 1, profileId: 'quality-v6-test', createdAt: '2026-12-01T00:00:00.000Z' }
  const repository = new DomainRepository(base.profileId, new MemoryDomainAdapter()), domain = new CuratorDomain(base.profileId, repository)
  const jobs = new FixtureJobs(), engine = new RunEngine(repository, jobs)
  try {
    const files = new AssetFiles(root, { maxFileBytes: 1_000_000, maxPixels: 1_000_000, maxDimension: 1000, previewMaxDimension: 256, maxStorageBytes: 10_000_000 })
    const png = await sharp({ create: { width: 120, height: 180, channels: 3, background: '#557755' } }).png().toBuffer()
    const stored = await files.importBytes(png, 'image/png', new AbortController().signal)
    const referenceAsset = assetSchema.parse({ ...base, id: 'ref-asset', kind: 'asset', familyId: 'reference-family', source: { kind: 'local-import', description: 'ref.png' }, access: { kind: 'profile-library' }, exportPermission: 'references-only', groupingStatus: 'unreviewed' })
    const referenceImage = imageVersionSchema.parse({ ...base, id: 'ref-image', kind: 'imageVersion', assetId: referenceAsset.id, versionKind: 'normalized', blob: stored.normalized.blob, geometry: { width: stored.normalized.width, height: stored.normalized.height, colorSpace: stored.normalized.colorSpace, processorVersion: stored.normalized.processorVersion } })
    const reference = referenceSchema.parse({ ...base, id: 'reference', kind: 'reference', styleId: 'style', imageVersionId: referenceImage.id, role: scenario.referenceRole ?? 'positive', intent: { kind: 'overall' }, context: {}, feedbackThreadIds: [] })
    const rule = { ruleId: 'lighting', statement: 'Muted side lighting.', dimension: 'lighting', condition: {}, strength: 'preferred', stage: 'final', check: { kind: 'visual', criterion: 'Muted side lighting.' }, exceptions: [], supportRefs: [reference.id], counterRefs: [], confirmation: { status: 'suggested' } }
    const rules = scenario.reviewConcern ? [rule, {
      ...rule, ruleId: 'detail', statement: 'Keep the focal subject detail legible.',
      dimension: scenario.reviewConcern === 'focus' ? 'subject' : 'lighting',
      strength: scenario.reviewConcern === 'required' ? 'required' : 'preferred',
    }, { ...rule, ruleId: 'contrast', statement: 'Keep soft contrast.' }] : [rule]
    const standard = modelProfileSchema.parse({
      ...base, id: 'profile', kind: 'modelProfile', styleId: 'style', draftId: 'draft', draftRevision: 1, access: { kind: 'profile-library' }, analysisRunId: 'analysis', referenceDigest: `sha256-v1:${'a'.repeat(64)}`, contentDigest: `sha256-v1:${'b'.repeat(64)}`,
      revision: 1, model: 'fixture', matchingPrompt: 'Muted side lighting.', rules, references: [{ reference, imageDigest: referenceImage.blob.digest, familyId: referenceAsset.familyId, feedbackIds: [] }],
      groups: [], options: rules.map(rule => ({ rule, enabled: true, groupId: null, selectionSource: 'model', sourceStatement: rule.statement, reason: 'consistent' })),
      recipe: { ...base, id: 'recipe', kind: 'recipe', visionRevision: 'fixture', model: 'fixture', vendorVersion: 'fixture-v1', promptVersion: 'visual-curator-rules-v3', outputSchemaVersion: '1', preprocessingVersion: 'v1', referenceStrategy: { maxImages: 4, maxBytes: 1_000_000 }, preferenceScale: { min: 0, max: 1, weights: { lighting: 1 } }, styleMatching: { version: 3, minSatisfiedRatio: 0.6 }, unknownPolicy: 'needs-review', tieBreak: 'stable-id' },
    })
    const style = styleSchema.parse({ ...base, id: 'style', kind: 'style', name: 'Muted underwater', archived: false, draftId: 'draft', revision: 1, committedReleaseIds: [], defaultReleaseId: null, nextReleaseNumber: 1 })
    const draft = draftSchema.parse({ ...base, id: 'draft', kind: 'draft', styleId: style.id, revision: 1, status: 'editing', rules: standard.rules, referenceIds: [reference.id], feedbackIds: [], conflicts: [] })
    await repository.commit({ aggregateId: 'seed', expectedRevision: 0, operationId: 'seed', request: {}, records: [referenceAsset, referenceImage, reference, standard, style, draft], state: {} })

    const visual = scenario.visual ?? [], related = scenario.related ?? {}
    const photos = new Map([...scenario.pages.flat(), ...(scenario.revisedPages?.flat() ?? []), ...visual, ...Object.values(related).flat()].map(photo => [photo.id, photo]))
    const item = (photo: Photo) => ({ providerAssetId: photo.id, width: 120, height: 180, previewUrl: `https://${scenario.previewHost ?? 'images.unsplash.com'}/${scenario.previewPathPrefix ?? ''}${photo.id}/regular`, ...(scenario.outputKind === 'original' ? { originalUrl: `https://images.unsplash.com/${photo.id}/original` } : {}), thumbnailUrl: `https://images.unsplash.com/${photo.id}/small`, ...(photo.photographer ? { photographer: `https://unsplash.com/@${photo.photographer}` } : {}) })
    let visualCalls = 0
    const relatedCalls: string[] = [], searchCalls: { query: SourceQuery; published: number }[] = []
    const source: ImageSourceProvider = {
      config: {},
      async search(query, cursor) {
        searchCalls.push({ query, published: repository.list('selection').length })
        const index = Number(cursor ?? '0')
        const pages = query.query === 'revised underwater viewpoint' ? scenario.revisedPages ?? [] : scenario.pages
        return { items: (pages[index] ?? []).map(item), nextCursor: index + 1 < pages.length ? String(index + 1) : null }
      },
      async lookup(id) {
        const photo = photos.get(id)
        if (!photo) throw new Error(`Missing fixture photo: ${id}`)
        return item(photo)
      },
      async searchByImage() { visualCalls++; return { items: visual.map(item), nextCursor: null } },
      async related(id) { relatedCalls.push(id); return { items: (related[id] ?? []).map(item), nextCursor: null } },
    }
    const sourcePixels = new Map<string, Buffer>(), originalPixels = new Map<string, Buffer>(), photoByDigest = new Map<string, Photo>()
    if (scenario.contactSheetCap !== undefined || scenario.qualityVersion === 8) {
      for (const [index, photo] of [...photos.values()].entries()) {
        const bytes = await sharp({ create: { width: 120, height: 180, channels: 3, background: { r: 37 + index, g: 120, b: 70 } } }).png().toBuffer()
        sourcePixels.set(photo.id, bytes)
        photoByDigest.set(createHash('sha256').update(bytes).digest('hex'), photo)
        if (scenario.outputKind === 'original') {
          const original = await sharp({ create: { width: 150, height: 225, channels: 3, background: { r: 35, g: 90, b: 37 + index } } }).png().toBuffer()
          originalPixels.set(photo.id, original)
          photoByDigest.set(createHash('sha256').update(original).digest('hex'), photo)
        }
      }
    }
    const digestEvidence: { actual: string; original: string; preview: string }[] = []
    const read = files.read.bind(files)
    if (scenario.missingCandidatePixels) files.read = (blob, signal) => {
      const photo = photoByDigest.get(blob.digest)
      if (photo && repository.list('assessment').some(row => row.stage === 'final' && row.verdict === 'pass' && providerId(row.imageVersionId) === photo.id)) {
        return Promise.resolve(Buffer.alloc(0))
      }
      return read(blob, signal)
    }
    const calibrationCalls: string[][] = [], challenges: string[] = [], events: string[] = [], plusExemptions: string[][] = []
    const providerId = (imageVersionId: string) => {
      const source = domain.require('asset', domain.require('imageVersion', imageVersionId).assetId).source
      assert.equal(source.kind, 'provider')
      return source.providerAssetId
    }
    const modelInput = z.object({ input: z.object({ operation: z.string(), stage: z.string().optional(), rules: z.array(z.object({ ruleId: z.string() })).optional(), searchReview: z.object({ phase: z.string(), evidenceVersion: z.number() }).optional(),
      contactSheetSlots: z.array(z.object({ slot: z.string(), imageVersionId: z.string() })).optional(),
      contactSheetUnsplashPlusSlots: z.array(z.string()).optional(),
      images: z.array(z.object({ imageVersionId: z.string(), role: z.string(), digest: z.string(), remoteUrl: z.url().optional() })) }) })
    const http: HttpClient = {
      async request(url, request) {
        const location = new URL(url)
        if (['images.unsplash.com', 'plus.unsplash.com'].includes(location.hostname)) {
          const id = location.pathname.split('/').at(-2)!
          return { status: 200, headers: { 'content-type': 'image/png' }, bytes: (location.pathname.endsWith('/original') ? originalPixels : sourcePixels).get(id) ?? png }
        }
        const body = JSON.parse(Buffer.from(request.body ?? []).toString('utf8'))
        const { input } = modelInput.parse(JSON.parse(body.messages.find((message: { role: string }) => message.role === 'user').content[0].text))
        if (scenario.deliver && input.operation === 'calibrate-search') {
          const slots = input.contactSheetSlots!
          const reference = { bytes: await files.thumbnail(referenceImage.blob), mime: 'image/webp' }
          const sheetFor = async (pixels: Map<string, Buffer>) => composeSearchContactSheet(reference, slots.map(slot => ({ imageVersionId: slot.imageVersionId, bytes: pixels.get(providerId(slot.imageVersionId))!, mime: 'image/png' })), { minCandidates: 1, maxDimension: 1000, maxBytes: 1_000_000 })
          const [original, preview] = await Promise.all([sheetFor(originalPixels), sheetFor(sourcePixels)])
          digestEvidence.push({ actual: input.images[0]!.digest, original: original.sheetDigest, preview: preview.sheetDigest })
        }
        const result = input.operation === 'screen'
          ? { items: input.images.filter(image => image.role === 'screening-candidate').map(image => ({ imageVersionId: image.imageVersionId, decision: 'deep-review', reason: 'Defer to the full comparison.', requiredViolations: [], referenceSubjectMismatch: null })) }
           : input.operation === 'calibrate-search' ? calibrate(input) : review(input)
        return { status: 200, headers: { 'content-type': 'application/json' }, bytes: Buffer.from(JSON.stringify({ choices: [{ message: { content: JSON.stringify(result) }, finish_reason: 'stop' }] })) }
      },
    }
    function calibrate(input: z.infer<typeof modelInput>['input']) {
      const slots = input.contactSheetSlots!
      calibrationCalls.push(slots.map(slot => providerId(slot.imageVersionId)))
      events.push(`gate:${calibrationCalls.at(-1)!.join(',')}`)
      plusExemptions.push(input.contactSheetUnsplashPlusSlots ?? [])
      if (scenario.calibrationFailureAt === undefined || calibrationCalls.length === scenario.calibrationFailureAt) {
        if (scenario.calibrationFailure === 'model') throw new Error('Fixture model refused calibration')
        if (scenario.calibrationFailure) throw new CuratorError(scenario.calibrationFailure, 'calibration-fixture', 'Fixture stopped calibration.')
      }
      if (scenario.qualityVersion === 8) return { summary: 'Compared fixture style membership.', items: slots.map(slot => ({ ...slot,
        ...(scenario.styleGate?.(providerId(slot.imageVersionId)) ?? styleGate('fit', 0.8)),
      })) }
      return { summary: 'Compared fixture finalists.', items: slots.map(slot => ({ ...slot, reason: 'Fixture comparative score.',
        ...(scenario.calibrate?.(providerId(slot.imageVersionId)) ?? { tier: 'A', styleCoherence: 0.8, wallpaperCraft: 0.8 }),
      })) }
    }
    function review(input: z.infer<typeof modelInput>['input']) {
      const [candidate, ...references] = input.images
      assert.ok(candidate)
      const photo = candidate.remoteUrl ? photos.get(new URL(candidate.remoteUrl).pathname.split('/').at(-2)!) : photoByDigest.get(candidate.digest)
      assert.ok(photo)
      if (input.searchReview?.phase === 'challenge') challenges.push(photo.id)
      events.push(`${input.searchReview?.phase ?? 'review'}:${photo.id}`)
      const status = input.searchReview?.phase === 'challenge' ? photo.challenge ?? photo.subject ?? 'matched' : photo.subject ?? 'matched'
      const ruleResults = standard.rules.filter(rule => input.rules ? input.rules.some(inputRule => inputRule.ruleId === rule.ruleId) : input.stage !== 'source').map(({ ruleId, statement }) => ({
        ruleId, status: ruleId === 'detail' || ruleId === 'contrast' && scenario.reviewConcern === 'low-coverage' ? 'unknown' : 'satisfied',
        source: 'inferred', reason: statement, evidenceImageVersionIds: [candidate.imageVersionId],
      }))
      const imageConcerns: SearchReviewEvidence['imageConcerns'][number][] = scenario.reviewConcern ? [{ kind: 'unreadable-criterion', ruleId: 'detail', observation: 'The focal detail cannot be read.' }] : []
      if (scenario.reviewConcern === 'quality-blocker') imageConcerns.push({ kind: 'quality-blocker', observation: 'Severe blur obscures the whole image.' })
      return {
        ruleResults,
        subjectFocus: scenario.reviewConcern === 'focus' ? [{ ruleId: 'detail', requirement: 'dominant', observed: 'unknown', reason: 'The focal subject is obscured.', evidenceImageVersionIds: [candidate.imageVersionId] }] : [],
        taskRelevance: 'relevant', cropPotential: photo.direct ? 'direct' : 'crop-candidate',
        preferenceScores: [{ dimension: 'lighting', score: photo.score }],
        ...(input.searchReview ? { searchEvidence: {
          referenceComparisons: references.map(ref => ({ imageVersionId: ref.imageVersionId, observation: 'Similar light direction.' })),
          ruleAudits: ruleResults.map(({ ruleId, status, reason }) => ({ ruleId, criteria: [{ criterion: ruleId, status, observation: reason }], consistency: status === 'unknown' ? 'unknown' : 'consistent', reason })),
          imageConcerns,
          ...(input.searchReview?.evidenceVersion === 4 ? { referenceSubjectMatch: { referenceCoreSubject: 'otter', candidateCoreSubject: status === 'mismatched' ? 'freediver' : status === 'unknown' ? 'obscured animal' : 'otter', status, reason: 'Compared core focal subjects in the two images.' } } : {}),
        } } : {}),
      }
    }
    const vision = new CompatibleVisionProvider({ endpoint: 'https://vision.example.test/chat', model: 'fixture', supportsMultiImage: true, maxImages: 10, maxImageBytes: 1_000_000, maxRequestBytes: 4_000_000, maxOutputTokens: 4000, temperature: 0 }, http)
    const config = resolveConfig({ source: { provider: 'unsplash' }, limits: { maxConcurrentRequests: 2, maxRetryAttempts: 0, maxVisionCalls: scenario.maxVisionCalls ?? 50, maxSearchPages: scenario.maxSearchPages ?? 10, pageSize: 20, ...(scenario.reviewSampleRate === undefined ? {} : { reviewSampleRate: scenario.reviewSampleRate }) } })
    const searchWorker = createSearchWorker({ domain, files, source: async () => source, vision: async () => vision, media: () => http, crop: async () => {} })
    const worker: Worker = ctx => searchWorker({ ...ctx, ...(scenario.refineSearch ? {
      visualOperation: async (_request, execute) => { await execute(ctx.signal) }, refineSearch: scenario.refineSearch,
    } : {}) })
    const quality = scenario.qualityVersion === 8
      ? { version: 8, contactSheetProtocol: 'style-gate-v2', scopedUnreadableCriteria: scenario.scopedUnreadableCriteria ?? true, contactSheetMaxCandidates: scenario.contactSheetCap ?? 24 }
      : scenario.contactSheetCap === undefined ? { version: 6 } : { version: 7, scopedUnreadableCriteria: scenario.scopedUnreadableCriteria ?? true, contactSheetMaxCandidates: scenario.contactSheetCap }
    const spec: ExecutionSpec = { kind: 'search', config, input: { taskBrief: 'Find muted underwater photography.', queries: ['otter underwater'], targetCount: scenario.target }, fixed: {
      output: { kind: scenario.outputKind ?? 'preview' }, ...(scenario.deliver ? { searchLaunchId: 'launch-v8' } : {}), release: toJson(standard), searchScreening: { version: 1, candidatePoolSize: 50, batchSize: 6, maxScreeningImageEdge: 384 },
      ...(scenario.contactSheetCap === undefined && scenario.qualityVersion !== 8 ? {} : { previewPixelIdentity: 1 }),
      searchSourceFilters: { orderBy: 'relevant' }, searchQuality: { ...quality, candidateMultiplier: scenario.candidateMultiplier ?? 1, minSimilarity: 0.55, boundaryScore: scenario.boundaryScore ?? 0.75, maxBoundaryReviews: scenario.maxBoundaryReviews ?? 10, preserveReferenceSubject: scenario.preserveReferenceSubject ?? true, visualSeedLimit: scenario.visualLimit ?? 0, relatedSeedMinSimilarity: 0.7, relatedPerSeedLimit: 8 },
    }, specDigest: 'v6-fixture' }
    const actor = { kind: 'agent' as const, id: 'session', sessionId: 'session', profileId: base.profileId }
    const commit = repository.commit.bind(repository)
    const corruption = scenario.corruptCommittedCalibration
    const savedCalibration = z.object({ bundle: z.object({ operation: z.literal('calibrate-search'), contactSheetProtocol: z.literal('style-gate-v2'), images: z.array(z.object({ storedImage: z.object({ storageRef: z.string() }) })).length(1) }), output: z.json() })
    let interrupt = scenario.interruptCalibrationCheckpoint || corruption !== undefined
    repository.commit = async change => {
      if (interrupt && change.records.some(record => record.kind === 'run' && searchScreeningState(record)?.contactSheetCalibration)) {
        interrupt = false
        throw new CuratorError('storage-commit-failed', 'storage-commit', 'The calibration checkpoint was not acknowledged.')
      }
      if (corruption === 'corrupt-output') {
        const records = change.records.map(record => record.kind === 'request' && record.state === 'committed' && savedCalibration.safeParse(record.data).success
          ? { ...record, data: toJson({ ...z.record(z.string(), z.json()).parse(record.data), output: { summary: 'Incomplete saved output.', items: [] } }) }
          : record)
        return commit({ ...change, records })
      }
      return commit(change)
    }
    const receipt = await engine.create(spec, actor, worker, 'search-v6')
    await jobs.drain()
    let run = domain.require('run', receipt.id)
    if (scenario.interruptCalibrationCheckpoint || corruption) {
      assert.equal(run.status, 'failed')
      assert.equal(dataOf(run).error?.code, 'storage-commit-failed')
      assert.equal(searchScreeningState(run)?.contactSheetCalibration, undefined)
      assert.equal(calibrationCalls.length, 1)
      const aggregateId = runAggregateId(repository, run.id)
      if (corruption === 'missing-blob' || corruption === 'tampered-digest') {
        const request = repository.listIn(aggregateId, 'request').find(row => row.state === 'committed' && savedCalibration.safeParse(row.data).success)
        assert.ok(request)
        const path = join(root, savedCalibration.parse(request.data).bundle.images[0]!.storedImage.storageRef)
        if (corruption === 'missing-blob') await unlink(path)
        else {
          const bytes = await readFile(path)
          bytes[0] = bytes[0]! ^ 1
          await writeFile(path, bytes)
        }
      }
      const revision = repository.manifest(aggregateId)!.revision
      await repository.commit({ aggregateId, expectedRevision: revision, operationId: 'recover-calibration-checkpoint', request: {}, records: [{ ...run, revision: revision + 1, status: 'interrupted' }], state: { runId: run.id } })
      await engine.control(run.id, 'resume', actor, worker)
      await jobs.drain()
      run = domain.require('run', receipt.id)
    }
    if (!corruption && (!scenario.calibrationFailure || scenario.calibrationFailure === 'model')) assert.notEqual(run.status, 'failed', JSON.stringify(dataOf(run).error))
    if (scenario.projectionPotential) {
      const aggregateId = runAggregateId(repository, run.id), revision = repository.manifest(aggregateId)!.revision
      const rows = repository.listIn(aggregateId, 'assessment').filter(row => row.runId === run.id && row.stage === 'final')
      assert.equal(rows.length, 1)
      const records = rows.map(row => assessmentSchema.parse({ ...row, id: `${row.id}:potential`, data: toJson({ ...z.record(z.string(), z.json()).parse(row.data), searchPotential: { version: 'crop-potential-v1', cropRect: { x: 0, y: 0, width: 1, height: 1 }, protectedRegion: { x: 0.2, y: 0.2, width: 0.6, height: 0.6 }, repairableRuleIds: ['lighting'], reason: 'Saved crop proposal.', sourceVerdict: 'pass', unresolvedRuleIds: [], expectedWidth: 120, expectedHeight: 180, dimensionsVerified: true } }) }))
      await repository.commit({ aggregateId, expectedRevision: revision, operationId: 'projection-potential', request: {}, records, state: repository.manifest(aggregateId)!.state })
      const latest = repository.listIn(aggregateId, 'assessment').findLast(row => row.runId === run.id && row.stage === 'final')
      assert.equal(latest?.id, records[0]!.id)
      assert.ok(readSearchPotential(latest))
    }
    if (scenario.feedback) {
      const row = projectRun(domain, run, actor, undefined, true, { resultFilter: 'rejected' }).results[0]!
      const image = domain.require('imageVersion', row.imageVersionId)
      await domain.confirmFeedback({ operationId: 'projection-feedback', subject: { kind: 'image', imageVersionId: image.id }, context: row.feedbackContext!, judgment: { kind: 'style-verdict', value: scenario.feedback }, expectedHead: null, viewEvidence: [{ imageVersionId: image.id, versionKind: image.versionKind }], scope: 'task-only' }, { kind: 'human', id: 'human', sessionId: actor.sessionId, profileId: base.profileId })
    }
    const selections = repository.list('selection').sort((a, b) => a.rank - b.rank)
    const assessments = repository.list('assessment').map(row => ({ ...row, providerId: providerId(row.imageVersionId), subject: readReferenceSubjectStatus(row.data) }))
    const ranked = rankedRunSelections(run, selections, id => repository.get('assessment', id)).map(row => providerId(row.id))
    const projection = scenario.qualityVersion === 8 ? projectRun(domain, run, actor) : undefined
    const rejectedProjection = scenario.qualityVersion === 8 ? projectRun(domain, run, actor, undefined, true, { resultFilter: 'rejected' }) : undefined
    const reviewProjection = scenario.qualityVersion === 8 ? projectRun(domain, run, actor, undefined, true, { resultFilter: 'review' }) : undefined
    let delivery
    if (scenario.deliver) {
      const path = join(root, 'workspace'), launchId = 'launch-v8'
      await mkdir(path)
      const canonical = await realpath(path), identity = await stat(canonical)
      await deliverSearchResults({ domain, files, launchId, sessionId: actor.sessionId, workspace: { id: 'workspace-v8', path: canonical, device: String(identity.dev), inode: String(identity.ino) }, runId: run.id, original: true })
      const directories = await readdir(path)
      const directory = join(path, '.visual-curator', launchId)
      const delivered = directories.includes('.visual-curator') ? await Promise.all((await readdir(directory)).map(name => readFile(join(directory, name)))) : []
      delivery = { directories, delivered, originalBytes: originalPixels.get('a'), previewBytes: sourcePixels.get('a'), receipt: repository.manifest(`search-delivery:${launchId}:${run.id}`)?.state }
    }
    return { events, plusExemptions, digestEvidence, delivery, run, projection, rejectedProjection, reviewProjection, visualCalls, searchCalls, relatedCalls, assessments, ranked, calibrationCalls, challenges, checkpoint: searchScreeningState(run), selected: selections.map(row => ({ id: providerId(row.imageVersionId), rank: row.rank })) }
  } finally {
    await engine.dispose()
    await rm(root, { recursive: true, force: true })
  }
}

test('v6 defers a short window and rejects mismatched evidence even when models report relevant', async () => {
  const result = await findPhotos({ target: 3, boundaryScore: 0.85, pages: [
    [{ id: 'early-low', score: 0.78, photographer: 'bob' }, { id: 'freediver', score: 0.99, subject: 'mismatched' }, { id: 'uncertain', score: 0.99, subject: 'unknown' }],
    [{ id: 'late-first', score: 0.98, photographer: 'alice' }, { id: 'late-second', score: 0.96, photographer: 'alice' }, { id: 'late-third', score: 0.91, photographer: 'bob' }],
  ] })
  assert.equal(result.run.outcome, 'target-met')
  assert.equal(result.visualCalls, 0)
  assert.deepEqual(result.searchCalls.map(call => [call.query.orderBy, call.published]), [['relevant', 0], ['relevant', 0]])
  assert.deepEqual(result.selected, [{ id: 'late-first', rank: 0 }, { id: 'late-second', rank: 1 }, { id: 'late-third', rank: 2 }])
  assert.deepEqual(result.ranked, ['late-first', 'late-second', 'late-third'])
  assert.ok(result.assessments.some(row => row.providerId === 'freediver' && row.subject === 'mismatched' && row.verdict === 'reject'))
  assert.ok(result.assessments.some(row => row.providerId === 'uncertain' && row.subject === 'unknown' && row.verdict === 'needs-review'))
})

test('v6 limits visual admissions and only expands qualified keyword or visual seeds by one hop', async () => {
  const children = Array.from({ length: 10 }, (_, index) => ({ id: `child-${index}`, score: 0.92 }))
  const result = await findPhotos({ target: 12, visualLimit: 1, pages: [[{ id: 'overturned', score: 0.72, challenge: 'mismatched' }, { id: 'weak', score: 0.68 }]],
    visual: [{ id: 'visual-seed', score: 0.93 }, { id: 'overflow-visual', score: 0.99 }], related: { 'visual-seed': children, 'child-0': [{ id: 'second-hop', score: 0.99 }] },
  })
  assert.equal(result.visualCalls, 1)
  assert.deepEqual(result.relatedCalls, ['visual-seed'])
  assert.equal(result.checkpoint?.candidateOrigins?.['visual-seed'], 'visual')
  assert.equal(result.checkpoint?.candidateOrigins?.['overflow-visual'], undefined)
  assert.equal(Object.values(result.checkpoint?.candidateOrigins ?? {}).filter(origin => origin === 'related').length, 8)
  assert.ok(result.assessments.some(row => row.providerId === 'overturned' && row.subject === 'mismatched' && row.verdict === 'reject'))
  assert.equal(result.selected.length, 10)
  assert.deepEqual(result.selected.map(row => row.id), result.ranked)
})

test('v6 leaves automatic subject matching off when requested and finalizes a partial result at the page limit', async () => {
  const result = await findPhotos({ target: 3, preserveReferenceSubject: false, maxSearchPages: 1,
    pages: [[{ id: 'freediver', score: 0.95, subject: 'mismatched' }], [{ id: 'unreachable', score: 0.99 }]],
  })
  assert.equal(result.run.outcome, 'budget-exhausted')
  assert.deepEqual(result.selected, [{ id: 'freediver', rank: 0 }])
  assert.equal(result.assessments[0]?.subject, undefined)
})

test('v7 scopes unreadable preferences while preserving required, focus, coverage and image-wide checks', async context => {
  const cases = [
    { label: 'scoped preference', reviewConcern: 'local', scopedUnreadableCriteria: true, verdict: 'pass' },
    { label: 'image-wide preference', reviewConcern: 'local', scopedUnreadableCriteria: false, verdict: 'needs-review' },
    { label: 'insufficient coverage', reviewConcern: 'low-coverage', scopedUnreadableCriteria: true, verdict: 'needs-review' },
    { label: 'required evidence', reviewConcern: 'required', scopedUnreadableCriteria: true, verdict: 'needs-review' },
    { label: 'focal evidence', reviewConcern: 'focus', scopedUnreadableCriteria: true, verdict: 'needs-review' },
    { label: 'image-wide quality issue', reviewConcern: 'quality-blocker', scopedUnreadableCriteria: true, verdict: 'needs-review' },
  ] as const
  for (const { label, verdict, ...evidence } of cases) {
    await context.test(label, async () => {
      const photo = { id: 'evidence-photo', score: 0.95 }
      const result = await findPhotos({ target: 1, pages: [[photo]], contactSheetCap: 0, ...evidence })
      const assessment = result.assessments.find(row => row.providerId === photo.id)
      assert.equal(assessment?.verdict, verdict)
      assert.equal(result.selected.length, verdict === 'pass' ? 1 : 0)
    })
  }
})

const calibration = (tier: ContactSheetCalibrationResult['items'][number]['tier'], score: number) => ({ tier, styleCoherence: score, wallpaperCraft: score })
const finalists: Photo[] = [{ id: 'a', score: 0.98 }, { id: 'b', score: 0.95 }, { id: 'c', score: 0.92 }]

test('v7 calibrates within its cap and fills remaining slots by base score without repeating calibration', async () => {
  const result = await findPhotos({ target: 3, pages: [finalists], contactSheetCap: 2,
    calibrate: id => id === 'a' ? calibration('C', 0.35) : calibration('A', 0.92) })
  assert.equal(result.run.outcome, 'target-met')
  assert.deepEqual(result.calibrationCalls, [['a', 'b']])
  assert.deepEqual(result.selected, [{ id: 'b', rank: 0 }, { id: 'c', rank: 1 }, { id: 'a', rank: 2 }])
  assert.deepEqual(result.ranked, ['b', 'c', 'a'])
})

test('v7 retains photographer diversity when choosing members and ranks the chosen members by score', async () => {
  const result = await findPhotos({ target: 2, contactSheetCap: 3, candidateMultiplier: 2, pages: [[
    { id: 'a', score: 0.97, photographer: 'alice' }, { id: 'b', score: 0.94, photographer: 'alice' }, { id: 'c', score: 0.9, photographer: 'bob' },
  ]], calibrate: id => id === 'a' ? calibration('A', 0.92) : id === 'b' ? calibration('A', 0.99) : calibration('B', 0.7) })
  assert.deepEqual(result.calibrationCalls, [['a', 'b', 'c']])
  assert.deepEqual(result.selected.map(row => row.id), ['b', 'c'])
  assert.deepEqual(result.ranked, ['b', 'c'])
})

test('v7 checkpoints D exclusions and qualifies a replacement before a probe commits', async () => {
  const result = await findPhotos({ target: 2, contactSheetCap: 2, candidateMultiplier: 2, boundaryScore: 0.92,
    pages: [[...finalists.slice(0, 2), { id: 'c', score: 0.84 }]], calibrate: id => id === 'a' ? calibration('D', 0.1) : calibration('A', 0.8) })
  assert.equal(result.run.outcome, 'target-met')
  assert.deepEqual(result.calibrationCalls, [['a', 'b'], ['b', 'c']])
  assert.deepEqual(result.challenges, ['c'])
  assert.equal(result.checkpoint?.contactSheetExcludedIds?.length, 1)
  assert.deepEqual(result.selected.map(row => row.id), ['b', 'c'])
  assert.deepEqual(result.ranked, ['b', 'c'])
})

test('v7 replays a committed contact sheet after a selection checkpoint interruption', async () => {
  const result = await findPhotos({ target: 2, contactSheetCap: 2, pages: [finalists.slice(0, 2)],
    maxVisionCalls: 4, interruptCalibrationCheckpoint: true })
  assert.equal(result.run.outcome, 'target-met')
  assert.deepEqual(result.calibrationCalls, [['a', 'b']])
  assert.equal(dataOf(result.run).budget.vision, 4)
  assert.equal(result.checkpoint?.issues.some(issue => issue.code === 'contact-sheet-fallback'), false)
})

test('v7 blocks continuation while a contact sheet request has an unresolved outcome', async () => {
  const { run } = await findPhotos({ target: 2, contactSheetCap: 2, pages: [finalists.slice(0, 2)] })
  const repository = new DomainRepository(run.profileId, new MemoryDomainAdapter())
  const bundle = { operation: 'calibrate-search' }
  const requests = [
    { state: 'reserved', data: { bundle } },
    { state: 'outcome-unknown', data: { bundle, error: { code: 'remote-timeout', outcome: 'unknown' } } },
  ].map(({ state, data }) => requestSchema.parse({
    schemaVersion: 1, profileId: run.profileId, id: `calibration-${state}`, createdAt: run.createdAt,
    kind: 'request', runId: run.id, state, requestDigest: contentDigest(data), data,
  }))
  await repository.commit({ aggregateId: runAggregateId(repository, run.id), expectedRevision: 0, operationId: 'saved-calibration', request: {}, records: requests, state: {} })
  const data = dataOf(run)
  for (const request of requests) {
    const interrupted = { ...run, status: 'interrupted' as const, data: toJson({ ...data, requestIds: [request.id] }) }
    assert.deepEqual(readRunContinuation(interrupted, repository, data.budget.deadlineAt - 1), { allowed: false, reason: 'outcome-unknown' }, request.state)
  }
})

test('v7 does not re-send a contact sheet after D exclusions shrink the surviving pool', async () => {
  const result = await findPhotos({ target: 2, contactSheetCap: 3, candidateMultiplier: 2, pages: [finalists],
    calibrate: id => id === 'a' ? calibration('D', 0.1) : calibration('A', 0.8) })
  assert.deepEqual(result.calibrationCalls, [['a', 'b', 'c']])
  assert.deepEqual(result.selected.map(row => row.id), ['b', 'c'])
})

for (const change of [{ maxVisionCalls: 3 }, { calibrationFailure: 'model' as const }]) {
  test(`v7 records one fallback for ${'maxVisionCalls' in change ? 'exhausted vision budget' : 'model failure'}`, async () => {
    const result = await findPhotos({ target: 2, pages: [finalists.slice(0, 2)], contactSheetCap: 2, ...change })
    assert.equal(result.run.outcome, 'target-met')
    assert.deepEqual(result.selected.map(row => row.id), ['a', 'b'])
    assert.equal(result.calibrationCalls.length, 'maxVisionCalls' in change ? 0 : 1)
    assert.equal(result.checkpoint?.issues.filter(issue => issue.code === 'contact-sheet-fallback').length, 1)
  })
}

for (const code of ['cancelled', 'storage-commit-failed', 'owner-denied', 'reference-unavailable'] as const) {
  test(`v7 preserves ${code} from calibration`, async () => {
    const result = await findPhotos({ target: 2, pages: [finalists.slice(0, 2)], contactSheetCap: 2, calibrationFailure: code })
    assert.equal(result.run.status, 'failed')
    assert.equal(dataOf(result.run).error?.code, code)
    assert.equal(result.selected.length, 0)
    assert.equal(result.checkpoint?.issues.some(issue => issue.code === 'contact-sheet-fallback'), false)
  })
}

function styleGate(verdict: StyleGateFixture['verdict'], score = 0.8, overrides: Partial<StyleGateFixture> = {}): StyleGateFixture {
  return { candidateVisualSummary: 'An otter fills the underwater frame in muted side light.',
    axes: { viewpointAndMedium: 'match', subjectScaleAndVisibility: 'match', spatialAndSceneStructure: 'match', lightingPaletteAndCraft: 'match' },
    hasBlockingDefect: false, blockingDefectNote: null, verdict, styleCoherence: score, wallpaperCraft: score,
    reason: `Fixture style membership: ${verdict}.`, ...overrides }
}

function styleGateCheckpoint(result: Awaited<ReturnType<typeof findPhotos>>) {
  const calibration = result.checkpoint?.contactSheetCalibration
  assert.ok(calibration && 'protocol' in calibration && calibration.protocol === 'style-gate-v2')
  return calibration
}

test('v8 calibrates a single finalist before selecting it', async () => {
  const result = await findPhotos({ qualityVersion: 8, target: 1, contactSheetCap: 1, pages: [[finalists[0]!]] })
  assert.equal(result.run.outcome, 'target-met')
  assert.deepEqual(result.calibrationCalls, [['a']])
  assert.deepEqual(result.selected, [{ id: 'a', rank: 0 }])
  assert.deepEqual(result.ranked, ['a'])
  const checkpoint = styleGateCheckpoint(result)
  const imageId = result.checkpoint!.importedImages.a!
  assert.equal(checkpoint.items[imageId]?.effectiveVerdict, 'fit')
  assert.equal(checkpoint.items[imageId]?.modelVerdict, 'fit')
  assert.equal(checkpoint.items[imageId]?.axisContradiction, false)
  assert.equal(typeof checkpoint.scores[imageId], 'number')
})

test('v8 returns zero results when every pet candidate fails absolute style membership', async () => {
  const pets = ['cat', 'dog', 'rabbit'].map((id, index) => ({ id, score: 0.99 - index * 0.01 }))
  const result = await findPhotos({ qualityVersion: 8, target: 3, pages: [pets], related: { cat: [{ id: 'pet-neighbour', score: 0.99 }] }, styleGate: () => styleGate('mismatch', 0.99, {
    candidateVisualSummary: 'A front-lit pet portrait on a plain studio background.',
    axes: { viewpointAndMedium: 'mismatch', subjectScaleAndVisibility: 'match', spatialAndSceneStructure: 'mismatch', lightingPaletteAndCraft: 'partial' },
    reason: 'The studio viewpoint and empty backdrop do not match the underwater scene.',
  }) })
  assert.equal(result.run.outcome, 'source-exhausted')
  assert.equal(result.selected.length, 0)
  assert.equal(result.ranked.length, 0)
  assert.deepEqual(result.calibrationCalls, [['cat', 'dog', 'rabbit']])
  assert.deepEqual(result.relatedCalls, [])
  assert.equal(result.checkpoint?.importedImages['pet-neighbour'], undefined)
  assert.deepEqual(styleGateCheckpoint(result).scores, {})
  assert.equal(Object.keys(styleGateCheckpoint(result).items).length, 3)
  assert.equal(result.projection?.resultSummary?.selected, 0)
  assert.equal(result.projection?.resultSummary?.rejected, 3)
})

test('v8 ranks only style fits and preserves photographer diversity within the contact sheet cap', async () => {
  const result = await findPhotos({ qualityVersion: 8, target: 2, candidateMultiplier: 2, contactSheetCap: 3, pages: [[
    { id: 'a', score: 0.99, photographer: 'alice' }, { id: 'b', score: 0.97, photographer: 'alice' },
    { id: 'c', score: 0.94, photographer: 'bob' }, { id: 'compromise', score: 0.93, photographer: 'carl' },
  ]], styleGate: id => id === 'compromise' ? styleGate('compromise', 1) : styleGate('fit', id === 'b' ? 0.99 : id === 'a' ? 0.9 : 0.8) })
  assert.ok(result.calibrationCalls.every(call => call.length >= 1 && call.length <= 3))
  assert.equal(result.selected.length, 2)
  assert.deepEqual(result.selected.map(row => row.id), ['b', 'c'])
  assert.deepEqual(result.ranked, ['b', 'c'])
  const checkpoint = styleGateCheckpoint(result)
  for (const selected of result.selected) {
    const imageId = result.checkpoint!.importedImages[selected.id]!
    assert.equal(checkpoint.items[imageId]?.effectiveVerdict, 'fit')
    assert.equal(typeof checkpoint.scores[imageId], 'number')
  }
})

test('v8 publishes a partial fit set without filling the target with compromises or unknowns', async () => {
  const result = await findPhotos({ qualityVersion: 8, target: 3, pages: [finalists], styleGate: id => styleGate(id === 'a' ? 'fit' : id === 'b' ? 'compromise' : 'unknown', 0.99) })
  assert.equal(result.run.outcome, 'source-exhausted')
  assert.deepEqual(result.selected, [{ id: 'a', rank: 0 }])
  assert.deepEqual(result.ranked, ['a'])
  assert.equal(Object.keys(styleGateCheckpoint(result).scores).length, 1)
  assert.equal(result.projection?.resultSummary?.selected, 1)
  assert.equal(result.projection?.resultSummary?.rejected, 1)
  assert.equal(result.projection?.resultSummary?.needsReview, 1)
})

test('v8 projects contradictory fit claims as rejected or unknown with the saved reason', async () => {
  const reason = 'The overhead viewpoint contradicts the reference; the focal subject cannot be read.'
  const result = await findPhotos({ qualityVersion: 8, target: 2, pages: [finalists.slice(0, 2)], styleGate: id => styleGate('fit', 0.99, {
    axes: { viewpointAndMedium: id === 'a' ? 'mismatch' : 'match', subjectScaleAndVisibility: id === 'b' ? 'unknown' : 'match', spatialAndSceneStructure: 'match', lightingPaletteAndCraft: 'match' }, reason,
  }) })
  assert.equal(result.selected.length, 0)
  assert.equal(result.projection?.resultSummary?.rejected, 1)
  assert.equal(result.projection?.resultSummary?.needsReview, 1)
  assert.deepEqual(result.rejectedProjection?.results.map(row => [row.resultCategory, row.verdict]), [['rejected', 'reject']])
  assert.deepEqual(result.reviewProjection?.results.map(row => [row.resultCategory, row.verdict]), [['review', 'needs-review']])
  assert.equal(result.rejectedProjection?.results[0]?.reason, `${reason} · Muted side lighting.`)
  assert.equal(result.reviewProjection?.results[0]?.reason, `${reason} · Muted side lighting.`)
  const checkpoint = styleGateCheckpoint(result)
  const rejected = checkpoint.items[result.checkpoint!.importedImages.a!]!
  const unknown = checkpoint.items[result.checkpoint!.importedImages.b!]!
  assert.equal(rejected.modelVerdict, 'fit')
  assert.equal(rejected.effectiveVerdict, 'mismatch')
  assert.equal(rejected.axisContradiction, true)
  assert.equal(unknown.modelVerdict, 'fit')
  assert.equal(unknown.effectiveVerdict, 'unknown')
  assert.equal(unknown.axisContradiction, true)
  assert.equal(rejected.reason, reason)
  assert.deepEqual(checkpoint.scores, {})
})

test('v8 remembers probe rejections and calibrates only a newly qualified replacement', async () => {
  const result = await findPhotos({ qualityVersion: 8, target: 2, contactSheetCap: 2, pages: [finalists.slice(0, 2), [finalists[2]!]],
    related: { a: [{ id: 'rejected-neighbour', score: 0.99 }] }, styleGate: id => styleGate(id === 'a' ? 'mismatch' : 'fit') })
  assert.equal(result.run.outcome, 'target-met')
  assert.deepEqual(result.calibrationCalls, [['a', 'b'], ['c']])
  assert.equal(result.relatedCalls.includes('a'), false)
  assert.equal(result.checkpoint?.importedImages['rejected-neighbour'], undefined)
  assert.deepEqual(result.selected.map(row => row.id), ['b', 'c'])
  assert.deepEqual(result.ranked, ['b', 'c'])
  assert.equal(Object.keys(styleGateCheckpoint(result).items).length, 3)
  assert.equal(Object.keys(styleGateCheckpoint(result).scores).length, 2)
})

test('v8 replays a committed style gate after a checkpoint interruption without another bill', async () => {
  const result = await findPhotos({ qualityVersion: 8, target: 2, contactSheetCap: 2, pages: [finalists.slice(0, 2)], maxVisionCalls: 4, interruptCalibrationCheckpoint: true })
  assert.equal(result.run.outcome, 'target-met')
  assert.deepEqual(result.calibrationCalls, [['a', 'b']])
  assert.equal(dataOf(result.run).budget.vision, 4)
  assert.deepEqual(result.selected.map(row => row.id), ['a', 'b'])
  assert.equal(Object.keys(styleGateCheckpoint(result).items).length, 2)
  assert.equal(result.checkpoint?.issues.some(issue => issue.code === 'contact-sheet-fallback'), false)
})

for (const change of [{ maxVisionCalls: 3 }, { calibrationFailure: 'model' as const }]) {
  const budget = 'maxVisionCalls' in change
  test(`v8 stops after ${budget ? 'exhausted gate budget' : 'a failed gate probe'} without base-score selection or another source page`, async () => {
    const result = await findPhotos({ qualityVersion: 8, target: 2, contactSheetCap: 2,
      pages: [finalists.slice(0, 2), [{ id: 'unreached', score: 0.99 }]], ...change })
    assert.equal(result.run.outcome, budget ? 'budget-exhausted' : 'partial-failure')
    assert.equal(result.selected.length, 0)
    assert.equal(result.searchCalls.length, 1)
    assert.equal(result.relatedCalls.length, 0)
    assert.equal(result.calibrationCalls.length, budget ? 0 : 1)
    assert.equal(result.checkpoint?.issues.filter(issue => issue.code === (budget ? 'contact-sheet-budget-exhausted' : 'contact-sheet-gate-failed')).length, 1)
    assert.equal(result.checkpoint?.issues.some(issue => issue.code === 'contact-sheet-fallback'), false)
    assert.equal(result.checkpoint?.importedImages.unreached, undefined)
  })
}

for (const code of ['cancelled', 'storage-commit-failed', 'owner-denied', 'reference-unavailable'] as const) {
  test(`v8 preserves ${code} from the style gate`, async () => {
    const result = await findPhotos({ qualityVersion: 8, target: 2, contactSheetCap: 2, pages: [finalists.slice(0, 2)], calibrationFailure: code })
    assert.equal(result.run.status, 'failed')
    assert.equal(dataOf(result.run).error?.code, code)
    assert.equal(result.selected.length, 0)
    assert.equal(result.checkpoint?.issues.some(issue => issue.code === 'contact-sheet-fallback' || issue.code === 'contact-sheet-gate-failed'), false)
  })
}

test('v8 sends gate shortfall and axis evidence to replanning before reviewing replacements', async () => {
  const feedback: Parameters<NonNullable<Scenario['refineSearch']>>[0][] = []
  const result = await findPhotos({ qualityVersion: 8, target: 2, contactSheetCap: 2,
    pages: [finalists.slice(0, 2)], revisedPages: [[finalists[2]!]],
    related: { a: [{ id: 'wrong-neighbour', score: 0.99 }] },
    styleGate: id => id === 'a' ? styleGate('mismatch', 0.99, {
      axes: { viewpointAndMedium: 'mismatch', subjectScaleAndVisibility: 'unknown', spatialAndSceneStructure: 'match', lightingPaletteAndCraft: 'match' },
      reason: 'The overhead viewpoint and obscured subject do not establish reference style membership.',
    }) : styleGate('fit'),
    refineSearch: async evidence => { feedback.push(evidence); return feedback.length === 1 ? ['revised underwater viewpoint'] : [] },
  })
  assert.equal(result.run.outcome, 'target-met')
  assert.deepEqual(result.calibrationCalls, [['a', 'b'], ['c']])
  assert.deepEqual(result.selected.map(row => row.id), ['b', 'c'])
  assert.equal(result.relatedCalls.includes('a'), false)
  assert.ok(feedback.length >= 1)
  const first = z.object({ qualified: z.number(), provisional: z.number(), styleGateRejected: z.number(), styleGateAxisFailures: z.object({
    viewpointAndMedium: z.object({ mismatch: z.number(), unknown: z.number() }),
    subjectScaleAndVisibility: z.object({ mismatch: z.number(), unknown: z.number() }), reasons: z.array(z.string()),
  }), directions: z.array(z.object({ styleGateRejected: z.number(), styleGateReasons: z.array(z.string()) })) }).parse(feedback[0])
  assert.equal(first.qualified, 0)
  assert.equal(first.provisional, 1)
  assert.equal(first.styleGateRejected, 1)
  assert.deepEqual(first.styleGateAxisFailures.viewpointAndMedium, { mismatch: 1, unknown: 0 })
  assert.deepEqual(first.styleGateAxisFailures.subjectScaleAndVisibility, { mismatch: 0, unknown: 1 })
  assert.equal(first.styleGateAxisFailures.reasons.length, 1)
  assert.match(first.styleGateAxisFailures.reasons[0]!, /overhead viewpoint/)
  assert.equal(first.directions[0]?.styleGateRejected, 1)
  assert.match(first.directions[0]?.styleGateReasons[0] ?? '', /overhead viewpoint/)
})

test('v8 challenges boundary candidates before style membership and never gates quota-deferred candidates', async () => {
  const result = await findPhotos({ qualityVersion: 8, target: 3, maxBoundaryReviews: 1,
    pages: [[{ id: 'high', score: 0.95 }, { id: 'boundary', score: 0.7 }, { id: 'deferred', score: 0.65 }]],
    styleGate: id => styleGate(id === 'high' ? 'mismatch' : 'fit'),
  })
  assert.deepEqual(result.challenges, ['boundary'])
  assert.deepEqual(result.selected.map(row => row.id), ['boundary'])
  const gateIndex = result.events.findIndex(event => event.startsWith('gate:') && event.includes('boundary'))
  assert.ok(result.events.indexOf('challenge:boundary') < gateIndex)
  assert.ok(result.calibrationCalls.flat().includes('high'))
  assert.equal(result.calibrationCalls.flat().includes('deferred'), false)
})

test('v8 two-cell sheets never resend decided candidates and rank only newly proven fits', async () => {
  const result = await findPhotos({ qualityVersion: 8, target: 2, candidateMultiplier: 2, contactSheetCap: 2,
    pages: [[{ id: 'a', score: 0.99 }, { id: 'b', score: 0.98 }], [{ id: 'c', score: 0.97 }, { id: 'd', score: 0.96 }]],
    styleGate: id => styleGate(id === 'b' || id === 'd' ? 'fit' : 'mismatch', id === 'd' ? 1 : 0.6),
  })
  assert.deepEqual(result.calibrationCalls, [['a', 'b'], ['c', 'd']])
  assert.deepEqual(result.ranked, ['d', 'b'])
  assert.equal(new Set(result.calibrationCalls.flat()).size, 4)
})

for (const budget of [false, true]) test(`v8 preserves a proven fit when the next single-cell sheet ${budget ? 'exhausts budget' : 'fails'}`, async () => {
  const result = await findPhotos({ qualityVersion: 8, target: 2, contactSheetCap: 1, pages: [[{ id: 'first', score: 0.99 }], [{ id: 'second', score: 0.98 }]],
    ...(budget ? { maxVisionCalls: 4 } : { calibrationFailure: 'model' as const, calibrationFailureAt: 2 }),
  })
  assert.deepEqual(result.selected.map(row => row.id), ['first'])
  assert.deepEqual(result.ranked, ['first'])
  assert.equal(result.run.outcome, budget ? 'budget-exhausted' : 'partial-failure')
  assert.ok(result.checkpoint?.issues.some(issue => issue.code === (budget ? 'contact-sheet-budget-exhausted' : 'contact-sheet-gate-failed')))
  assert.equal(result.calibrationCalls.length, budget ? 1 : 2)
})

for (const previewHost of ['plus.unsplash.com', 'images.unsplash.com']) test(`v8 preview exemptions use the exact ${previewHost} hostname`, async () => {
  const result = await findPhotos({ qualityVersion: 8, target: 1, contactSheetCap: 1, previewHost, pages: [[{ id: 'a', score: 0.99 }]] })
  assert.deepEqual(result.plusExemptions, [previewHost === 'plus.unsplash.com' ? ['#01'] : []])
  assert.deepEqual(result.selected.map(row => row.id), ['a'])
})

test('v8 unknown style membership enters the unknown review queue without ordinary sampling', async () => {
  const result = await findPhotos({ qualityVersion: 8, target: 1, pages: [[{ id: 'a', score: 0.99 }]], styleGate: () => styleGate('unknown') })
  const image = result.reviewProjection?.results[0]
  assert.equal(image?.verdict, 'needs-review')
  assert.ok(image?.reviewQueueReasons?.includes('unknown'))
  assert.equal(image?.reviewQueueReasons?.includes('ordinary-sample'), false)
  assert.equal(image?.searchPotential, undefined)
})

for (const feedback of ['accept', 'reject'] as const) test(`v8 gate rejection compares human ${feedback} against effective verdict and hides stale crop potential`, async () => {
  const result = await findPhotos({ qualityVersion: 8, target: 1, pages: [[{ id: 'a', score: 0.99 }]], styleGate: () => styleGate('mismatch'), projectionPotential: true, feedback, reviewSampleRate: 1 })
  const image = result.rejectedProjection?.results[0]
  assert.equal(image?.verdict, 'reject')
  assert.equal(image?.searchPotential, undefined)
  assert.equal(image?.reviewQueueReasons?.includes('human-model-disagreement'), feedback === 'accept')
  assert.equal(image?.reviewQueueReasons?.includes('ordinary-sample'), true)
})

test('v8 unknown suppresses persisted crop potential even when every definitive result is sampled', async () => {
  const result = await findPhotos({ qualityVersion: 8, target: 1, pages: [[{ id: 'a', score: 0.99 }]], styleGate: () => styleGate('unknown'), projectionPotential: true, reviewSampleRate: 1 })
  const image = result.reviewProjection?.results[0]
  assert.ok(image?.reviewQueueReasons?.includes('unknown'))
  assert.equal(image?.reviewQueueReasons?.includes('ordinary-sample'), false)
  assert.equal(image?.searchPotential, undefined)
})


test('v8 grants no Unsplash+ exemption to a preview path on an ordinary hostname', async () => {
  const result = await findPhotos({ qualityVersion: 8, target: 1, previewPathPrefix: 'plus.unsplash.com/', pages: [[{ id: 'a', score: 0.99 }]] })
  assert.deepEqual(result.plusExemptions, [[]])
  assert.deepEqual(result.ranked, ['a'])
})

test('v8 review budget exhaustion preserves an earlier fit without dispatching another sheet', async () => {
  const result = await findPhotos({ qualityVersion: 8, target: 2, contactSheetCap: 1, pages: [[{ id: 'first', score: 0.99 }]],
    refineSearch: async () => { throw new CuratorError('budget-exhausted', 'search-planning', 'The fixture ran out of planning budget.') },
  })
  assert.deepEqual(result.calibrationCalls, [['first']])
  assert.deepEqual(result.ranked, ['first'])
  assert.equal(result.run.outcome, 'budget-exhausted')
  assert.ok(!result.checkpoint?.issues.some(issue => issue.code === 'contact-sheet-budget-exhausted'))
})

for (const fit of [true, false]) test(`v8 original delivery ${fit ? 'writes exactly the verified original' : 'creates no files for zero fits'}`, async () => {
  const result = await findPhotos({ qualityVersion: 8, target: 1, outputKind: 'original', deliver: true, previewHost: 'plus.unsplash.com', pages: [[{ id: 'a', score: 0.99 }]], styleGate: () => styleGate(fit ? 'fit' : 'mismatch') })
  assert.deepEqual(result.plusExemptions, [[]], JSON.stringify({ issues: result.checkpoint?.issues, events: result.events }))
  const [evidence] = result.digestEvidence
  assert.ok(evidence)
  assert.equal(evidence.actual, evidence.original)
  assert.notEqual(evidence.original, evidence.preview)
  assert.ok(result.delivery)
  if (fit) {
    assert.deepEqual(result.ranked, ['a'])
    assert.deepEqual(result.delivery.directories, ['.visual-curator'])
    assert.deepEqual(result.delivery.delivered, [result.delivery.originalBytes])
    assert.notDeepEqual(result.delivery.delivered, [result.delivery.previewBytes])
    const receipt = z.object({ workspaceId: z.literal('workspace-v8'), files: z.array(z.object({ digest: z.string(), bytes: z.number() })).length(1) }).parse(result.delivery.receipt)
    assert.equal(receipt.files[0]?.digest, createHash('sha256').update(result.delivery.originalBytes!).digest('hex'))
    assert.equal(receipt.files[0]?.bytes, result.delivery.originalBytes!.length)
  } else {
    assert.deepEqual(result.ranked, [])
    assert.deepEqual(result.delivery.directories, [])
    assert.deepEqual(result.delivery.delivered, [])
    assert.equal(result.delivery.receipt, undefined)
  }
})

for (const missing of ['positive reference', 'candidate'] as const) test(`v8 fails closed when ${missing} pixels are unavailable before composition`, async () => {
  const result = await findPhotos({ qualityVersion: 8, target: 1, pages: [[{ id: 'a', score: 0.99 }]],
    ...(missing === 'positive reference' ? { referenceRole: 'negative' } : { outputKind: 'original', missingCandidatePixels: true }),
  })
  assert.ok(result.assessments.some(row => row.stage === 'final' && row.verdict === 'pass'), JSON.stringify({ issues: result.checkpoint?.issues, events: result.events }))
  assert.deepEqual(result.calibrationCalls, [])
  assert.deepEqual(result.ranked, [])
  assert.equal(result.run.outcome, 'partial-failure')
  assert.ok(result.checkpoint?.issues.some(issue => issue.code === 'contact-sheet-gate-failed'))
})

for (const corruptCommittedCalibration of ['missing-blob', 'tampered-digest', 'corrupt-output'] as const) test(`v8 rejects resumed committed calibration with ${corruptCommittedCalibration} without redispatch`, async () => {
  const result = await findPhotos({ qualityVersion: 8, target: 1, pages: [[{ id: 'a', score: 0.99 }]], corruptCommittedCalibration })
  assert.equal(result.run.status, 'failed')
  assert.equal(dataOf(result.run).error?.code, 'reference-unavailable')
  assert.deepEqual(result.calibrationCalls, [['a']])
  assert.deepEqual(result.ranked, [])
})
