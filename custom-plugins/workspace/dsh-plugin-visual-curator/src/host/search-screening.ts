/** Search pools conserve full reviews while keeping every final decision on actual deep-review pixels. */
import { randomUUID } from 'node:crypto'
import sharp from 'sharp'
import { z } from 'zod'
import { contentDigest } from '../domain/repository.ts'
import { assetSchema, imageVersionSchema, assessmentSchema, selectionSchema, styleStandardSchema, usageSchema, type Assessment, type CuratorRecord, type ImageVersion } from '../shared/model.ts'
import { CuratorError } from '../shared/errors.ts'
import { searchOutputSchema } from '../shared/search-launch.ts'
import { MediaError } from '../media/errors.ts'
import { remoteReferenceBlob } from '../media/remote-reference.ts'
import { decodeVisionScreening, type VisionImage, type VisionInput, type VisionScreening, type VisionScreeningPolicy } from '../media/vision.ts'
import type { SourceItem } from '../media/source.ts'
import { searchScreeningPolicySchema } from './config.ts'
import { originalRequestBounds, requestBounds, sourceIdentity, visionBounds } from './providers.ts'
import { dataOf, safeFailure, toJson, type Worker } from './runtime.ts'
import { referenceImages, reviewImage, runActor, styleReviewBrief } from './review.ts'
import { storedSearchReviewEvidenceSchema } from '../media/search-review-evidence.ts'
import { executionStandard } from './style-execution.ts'
import { searchExclusionsSchema, sourceExclusion, imageExclusion, exclusionCounts } from './search-exclusions.ts'
import { importedRecords } from './imports.ts'
import { chooseSearchQuery } from './search-query-plan.ts'
import { searchScreeningCheckpointSchema, searchScreeningPublicLocationsSchema, searchScreeningPublicUrlSchema, searchScreeningState, searchSourceYieldsSchema, type SearchScreeningCheckpoint } from './search-screening-state.ts'
import { createSearchCheckpointWriter, removeUncommittedSearchImports } from './search-checkpoint.ts'
import { createSearchPreviewPixels } from './search-preview-pixels.ts'
import { searchQualityPolicySchema, searchCandidateEligible, rankSearchCandidates, searchNeedsIndependentReview, reconcileSearchReviews, searchSimilarity } from './search-quality.ts'
import type { SearchDependencies } from './search-workflow.ts'

type Candidate = NonNullable<SearchScreeningCheckpoint['pool']>['candidates'][number]

const exceedsImageLimits = (item: Pick<SourceItem, 'width' | 'height'>, limits: { maxPixels: number; maxDimension: number }) =>
  item.width !== undefined && item.height !== undefined && (item.width > limits.maxDimension || item.height > limits.maxDimension || item.width * item.height > limits.maxPixels)

/** @param deps Existing source, media, model and storage services. @returns A resumable two-stage search; absent policy remains the legacy worker's responsibility. */
export function createScreenedSearchWorker(deps: SearchDependencies): Worker {
  return async ctx => {
    const policy = searchScreeningPolicySchema.parse(ctx.spec.fixed.searchScreening)
    const input = z.object({ taskBrief: z.string().min(1), queries: z.array(z.string().min(1)).min(1), targetCount: z.number().int().positive() }).parse(ctx.spec.input)
    const output = ctx.spec.fixed.output === undefined ? undefined : searchOutputSchema.parse(ctx.spec.fixed.output)
    const preview = output?.kind === 'preview', original = output?.kind === 'original'
    const quality = ctx.spec.fixed.searchQuality === undefined || !preview && !original ? undefined : searchQualityPolicySchema.parse(ctx.spec.fixed.searchQuality)
    const rawSourceFilters = ctx.spec.fixed.searchSourceFilters === undefined ? undefined : z.strictObject({
      orientation: z.enum(['portrait', 'landscape', 'squarish']).optional(),
      orderBy: z.enum(['relevant', 'editorial', 'latest']).optional(),
      plus: z.enum(['none', 'only']).optional(),
    }).parse(ctx.spec.fixed.searchSourceFilters)
    const sourceFilters = rawSourceFilters ? {
      ...(rawSourceFilters.orientation ? { orientation: rawSourceFilters.orientation } : {}),
      ...(rawSourceFilters.orderBy ? { orderBy: rawSourceFilters.orderBy } : {}),
      ...(rawSourceFilters.plus ? { plus: rawSourceFilters.plus } : {}),
    } : undefined
    let reviewLimit = quality ? Math.min(ctx.spec.config.limits.maxCandidates, Math.ceil(input.targetCount * quality.candidateMultiplier)) : Number.POSITIVE_INFINITY
    const qualityPageSize = Math.min(ctx.spec.config.limits.pageSize, policy.candidatePoolSize)
    if (!preview && !original) usageSchema.parse(ctx.spec.fixed.usage)
    const unsplash = ctx.spec.config.source.provider === 'unsplash'
    const schedule = unsplash && ctx.spec.fixed.searchScreeningSchedule === 1
    if (preview && !unsplash) throw new CuratorError('capability-unavailable', 'preview-search', 'Preview link searches currently require the Unsplash source.')
    const standard = executionStandard(styleStandardSchema.parse(ctx.spec.fixed.release), ctx.spec.fixed.executionRecipe)
    const source = await deps.source(ctx.spec.config), vision = await deps.vision(ctx.spec.config), media = deps.media(ctx.spec.config)
    const actor = runActor(ctx), owner = sourceIdentity(ctx.spec.config)
    const referenceViews = quality && quality.version >= 2 ? await referenceImages(deps.domain, deps.files, standard, actor, ctx.signal, true) : []
    const previewPixels = preview && ctx.spec.fixed.previewPixelIdentity === 1 ? createSearchPreviewPixels(deps, ctx) : undefined
    let screeningPolicy: VisionScreeningPolicy | undefined
    if (unsplash && ctx.spec.fixed.searchHardScreening === 1) {
      const memberships = new Map(standard.kind === 'modelProfile' && standard.recipe.styleMatching ? standard.options.filter(item => item.enabled).map(item => [item.rule.ruleId, item.groupId]) : [])
      const sharedRequiredRuleIds: string[] = [], groups = new Map<string, string[]>()
      for (const rule of standard.rules) {
        if (rule.check.kind !== 'visual' || rule.strength === 'reference-only') continue
        const group = memberships.get(rule.ruleId)
        if (group && !groups.has(group)) groups.set(group, [])
        // The thumbnail cannot resolve conditional applicability, exceptions or rules for the output image.
        if (rule.stage !== 'source' || rule.strength !== 'required' || rule.condition.subjects?.length || rule.condition.usageRevisionIds?.length || rule.exceptions.length) continue
        if (group) groups.get(group)!.push(rule.ruleId)
        else sharedRequiredRuleIds.push(rule.ruleId)
      }
      screeningPolicy = { sharedRequiredRuleIds, alternativeGroups: [...groups].map(([groupId, requiredRuleIds]) => ({ groupId, requiredRuleIds })) }
    }
    if (quality && quality.version >= 4) {
      screeningPolicy = { sharedRequiredRuleIds: screeningPolicy?.sharedRequiredRuleIds ?? [], alternativeGroups: screeningPolicy?.alternativeGroups ?? [], aestheticScreening: true }
    }
    const canRejectAtScreening = !screeningPolicy || screeningPolicy.aestheticScreening === true || screeningPolicy.sharedRequiredRuleIds.length > 0
      || screeningPolicy.alternativeGroups.length > 0 && screeningPolicy.alternativeGroups.every(group => group.requiredRuleIds.length > 0)
    const exclusions = ctx.spec.fixed.searchExclusions === undefined ? undefined : searchExclusionsSchema.parse(ctx.spec.fixed.searchExclusions)
    const state = searchScreeningState(ctx.current()) ?? searchScreeningCheckpointSchema.parse({ version: 1, nextQuery: 0, nextPool: 0, pages: input.queries.map(() => ({ cursor: null, pageCursor: null, seenCursors: [], ids: [], exhausted: false })), queryCandidates: input.queries.map(() => []), seenIds: [], candidateCount: 0, seenDigests: [], excluded: {}, screened: {}, fallbacks: {}, importedImages: {}, deepDone: [], deepReviewed: 0, failedQueries: 0, sourceLimited: false, issues: [] })
    const previous = dataOf(ctx.current()).checkpoint
    const sourceYields = schedule ? searchSourceYieldsSchema.parse(previous.searchSourceYields ?? input.queries.map(() => ({ examinedPages: 0, eligibleCandidates: 0, lastPageEligible: 0, pendingEligible: 0 }))) : undefined
    if (ctx.visualOperation) {
      state.version = 2
      // A committed revision can precede its first page; resume only appends those frozen directions.
      if (quality && quality.version >= 4 && state.pages.length < input.queries.length && ctx.refineSearch) state.revisedProbe = state.pages.length
      while (state.pages.length < input.queries.length) {
        state.pages.push({ cursor: null, pageCursor: null, seenCursors: [], ids: [], exhausted: false })
        state.queryCandidates.push([])
        sourceYields?.push({ examinedPages: 0, eligibleCandidates: 0, lastPageEligible: 0, pendingEligible: 0 })
      }
    }
    if (state.pages.length !== input.queries.length || state.queryCandidates.length !== input.queries.length || sourceYields && sourceYields.length !== input.queries.length || state.pool?.candidates.some(item => item.queryIndex >= input.queries.length)) throw new CuratorError('reference-unavailable', 'screening', 'The saved candidate pool does not match its query plan.')
    const uncommitted = new Set(removeUncommittedSearchImports(deps.domain, state.importedImages))
    if (uncommitted.size) {
      state.deepDone = state.deepDone.filter(id => !uncommitted.has(id))
      state.seenDigests = [...new Set(Object.values(state.importedImages).map(id => deps.domain.authorizedImage(id, actor).image.blob.digest))]
    }
    const savedLocations = previous.searchUnsplashLocations
    const publicLocations = new Map(Object.entries(unsplash && savedLocations !== undefined ? searchScreeningPublicLocationsSchema.parse(savedLocations) : {}))
    const locations = new Map<string, SourceItem>()
    for (const [providerAssetId, item] of publicLocations) locations.set(providerAssetId, {
      providerAssetId, previewUrl: item.previewUrl,
      ...(item.thumbnailUrl === undefined ? {} : { thumbnailUrl: item.thumbnailUrl }),
      ...(item.originalUrl === undefined ? {} : { originalUrl: item.originalUrl }),
      ...(item.width === undefined ? {} : { width: item.width }),
      ...(item.height === undefined ? {} : { height: item.height }),
      ...(item.originalUnavailable === undefined ? {} : { originalUnavailable: item.originalUnavailable }),
      ...(item.promoted === undefined ? {} : { promoted: item.promoted }),
      ...(item.photographer === undefined ? {} : { photographer: item.photographer }),
    })
    const restoredPages = new Map<string, Promise<void>>()
    const orderPageItems = (items: readonly SourceItem[]): SourceItem[] => quality && quality.version >= 4 ? [...items.filter(item => item.promoted), ...items.filter(item => !item.promoted)] : [...items]
    const admissibleOrientation = (item: Pick<SourceItem, 'width' | 'height'> | undefined) => !(sourceFilters?.orientation === 'portrait' && item?.width !== undefined && item?.height !== undefined && item.height <= item.width)
    const rememberPage = (items: readonly SourceItem[]) => {
      for (const item of items) {
        locations.set(item.providerAssetId, item)
        if (item.photographer) (state.photographerByAssetId ??= {})[item.providerAssetId] = item.photographer
        if (!unsplash) continue
        const previewUrl = searchScreeningPublicUrlSchema.safeParse(item.previewUrl)
        if (previewUrl.success) publicLocations.set(item.providerAssetId, {
          previewUrl: previewUrl.data, thumbnailUrl: searchScreeningPublicUrlSchema.safeParse(item.thumbnailUrl).data,
          originalUrl: searchScreeningPublicUrlSchema.safeParse(item.originalUrl).data,
          width: item.width, height: item.height, originalUnavailable: item.originalUnavailable,
          ...(item.promoted ? { promoted: true } : {}),
          ...(item.photographer ? { photographer: item.photographer } : {}),
        })
      }
    }
    const selections = () => deps.domain.repository.list('selection').filter(item => item.runId === ctx.runId && item.qualification === 'auto-qualified')
    const finalAssessments = () => {
      const latest = new Map<string, Assessment>()
      const unavailable = new Set(state.issues.filter(issue => issue.category === 'unavailable' || ctx.spec.fixed.directCropAuto === true && issue.stage === 'lookup').map(issue => issue.imageVersionId))
      for (const item of deps.domain.repository.list('assessment')) {
        if (item.runId !== ctx.runId || item.stage !== 'final' || unavailable.has(item.imageVersionId)) continue
        const independent = z.object({ searchQuality: z.json().optional() }).parse(item.data).searchQuality
        if (!latest.has(item.imageVersionId) || independent !== undefined || item.technicalStatus === 'failed') latest.set(item.imageVersionId, item)
      }
      return [...latest.values()]
    }
    const directionAssessments = () => {
      const latest = new Map(finalAssessments().map(item => [item.imageVersionId, item]))
      for (const item of deps.domain.repository.list('assessment')) {
        if (item.runId === ctx.runId && item.stage === 'source' && !latest.has(item.imageVersionId)) latest.set(item.imageVersionId, item)
      }
      return [...latest.values()]
    }
    const save = createSearchCheckpointWriter({ state, publicLocations, sourceYields }, async ({ state: snapshot, publicLocations: saved, sourceYields: yields }, records, stage) => {
      snapshot.deepReviewed = new Set([...deps.domain.repository.list('assessment'), ...records.filter((record): record is Assessment => record.kind === 'assessment')].filter(item => item.runId === ctx.runId && item.technicalStatus === 'completed').map(item => item.imageVersionId)).size
      const newSelections = records.flatMap(record => record.kind === 'selection' && record.runId === ctx.runId && record.qualification === 'auto-qualified' ? [record.imageVersionId] : [])
      const qualified = new Set([...selections().map(record => record.imageVersionId), ...newSelections]).size
      const counts = { candidates: snapshot.seenIds.length, distinct: snapshot.candidateCount, qualified,
        screeningReviewed: Object.keys(snapshot.screened).length, screeningRejected: Object.values(snapshot.screened).filter(item => item.decision === 'obvious-reject').length,
        screeningFallback: Object.keys(snapshot.fallbacks).length, deepReviewed: snapshot.deepReviewed, failedQueries: snapshot.failedQueries,
        technicalFailed: snapshot.issues.filter(issue => issue.category === 'technical').length, unavailable: snapshot.issues.filter(issue => issue.category === 'unavailable').length, ...exclusionCounts(snapshot.excluded) }
      await ctx.save(stage, current => {
        const { searchUnsplashLocations: _previous, ...checkpoint } = current.checkpoint
        return { checkpoint: { ...checkpoint, searchScreening: toJson(snapshot), ...(saved.size ? { searchUnsplashLocations: toJson(Object.fromEntries(saved)) } : {}), ...(yields ? { searchSourceYields: toJson(yields) } : {}) }, counts: { ...current.counts, ...counts } }
      }, records)
    })
    const fatal = (error: unknown) => ctx.signal.aborted || ['budget-exhausted', 'storage-commit-failed', 'owner-denied', 'reference-unavailable'].includes(safeFailure(error).code)
    const sourceUnavailableCodes = ['source-access-denied', 'source-auth-required', 'source-access-check', 'source-rate-limited']
    const lookup = async (candidate: Candidate): Promise<SourceItem> => {
      const item = await ctx.request('search', toJson({ operation: 'lookup', providerAssetId: candidate.providerAssetId }), signal => source.lookup(candidate.providerAssetId, { ...requestBounds(ctx.spec.config, ctx), signal }), () => ({ refreshed: true }), { skipSearchPageQuota: true })
      if (item.providerAssetId !== candidate.providerAssetId) throw new MediaError('source-protocol-error', 'lookup', false, 'The source lookup returned another image.', 'Check the source lookup mapping.')
      locations.set(item.providerAssetId, item)
      return item
    }
    const locate = async (candidate: Candidate): Promise<SourceItem> => {
      const cached = locations.get(candidate.providerAssetId)
      if (cached) return cached
      if (unsplash) {
        // Older checkpoints retained only identities. Recover each source page once without admitting new candidates.
        const key = JSON.stringify([candidate.queryIndex, candidate.pageCursor])
        let refresh = restoredPages.get(key)
        if (!refresh) {
          refresh = ctx.request('search', toJson({ operation: 'restore-screening-page', query: input.queries[candidate.queryIndex], cursor: candidate.pageCursor, ...(sourceFilters ? { sourceFilters } : {}) }), signal => source.search({ query: input.queries[candidate.queryIndex]!, pageSize: ctx.spec.config.limits.pageSize, ...(sourceFilters ?? {}) }, candidate.pageCursor, { ...requestBounds(ctx.spec.config, ctx), signal }), () => ({ refreshed: true })).then(page => {
            const pending = new Set([...state.pool!.candidates.map(item => item.providerAssetId), ...state.pages.flatMap(item => item.ids)])
            rememberPage(page.items.filter(item => pending.has(item.providerAssetId) && !locations.has(item.providerAssetId)))
            return save([], 'retrieving')
          })
          restoredPages.set(key, refresh)
        }
        try { await refresh }
        catch (error) {
          if (!(error instanceof MediaError && error.code === 'source-continuation-invalid')) throw error
        }
        const item = locations.get(candidate.providerAssetId)
        if (item) return item
      }
      if (source.config.lookup) return lookup(candidate)
      const bounds = requestBounds(ctx.spec.config, ctx)
      return ctx.request('search', toJson({ operation: 'restore-screening-page', query: input.queries[candidate.queryIndex], cursor: candidate.pageCursor, ...(sourceFilters ? { sourceFilters } : {}) }), async signal => {
        const page = await source.search({ query: input.queries[candidate.queryIndex]!, pageSize: ctx.spec.config.limits.pageSize, ...(sourceFilters ?? {}) }, candidate.pageCursor, { ...bounds, signal })
        for (const item of page.items) locations.set(item.providerAssetId, item)
        const item = page.items.find(item => item.providerAssetId === candidate.providerAssetId)
        if (!item) throw new MediaError('source-item-unavailable', 'lookup', false, 'A saved source candidate is unavailable.', 'Continue with the remaining candidates.')
        return item
      }, () => ({ refreshed: true }))
    }
    const download = async (candidate: Candidate, location: string, purpose: 'screening-preview' | 'source-original') => ctx.request('download', toJson({ operation: purpose, providerAssetId: candidate.providerAssetId }), async signal => {
      const reserved = Math.min(purpose === 'screening-preview' ? ctx.spec.config.limits.maxReferenceBytes : ctx.spec.config.limits.maxImportBytes, ctx.ledger.remainingBytes())
      if (reserved <= 0) throw new CuratorError('budget-exhausted', 'download', 'The image byte budget is exhausted.')
      await ctx.ledger.reserve('download', reserved); await save([], 'retrieving')
      const bounds = purpose === 'source-original' ? originalRequestBounds(ctx.spec.config, ctx) : requestBounds(ctx.spec.config, ctx)
      const response = await media.request(location, { ...bounds, signal, method: 'GET', maxBytes: reserved, headers: { accept: 'image/jpeg,image/png,image/webp' } })
      ctx.ledger.settleDownload(reserved, response.bytes.byteLength)
      if (response.status < 200 || response.status >= 300) throw new MediaError('source-download-http', 'download', response.status === 429 || response.status >= 500, 'A source image could not be downloaded.', 'Continue within the saved retry budget.')
      return response
    }, response => ({ status: response.status, byteLength: response.bytes.byteLength }))
    // The shared permit includes download, decoding and persisted thumbnails across batches.
    let preparing = 0
    const preparationQueue: (() => void)[] = []
    const withThumbnailSlot = async (work: () => Promise<VisionImage>): Promise<VisionImage> => {
      if (preparing < ctx.spec.config.limits.maxConcurrentRequests) preparing++
      else await new Promise<void>(resolve => preparationQueue.push(resolve))
      try { ctx.signal.throwIfAborted(); return await work() }
      finally { const next = preparationQueue.shift(); if (next) next(); else preparing-- }
    }
    const screeningId = (id: string) => `screening-${contentDigest({ runId: ctx.runId, ...owner, providerAssetId: id }).slice(10, 50)}`
    const screenReferences = screeningPolicy?.aestheticScreening && vision.config.supportsMultiImage && vision.config.maxImages > referenceViews.length ? referenceViews : []
    const screen = async (candidates: Candidate[], sequence: number): Promise<VisionScreening> => {
      const ids = candidates.map(item => screeningId(item.providerAssetId))
      const taskBrief = styleReviewBrief(standard, input.taskBrief)
      const rules = standard.rules.filter(rule => rule.check.kind === 'visual')
      const requestId = `screen-${contentDigest({ runId: ctx.runId, sequence, ids, standard: standard.contentDigest, taskBrief, rules, policy, promptVersion: screeningPolicy ? 'visual-curator-screening-v2' : 'visual-curator-screening-v1', ...(screeningPolicy ? { screeningPolicy } : {}), ...(screenReferences.length ? { references: screenReferences.map(ref => ref.digest) } : {}) }).slice(10, 50)}`
      const saved = deps.domain.repository.list('request').find(request => {
        if (request.runId !== ctx.runId || request.state !== 'committed') return false
        return z.object({ bundle: z.object({ requestId: z.literal(requestId), operation: z.literal('screen') }) }).safeParse(request.data).success
      })
      if (saved) {
        const stored = z.object({ bundle: z.json(), output: z.json() }).parse(saved.data)
        if (contentDigest(stored.bundle) !== saved.requestDigest) throw new CuratorError('reference-unavailable', 'screening', 'The committed screening response does not match its request.')
        return decodeVisionScreening(stored.output, ids, screeningPolicy, screenReferences.length ? new Set(screenReferences.map(ref => ref.imageVersionId)) : undefined)
      }
      let preparationFailure: { error: unknown } | undefined
      const prepared = await Promise.allSettled(candidates.map(candidate => withThumbnailSlot(async () => {
        if (preparationFailure) throw preparationFailure.error
        try {
          const item = await locate(candidate), response = await download(candidate, item.thumbnailUrl ?? item.previewUrl, 'screening-preview')
          const image = sharp(response.bytes, { limitInputPixels: ctx.spec.config.limits.maxPixels, animated: true })
          const metadata = await image.metadata()
          if (metadata.pages !== undefined && metadata.pages !== 1 || !['jpeg', 'png', 'webp'].includes(metadata.format ?? '')) throw new MediaError('invalid-input', 'screening', false, 'A screening preview is not a supported static image.', 'Use a supported image source.')
          const bytes = await image.autoOrient().resize({ width: policy.maxScreeningImageEdge, height: policy.maxScreeningImageEdge, fit: 'inside', withoutEnlargement: true }).toColourspace('srgb').png().toBuffer()
          ctx.signal.throwIfAborted()
          const stored = await deps.files.importBytes(bytes, 'image/png', ctx.signal)
          return { imageVersionId: screeningId(candidate.providerAssetId), digest: stored.originalBlob.digest, mime: 'image/png', role: 'screening-candidate', bytes, storedImage: { storageRef: stored.originalBlob.storageRef, byteLength: stored.originalBlob.byteLength } }
        } catch (error) { preparationFailure ??= { error }; throw error }
      })))
      ctx.signal.throwIfAborted()
      const failed = prepared.find(result => result.status === 'rejected')
      if (failed?.status === 'rejected') throw failed.reason
      const images = [...prepared.flatMap(result => result.status === 'fulfilled' ? [result.value] : []), ...screenReferences]
      const bundleInput: VisionInput = { requestId, taskBrief, rules, images, ...(quality?.version === 5 ? { cropReadiness: quality.cropReadiness } : {}), ...(screeningPolicy ? { screeningPolicy } : {}) }
      const bundle = toJson(vision.describeRequest(bundleInput, 'screen'))
      return ctx.request('vision', bundle, (signal, recordMetadata, previous) => {
        const attemptInput = previous && ctx.visionSession ? { ...bundleInput, requestId: `${bundleInput.requestId}:retry:${previous.requestId}` } : bundleInput
        return vision.screen(attemptInput, visionBounds(ctx.spec.config, ctx, signal, recordMetadata))
      })
    }
    const adaptive = !!ctx.visualOperation && !!ctx.refineSearch && !!quality && quality.version >= 4
    const untried = (page: SearchScreeningCheckpoint['pages'][number]) => !page.exhausted && page.cursor === null && !page.ids.length
    const directionIds = (index: number) => adaptive
      ? [...state.queryCandidates[index]!, ...Object.entries(state.sourceRoots ?? {}).filter(([, root]) => root === index).map(([id]) => id)]
      : state.queryCandidates[index]!
    const revisedPageConsumed = () => state.revisedProbe !== undefined && !untried(state.pages[state.revisedProbe]!)
    let pageCommit = Promise.resolve()
    const fetchAgentPage = async (index: number, pageSize: number) => {
      const page = state.pages[index]!, cursor = page.cursor, query = input.queries[index]!
      const work = async (operationSignal: AbortSignal) => {
        const found = await ctx.request('search', toJson({ query, cursor, providerId: owner.providerId, pageSize, ...(sourceFilters ? { sourceFilters } : {}) }), signal => source.search({ query, pageSize, ...(sourceFilters ?? {}) }, cursor, { ...requestBounds(ctx.spec.config, ctx), signal: AbortSignal.any([signal, operationSignal]), seenCursors: page.seenCursors }), result => ({ providerAssetIds: result.items.map(item => item.providerAssetId), nextCursor: result.nextCursor }))
        if (found.nextCursor && (found.nextCursor === cursor || page.seenCursors.includes(found.nextCursor))) throw new MediaError('source-continuation-invalid', 'retrieving', false, 'The source repeated its continuation.', 'Start a new search after checking the source.')
        const orderedItems = orderPageItems(found.items)
        // Detached network results enter the shared candidate state in one serial commit.
        pageCommit = pageCommit.then(async () => {
          ctx.signal.throwIfAborted()
          if (cursor) page.seenCursors.push(cursor)
          page.pageCursor = cursor; page.cursor = found.nextCursor; page.exhausted = found.nextCursor === null
          page.ids = orderedItems.map(item => item.providerAssetId)
          const sourceYield = sourceYields?.[index]
          if (sourceYield && !page.ids.length) { sourceYield.examinedPages++; sourceYield.lastPageEligible = 0 }
          rememberPage(orderedItems)
          await save([], 'retrieving')
        })
        await pageCommit
      }
      try {
        await ctx.visualOperation!({ requestId: `search-page:${contentDigest({ runId: ctx.runId, query, cursor })}`, target: { kind: 'direction', query, cursor }, stage: 'retrieving', label: `方向 ${index + 1} · ${query}`, summary: 'Execute only this frozen direction and cursor. The Host saves stable page identities before acknowledging completion.' }, work)
      } catch (error) {
        if (fatal(error)) throw error
        pageCommit = pageCommit.then(async () => {
          page.exhausted = true; page.ids = []; state.failedQueries++
          state.issues.push({ candidateId: query, stage: 'lookup', category: 'technical', code: safeFailure(error).code })
          await save([], 'retrieving')
        })
        await pageCommit
        if (sourceUnavailableCodes.includes(safeFailure(error).code)) throw error
      }
    }
    const isPositiveReference = (ref: VisionImage): boolean => {
      try {
        const parsed = z.object({ role: z.string(), importedRole: z.string().optional() }).safeParse(JSON.parse(ref.role))
        if (!parsed.success) return true
        return parsed.data.role !== 'negative' && parsed.data.importedRole !== 'negative'
      } catch { return !ref.role.includes('negative') }
    }
    const seedVisualSearch = async () => {
      const ref = referenceViews.find(item => item.bytes?.byteLength && isPositiveReference(item))
      if (!quality || quality.version < 4 || typeof source.searchByImage !== 'function' || state.visualSearchDone || state.sourceLimited || !ref?.bytes?.byteLength || ctx.ledger.snapshot().search >= ctx.spec.config.limits.maxSearchPages) return
      try {
        const bytes = await sharp(ref.bytes).autoOrient().resize({ width: 256, height: 256, fit: 'outside' }).toColourspace('srgb').jpeg({ quality: 80 }).toBuffer()
        const page = await ctx.request('search', toJson({ operation: 'visual-search', referenceImageId: ref.imageVersionId, providerId: owner.providerId, pageSize: qualityPageSize }), signal => source.searchByImage!({ bytes, mime: 'image/jpeg' }, qualityPageSize, { ...requestBounds(ctx.spec.config, ctx), signal }), result => ({ providerAssetIds: result.items.map(item => item.providerAssetId), nextCursor: result.nextCursor }))
        const ordered = orderPageItems(page.items)
        rememberPage(ordered)
        const visualCap = Math.max(1, Math.min(10, policy.candidatePoolSize > qualityPageSize ? policy.candidatePoolSize - qualityPageSize : Math.floor(policy.candidatePoolSize / 2)))
        const queuedIds = new Set((state.relatedQueue ?? []).map(item => item.providerAssetId))
        state.visualAllowance = { remaining: visualCap, photographers: [] }
        for (const item of ordered) {
          if (state.seenIds.includes(item.providerAssetId) || queuedIds.has(item.providerAssetId) || !admissibleOrientation(item)) continue
          ;(state.relatedQueue ??= []).push({ providerAssetId: item.providerAssetId, queryIndex: 0, pageCursor: null, origin: 'visual' })
          queuedIds.add(item.providerAssetId)
        }
        state.visualSearchDone = true
        await save([], 'retrieving')
      } catch (error) {
        if (fatal(error)) throw error
        const failure = safeFailure(error)
        state.issues.push({ candidateId: ref.imageVersionId, stage: 'lookup', category: 'technical', code: failure.code })
        if (!failure.retryable) state.visualSearchDone = true
        await save([], 'retrieving')
        if (sourceUnavailableCodes.includes(failure.code)) throw error
      }
    }
    const fillPool = async (limit: number) => {
      await seedVisualSearch()
      if (!state.pool) { state.pool = { sequence: state.nextPool++, candidates: [], filled: false }; await save([], 'retrieving') }
      const pool = state.pool
      const latestReviews = new Map<string, Assessment>()
      for (const assessment of quality ? directionAssessments() : deps.domain.repository.list('assessment')) {
        if (assessment.runId === ctx.runId && (assessment.stage === 'final' || !latestReviews.has(assessment.imageVersionId))) latestReviews.set(assessment.imageVersionId, assessment)
      }
      const assessments = [...latestReviews.values()].filter(item => item.technicalStatus === 'completed' && item.verdict !== 'needs-review')
      const reviewedImages = new Set(assessments.map(item => item.imageVersionId)), qualified = selections()
      const rankingEvidence = quality ? { qualifiedImageIds: adaptive ? [] : assessments.filter(item => searchCandidateEligible(item, standard.recipe, quality)).map(item => item.imageVersionId) } : {}
      const admitCandidate = (id: string, queryIndex: number, pageCursor: string | null, origin: Candidate['origin'] = 'keyword'): boolean => {
        if (!state.seenIds.includes(id)) {
          if (state.seenIds.length >= ctx.spec.config.limits.maxCandidates) { state.sourceLimited = true; pool.filled = true; return false }
          state.seenIds.push(id)
          const excluded = sourceExclusion(exclusions, { ...owner, providerAssetId: id })
          const location = locations.get(id)
          const photographer = location?.photographer ?? state.photographerByAssetId?.[id]
          const photographerCount = origin === 'keyword' && quality && quality.version >= 4 && photographer
            ? pool.candidates.filter(existing => (locations.get(existing.providerAssetId)?.photographer ?? state.photographerByAssetId?.[existing.providerAssetId]) === photographer).length
            : 0
          if (excluded) state.excluded[id] = excluded
          else if ((!preview || ctx.spec.fixed.wallpaperAuto === true || ctx.spec.fixed.directCropAuto === true) && location && (location.originalUnavailable || !location.originalUrl && !source.config.lookup || exceedsImageLimits(location, ctx.spec.config.limits))) {
            state.issues.push({ candidateId: id, stage: 'download', category: 'unavailable', code: location.originalUnavailable ? 'source-original-restricted' : 'source-original-unavailable' })
          } else if (photographerCount < 2 && admissibleOrientation(location)) {
            pool.candidates.push({ providerAssetId: id, queryIndex, pageCursor, origin })
            if (origin === 'keyword') state.queryCandidates[queryIndex]?.push(id)
            state.candidateCount++
            return true
          }
        }
        return false
      }
      const drainRelated = async () => {
        if (!state.relatedQueue?.length) return
        while (state.relatedQueue?.length && pool.candidates.length < limit) {
          ctx.signal.throwIfAborted()
          const rel = state.relatedQueue.shift()!
          const allowance = rel.origin === 'visual' ? state.visualAllowance : undefined
          const photographer = state.photographerByAssetId?.[rel.providerAssetId]
          if (allowance && (allowance.remaining === 0 || photographer && allowance.photographers.includes(photographer))) continue
          if (admitCandidate(rel.providerAssetId, rel.queryIndex, rel.pageCursor, rel.origin ?? 'related') && allowance) {
            ;(state.sourceRoots ??= {})[rel.providerAssetId] = 'visual'
            allowance.remaining--
            if (photographer) allowance.photographers.push(photographer)
          }
          if (pool.filled) break
        }
        await save([], 'retrieving')
      }
      await drainRelated()
      while (!pool.filled && pool.candidates.length < limit) {
        ctx.signal.throwIfAborted()
        if (adaptive && !state.pages.some(page => page.ids.length) && (!state.pages.some(untried) || revisedPageConsumed() || state.revisedFollowup !== undefined)) {
          if (pool.candidates.some(pendingReview)) { pool.filled = true; break }
          if (rankSearchCandidates(finalAssessments(), standard.recipe, quality).length >= input.targetCount && await selectBest()) { pool.filled = true; break }
          if (await refineDirections()) {
            await drainRelated()
            continue
          }
        }
        if (ctx.visualOperation && !state.pages.some(page => page.ids.length)) {
          const remainingPages = ctx.spec.config.limits.maxSearchPages - ctx.ledger.snapshot().search
          const directions: number[] = []
          const probing = adaptive && state.pages.some(untried)
          const probe = state.revisedProbe
          const remaining = state.pages.flatMap((page, index) => {
            if (page.exhausted || probing && (!untried(page) || probe !== undefined && index !== probe)) return []
            const ids = directionIds(index)
            return [{ index, ids, done: ids.filter(id => state.deepDone.includes(id) || adaptive && state.screened[id]?.decision === 'obvious-reject'), empty: page.seenCursors.length > 0, ...(sourceYields ? { sourceYield: sourceYields[index]! } : {}) }]
          })
          while (remaining.length) {
            const next = chooseSearchQuery({ pages: remaining, nextQuery: state.nextQuery, queryCount: input.queries.length, imageId: id => state.importedImages[id], assessments, selections: qualified, ...rankingEvidence })!
            directions.push(next); remaining.splice(remaining.findIndex(page => page.index === next), 1)
          }
          const room = policy.candidatePoolSize - pool.candidates.length
          const slots = Math.min(ctx.spec.config.limits.maxConcurrentRequests, ctx.spec.config.limits.maxBatchSubagents, remainingPages, directions.length, quality ? (room > 0 && room < qualityPageSize ? 1 : Math.floor(room / qualityPageSize)) : room)
          // Buffered positions plus the current pool remain within one shared pool bound.
          const pageSize = quality ? qualityPageSize : Math.min(ctx.spec.config.limits.pageSize, Math.floor(room / Math.max(1, slots)))
          if (quality && slots === 0) { pool.filled = true; state.sourceLimited ||= remainingPages <= 0; break }
          if (slots > 0 && pageSize > 0) {
            const pages = await Promise.allSettled(directions.slice(0, slots).map(index => fetchAgentPage(index, pageSize)))
            const failed = pages.find(result => result.status === 'rejected')
            if (failed?.status === 'rejected') throw failed.reason
            if (adaptive && !state.pages.some(page => page.ids.length)) continue
          }
        }
        const canSearch = ctx.ledger.snapshot().search < ctx.spec.config.limits.maxSearchPages
        // Consume paid-for positions before another page request. Page yield is final only after the buffer drains.
        const available = state.pages.flatMap((page, index) => {
          if (!page.ids.length && (page.exhausted || !canSearch)) return []
          const sourceYield = sourceYields?.[index]
          const ids = directionIds(index)
          return [{ index, ids: [...new Set([...ids, ...page.ids])], done: ids.filter(id => state.screened[id]?.decision === 'obvious-reject' || reviewedImages.has(state.importedImages[id] ?? '')), empty: !page.ids.length && page.seenCursors.length > 0, ...(sourceYield ? { sourceYield } : {}) }]
        })
        const choose = (pages: typeof available) => chooseSearchQuery({ pages, nextQuery: state.nextQuery, queryCount: input.queries.length, imageId: id => state.importedImages[id], assessments, selections: qualified, ...rankingEvidence })
        const buffered = quality ? choose(available.filter(page => state.pages[page.index]!.ids.length)) : schedule || ctx.visualOperation ? state.pages.findIndex(page => page.ids.length > 0) : -1
        const index = buffered !== undefined && buffered >= 0 ? buffered : choose(available)
        if (index === undefined) { if (state.pages.some(page => !page.exhausted)) state.sourceLimited = true; pool.filled = true; break }
        const page = state.pages[index]!, sourceYield = sourceYields?.[index]
        if (!page.ids.length) {
          if (ctx.visualOperation) { await fetchAgentPage(index, quality ? qualityPageSize : Math.min(ctx.spec.config.limits.pageSize, policy.candidatePoolSize - pool.candidates.length)); continue }
          try {
            const cursor = page.cursor
            const found = await ctx.request('search', toJson({ query: input.queries[index], cursor, providerId: owner.providerId, ...(sourceFilters ? { sourceFilters } : {}) }), signal => source.search({ query: input.queries[index]!, pageSize: ctx.spec.config.limits.pageSize, ...(sourceFilters ?? {}) }, cursor, { ...requestBounds(ctx.spec.config, ctx), signal, seenCursors: page.seenCursors }), result => ({ providerAssetIds: result.items.map(item => item.providerAssetId), nextCursor: result.nextCursor }))
            if (found.nextCursor && (found.nextCursor === cursor || page.seenCursors.includes(found.nextCursor))) throw new MediaError('source-continuation-invalid', 'retrieving', false, 'The source repeated its continuation.', 'Start a new search after checking the source.')
            const orderedItems = orderPageItems(found.items)
            if (cursor) page.seenCursors.push(cursor)
            page.pageCursor = cursor; page.cursor = found.nextCursor; page.exhausted = found.nextCursor === null
            page.ids = orderedItems.map(item => item.providerAssetId)
            if (sourceYield && !page.ids.length) { sourceYield.examinedPages++; sourceYield.lastPageEligible = 0 }
            rememberPage(orderedItems)
            // Persist the returned page identities and next cursor before consuming any candidate.
            await save([], 'retrieving')
          } catch (error) {
            if (fatal(error)) throw error
            page.exhausted = true; page.ids = []; state.failedQueries++
            state.issues.push({ candidateId: input.queries[index]!, stage: 'lookup', category: 'technical', code: safeFailure(error).code })
            state.nextQuery = (index + 1) % input.queries.length; await save([], 'retrieving')
            if (sourceUnavailableCodes.includes(safeFailure(error).code)) throw error
            continue
          }
        }
        const id = page.ids[0]
        if (id === undefined) { state.nextQuery = (index + 1) % input.queries.length; continue }
        const admitted = admitCandidate(id, index, page.pageCursor)
        if (admitted && sourceYield) sourceYield.pendingEligible++
        if (pool.filled && state.sourceLimited) break
        page.ids.shift(); state.nextQuery = (index + 1) % input.queries.length
        if (sourceYield && !page.ids.length) {
          sourceYield.examinedPages++; sourceYield.lastPageEligible = sourceYield.pendingEligible
          sourceYield.eligibleCandidates += sourceYield.pendingEligible; sourceYield.pendingEligible = 0
        }
        await save([], 'retrieving')
      }
      pool.filled ||= pool.candidates.length >= policy.candidatePoolSize
      await save()
    }
    const importCandidate = async (candidate: Candidate): Promise<ImageVersion | undefined> => {
      const existing = state.importedImages[candidate.providerAssetId]
      if (existing) return deps.domain.authorizedImage(existing, actor).image
      let item = await locate(candidate)
      if (preview && ctx.spec.fixed.wallpaperAuto === true) {
        if (!item.originalUrl && !item.originalUnavailable && source.config.lookup) item = await lookup(candidate)
        if (item.originalUnavailable || !item.originalUrl || exceedsImageLimits(item, ctx.spec.config.limits)) {
          state.issues.push({ candidateId: candidate.providerAssetId, stage: 'download', category: 'unavailable', code: item.originalUnavailable ? 'source-original-restricted' : 'source-original-unavailable' })
          return undefined
        }
      }
      if (preview) {
        const dimensions = z.object({ width: z.number().int().positive(), height: z.number().int().positive() }).parse(item)
        const base = { schemaVersion: 1, profileId: actor.profileId, createdAt: new Date().toISOString() }
        const asset = assetSchema.parse({ ...base, id: randomUUID(), kind: 'asset', familyId: `remote-unsplash:${contentDigest(candidate.providerAssetId).slice(10)}`, source: { kind: 'provider', ...owner, providerAssetId: candidate.providerAssetId, description: candidate.providerAssetId, obtainedAt: base.createdAt }, access: actor.sessionId ? { kind: 'session-run', sessionId: actor.sessionId } : { kind: 'profile-library' }, exportPermission: 'references-only', groupingStatus: 'unreviewed' })
        const image = imageVersionSchema.parse({ ...base, id: randomUUID(), kind: 'imageVersion', assetId: asset.id, versionKind: 'remote-reference', blob: remoteReferenceBlob({ providerId: 'unsplash', photoId: candidate.providerAssetId, accountId: owner.accountIdentity, url: item.previewUrl, thumbnailUrl: item.thumbnailUrl ?? item.previewUrl }), geometry: { ...dimensions, colorSpace: 'unverified', processorVersion: 'unsplash-url-reference-v1' } })
        state.importedImages[candidate.providerAssetId] = image.id; await save([asset, image], 'reviewing')
        return image
      }
      if (!item.originalUrl && !item.originalUnavailable && source.config.lookup) item = await lookup(candidate)
      if (!item.originalUrl || item.originalUnavailable || exceedsImageLimits(item, ctx.spec.config.limits)) {
        state.issues.push({ candidateId: candidate.providerAssetId, stage: 'download', category: 'unavailable', code: item.originalUnavailable ? 'source-original-restricted' : 'source-original-unavailable' })
        return undefined
      }
      const response = await download(candidate, item.originalUrl, 'source-original')
      const imported = await deps.files.importBytes(response.bytes, response.headers['content-type'], ctx.signal)
      const created = importedRecords(actor.profileId, actor, imported, { kind: 'provider', ...owner, providerAssetId: candidate.providerAssetId, description: candidate.providerAssetId, obtainedAt: new Date().toISOString() })
      const excluded = imageExclusion(exclusions, created.image, created.asset)
      if (excluded) { state.excluded[candidate.providerAssetId] = excluded; return undefined }
      if (state.seenDigests.includes(created.image.blob.digest)) return undefined
      state.seenDigests.push(created.image.blob.digest); state.importedImages[candidate.providerAssetId] = created.image.id
      await save(created.records, 'reviewing')
      return created.image
    }
    const failedAssessment = (image: ImageVersion, failure: ReturnType<typeof safeFailure>, firstReview?: string) => assessmentSchema.parse({ schemaVersion: 1, profileId: actor.profileId, id: randomUUID(), createdAt: new Date().toISOString(), kind: 'assessment', imageVersionId: image.id, runId: ctx.runId, stage: 'final', standard: { kind: standard.kind, id: standard.id, contentDigest: standard.contentDigest }, recipeId: standard.recipe.id, reviewBundleId: randomUUID(), technicalStatus: 'failed', ruleResults: [], cropPotential: 'unknown', preferenceScores: {}, data: toJson({ error: failure, reviewQueueReasons: ['technical-failure'], ...(firstReview === undefined ? {} : { searchQuality: { firstReview, independentReview: null, disagreements: [] } }) }) })
    const deepReview = async (candidate: Candidate): Promise<{ image: ImageVersion; assessment: Assessment } | undefined> => {
      let image: ImageVersion | undefined
      let checkingOriginal = false
      try {
        image = await importCandidate(candidate)
        if (!image) return undefined
        const asset = deps.domain.authorizedImage(image.id, actor).asset
        const subject = original ? { ...image, blob: asset.originalBlob! } : image
        if (!preview) {
          const prior = deps.domain.repository.list('assessment').find(item => item.runId === ctx.runId && item.imageVersionId === image!.id && item.stage === 'source')
          const sourceReview = prior ?? (await reviewImage({ ...deps, vision }, ctx, subject, standard, 'source')).assessment
          if (!prior) await save([sourceReview], 'reviewing')
          if (sourceReview.technicalStatus !== 'completed' || sourceReview.verdict !== 'pass') return undefined
          if (!original) { if (sourceReview.cropPotential !== 'infeasible') await deps.crop(ctx, [image.id]); return undefined }
        }
        const prior = deps.domain.repository.list('assessment').find(item => item.runId === ctx.runId && item.imageVersionId === image!.id && item.stage === 'final')
        const verifiedPreview = prior ? undefined : await previewPixels?.subject(image)
        if (!prior && previewPixels && !verifiedPreview) return undefined
        const assessment = prior ?? (await reviewImage({ ...deps, vision, ...(quality?.version === 5 ? { cropReadiness: quality.cropReadiness } : {}), ...(verifiedPreview ? { subject: verifiedPreview } : {}), ...(quality && quality.version >= 2 ? { referenceViews, searchReview: { phase: 'initial' as const, ...(quality.version >= 4 ? { evidenceVersion: 3 as const } : quality.version === 3 ? { evidenceVersion: 2 as const } : {}) } } : {}) }, ctx, subject, standard, 'final')).assessment
        if (!prior) await save([assessment], 'reviewing')
        if (preview && ctx.spec.fixed.directCropAuto === true && assessment.verdict === 'pass') {
          checkingOriginal = true
          const location = await lookup(candidate)
          if (location.originalUnavailable || !location.originalUrl || exceedsImageLimits(location, ctx.spec.config.limits)) {
            state.issues.push({ candidateId: candidate.providerAssetId, imageVersionId: image.id, stage: 'download', category: 'unavailable', code: location.originalUnavailable ? 'source-original-restricted' : 'source-original-unavailable' })
            await save([], 'reviewing'); return undefined
          }
          deps.originals?.remember(image.id, candidate.providerAssetId, location.originalUrl)
        }
        return { image, assessment }
      } catch (error) {
        if (fatal(error)) throw error
        const failure = safeFailure(error)
        state.issues.push({ candidateId: candidate.providerAssetId, stage: checkingOriginal ? 'lookup' : image ? 'final' : 'import', category: 'technical', code: failure.code, ...(image ? { imageVersionId: image.id } : {}) })
        if (image) await save([failedAssessment(image, failure)], 'reviewing')
        return undefined
      }
    }
    const expandRelatedSeeds = async (pageLimit = 2, selectedOnly?: ReadonlySet<string>): Promise<boolean> => {
      if (!quality || quality.version < 4 || typeof source.related !== 'function' || state.sourceLimited || ctx.ledger.snapshot().search >= ctx.spec.config.limits.maxSearchPages || state.relatedQueue?.length) return false
      const seedThreshold = Math.max(0.6, quality.minSimilarity ?? 0.55)
      const expanded = new Set(state.relatedExpandedIds ?? [])
      const imageToProvider = new Map(Object.entries(state.importedImages).map(([providerAssetId, imageVersionId]) => [imageVersionId, providerAssetId]))
      const providerQuery = new Map<string, number>()
      state.queryCandidates.forEach((ids, queryIndex) => { for (const id of ids) providerQuery.set(id, queryIndex) })
      // A challenged seed may still lead to a useful neighbouring photo. Only the neighbour's own reviews qualify it.
      const candidates = adaptive && !selectedOnly ? deps.domain.repository.list('assessment').filter(item => item.runId === ctx.runId && item.stage === 'final') : finalAssessments()
      const considered = new Set<string>(expanded)
      const seeds = rankSearchCandidates(candidates, standard.recipe, quality)
        .filter(item => (!selectedOnly || selectedOnly.has(item.imageVersionId)) && searchSimilarity(item, standard.recipe) >= seedThreshold)
        .flatMap(item => {
          const providerAssetId = imageToProvider.get(item.imageVersionId)
          if (!providerAssetId || considered.has(providerAssetId)) return []
          considered.add(providerAssetId)
          const root = providerQuery.get(providerAssetId) ?? state.sourceRoots?.[providerAssetId] ?? 'unknown'
          return [{ providerAssetId, root, queryIndex: typeof root === 'number' ? root : 0 }]
        })
        .slice(0, Math.min(pageLimit, ctx.spec.config.limits.maxSearchPages - ctx.ledger.snapshot().search))
      if (!seeds.length) return false
      let queued = 0
      for (const seed of seeds) {
        if (ctx.ledger.snapshot().search >= ctx.spec.config.limits.maxSearchPages) break
        expanded.add(seed.providerAssetId)
        try {
          const page = await ctx.request('search', toJson({ operation: 'related', photoId: seed.providerAssetId, providerId: owner.providerId, pageSize: qualityPageSize }), signal => source.related!(seed.providerAssetId, null, qualityPageSize, { ...requestBounds(ctx.spec.config, ctx), signal }), result => ({ providerAssetIds: result.items.map(item => item.providerAssetId), nextCursor: result.nextCursor }))
          const ordered = orderPageItems(page.items)
          rememberPage(ordered)
          const seedPhotographer = locations.get(seed.providerAssetId)?.photographer ?? state.photographerByAssetId?.[seed.providerAssetId]
          const queuedIds = new Set((state.relatedQueue ?? []).map(item => item.providerAssetId))
          for (const item of ordered) {
            if (state.seenIds.includes(item.providerAssetId) || queuedIds.has(item.providerAssetId) || !admissibleOrientation(item)) continue
            if (seedPhotographer && item.photographer === seedPhotographer) continue
            ;(state.relatedQueue ??= []).push({ providerAssetId: item.providerAssetId, queryIndex: seed.queryIndex, pageCursor: null, origin: 'related' })
            ;(state.sourceRoots ??= {})[item.providerAssetId] = seed.root
            queuedIds.add(item.providerAssetId)
            queued++
          }
        } catch (error) {
          if (fatal(error)) throw error
          state.issues.push({ candidateId: seed.providerAssetId, stage: 'lookup', category: 'technical', code: safeFailure(error).code })
          if (sourceUnavailableCodes.includes(safeFailure(error).code)) throw error
        }
      }
      state.relatedExpandedIds = [...expanded]
      if (queued > 0 && state.pool?.filled) delete state.pool
      await save([], 'retrieving')
      return queued > 0
    }
    const refineDirections = async (): Promise<boolean> => {
      if (!adaptive && await expandRelatedSeeds()) return true
      if (adaptive && state.relatedQueue?.length) return false
      if (!ctx.refineSearch || state.sourceLimited || ctx.ledger.snapshot().search >= ctx.spec.config.limits.maxSearchPages) return false
      // Use paid-for positions and untried planned directions before asking for another plan.
      if (state.pages.some(page => page.ids.length > 0) || state.pages.some(untried) && !(adaptive && (revisedPageConsumed() || state.revisedFollowup !== undefined))) return false
      const assessments = directionAssessments()
      const selected = new Set(selections().map(row => row.imageVersionId))
      const eligible = adaptive ? rankSearchCandidates(finalAssessments(), standard.recipe, quality) : assessments.filter(item => quality ? searchCandidateEligible(item, standard.recipe, quality) : item.verdict === 'pass')
      const challenged = assessments.filter(row => z.object({ searchQuality: z.json().optional() }).parse(row.data).searchQuality !== undefined)
      const completed = assessments.filter(row => row.technicalStatus === 'completed').length
      const evidence = [completed, Object.keys(state.screened).length, challenged.length, state.pages.filter(page => !untried(page)).length].join(':')
      if (adaptive) {
        if (selected.size >= input.targetCount) return false
        if (state.revisedProbe !== undefined) {
          delete state.revisedProbe
          if (state.pages.some(untried)) state.revisedFollowup = 'selected-seed'
          if (await expandRelatedSeeds(1)) return true
        }
        if (state.revisedFollowup !== undefined) {
          if (state.revisedFollowup === 'selected-seed') {
            state.revisedFollowup = 'review-neighbours'
            if (await expandRelatedSeeds(1, selected)) return true
          }
          delete state.revisedFollowup
          await save()
          if (state.pages.some(untried)) return false
        }
        if (eligible.length >= input.targetCount) return false
        const underperforming = eligible.length === 0 || challenged.some(row => !searchCandidateEligible(row, standard.recipe, quality))
        if (evidence === state.lastFeedbackEvidence) return expandRelatedSeeds(1)
        if (!underperforming) {
          if (await expandRelatedSeeds(1)) return true
          if (state.pages.some(page => !page.exhausted)) return false
        }
      }
      const extra = await ctx.refineSearch(toJson({ qualified: adaptive ? selected.size : quality ? eligible.length : selected.size,
        ...(adaptive ? { provisional: eligible.filter(row => !selected.has(row.imageVersionId)).length, remainingPages: ctx.spec.config.limits.maxSearchPages - ctx.ledger.snapshot().search,
          visualQualified: Object.entries(state.sourceRoots ?? {}).filter(([id, root]) => root === 'visual' && selected.has(state.importedImages[id]!)).length } : {}), targetCount: input.targetCount, screenedRejected: Object.values(state.screened).filter(item => item.decision === 'obvious-reject').length, deepReviewed: completed,
        directions: input.queries.map((query, index) => {
          const descendants = adaptive ? new Set(Object.entries(state.sourceRoots ?? {}).filter(([, root]) => root === index).flatMap(([id]) => state.importedImages[id] ? [state.importedImages[id]!] : [])) : new Set<string>()
          const ids = new Set([...state.queryCandidates[index]!.map(id => state.importedImages[id]), ...descendants])
          const reviewed = assessments.filter(item => ids.has(item.imageVersionId))
          return { query, candidates: state.queryCandidates[index]!.length, reviewed: reviewed.length, qualified: reviewed.filter(item => adaptive ? selected.has(item.imageVersionId) : quality ? searchCandidateEligible(item, standard.recipe, quality) : item.verdict === 'pass').length,
            ...(adaptive ? { relatedReviewed: reviewed.filter(row => descendants.has(row.imageVersionId)).length, relatedQualified: [...descendants].filter(id => selected.has(id)).length } : {}),
            failures: reviewed.flatMap(item => item.ruleResults.filter(result => result.result === 'violated' || result.result === 'unknown').map(result => ({ ruleId: result.ruleId, result: result.result, reason: result.reason }))).slice(0, policy.batchSize),
            similarities: reviewed.map(item => searchSimilarity(item, standard.recipe)) }
        }), issues: state.issues.map(issue => ({ code: issue.code, stage: issue.stage })) }))
      if (adaptive) {
        state.lastFeedbackEvidence = evidence
        if (extra.length) state.revisedProbe = input.queries.length
      }
      for (const query of extra) {
        input.queries.push(query); state.pages.push({ cursor: null, pageCursor: null, seenCursors: [], ids: [], exhausted: false }); state.queryCandidates.push([])
        sourceYields?.push({ examinedPages: 0, eligibleCandidates: 0, lastPageEligible: 0, pendingEligible: 0 })
      }
      if (!extra.length) {
        if (!adaptive) return false
        await save()
        return expandRelatedSeeds(1)
      }
      state.nextQuery = input.queries.length - extra.length
      if (!quality || state.pool?.filled) delete state.pool
      await save()
      return true
    }
    const selectBest = async (allowIndependent = true) => {
      if (!quality) return false
      const skipped = new Set<string>()
      let boundaryReviews = finalAssessments().filter(item => {
        const review = z.object({ searchQuality: z.object({ independentReview: z.string().nullable() }).optional() }).parse(item.data).searchQuality
        return review !== undefined && (review.independentReview !== null || item.technicalStatus === 'failed')
      }).length
      type IndependentResult = { assessment: Assessment } & ({ kind: 'reviewed'; second: Assessment } | { kind: 'skipped' } | { kind: 'failed'; error: unknown })
      const inFlight = new Map<string, Promise<IndependentResult>>()
      let exhausted: { error: unknown } | undefined
      try {
        for (;;) {
          const selected = new Set(selections().map(item => item.imageVersionId))
          const pixels = new Set([...selected].map(id => previewPixels ? previewPixels.identity(id) : id))
          const providerByImage = new Map(Object.entries(state.importedImages).map(([providerAssetId, imageVersionId]) => [imageVersionId, providerAssetId]))
          const photographerOf = (imageVersionId: string) => {
            const providerAssetId = providerByImage.get(imageVersionId)
            return providerAssetId ? locations.get(providerAssetId)?.photographer ?? state.photographerByAssetId?.[providerAssetId] : undefined
          }
          const selectedPhotographers = new Set([...selected].flatMap(id => { const p = photographerOf(id); return p ? [p] : [] }))
          const eligibleRanked = rankSearchCandidates(finalAssessments(), standard.recipe, quality).filter(item => {
            if (selected.has(item.imageVersionId) || skipped.has(item.imageVersionId)) return false
            const identity = previewPixels ? previewPixels.identity(item.imageVersionId) : item.imageVersionId
            if (pixels.has(identity)) return false
            pixels.add(identity); return true
          })
          const remainingSlots = input.targetCount - selected.size
          const diverse: Assessment[] = [], repeats: Assessment[] = []
          for (const item of eligibleRanked) {
            const photographer = photographerOf(item.imageVersionId)
            if (quality.version >= 4 && photographer && selectedPhotographers.has(photographer)) repeats.push(item)
            else { if (photographer) selectedPhotographers.add(photographer); diverse.push(item) }
          }
          const ranked = [...diverse, ...repeats].slice(0, remainingSlots)
          const requiredRuleIds = new Set(standard.rules.filter(rule => rule.strength === 'required').map(rule => rule.ruleId))
          const requiresReview = (item: Assessment) => (quality.version >= 2 && quality.version < 4 || searchNeedsIndependentReview(item, standard.recipe, quality.boundaryScore)) && z.object({ searchQuality: z.json().optional() }).parse(item.data).searchQuality === undefined
          const records: CuratorRecord[] = []
          for (const item of ranked.filter(item => !requiresReview(item))) {
            if (previewPixels && !previewPixels.admit(item.imageVersionId)) { skipped.add(item.imageVersionId); continue }
            records.push(selectionSchema.parse({ schemaVersion: 1, profileId: actor.profileId, id: `selection-${contentDigest({ runId: ctx.runId, imageId: item.imageVersionId, output: preview ? 'preview' : 'original' }).slice(10, 50)}`, createdAt: new Date().toISOString(), kind: 'selection', runId: ctx.runId, imageVersionId: item.imageVersionId, assessmentId: item.id, qualification: 'auto-qualified', rank: selected.size + records.length, warnings: item.ruleResults.filter(result => result.result === 'violated').map(result => `preferred-rule:${result.ruleId}`) }))
          }
          if (records.length) {
            if (selected.size + records.length >= input.targetCount) publicLocations.clear()
            await save(records, 'reviewing')
            continue
          }
          for (const assessment of ranked.filter(item => !exhausted && requiresReview(item) && !inFlight.has(item.imageVersionId))) {
            if (inFlight.size >= ctx.spec.config.limits.maxConcurrentRequests) break
            if (!allowIndependent || ctx.ledger.visionLimit() !== null && boundaryReviews >= quality.maxBoundaryReviews || ctx.ledger.remainingVision() <= 0) {
              await save([reconcileSearchReviews(assessment, undefined, standard.recipe, requiredRuleIds, quality)], 'reviewing')
              continue
            }
            boundaryReviews++
            inFlight.set(assessment.imageVersionId, (async (): Promise<IndependentResult> => {
              try {
                const { image, asset } = deps.domain.authorizedImage(assessment.imageVersionId, actor)
                const subject = previewPixels ? await previewPixels.subject(image) : undefined
                if (previewPixels && !subject) return { kind: 'skipped', assessment }
                const reviewedImage = original ? { ...image, blob: asset.originalBlob! } : image
                const searchReview: VisionInput['searchReview'] = quality.version >= 2 ? { phase: 'challenge', ...(quality.version >= 4 ? { evidenceVersion: 3 as const } : quality.version === 3 ? { evidenceVersion: 2 as const } : {}), firstReview: { ruleResults: assessment.ruleResults, evidence: z.object({ searchEvidence: storedSearchReviewEvidenceSchema }).parse(assessment.data).searchEvidence } } : undefined
                const second = (await reviewImage({ ...deps, vision, ...(quality.version === 5 ? { cropReadiness: quality.cropReadiness } : {}), reviewPurpose: 'search-independent', ...(subject ? { subject } : {}), ...(searchReview ? { referenceViews, searchReview } : {}) }, ctx, reviewedImage, standard, 'final')).assessment
                return { kind: 'reviewed', assessment, second }
              } catch (error) { return { kind: 'failed', assessment, error } }
            })())
          }
          if (!inFlight.size) {
            if (exhausted) throw exhausted.error
            return selections().length >= input.targetCount
          }
          const result = await Promise.race(inFlight.values())
          inFlight.delete(result.assessment.imageVersionId)
          if (result.kind === 'skipped') { skipped.add(result.assessment.imageVersionId); continue }
          if (result.kind === 'reviewed') { await save([reconcileSearchReviews(result.assessment, result.second, standard.recipe, requiredRuleIds, quality)], 'reviewing'); continue }
          if (fatal(result.error)) {
            if (safeFailure(result.error).code !== 'budget-exhausted') throw result.error
            exhausted = { error: result.error }
            continue
          }
          const { image, asset } = deps.domain.authorizedImage(result.assessment.imageVersionId, actor)
          if (asset.source.kind !== 'provider') throw new CuratorError('reference-unavailable', 'search-independent', 'The reviewed search image has no provider identity.')
          const failure = safeFailure(result.error)
          state.issues.push({ candidateId: asset.source.providerAssetId, imageVersionId: image.id, stage: 'final', category: 'technical', code: failure.code })
          await save([failedAssessment(image, failure, result.assessment.reviewBundleId)], 'reviewing')
        }
      } finally { await Promise.allSettled(inFlight.values()) }
    }
    const extendQualityWindow = () => {
      if (!quality || state.sourceLimited || state.deepDone.length >= ctx.spec.config.limits.maxCandidates || ctx.ledger.remainingVision() <= 0) return false
      // Ranked matches count toward the shortfall even before the complete result set is published.
      const confirmed = new Set([...selections().map(item => item.imageVersionId), ...rankSearchCandidates(finalAssessments(), standard.recipe, quality).map(item => item.imageVersionId)]).size
      reviewLimit = Math.min(ctx.spec.config.limits.maxCandidates, state.deepDone.length + Math.max(policy.batchSize, (input.targetCount - confirmed) * quality.candidateMultiplier))
      return true
    }
    const batchSize = Math.min(policy.batchSize, vision.config.supportsMultiImage ? Math.max(1, vision.config.maxImages - screenReferences.length) : 1)
    const pendingReview = (item: Candidate) => !state.deepDone.includes(item.providerAssetId) && state.screened[item.providerAssetId]?.decision !== 'obvious-reject'
    await save([], 'retrieving')
    try {
      while (selections().length < input.targetCount) {
        ctx.signal.throwIfAborted()
        if (!state.pool?.filled) {
          // Keep the first batch contiguous with the rest of this pool so a resume reconstructs the same request identities.
          const pool = state.pool
          const first = schedule && (pool ? pool.sequence === 0 && pool.candidates.length <= batchSize && (pool.candidates.length < batchSize || pool.candidates.some(pendingReview)) : state.nextPool === 0)
          const limit = !quality ? policy.candidatePoolSize : Math.min(policy.candidatePoolSize, pool ? pool.candidates.filter(item => !pendingReview(item)).length + reviewLimit - state.deepDone.length : reviewLimit - state.deepDone.length)
          await fillPool(first ? Math.min(batchSize, limit) : limit)
        }
        const pool = state.pool!
        if (!pool.candidates.length) {
          if (state.candidateCount === 0 && state.failedQueries > 0) throw new MediaError('SOURCE_SEARCH_FAILED', 'retrieving', false,
            '图库检索发生技术错误，未获取到候选图片。已保存结果保留。', '检查图库连接和失败请求后，手动重试当前图片。')
          if (quality && quality.version >= 4 && rankSearchCandidates(finalAssessments(), standard.recipe, quality).length >= input.targetCount && await selectBest()) return 'target-met'
          if (await refineDirections()) continue
          await selectBest()
          if (selections().length >= input.targetCount) return 'target-met'
          if (publicLocations.size) { publicLocations.clear(); await save() }
          return state.sourceLimited ? 'budget-exhausted' : state.issues.some(issue => issue.category === 'technical') ? 'partial-failure' : 'source-exhausted'
        }
        const batches: Candidate[][] = []
        for (let offset = 0; canRejectAtScreening && offset < pool.candidates.length; offset += batchSize) {
          const batch = pool.candidates.slice(offset, offset + batchSize).filter(item => !state.screened[item.providerAssetId] && !state.fallbacks[item.providerAssetId])
          if (batch.length) batches.push(batch)
        }
        const screenBatch = async (batch: Candidate[]) => {
          try {
            const result = await screen(batch, pool.sequence)
            for (let index = 0; index < batch.length; index++) {
              const item = result.items[index]!
              state.screened[batch[index]!.providerAssetId] = { decision: item.decision, reason: item.reason }
            }
          } catch (error) {
            if (fatal(error)) throw error
            for (const candidate of batch) state.fallbacks[candidate.providerAssetId] = safeFailure(error).code
          }
          await save()
        }
        if (quality) {
          const capacity = reviewLimit - state.deepDone.length, active = new Set<Promise<void>>()
          let nextBatch = 0, nextCandidate = 0, admitted = 0, timeLimited = false, failure: { error: unknown } | undefined
          const launch = (work: () => Promise<void>) => {
            const pending = work().catch(error => { failure ??= { error } }).finally(() => active.delete(pending))
            active.add(pending)
          }
          try {
            for (;;) {
              // Only the settled prefix can consume the frozen window; a fast later screen cannot displace an earlier candidate.
              while (!failure && active.size < ctx.spec.config.limits.maxConcurrentRequests) {
                const candidate = !timeLimited && admitted < capacity ? pool.candidates[nextCandidate] : undefined
                if (candidate && (!canRejectAtScreening || state.screened[candidate.providerAssetId] || state.fallbacks[candidate.providerAssetId])) {
                  nextCandidate++
                  if (!pendingReview(candidate)) continue
                  const remaining = ctx.ledger.remainingTimeMs()
                  if (remaining !== undefined && remaining <= ctx.spec.config.limits.requestTimeoutMs) { timeLimited = true; continue }
                  admitted++
                  launch(async () => { await deepReview(candidate); state.deepDone.push(candidate.providerAssetId); await save([], 'reviewing') })
                  continue
                }
                const batch = batches[nextBatch]
                if (!batch) break
                nextBatch++; launch(() => screenBatch(batch))
              }
              if (!active.size) break
              await Promise.race(active)
              if (failure) { await Promise.all(active); throw failure.error }
            }
          } finally { await Promise.all(active) }
          if (timeLimited) { await selectBest(false); return selections().length >= input.targetCount ? 'target-met' : 'budget-exhausted' }
          if (state.deepDone.length >= reviewLimit) {
            if (await selectBest()) return 'target-met'
            if (extendQualityWindow()) continue
            await selectBest(ctx.ledger.remainingVision() > 0); return 'budget-exhausted'
          }
          if (!pool.filled) { await refineDirections(); continue }
        }
        if (!quality) {
          let nextBatch = 0, stopped = false
          const screening = await Promise.allSettled(Array.from({ length: Math.min(ctx.spec.config.limits.maxConcurrentRequests, batches.length) }, async () => {
            while (!stopped && nextBatch < batches.length) {
              try { await screenBatch(batches[nextBatch++]!) }
              catch (error) { stopped = true; throw error }
            }
          }))
          const failed = screening.find(result => result.status === 'rejected')
          if (failed?.status === 'rejected') throw failed.reason
        }
        const pending = pool.candidates.filter(pendingReview)
        while (!quality && pending.length && selections().length < input.targetCount) {
          const capacity = preview || original ? Math.min(ctx.spec.config.limits.maxConcurrentRequests, input.targetCount - selections().length) : 1
          const admitted = pending.splice(0, capacity)
          const results = await Promise.allSettled(admitted.map(deepReview))
          ctx.signal.throwIfAborted()
          const selected = new Set(selections().map(item => item.imageVersionId)), records: CuratorRecord[] = []
          let rank = selected.size
          for (let index = 0; index < results.length; index++) {
            const result = results[index]!
            if (result.status !== 'fulfilled') continue
            state.deepDone.push(admitted[index]!.providerAssetId)
            const value = result.value
            if (!value || value.assessment.technicalStatus !== 'completed' || value.assessment.verdict !== 'pass' || selected.has(value.image.id)) continue
            if (previewPixels && !previewPixels.admit(value.image.id)) continue
            selected.add(value.image.id)
            records.push(selectionSchema.parse({ schemaVersion: 1, profileId: actor.profileId, id: `selection-${contentDigest({ runId: ctx.runId, imageId: value.image.id, output: preview ? 'preview' : 'original' }).slice(10, 50)}`, createdAt: new Date().toISOString(), kind: 'selection', runId: ctx.runId, imageVersionId: value.image.id, assessmentId: value.assessment.id, qualification: 'auto-qualified', rank: rank++, warnings: [] }))
          }
          if (rank >= input.targetCount) publicLocations.clear()
          await save(records, 'reviewing')
          const failed = results.find(result => result.status === 'rejected')
          if (failed?.status === 'rejected') throw failed.reason
        }
        if (selections().length >= input.targetCount) return 'target-met'
        if (!pool.filled) continue
        if (quality && quality.version >= 4 && rankSearchCandidates(finalAssessments(), standard.recipe, quality).length >= input.targetCount && await selectBest()) return 'target-met'
        for (const candidate of pool.candidates) locations.delete(candidate.providerAssetId)
        const buffered = new Set([...state.pages.flatMap(page => page.ids), ...(state.relatedQueue ?? []).map(item => item.providerAssetId)])
        for (const id of publicLocations.keys()) if (!buffered.has(id)) publicLocations.delete(id)
        delete state.pool; await save()
        await refineDirections()
        if (state.sourceLimited) { await selectBest(); return selections().length >= input.targetCount ? 'target-met' : 'budget-exhausted' }
      }
      return 'target-met'
    } catch (error) {
      const failure = safeFailure(error)
      if (quality && !ctx.signal.aborted && failure.code === 'budget-exhausted') {
        const allowChallenge = failure.stage !== 'search-independent' && ctx.ledger.remainingVision() > 0 && !ctx.ledger.deadlineExpired()
        try { await selectBest(allowChallenge) }
        catch (inner) {
          if (allowChallenge && safeFailure(inner).code === 'budget-exhausted') await selectBest(false)
          else throw inner
        }
      }
      throw error
    }
  }
}
