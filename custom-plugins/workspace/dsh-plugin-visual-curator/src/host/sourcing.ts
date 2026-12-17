/** Profile-owned sourcing Skills, exact image review and crop admission. */
import { brandString } from '@deepseek-ai/dsh-brand'
import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { access, lstat, realpath } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import { BuiltinSourcingSampleStore, builtinSourcingSample, builtinSourcingSkill, builtinSourcingSkills } from './builtin-sourcing-skills.ts'
import * as z from 'zod'
import type { CuratorDomain } from '../domain/curator.ts'
import { contentDigest } from '../domain/repository.ts'
import { MediaError } from '../media/errors.ts'
import type { AssetFiles } from '../media/assets.ts'
import { extractSourcingClarityCrops } from '../media/sourcing-clarity.ts'
import type { HttpClient, RequestBounds } from '../media/network.ts'
import type { StructuredVisionProvider, VisionImage, VisionInput } from '../media/vision.ts'
import { unsplashOfficialPhotoSchema } from '../media/unsplash-official-api.ts'
import type { UnsplashApi } from '../media/unsplash.ts'
import { galleryPreviewPath, galleryMediaUrlSchema, type GalleryPhoto, type GalleryPhotoId, type GalleryPhotoScope } from '../shared/gallery.ts'
import type { SourcingDirectCropStart } from '../shared/direct-crop.ts'
import { CuratorError } from '../shared/errors.ts'
import type { CuratorRecord, DomainActor, ImageVersion, ImageVersionId, Json } from '../shared/model.ts'
import { buildBlockedCoupleMetadataReview, isBuiltinSourcingSkill, matchBlockedCoupleMetadata, sourcingCandidateSchema, sourcingCriteriaSchema, sourcingHandoffSchema, sourcingModeSchema, sourcingOrientationSchema, sourcingSearchModeSchema, sourcingPolicyVersion, sourcingReviewOutputSchema, sourcingReviewSchema, sourcingRuleIds, sourcingRunSchema, sourcingSampleGradeSchema, sourcingSampleSchema, sourcingSkillSchema, sourcingStatus, type sourcingOperations, type SourcingAdaptation, type SourcingCriteria, type SourcingHandoff, type SourcingReview, type SourcingRun, type SourcingOrientation, type SourcingRetrievalSource, type SourcingSampleGrade, type SourcingStage, type SourcingVisionOperation } from '../shared/sourcing.ts'
import { sourcingExecutionStreamInputSchema } from '../shared/sourcing-execution.ts'
import { sourcingHistoryClearInputSchema, sourcingHistoryEntryIdSchema, sourcingHistoryListInputSchema, sourcingHistoryRemoveInputSchema, type SourcingHistoryEntry } from '../shared/sourcing.ts'
import { settingsSchema, type CuratorConfig } from './config.ts'
import { SourcingExecutions } from './sourcing-execution.ts'
import { importedRecords } from './imports.ts'
import { assertHumanApproval, type HumanApprovalReceipt } from './agent-operations.ts'
import type { SubagentScheduler } from './subagent-scheduler.ts'
import { safeFailure, toJson } from './runtime.ts'

const skillPrefix = 'sourcing:skill:'
const runPrefix = 'sourcing:run:'
const historyPrefix = 'sourcing:history:'
const historyEntrySchema = z.strictObject({
  sourceKey: z.string().min(1), outcome: z.enum(['passed', 'rejected', 'handed-off', 'sample']), updatedAt: z.iso.datetime(),
  runId: z.string().min(1).optional(), criteriaDigest: z.string().min(1).optional(), policyVersion: z.string().min(1).optional(),
})
const keywordContinuationSchema = z.strictObject({ scopeKey: z.string().min(1), cursor: z.string().min(1), pageSize: z.number().int().min(1).max(30), updatedAt: z.iso.datetime() })
const visualContinuationSchema = z.strictObject({ seedImageId: z.string().min(1), visualSearchId: z.string().min(1), cursor: z.string().min(1), pageSize: z.number().int().min(1).max(30), updatedAt: z.iso.datetime() })
const skillHistorySchema = z.strictObject({
  schemaVersion: z.literal(1), entries: z.array(historyEntrySchema),
  keywordCursors: z.record(z.string().min(1), keywordContinuationSchema).default({}),
  visualSessions: z.record(z.string().min(1), visualContinuationSchema).default({}), nextVisualSeedOffset: z.number().int().nonnegative().default(0),
  nextQueryOffset: z.number().int().nonnegative().default(0),
})
type SkillHistory = z.infer<typeof skillHistorySchema>
type HistoryEntry = z.infer<typeof historyEntrySchema>

function skillCriteriaDigest({ subject, composition, lighting, color, negatives, markdown }: SourcingCriteria): string {
  return contentDigest({ subject, composition, lighting, color, negatives, markdown })
}

function keywordScopeKey(run: Run, config: CuratorConfig, api: SourcingGallerySession, pageSize: number): string {
  return contentDigest({ query: run.query.trim(), orientation: run.orientation, orderBy: config.source.unsplash.searchOrderBy ?? 'relevant', plus: api.hasAccount ? 'all' : 'none', pageSize })
}
const fileSchema = z.strictObject({ path: z.string().min(1).max(32768), name: z.string().trim().min(1).max(160) })
const runKey = z.strictObject({ id: sourcingRunSchema.shape.id })
const skillKey = z.strictObject({ id: sourcingSkillSchema.shape.id, revision: sourcingSkillSchema.shape.revision })
const sampleKey = skillKey.extend({ imageId: sourcingSampleSchema.shape.imageId })
const updateSampleInput = sampleKey.extend({
  grade: sourcingSampleGradeSchema.nullable().optional(), role: sourcingSampleSchema.shape.role.optional(),
}).refine(input => input.grade !== undefined || input.role !== undefined, 'Provide a sample grade or role to update.')
const handoffInput = runKey.extend({ operationId: z.uuid(), name: sourcingCriteriaSchema.shape.name, candidateIds: z.array(sourcingCandidateSchema.shape.id).min(1).max(200) })
const unclearInput = runKey.extend({ candidateId: sourcingCandidateSchema.shape.id })
const agentPageInput = z.strictObject({ cursor: z.string().min(1).optional(), limit: z.number().int().positive().optional() })
const agentRunsInput = agentPageInput.extend({ id: sourcingRunSchema.shape.id.optional() })
const agentMoreInput = z.discriminatedUnion('kind', [
  runKey.extend({ kind: z.literal('more') }),
  unclearInput.extend({ kind: z.literal('related') }),
  unclearInput.extend({ kind: z.literal('new-related'), operationId: z.uuid() }),
])

function startInput(config: CuratorConfig) {
  return z.strictObject({ operationId: z.uuid(), skillId: sourcingSkillSchema.shape.id, query: sourcingCriteriaSchema.shape.name, mode: sourcingModeSchema, orientation: sourcingOrientationSchema.optional(), searchMode: sourcingSearchModeSchema.optional(), allowDuplicates: z.boolean().optional(), seedImageId: z.string().min(1).optional(), targetPassedCount: sourcingRunSchema.shape.targetPassedCount, autoCrop: z.boolean().optional(), files: z.array(fileSchema).max(config.limits.maxLocalReferenceFiles).optional() })
}

const sourcingGalleryPhotoSchema = z.strictObject({
  id: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/), title: z.string(),
  thumbnailUrl: galleryMediaUrlSchema, referenceUrl: galleryMediaUrlSchema, originalUrl: galleryMediaUrlSchema.optional(),
  pageUrl: z.url(), photographer: z.string(), photographerUrl: z.url(), premium: z.boolean(),
})

const bufferedGalleryPhotoSchema = sourcingGalleryPhotoSchema.extend({
  id: sourcingGalleryPhotoSchema.shape.id.transform(value => brandString<GalleryPhotoId>(value)),
  width: z.number().int().positive(), height: z.number().int().positive(),
  promoted: z.boolean().optional(), likes: z.number().int().nonnegative().optional(),
  seedSampleId: z.string().min(1).optional(),
}).transform(({ originalUrl, promoted, likes, seedSampleId, ...photo }) => ({ ...photo, ...(originalUrl ? { originalUrl } : {}),
  ...(promoted === undefined ? {} : { promoted }), ...(likes === undefined ? {} : { likes }), ...(seedSampleId ? { seedSampleId } : {}) }))
const storedClarityCropSchema = z.strictObject({
  imageId: z.string().min(1),
  label: z.enum(['primary-focus', 'secondary-detail']),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  rect: z.strictObject({ x: z.number().min(0).max(1), y: z.number().min(0).max(1), width: z.number().gt(0).max(1), height: z.number().gt(0).max(1) }),
})
const visualSessionSchema = z.strictObject({ seedImageId: z.string().min(1), visualSearchId: z.string().min(1).nullable(), cursor: z.string().nullable(), exhausted: z.boolean(), buffer: z.array(bufferedGalleryPhotoSchema).optional(), fromHistory: z.boolean().optional() })
const searchStateSchema = z.strictObject({
  mode: sourcingSearchModeSchema, keywordCursor: z.string().nullable(), keywordExhausted: z.boolean(), keywordCursorFromHistory: z.boolean().optional(),
  keywordPageSize: z.number().int().min(1).max(30), visualPageSize: z.number().int().min(1).max(30),
  /** Surplus keyword photos ranked for a later page, so one wide page feeds several diverse batches. */
  keywordBuffer: z.array(bufferedGalleryPhotoSchema).optional(),
  visualSessions: z.array(visualSessionSchema), activeVisualIndex: z.number().int().nonnegative(), visualBuffer: z.array(bufferedGalleryPhotoSchema),
})

const runStorageSchema = sourcingRunSchema.extend({
  searchState: searchStateSchema.optional(), relatedCursors: z.record(z.string().min(1), z.string().nullable()).optional(), relatedPageSize: z.number().int().min(1).max(30).optional(),
  relatedSeedPhotoId: sourcingGalleryPhotoSchema.shape.id.optional(), relatedBuffer: z.array(bufferedGalleryPhotoSchema).optional(),
  orientation: sourcingOrientationSchema.optional(),
  schemaVersion: z.literal(1), requestDigest: z.string(), frozenConfig: settingsSchema,
  candidates: z.array(sourcingCandidateSchema.extend({
    sourceKey: z.string(), imageId: z.string().optional(), seedSampleId: z.string().min(1).optional(),
    clarityCropIds: z.array(storedClarityCropSchema).max(2).optional(),
    photo: unsplashOfficialPhotoSchema.optional(), galleryPhoto: sourcingGalleryPhotoSchema.optional(),
  })),
  nextPage: z.number().int().positive(), nextCursor: z.string().nullable().optional(), visionCalls: z.number().int().nonnegative(), reservedBytes: z.number().int().nonnegative(),
  deleted: z.literal(true).optional(), handoffs: z.record(z.uuid(), z.strictObject({ digest: z.string(), receipt: sourcingHandoffSchema.optional() })),
})

/** Account-scoped gallery search and bounded image reads for a frozen sourcing run. */
export type SourcingGallerySession = {
  api: UnsplashApi
  media: HttpClient
  accountIdentity: string
  hasAccount: boolean
}

type SerializeRun = <T>(work: () => Promise<T>) => Promise<T>
type LocalFile = z.infer<typeof fileSchema>
type GallerySnapshot = z.infer<typeof sourcingGalleryPhotoSchema>
type Candidate = z.infer<typeof runStorageSchema>['candidates'][number]
type Run = z.infer<typeof runStorageSchema>
type RetrievedPhoto = GalleryPhoto & { retrievalSource?: SourcingRetrievalSource; seedSampleId?: string }
type CandidateInput = { key: string; name: string; photo: RetrievedPhoto } | { key: string; name: string; file: LocalFile }
type PendingCandidate = { input: CandidateInput; photo: GalleryPhoto | undefined; candidate: Candidate }

function matchesOrientation(photo: { width: number; height: number }, orientation: SourcingOrientation | undefined): boolean {
  switch (orientation) {
    case undefined: case 'any': return true
    case 'portrait': return photo.height > photo.width
    case 'landscape': return photo.width > photo.height
    case 'squarish': return Math.abs(photo.width - photo.height) / Math.max(photo.width, photo.height) <= 0.15
  }
}

/**
 * @param items Retrieved photos in source order; missing promotion and likes metadata has neutral priority.
 * @param orientation Preferred orientation, or no orientation preference when absent or `any`.
 * @param existingPhotographers Photographers already reviewed in this run; an empty list starts without author deferrals.
 * @returns All photos ordered by orientation, deferral of authors beyond two photos in this run or batch, preference for non-Getty sources, promotion and 200/50/10 likes buckets. Photographers rotate inside tied priorities, so a single prolific author cannot fill one page; metadata never determines review admission.
 */
export function rankCandidates<T extends Pick<GalleryPhoto, 'width' | 'height' | 'photographer' | 'promoted' | 'likes'>>(items: readonly T[], orientation: SourcingOrientation | undefined, existingPhotographers: readonly string[] = []): T[] {
  const authorKey = (name: string) => name.trim().toLowerCase()
  const counts = new Map<string, number>()
  for (const name of existingPhotographers) { const key = authorKey(name); counts.set(key, (counts.get(key) ?? 0) + 1) }
  const qualities = items.map(photo => [Number(!matchesOrientation(photo, orientation)), Number(authorKey(photo.photographer) === 'getty images'), Number(photo.promoted !== true), (photo.likes ?? 0) >= 200 ? 0 : (photo.likes ?? 0) >= 50 ? 1 : (photo.likes ?? 0) >= 10 ? 2 : 3])
  const buckets = new Map<string, { priority: number[]; authors: Map<string, T[]> }>()
  // Each author keeps the two photos that rank highest on their own; a weaker duplicate is what gets deferred.
  const order = items.map((_photo, index) => index).sort((left, right) => {
    for (let position = 0; position < 4; position++) { const difference = qualities[left]![position]! - qualities[right]![position]!; if (difference) return difference }
    return left - right
  })
  const occurrences = new Map<number, number>(), seen = new Map<string, number>()
  for (const index of order) {
    const author = authorKey(items[index]!.photographer), occurrence = seen.get(author) ?? 0
    occurrences.set(index, occurrence)
    seen.set(author, occurrence + 1)
  }
  for (const [index, photo] of items.entries()) {
    const author = authorKey(photo.photographer), quality = qualities[index]!
    const priority = [quality[0]!, Number((counts.get(author) ?? 0) + occurrences.get(index)! >= 2), quality[1]!, quality[2]!, quality[3]!]
    const key = priority.join(':')
    let bucket = buckets.get(key)
    if (!bucket) { bucket = { priority, authors: new Map() }; buckets.set(key, bucket) }
    const photos = bucket.authors.get(author)
    if (photos) photos.push(photo)
    else bucket.authors.set(author, [photo])
  }
  const ranked: T[] = []
  const ordered = [...buckets.values()].sort((a, b) => {
    for (let index = 0; index < a.priority.length; index++) { const difference = a.priority[index]! - b.priority[index]!; if (difference) return difference }
    return 0
  })
  for (const bucket of ordered) {
    const authors = [...bucket.authors.values()]
    for (let index = 0; authors.some(photos => index < photos.length); index++) {
      for (const photos of authors) { const photo = photos[index]; if (photo) ranked.push(photo) }
    }
  }
  return ranked
}

function rankRunCandidates<T extends GalleryPhoto>(run: Run, items: readonly T[]): T[] {
  const photographers = run.candidates.flatMap(candidate => {
    const name = candidate.photographer ?? candidate.galleryPhoto?.photographer ?? candidate.photo?.user.name
    return name ? [name] : []
  })
  return rankCandidates(items, run.orientation, photographers)
}

function bufferedPhoto(photo: GalleryPhoto & { seedSampleId?: string }): z.infer<typeof bufferedGalleryPhotoSchema> {
  return { id: photo.id, title: photo.title, thumbnailUrl: photo.thumbnailUrl, referenceUrl: photo.referenceUrl,
    ...(photo.originalUrl ? { originalUrl: photo.originalUrl } : {}), pageUrl: photo.pageUrl, photographer: photo.photographer,
    photographerUrl: photo.photographerUrl, premium: photo.premium, width: photo.width, height: photo.height,
    ...(photo.promoted === undefined ? {} : { promoted: photo.promoted }), ...(photo.likes === undefined ? {} : { likes: photo.likes }),
    ...(photo.seedSampleId ? { seedSampleId: photo.seedSampleId } : {}) }
}

function hasSearchSupply(run: Run): boolean {
  if (run.relatedSeedPhotoId) return !!run.relatedBuffer?.length || (run.nextPage <= run.frozenConfig.limits.maxSearchPages && run.relatedCursors?.[run.relatedSeedPhotoId] !== null)
  const state = run.searchState
  return state ? !state.keywordExhausted || !!state.keywordBuffer?.length || state.visualBuffer.length > 0 || state.visualSessions.some(session => !session.exhausted || !!session.buffer?.length) : typeof run.nextCursor === 'string'
}
function passedCount(run: Run): number { return run.candidates.filter(candidate => candidate.status === 'passed').length }

/** @param run Saved run. @returns Passed candidates that already joined its crop batch; auto-crop runs count only confirmed originals so preview passes never satisfy the target. */
function confirmedPassedCount(run: Run): number {
  return run.autoCrop ? run.candidates.filter(candidate => candidate.status === 'passed' && candidate.reviewStage === 'original' && candidate.cropStage === 'queued-crop').length : passedCount(run)
}

/** @param run Auto-crop run. @returns Whether an explicit crop cancellation ended automatic admission, so more pages would only accumulate unpromoted candidates. */
function cropIntakeLost(run: Run): boolean { return run.candidates.some(candidate => candidate.cropIssue === 'crop-batch-cancelled') }

type SourcingOperation = typeof sourcingOperations[number]
type Skill = z.infer<typeof sourcingSkillSchema>
type SourcingDeps = {
  settled?(id: string, outcome: 'completed' | 'error' | 'partial' | 'source-exhausted' | 'budget-exhausted', completed: number, failed: number): void
  domain: CuratorDomain; files: AssetFiles; config(): CuratorConfig
  builtinSamples?: BuiltinSourcingSampleStore
  vision(config: CuratorConfig): Promise<StructuredVisionProvider>
  unsplash(config: CuratorConfig): Promise<SourcingGallerySession>
  crop(input: SourcingDirectCropStart, actor: DomainActor, signal: AbortSignal): Promise<{ runId: string }>
  /** Approved agent handoffs use this entry; its absence rejects the handoff before downloading originals. */
  cropApproved?(input: SourcingDirectCropStart, actor: DomainActor, receipt: HumanApprovalReceipt, signal: AbortSignal): Promise<{ runId: string }>
  /** Global subagent governor shared with wallpaper batches; absent keeps sourcing reviews unscheduled. */
  scheduler?: SubagentScheduler
  /** First confirmed original of an auto-crop run creates its streaming crop batch. */
  cropStreamingStart?(input: SourcingDirectCropStart, actor: DomainActor, signal: AbortSignal, receipt?: HumanApprovalReceipt): Promise<{ runId: string }>
  /** Later confirmed originals join the existing streaming crop batch. */
  cropStreamingAppend?(input: { runId: string; imageId: string; sourcingNote?: SourcingAdaptation }, actor: DomainActor, signal: AbortSignal): Promise<{ admitted: boolean; skippedReason?: 'cancelled' | 'unavailable' }>
  /** A continued sourcing run reopens its settled crop batch before appending more originals. */
  cropStreamingReopen?(runId: string): Promise<boolean>
  /** A settled sourcing run closes intake so the batch worker can finish. */
  cropStreamingClose?(runId: string): Promise<void>
}

function unavailable(message: string) { return new CuratorError('reference-unavailable', 'sourcing', message) }
function conflict(message: string) { return new CuratorError('constraint-conflict', 'sourcing', message) }
function imagePath(imageVersionId: string) { return `/api/visual-curator/resource?${new URLSearchParams({ imageVersionId })}` }

const sampleGradePriority: Record<SourcingSampleGrade, number> = { S: 2, A: 1 }
type Sample = Skill['samples'][number]

/** One run's streaming admission queue and the review context it shares with the run's own page review. */
type AutoCropPromotion = {
  run: Run; config: CuratorConfig; vision: StructuredVisionProvider; actor: DomainActor
  api: SourcingGallerySession | undefined; signal: AbortSignal; receipt?: HumanApprovalReceipt
  /** Loaded Skill anchors, reused so a promoted original never reloads references. */
  references(): Promise<readonly VisionImage[]>
  serialize: SerializeRun
  claimVision: () => Promise<void>
}
/** Admitted work the run's target accounting and live decisions can observe. */
type AutoCropIntake = { enqueue(candidate: Candidate): void; pending(): number }

const LOCK_SCREEN_ASPECT = 9 / 16
const DEFAULT_MIN_SUBJECT_SPAN_RATIO = 0.18
const DEFAULT_MIN_SUBJECT_AREA_RATIO = 0.025

/** Project a normalized focal subject box onto a 9:16 lock-screen crop to check whether the subject is too tiny to carry the wallpaper.
 * @param focalBox Normalized subject box from the review.
 * @param imageWidth Candidate pixel width.
 * @param imageHeight Candidate pixel height.
 * @param minSpanRatio Minimum projected long-side ratio (0 disables).
 * @param minAreaRatio Minimum projected area ratio (0 disables).
 * @returns Projected 9:16 dimensions and whether the subject falls below the configured floor.
 */
export function evaluateSourcingSubjectScale(
  focalBox: NonNullable<SourcingAdaptation['focalBox']>,
  imageWidth: number,
  imageHeight: number,
  minSpanRatio = DEFAULT_MIN_SUBJECT_SPAN_RATIO,
  minAreaRatio = DEFAULT_MIN_SUBJECT_AREA_RATIO,
): { projectedWidth: number; projectedHeight: number; projectedSpan: number; projectedArea: number; tooSmall: boolean } {
  const srcAspect = imageWidth > 0 && imageHeight > 0 ? imageWidth / imageHeight : LOCK_SCREEN_ASPECT
  const projectedWidth = srcAspect > LOCK_SCREEN_ASPECT
    ? Math.min(1, focalBox.width * (srcAspect / LOCK_SCREEN_ASPECT))
    : focalBox.width
  const projectedHeight = srcAspect < LOCK_SCREEN_ASPECT
    ? Math.min(1, focalBox.height * (LOCK_SCREEN_ASPECT / srcAspect))
    : focalBox.height
  const projectedSpan = Math.max(projectedWidth, projectedHeight)
  const projectedArea = projectedWidth * projectedHeight
  const tooSmall = (minSpanRatio > 0 && projectedSpan < minSpanRatio) || (minAreaRatio > 0 && projectedArea < minAreaRatio)
  return { projectedWidth, projectedHeight, projectedSpan, projectedArea, tooSmall }
}

/** Recover a sourcing-review payload when the model forgot to close the `policy` object before `style`/`adaptation`, keeping full schema validation intact.
 * @param rawText Raw model output string when strict JSON parsing failed.
 * @returns Candidate parsed object for strict Zod validation, or undefined when unambiguous recovery is not possible.
 */
export function recoverSourcingReviewOutput(rawText: string): unknown {
  const trimmed = rawText.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim()
  if (!trimmed.startsWith('{')) return undefined
  let parsed: unknown
  for (let extra = 0; extra <= 2; extra++) {
    try { parsed = JSON.parse(trimmed + '}'.repeat(extra)); break }
    catch (parseError) { /* Try closing up to two missing trailing braces only. */ }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined
  const record = parsed as Record<string, unknown>
  if (!('policy' in record) || typeof record.policy !== 'object' || record.policy === null || Array.isArray(record.policy)) return parsed
  const policy = record.policy as Record<string, unknown>
  if (('style' in record && 'adaptation' in record && !('clarity' in policy)) || (!('style' in policy) && !('adaptation' in policy) && !('clarity' in policy))) return parsed
  const { style: nestedStyle, adaptation: nestedAdaptation, clarity: nestedClarity, ...restPolicy } = policy
  return {
    ...record,
    policy: restPolicy,
    ...(!('style' in record) && nestedStyle !== undefined ? { style: nestedStyle } : {}),
    ...(!('adaptation' in record) && nestedAdaptation !== undefined ? { adaptation: nestedAdaptation } : {}),
    ...(!('clarity' in record) && nestedClarity !== undefined ? { clarity: nestedClarity } : {}),
  }
}

/** @param failure Provider rejection. @returns Whether a retry should wait for the shared rate-limit backoff. */
function rateLimitedFailure(failure: unknown): boolean {
  if (!(failure instanceof Error)) return false
  const code = 'code' in failure ? String(failure.code) : ''
  return ('status' in failure && failure.status === 429)
    || ['RATE_LIMIT', 'OVERLOADED', 'rate-limited', 'rate_limit_exceeded'].includes(code)
    || /429|rate[_ -]?limit/i.test(`${code} ${failure.message}`)
}

/** @param failure Download rejection. @returns Whether retrying the read-only image GET can recover. */
function isRetryableGalleryDownload(failure: unknown): boolean {
  if (failure instanceof MediaError) return failure.retryable
  if (failure instanceof CuratorError) return failure.code === 'source-protocol-error' && failure.retryable
  return false
}

/** @param failure Host/media rejection. @returns Whether the private media storage byte limit was reached. */
function isStorageLimitError(failure: unknown): boolean {
  return failure instanceof MediaError && failure.code === 'budget-exhausted' && failure.stage === 'media'
}

function searchableCandidateMetadata(candidate: Pick<Candidate, 'name'>, photo?: Pick<GalleryPhoto, 'title' | 'pageUrl'>): string {
  if (!photo) return candidate.name
  let slug = ''
  try { slug = decodeURIComponent(new URL(photo.pageUrl).pathname) }
  catch (urlError) { void urlError /* Malformed URLs still fall back to title screening. */ }
  return `${photo.title}\n${slug}`
}

/** @param ms Backoff delay in milliseconds. @param signal Caller cancellation. */
async function sleepWithSignal(ms: number, signal: AbortSignal): Promise<void> {
  if (ms <= 0) { signal.throwIfAborted(); return }
  signal.throwIfAborted()
  await new Promise<void>((resolve, reject) => {
    const onAbort = () => { clearTimeout(timer); reject(signal.reason) }
    const timer = setTimeout(() => { signal.removeEventListener('abort', onAbort); resolve() }, ms)
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

function hydrateBuiltinSampleUrls(skill: Skill): Skill {
  return { ...skill, samples: skill.samples.map(sample => {
    const builtin = builtinSourcingSample(sample.imageId)
    return builtin ? { ...sample, thumbnailUrl: sample.thumbnailUrl ?? builtin.thumbnailUrl, previewUrl: sample.previewUrl ?? builtin.previewUrl } : sample
  }) }
}

function compareSampleGrade(a: Sample, b: Sample): number {
  const priority = (sample: Sample) => sample.grade ? sampleGradePriority[sample.grade] : 0
  return priority(b) - priority(a)
}

function distillationSamples(samples: readonly Sample[], maxReferenceImages: number): Sample[] {
  const positive = samples.filter(sample => sample.role === 'positive').sort(compareSampleGrade)
  if (!positive.length) throw conflict('Add at least one positive sample first.')
  const negative = samples.filter(sample => sample.role === 'negative').sort(compareSampleGrade)
  const budget = Math.max(1, Math.min(16, maxReferenceImages))
  const negativeReserve = samples.length > budget && budget >= 2
    ? Math.min(negative.length, Math.max(1, Math.floor(budget / 3)))
    : 0
  const examples = positive.slice(0, budget - negativeReserve)
  return [...examples, ...negative.slice(0, budget - examples.length)]
}

/** @param imageVersionId Archived image version identifier. @returns Manifest key for an image archived by sourcing. */
export function sourcingImageManifestKey(imageVersionId: ImageVersionId): string { return `sourcing:image:${imageVersionId}` }

/** Bounded profile-owned runs, with durable checkpoints before model dispatch. */
export class SourcingTasks {
  private readonly active = new Map<string, { cancel: AbortController; work: Promise<void> }>()
  private previewInFlight = 0
  private readonly previewWaiters = new Set<() => void>()
  private mutations: Promise<unknown> = Promise.resolve()
  private readonly lifetime = new AbortController()
  private readonly reviews = new Map<string, Promise<void>>()
  private readonly saves = new Map<string, Promise<void>>()
  private readonly historyLocks = new Map<string, Promise<void>>()
  private readonly claimedKeys = new Map<string, Map<string, string>>()
  /** Live runs admit incremental crop promotion and inline style acceptance while their worker holds the mutable run. */
  private readonly live = new Map<string, { run: Run; serialize: SerializeRun; enqueuePromotion?: (candidate: Candidate) => void; pending: () => number }>()
  private readonly promoters = new Map<string, AutoCropIntake & { drain(): Promise<void> }>()
  /** Promotions started after settlement survive the run that requested them. */
  private readonly promotions = new Set<Promise<void>>()

  private readonly builtinSamples: BuiltinSourcingSampleStore
  private readonly executions: SourcingExecutions

  constructor(private readonly deps: SourcingDeps) {
    this.builtinSamples = deps.builtinSamples ?? new BuiltinSourcingSampleStore()
    this.executions = new SourcingExecutions(deps.domain.repository, async (key, state) => { await this.save(key, state) }, deps.config)
  }

  /** @returns Whether a background run or final pixel review is using image storage. */
  get busy(): boolean { return this.active.size > 0 || this.reviews.size > 0 || this.promotions.size > 0 }

  /** Cancel and drain background work before profile storage closes. */
  async dispose(): Promise<void> {
    this.lifetime.abort()
    await this.mutations
    await Promise.allSettled([...this.active.values()].map(entry => entry.work).concat([...this.reviews.values()], [...this.saves.values()], [...this.promotions]))
    await Promise.allSettled([...this.historyLocks.values(), ...this.saves.values()])
  }

  /** Reconcile running jobs whose worker disappeared at plugin restart. */
  async reconcile(): Promise<void> {
    await this.executions.reconcile()
    for (const manifest of this.deps.domain.repository.manifests(runPrefix)) {
      const run = this.readRun(manifest.aggregateId.slice(runPrefix.length))
      if (run?.status === 'running') await this.finish(run, 'stopped')
    }
  }

  /** @param operation Authenticated sourcing operation. @param args Request fields. @param actor Profile owner. @param signal Request lifetime. @returns Browser-safe result. */
  async dispatch(operation: SourcingOperation, args: Record<string, Json>, actor: DomainActor, signal: AbortSignal): Promise<Json> {
    this.lifetime.signal.throwIfAborted()
    this.deps.domain.repository.assertProfile(actor.profileId)
    if (actor.kind !== 'human' || actor.sessionId) throw new CuratorError('owner-denied', 'sourcing', 'Sourcing requires the profile owner.')
    if (operation === 'sourcing-runs-list') {
      let settledSlots = Math.max(0, 20 - this.active.size)
      const runs = this.deps.domain.repository.manifests(runPrefix).flatMap(manifest => {
        const run = this.readRun(manifest.aggregateId.slice(runPrefix.length))
        return run ? [run] : []
      }).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).filter(run => this.active.has(run.id) || settledSlots-- > 0)
      return toJson({ runs: runs.map(run => this.view(run)), pollIntervalMs: this.deps.config().limits.pollIntervalMs })
    }
    if (operation === 'sourcing-history-list') return toJson(this.listHistory(args))
    if (operation === 'sourcing-run-read') return toJson({ run: this.view(this.requireRun(runKey.parse(args).id)) })
    if (operation === 'sourcing-execution-list') {
      const run = this.requireRun(runKey.parse({ id: args.id }).id)
      return toJson(this.executions.list(run, args))
    }
    if (operation === 'sourcing-execution-read') {
      const input = runKey.extend({ requestId: z.string().min(1).max(this.deps.config().limits.maxClientRequestBytes) }).parse(args)
      return toJson({ detail: this.executions.read(this.requireRun(input.id), input.requestId) })
    }
    if (operation === 'sourcing-skills-list') {
      const saved = new Map(this.deps.domain.repository.manifests(skillPrefix).flatMap(manifest => {
        if (manifest.state === null) return []
        const skill = sourcingSkillSchema.parse(manifest.state)
        return [[String(skill.id), skill] as const]
      }))
      const skills = [
        ...builtinSourcingSkills.map(item => saved.get(item.id) ?? structuredClone(item)),
        ...[...saved.values()].filter(item => !isBuiltinSourcingSkill(item.id)),
      ]
      const hydrated = skills.map(hydrateBuiltinSampleUrls)
      const nextQueries = Object.fromEntries(hydrated.flatMap(skill => {
        const queries = skill.criteria.queries
        if (!queries.length) return []
        const offset = this.readHistory(skill.id).nextQueryOffset % queries.length
        return [[skill.id, queries[offset]!] as const]
      }))
      return toJson({ skills: hydrated, nextQueries })
    }
    const work = this.mutations.then(async () => {
      const lifetime = AbortSignal.any([signal, this.lifetime.signal])
      lifetime.throwIfAborted()
      return await this.mutate(operation, args, actor, lifetime)
    })
    this.mutations = work.then(() => undefined, () => undefined)
    return await work
  }

  private assertAgent(actor: DomainActor): void {
    this.lifetime.signal.throwIfAborted()
    this.deps.domain.repository.assertProfile(actor.profileId)
    if (actor.kind !== 'agent' || !actor.sessionId?.trim() || actor.id !== actor.sessionId) throw new CuratorError('owner-denied', 'sourcing', 'Sourcing agent operations require an authenticated Session.')
  }

  private async agentMutation(actor: DomainActor, signal: AbortSignal, mutate: (signal: AbortSignal) => Promise<Json>): Promise<Json> {
    this.assertAgent(actor)
    const work = this.mutations.then(async () => {
      this.assertAgent(actor)
      const lifetime = AbortSignal.any([signal, this.lifetime.signal])
      lifetime.throwIfAborted()
      return await mutate(lifetime)
    })
    this.mutations = work.then(() => undefined, () => undefined)
    return work
  }

  private agentPage<T extends { id: string }>(items: readonly T[], input: z.infer<typeof agentPageInput>) {
    const limits = this.deps.config().limits, limit = input.limit ?? Math.min(limits.pageSize, limits.maxCandidates)
    if (limit > limits.maxCandidates) throw conflict('The sourcing page exceeds the configured candidate limit.')
    const previous = input.cursor === undefined ? -1 : items.findIndex(item => item.id === input.cursor)
    if (input.cursor !== undefined && previous < 0) throw new CuratorError('invalid-input', 'sourcing', 'This sourcing cursor is unavailable for the selected items.')
    const start = previous + 1, page = items.slice(start, start + limit)
    return { items: page, nextCursor: start + page.length < items.length ? page.at(-1)!.id : null }
  }

  private agentSkillSummary(skill: Skill) {
    return { id: skill.id, revision: skill.revision, name: skill.criteria.name, sampleCount: skill.samples.length,
      positiveSampleCount: skill.samples.filter(sample => sample.role === 'positive').length }
  }

  private agentSkill(skill: Skill) {
    return { ...this.agentSkillSummary(skill), criteria: { queries: skill.criteria.queries, subject: skill.criteria.subject,
      composition: skill.criteria.composition, lighting: skill.criteria.lighting, color: skill.criteria.color,
      negatives: skill.criteria.negatives, markdown: skill.criteria.markdown } }
  }

  private agentCandidate(candidate: Candidate | SourcingRun['candidates'][number]) {
    const review = candidate.review
    return { id: candidate.id, name: candidate.name, status: candidate.status,
      ...(candidate.reviewStage ? { reviewStage: candidate.reviewStage } : {}), ...(candidate.styleAccepted ? { styleAccepted: true } : {}),
      ...(candidate.cropStage ? { cropStage: candidate.cropStage } : {}), ...(candidate.cropIssue ? { cropIssue: candidate.cropIssue } : {}),
      ...(candidate.issue ? { issue: candidate.issue } : {}), ...(candidate.photographer ? { photographer: candidate.photographer } : {}),
      ...(review ? { review: { policy: Object.fromEntries(sourcingRuleIds.flatMap(rule => {
        const observation = review.policy[rule]
        return observation ? [[rule, { decision: observation.decision, evidence: observation.evidence }]] : []
      })),
        style: { decision: review.style.decision, evidence: review.style.evidence },
        ...(review.adaptation ? { adaptation: { potential: review.adaptation.potential, hint: review.adaptation.hint } } : {}) } } : {}) }
  }

  private agentRun(run: Run) {
    return { id: run.id, query: run.query, skill: this.agentSkillSummary(run.skill), mode: run.mode, status: run.status, createdAt: run.createdAt,
      hasMore: run.hasMore, candidateCount: run.candidates.length, passedCount: passedCount(run),
      ...(run.searchMode ? { searchMode: run.searchMode } : {}), ...(run.issue ? { issue: run.issue } : {}),
      ...(run.targetPassedCount === undefined ? {} : { targetPassedCount: run.targetPassedCount }),
      ...(run.autoCrop ? { autoCrop: true as const, confirmedPassedCount: confirmedPassedCount(run) } : {}),
      ...(run.autoCropRunId ? { autoCropRunId: run.autoCropRunId } : {}), ...(run.autoCropIssue ? { autoCropIssue: run.autoCropIssue } : {}) }
  }

  /** @param raw Cursor and bounded page size. @param actor Authenticated agent Session. @returns Skill summaries without sample URLs or private configuration. */
  listSkillsForAgent(raw: unknown, actor: DomainActor): Json {
    this.assertAgent(actor)
    const saved = new Map(this.deps.domain.repository.manifests(skillPrefix).flatMap(manifest => manifest.state === null ? [] : [[manifest.aggregateId.slice(skillPrefix.length), sourcingSkillSchema.parse(manifest.state)] as const]))
    const skills = [...builtinSourcingSkills.map(skill => saved.get(skill.id) ?? skill), ...[...saved.values()].filter(skill => !isBuiltinSourcingSkill(skill.id))]
    const page = this.agentPage(skills, agentPageInput.parse(raw))
    return toJson({ skills: page.items.map(skill => this.agentSkill(skill)), nextCursor: page.nextCursor })
  }

  /** @param raw Optional run id selects a candidate page; otherwise pages recent run summaries. @param actor Authenticated agent Session. @returns Bounded summaries without internal media URLs or request payloads. */
  listRunsForAgent(raw: unknown, actor: DomainActor): Json {
    this.assertAgent(actor)
    const input = agentRunsInput.parse(raw)
    if (input.id !== undefined) {
      const run = this.requireRun(input.id), page = this.agentPage(run.candidates, input)
      return toJson({ run: this.agentRun(run), candidates: page.items.map(candidate => this.agentCandidate(candidate)), nextCursor: page.nextCursor })
    }
    const runs = this.storedRuns().filter(run => !run.deleted).sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))
    const page = this.agentPage(runs, input)
    return toJson({ runs: page.items.map(run => this.agentRun(run)), nextCursor: page.nextCursor })
  }

  /** @param raw Skill, status, deduplication and cursor filters. @param actor Authenticated agent Session. @returns Archived candidate summaries with the same pagination as the workbench. */
  listHistoryForAgent(raw: Record<string, Json>, actor: DomainActor): Json {
    this.assertAgent(actor)
    const page = this.listHistory(raw)
    return toJson({ ...page, entries: page.entries.map(entry => ({ ...entry, candidate: this.agentCandidate(entry.candidate) })) })
  }

  /** @param raw Stable operation id and online search fields; local files are rejected. @param actor Authenticated agent Session. @param signal Admission lifetime. @returns Started or replayed online run summary. */
  startOnlineForAgent(raw: unknown, actor: DomainActor, signal: AbortSignal): Promise<Json> {
    return this.agentMutation(actor, signal, async lifetime => {
      const input = startInput(this.deps.config()).omit({ files: true }).extend({ mode: z.literal('unsplash-api').default('unsplash-api') }).parse(raw)
      if (input.autoCrop) throw conflict('Automatic crop admission needs human approval; prepare it through the approval plan.')
      return toJson({ run: this.agentRun(await this.start(input, actor, lifetime)) })
    })
  }

  /** @param raw Stable operation id and online search fields including automatic crop admission. @param actor Authenticated agent Session. @returns Approval summary and digest of the Skill, search fields and frozen configuration; nothing is launched. */
  async inspectAutoStartPlan(raw: unknown, actor: DomainActor): Promise<{ summary: Json; snapshotDigest: string }> {
    this.assertAgent(actor)
    const config = structuredClone(this.deps.config())
    const input = startInput(config).omit({ files: true }).extend({ mode: z.literal('unsplash-api').default('unsplash-api'), autoCrop: z.literal(true) }).parse(raw)
    const skill = this.skill(input.skillId)
    await this.requireUnsplash(config)
    this.assertAgent(actor)
    return { summary: toJson({ operation: 'sourcing-auto-start', skill: this.agentSkillSummary(skill), query: input.query, mode: input.mode, searchMode: input.searchMode ?? config.limits.sourcingDefaultSearchMode, orientation: input.orientation ?? config.limits.sourcingDefaultOrientation, targetPassedCount: input.targetPassedCount, autoCrop: true, sources: skill.samples.length, concurrency: config.limits.sourcingPreviewConcurrency }), snapshotDigest: contentDigest({ input, skill, config }) }
  }

  /** @param raw Approved online auto-crop fields with operationId equal to the plan id. @param actor Authenticated agent Session. @param receipt Genuine one-time human approval; it also covers each original download. @param signal Admission lifetime. @returns Started run summary. */
  startAutoApproved(raw: unknown, actor: DomainActor, receipt: HumanApprovalReceipt, signal: AbortSignal): Promise<Json> {
    return this.agentMutation(actor, signal, async lifetime => {
      assertHumanApproval(receipt, { actor, profileId: this.deps.domain.profileId })
      const inspection = await this.inspectAutoStartPlan(raw, actor)
      this.assertApprovedSnapshot(inspection.snapshotDigest, receipt)
      const input = startInput(this.deps.config()).omit({ files: true }).extend({ mode: z.literal('unsplash-api').default('unsplash-api'), autoCrop: z.literal(true) }).parse(raw)
      if (input.operationId !== receipt.planId) throw conflict('The online start identity must match its approved plan.')
      return toJson({ run: this.agentRun(await this.start(input, actor, lifetime, receipt)) })
    })
  }

  /** @param raw kind selects more, related, or new-related; new-related requires a stable operationId. @param actor Authenticated agent Session. @param signal Admission lifetime. @returns Updated or newly started online run summary. */
  moreForAgent(raw: unknown, actor: DomainActor, signal: AbortSignal): Promise<Json> {
    return this.agentMutation(actor, signal, async lifetime => {
      const input = agentMoreInput.parse(raw)
      const run = input.kind === 'new-related' ? await this.startRelated({ id: input.id, candidateId: input.candidateId, operationId: input.operationId }, actor, lifetime)
        : input.kind === 'related' ? await this.moreRelated(input, actor, lifetime) : await this.more(input.id, actor, lifetime)
      return toJson({ run: this.agentRun(run) })
    })
  }

  /** @param raw Run identity. @param actor Authenticated agent Session. @param signal Request lifetime. @returns Summary after its worker has drained. */
  stopForAgent(raw: unknown, actor: DomainActor, signal: AbortSignal): Promise<Json> {
    return this.agentMutation(actor, signal, async () => {
      const { id } = runKey.parse(raw), active = this.active.get(id)
      if (active) { active.cancel.abort(); await active.work }
      return toJson({ run: this.agentRun(this.requireRun(id)) })
    })
  }

  /** @param raw Stable operation id, Skill and local files. @param actor Authenticated agent Session. @returns Approval summary and digest of regular readable files, current Skill and import configuration; no files are imported. */
  async inspectLocalStartPlan(raw: unknown, actor: DomainActor): Promise<{ summary: Json; snapshotDigest: string }> {
    this.assertAgent(actor)
    const config = structuredClone(this.deps.config()), input = startInput(config).extend({ mode: z.literal('local').default('local'), files: z.array(fileSchema).min(1).max(config.limits.maxLocalReferenceFiles) }).parse(raw)
    const skill = this.skill(input.skillId)
    const files = []
    for (const file of input.files) {
      if (!isAbsolute(file.path)) throw conflict('Choose an absolute local image path.')
      try {
        const canonical = await realpath(file.path), stat = await lstat(file.path)
        if (stat.isSymbolicLink() || !stat.isFile() || stat.size <= 0 || stat.size > config.limits.maxImportBytes) throw conflict('Choose regular image files within the configured import limit.')
        await access(canonical, constants.R_OK)
        files.push({ path: file.path, realpath: canonical, name: file.name, size: stat.size, mtimeMs: stat.mtimeMs })
      } catch (error) {
        if (error instanceof CuratorError) throw error
        throw unavailable('A selected local image is no longer readable. Select accessible image files again.')
      }
    }
    this.assertAgent(actor)
    return { summary: toJson({ operation: 'sourcing-local-start', skill: this.agentSkillSummary(skill), query: input.query, files: files.map(file => ({ name: file.name, bytes: file.size })), count: files.length, ...(input.autoCrop ? { autoCrop: true } : {}) }), snapshotDigest: contentDigest({ input, files, skill, config }) }
  }

  private unclearCandidate(raw: unknown) {
    const input = unclearInput.parse(raw), run = this.requireRun(input.id), candidate = run.candidates.find(item => item.id === input.candidateId)
    if (!candidate?.review || candidate.review.style.decision !== 'unclear' || !candidate.review.adaptation || sourcingStatus(candidate.review, true) !== 'passed') throw conflict('Only an unclear style result with all rules passed and feasible adaptation can be accepted.')
    return { input, run, candidate }
  }

  /** Accept one unclear style result and let an auto-crop run admit it without waiting for the search to settle.
   * @param run Run owning the candidate; it may still be running.
   * @param candidate Unclear review whose rules already pass.
   * @param actor Profile owner.
   * @param signal Decision lifetime.
   * @param receipt Approval covering the later original download, when the caller is an agent.
   */
  private async acceptUnclear(run: Run, candidate: Candidate, actor: DomainActor, signal: AbortSignal, receipt?: HumanApprovalReceipt): Promise<void> {
    const live = this.live.get(run.id)
    const write = async (target: Run) => {
      target.candidates.find(item => item.id === candidate.id)!.styleAccepted = true
      target.candidates.find(item => item.id === candidate.id)!.status = 'passed'
      await this.save(runPrefix + target.id, target)
    }
    if (live) await live.serialize(async () => { signal.throwIfAborted(); await write(live.run) })
    else await write(run)
    await this.recordHistory(run, candidate, 'passed')
    if (!run.autoCrop) return
    // A settled run has no worker holding the mutable state, so its promotion and intake close outlive the decision.
    if (live?.enqueuePromotion) { live.enqueuePromotion(live.run.candidates.find(item => item.id === candidate.id)!); return }
    const work = this.promoteSettled(run, candidate, actor, signal, receipt)
    this.promotions.add(work)
    void work.catch(() => { /* The candidate carries its own promotion failure. */ }).finally(() => this.promotions.delete(work))
  }

  private async acceptClarity(run: Run, candidate: Candidate, actor: DomainActor, signal: AbortSignal, receipt?: HumanApprovalReceipt): Promise<void> {
    const live = this.live.get(run.id)
    const write = async (target: Run) => {
      const current = target.candidates.find(item => item.id === candidate.id)!
      current.clarityAccepted = true
      current.status = 'passed'
      await this.save(runPrefix + target.id, target)
    }
    if (live) await live.serialize(async () => { signal.throwIfAborted(); await write(live.run) })
    else await write(run)
    await this.recordHistory(run, candidate, 'passed')
    if (!run.autoCrop) return
    if (live?.enqueuePromotion) { live.enqueuePromotion(live.run.candidates.find(item => item.id === candidate.id)!); return }
    const work = this.promoteSettled(run, candidate, actor, signal, receipt)
    this.promotions.add(work)
    void work.catch(() => { /* The candidate carries its own promotion failure. */ }).finally(() => this.promotions.delete(work))
  }

  /** Promote a candidate accepted after its sourcing run settled, then close the streaming intake it reopened.
   * @param run Settled run.
   * @param candidate Accepted candidate.
   * @param actor Profile owner.
   * @param signal Decision lifetime.
   * @param receipt Approval covering the original download, when available.
   */
  private async promoteSettled(run: Run, candidate: Candidate, actor: DomainActor, signal: AbortSignal, receipt?: HumanApprovalReceipt): Promise<void> {
    if (run.autoCropRunId) await this.deps.cropStreamingReopen?.(run.autoCropRunId).catch((error: unknown) => { void error /* A cancelled batch stays closed; the promotion reports it. */ })
    try {
      const config = run.frozenConfig, vision = await this.deps.vision(config)
      const { serialize, claimVision } = this.runBudgetHelpers(run, config, signal)
      let references: VisionImage[] | undefined
      const promoter = this.createPromoter({ run, config, vision, actor, api: undefined, signal, ...(receipt ? { receipt } : {}), references: async () => references ??= await this.reviewReferences(run.skill, config, actor, signal, run.id), serialize, claimVision })
      promoter.enqueue(candidate)
      await promoter.drain()
    } finally {
      // A settled run owns no worker, so every admission it created or reopened must be closed again here.
      if (run.autoCropRunId && !this.active.has(run.id)) await this.deps.cropStreamingClose?.(run.autoCropRunId).catch((error: unknown) => { void error /* Closing is retried by the next settlement. */ })
    }
  }

  /** @param raw Run and candidate identities. @param actor Authenticated agent Session. @returns The exact unclear review and approval digest; rule failures and infeasible adaptations reject. */
  inspectAcceptUnclearPlan(raw: unknown, actor: DomainActor): { summary: Json; snapshotDigest: string } {
    this.assertAgent(actor)
    const { input, run, candidate } = this.unclearCandidate(raw)
    return { summary: toJson({ operation: 'sourcing-accept-unclear', runId: run.id, candidate: this.agentCandidate(candidate) }), snapshotDigest: contentDigest({ input, skill: run.skill, candidate }) }
  }

  /** @param raw Stable handoff operation id, run, name and candidate ids. @param actor Authenticated agent Session. @returns Selected review summaries and current exact-image digest before original review and crop admission. */
  inspectHandoffPlan(raw: unknown, actor: DomainActor): { summary: Json; snapshotDigest: string } {
    this.assertAgent(actor)
    const input = handoffInput.parse(raw), run = this.settled(input.id), selected = [...new Set(input.candidateIds)].sort()
    const candidates = selected.map(id => run.candidates.find(candidate => candidate.id === id))
    if (candidates.some(candidate => !candidate?.imageId || candidate.status !== 'passed')) throw conflict('Select only reviewed candidates that passed.')
    const images = candidates.map(candidate => this.deps.domain.authorizedImage(candidate!.imageId!, actor).image)
    return { summary: toJson({ operation: 'sourcing-handoff-crop', runId: run.id, name: input.name, count: selected.length, candidates: candidates.map(candidate => this.agentCandidate(candidate!)) }), snapshotDigest: contentDigest({ input: { ...input, candidateIds: selected }, skill: run.skill, candidates, images, config: run.frozenConfig }) }
  }

  /** @param raw Approved local start fields with operationId equal to the plan id. @param actor Authenticated agent Session. @param receipt Genuine one-time human approval. @param signal Admission lifetime. @returns Started local run summary; receipt stays attached to its import worker. */
  startLocalApproved(raw: unknown, actor: DomainActor, receipt: HumanApprovalReceipt, signal: AbortSignal): Promise<Json> {
    return this.agentMutation(actor, signal, async lifetime => {
      assertHumanApproval(receipt, { actor, profileId: this.deps.domain.profileId })
      const inspection = await this.inspectLocalStartPlan(raw, actor)
      this.assertApprovedSnapshot(inspection.snapshotDigest, receipt)
      const input = startInput(this.deps.config()).extend({ mode: z.literal('local').default('local') }).parse(raw)
      if (input.operationId !== receipt.planId) throw conflict('The local start identity must match its approved plan.')
      return toJson({ run: this.agentRun(await this.start(input, actor, lifetime, receipt)) })
    })
  }

  /** @param raw Approved run and candidate identities. @param actor Authenticated agent Session. @param receipt Genuine one-time human approval. @param signal Request lifetime. @returns Updated run summary after strict review admission. */
  acceptUnclearApproved(raw: unknown, actor: DomainActor, receipt: HumanApprovalReceipt, signal: AbortSignal): Promise<Json> {
    return this.agentMutation(actor, signal, async lifetime => {
      assertHumanApproval(receipt, { actor, profileId: this.deps.domain.profileId })
      const inspection = this.inspectAcceptUnclearPlan(raw, actor)
      this.assertApprovedSnapshot(inspection.snapshotDigest, receipt)
      const { run, candidate } = this.unclearCandidate(raw)
      lifetime.throwIfAborted()
      await this.acceptUnclear(run, candidate, actor, lifetime, receipt)
      return toJson({ run: this.agentRun(this.requireRun(run.id)) })
    })
  }

  /** @param raw Approved handoff fields with operationId equal to the plan id. @param actor Authenticated agent Session. @param receipt Genuine one-time human approval covering originals and crop admission. @param signal Handoff lifetime. @returns Durable crop receipt reused on retries. */
  handoffCropApproved(raw: unknown, actor: DomainActor, receipt: HumanApprovalReceipt, signal: AbortSignal): Promise<Json> {
    return this.agentMutation(actor, signal, async lifetime => {
      assertHumanApproval(receipt, { actor, profileId: this.deps.domain.profileId })
      const input = handoffInput.parse(raw)
      if (input.operationId !== receipt.planId) throw conflict('The handoff identity must match its approved plan.')
      const run = this.settled(input.id), selected = [...new Set(input.candidateIds)].sort()
      const prior = Object.hasOwn(run.handoffs, input.operationId) ? run.handoffs[input.operationId] : undefined
      if (prior && prior.digest !== contentDigest({ name: input.name, selected })) throw conflict('The handoff identity belongs to a different selection.')
      if (prior?.receipt) return toJson(prior.receipt)
      const inspection = this.inspectHandoffPlan(input, actor)
      this.assertApprovedSnapshot(inspection.snapshotDigest, receipt)
      if (!this.deps.cropApproved) throw unavailable('Approved crop handoff is unavailable for this profile.')
      return toJson(await this.handoff(input, actor, lifetime, receipt))
    })
  }

  private assertApprovedSnapshot(snapshotDigest: string, receipt: HumanApprovalReceipt): void {
    if (snapshotDigest !== receipt.snapshotDigest) throw new CuratorError('AGENT_PLAN_CHANGED', 'sourcing', 'The sourcing records, files or settings changed after planning. Create a new plan.')
  }

  private async more(id: string, actor: DomainActor, signal: AbortSignal): Promise<Run> {
    const run = this.requireRun(id), config = run.frozenConfig
    if (run.status === 'running' || run.mode !== 'unsplash-api' || !run.hasMore || !hasSearchSupply(run)) throw conflict('There is no available result page or this sourcing run is active.')
    this.requireRunCapacity(run.id)
    await this.reopenCropIntake(run)
    const api = await this.requireUnsplash(config), vision = await this.deps.vision(config)
    signal.throwIfAborted()
    await this.launch(run, config, vision, actor, [], api)
    return run
  }

  private async moreRelated(input: z.infer<typeof unclearInput>, actor: DomainActor, signal: AbortSignal): Promise<Run> {
    this.requireRunCapacity(input.id)
    const run = this.settled(input.id), candidate = run.candidates.find(item => item.id === input.candidateId)
    if (candidate?.status !== 'passed') throw conflict('Only passed candidates can expand similar images.')
    const photoId = candidate.galleryPhoto?.id ?? candidate.photo?.id
    if (!photoId) throw conflict('Only online Unsplash candidates support finding similar images.')
    if (run.relatedCursors?.[photoId] === null) throw conflict('No more similar images are available for this candidate.')
    const config = run.frozenConfig
    if (Math.min(config.limits.maxCandidates - run.candidates.length, config.limits.maxVisionCalls - run.visionCalls) <= 0) throw conflict('This sourcing run reached its candidate or review budget.')
    await this.reopenCropIntake(run)
    const api = await this.requireUnsplash(config), vision = await this.deps.vision(config)
    signal.throwIfAborted()
    await this.launchRelated(run, config, vision, actor, api, photoId)
    return run
  }

  /** @param run Settled auto-crop run. @returns Completion after its streaming crop batch accepts more admissions again. */
  private async reopenCropIntake(run: Run): Promise<void> {
    if (!run.autoCrop || !run.autoCropRunId) return
    await this.deps.cropStreamingReopen?.(run.autoCropRunId).catch((error: unknown) => { void error /* A cancelled batch stays closed; each new admission reports it. */ })
  }

  private async mutate(operation: SourcingOperation, args: Record<string, Json>, actor: DomainActor, signal: AbortSignal): Promise<Json> {
    switch (operation) {
      case 'sourcing-history-clear': {
        const input = sourcingHistoryClearInputSchema.parse(args)
        if (input.ids && input.ids.length > this.deps.config().limits.maxCandidates) throw conflict('Select fewer sourcing history entries.')
        const selected = input.ids ? new Set(input.ids) : undefined, bySkill = new Map<string, Set<string>>()
        const changed: Run[] = []
        let cleared = 0, removedDedup = 0
        for (const run of this.storedRuns()) {
          if (!run.deleted || (input.skillId !== undefined && run.skill.id !== input.skillId)) continue
          const removed = run.candidates.filter(candidate => !selected || selected.has(sourcingHistoryEntryIdSchema.parse(`${run.id}:${candidate.id}`)))
          if (!removed.length) continue
          const removedIds = new Set(removed.map(candidate => candidate.id))
          run.candidates = run.candidates.filter(candidate => !removedIds.has(candidate.id))
          cleared += removed.length
          changed.push(run)
          if (input.clearDedup) {
            const keys = bySkill.get(run.skill.id) ?? new Set<string>()
            for (const candidate of removed) keys.add(candidate.sourceKey)
            bySkill.set(run.skill.id, keys)
          }
        }
        for (const [skillId, keys] of bySkill) await this.updateHistory(skillId, history => {
          const previous = history.entries.length
          history.entries = history.entries.filter(entry => entry.outcome === 'sample' || !keys.has(entry.sourceKey))
          removedDedup += previous - history.entries.length
          this.clearHistoryCursors(history)
        })
        for (const run of changed) await this.save(runPrefix + run.id, run.candidates.length ? run : null)
        return { cleared, removedDedup }
      }
      case 'sourcing-history-remove': {
        const input = sourcingHistoryRemoveInputSchema.parse(args)
        if (input.ids.length > this.deps.config().limits.maxCandidates) throw conflict('Select fewer sourcing history entries.')
        const selected = new Set(input.ids), bySkill = new Map<string, Set<string>>()
        for (const run of this.storedRuns()) for (const candidate of run.candidates) {
          if (!selected.has(sourcingHistoryEntryIdSchema.parse(`${run.id}:${candidate.id}`))) continue
          const keys = bySkill.get(run.skill.id) ?? new Set<string>()
          keys.add(candidate.sourceKey)
          bySkill.set(run.skill.id, keys)
        }
        let removed = 0
        for (const [skillId, keys] of bySkill) await this.updateHistory(skillId, history => {
          const previous = history.entries.length
          history.entries = history.entries.filter(entry => entry.outcome === 'sample' || !keys.has(entry.sourceKey))
          removed += previous - history.entries.length
          this.clearHistoryCursors(history)
        })
        return { removed }
      }
      case 'sourcing-skill-save': {
        const input = skillKey.partial().extend({ criteria: sourcingCriteriaSchema }).parse(args)
        if (input.id && input.revision === undefined) throw conflict('Load the current Skill revision before saving.')
        const previous = input.id ? this.skill(input.id, input.revision) : undefined
        const skill = sourcingSkillSchema.parse({ schemaVersion: 1, id: previous?.id ?? randomUUID(), revision: (previous?.revision ?? 0) + 1, samples: previous?.samples ?? [], criteria: input.criteria })
        return await this.saveSkill(skill)
      }
      case 'sourcing-skill-delete': case 'sourcing-skill-reset': {
        const input = skillKey.parse(args), skill = this.skill(input.id, input.revision)
        const builtin = builtinSourcingSkill(skill.id)
        if (operation === 'sourcing-skill-reset' && builtin) return await this.saveSkill({ ...structuredClone(builtin), revision: skill.revision + 1 })
        if (builtin || operation === 'sourcing-skill-reset') throw conflict('Only built-in Skills have a reset template.')
        await this.updateHistory(skill.id, () => null)
        await this.save(skillPrefix + skill.id, null)
        return { deleted: true }
      }
      case 'sourcing-skill-reset-history': {
        const input = z.strictObject({ id: sourcingSkillSchema.shape.id }).parse(args)
        this.skill(input.id)
        let cleared = 0
        await this.updateHistory(input.id, history => {
          cleared = history.entries.length
          history.entries = []; history.keywordCursors = {}; history.visualSessions = {}; history.nextVisualSeedOffset = 0; history.nextQueryOffset = 0
        })
        return toJson({ reset: true, cleared })
      }
      case 'sourcing-skill-add-samples': {
        const config = this.deps.config()
        const input = skillKey.extend({
          files: z.array(fileSchema).min(1).max(config.limits.maxLocalReferenceFiles),
          role: sourcingSampleSchema.shape.role, grade: sourcingSampleGradeSchema.optional(),
        }).parse(args)
        const skill = this.skill(input.id, input.revision)
        const digests = new Set<string>()
        for (const sample of skill.samples) {
          const builtin = builtinSourcingSample(sample.imageId)
          if (builtin) digests.add(builtin.sha256)
          else {
            const { image, asset } = this.deps.domain.authorizedImage(sample.imageId, actor)
            digests.add(image.blob.digest)
            if (asset.originalBlob) digests.add(asset.originalBlob.digest)
          }
        }
        for (const file of input.files) {
          const saved = await this.importLocal(file, actor, signal)
          if (digests.has(saved.image.blob.digest) || (saved.asset.originalBlob && digests.has(saved.asset.originalBlob.digest))) continue
          digests.add(saved.image.blob.digest)
          if (saved.asset.originalBlob) digests.add(saved.asset.originalBlob.digest)
          await this.save(sourcingImageManifestKey(saved.image.id), { skillId: skill.id, policyVersion: sourcingPolicyVersion }, saved.records)
          skill.samples.push(sourcingSampleSchema.parse({ name: file.name, imageId: saved.image.id, role: input.role, ...(input.grade === undefined ? {} : { grade: input.grade }) }))
        }
        return await this.saveSkill({ ...skill, revision: skill.revision + 1 })
      }
      case 'sourcing-skill-update-sample': {
        const input = updateSampleInput.parse(args)
        const skill = this.skill(input.id, input.revision)
        const sample = skill.samples.find(item => item.imageId === input.imageId)
        if (!sample) throw unavailable('This sample image is not in the Skill.')
        if (input.grade === null) delete sample.grade
        else if (input.grade !== undefined) sample.grade = input.grade
        if (input.role !== undefined) sample.role = input.role
        return await this.saveSkill({ ...skill, revision: skill.revision + 1 })
      }
      case 'sourcing-skill-remove-sample': {
        const input = sampleKey.parse(args), skill = this.skill(input.id, input.revision)
        return await this.saveSkill({ ...skill, revision: skill.revision + 1, samples: skill.samples.filter(sample => sample.imageId !== input.imageId) })
      }
      case 'sourcing-skill-distill': {
        const input = skillKey.parse(args), skill = this.skill(input.id, input.revision), config = this.deps.config()
        const samples = distillationSamples(skill.samples, config.limits.maxReferenceImages)
        const images: VisionImage[] = []
        for (const sample of samples) {
          if (builtinSourcingSample(sample.imageId)) {
            const file = await this.builtinSamples.read(sample.imageId, { ...this.bounds(config, signal), maxBytes: config.limits.maxReferenceBytes })
            images.push({ imageVersionId: sample.imageId, digest: file.digest, mime: file.mime, role: sample.role, storedImage: { storageRef: file.storageRef, byteLength: file.byteLength }, bytes: file.bytes })
          } else images.push(await this.visionImage(this.deps.domain.authorizedImage(sample.imageId, actor).image, sample.role, signal))
        }
        const vision = await this.deps.vision(config)
        const criteria = await this.ask(vision, config, 'sourcing-distill', { taskBrief: 'Draft a sourcing Skill from these saved samples.', usage: { currentName: skill.criteria.name, locale: 'Use the language of the current Skill name.' }, images }, sourcingCriteriaSchema, signal)
        return toJson({ criteria })
      }
      case 'sourcing-run-start': return toJson({ run: this.view(await this.start(args, actor, signal)) })
      case 'sourcing-related-start': return toJson({ run: this.view(await this.startRelated(args, actor, signal)) })
      case 'sourcing-run-more': return toJson({ run: this.view(await this.more(runKey.parse(args).id, actor, signal)) })
      case 'sourcing-run-related': return toJson({ run: this.view(await this.moreRelated(unclearInput.parse(args), actor, signal)) })
      case 'sourcing-run-stop': case 'sourcing-run-delete': {
        const { id, preserveHistory } = (operation === 'sourcing-run-delete' ? runKey.extend({ preserveHistory: z.boolean().default(true) }) : runKey.extend({ preserveHistory: z.literal(true).default(true) })).parse(args)
        const active = this.active.get(id)
        if (active) { active.cancel.abort(); await active.work }
        const run = this.requireRun(id)
        if (operation === 'sourcing-run-stop') return toJson({ run: this.view(run) })
        if (!preserveHistory) await this.updateHistory(run.skill.id, history => {
          history.entries = history.entries.filter(entry => entry.outcome === 'sample' || entry.runId !== run.id)
          this.clearHistoryCursors(history)
        })
        await this.save(runPrefix + id, { ...run, deleted: true })
        return { deleted: true }
      }
      case 'sourcing-candidate-decide': {
        const input = runKey.extend({ candidateId: sourcingCandidateSchema.shape.id, decision: z.enum(['accept-style', 'accept-clarity']).optional() }).parse(args)
        const run = this.requireRun(input.id), candidate = run.candidates.find(item => item.id === input.candidateId)
        const decision = input.decision ?? (candidate?.status === 'low-clarity' ? 'accept-clarity' : 'accept-style')
        if (decision === 'accept-clarity') {
          if (!candidate?.review || candidate.status !== 'low-clarity' || sourcingStatus(candidate.review, candidate.styleAccepted === true, true) !== 'passed') {
            throw conflict('Only a low-clarity candidate with all clothing and style checks passed can be accepted.')
          }
          await this.acceptClarity(run, candidate, actor, signal)
          return toJson({ run: this.view(this.requireRun(run.id)) })
        }
        if (!candidate?.review || candidate.review.style.decision !== 'unclear' || sourcingStatus(candidate.review, true, candidate.clarityAccepted === true) !== 'passed') throw conflict('Only an unclear style result with all rules passed can be accepted.')
        await this.acceptUnclear(run, candidate, actor, signal)
        return toJson({ run: this.view(this.requireRun(run.id)) })
      }
      case 'sourcing-handoff-crop': return toJson(await this.handoff(handoffInput.parse(args), actor, signal))
      default: throw new CuratorError('invalid-input', 'sourcing', 'Unknown sourcing mutation.')
    }
  }

  /** @param args Exact task and model or operation request to observe. @param actor Authenticated profile owner. @param signal Subscription lifetime; cancellation detaches without stopping the task. @returns Coalesced real request snapshots through terminal settlement. */
  followExecution(args: Record<string, Json>, actor: DomainActor, signal: AbortSignal): Response {
    this.lifetime.signal.throwIfAborted()
    this.deps.domain.repository.assertProfile(actor.profileId)
    if (actor.kind !== 'human' || actor.sessionId) throw new CuratorError('owner-denied', 'sourcing-execution', 'Sourcing requires the profile owner.')
    const input = sourcingExecutionStreamInputSchema.parse(args)
    return this.executions.follow(this.requireRun(input.id), input.requestId, AbortSignal.any([signal, this.lifetime.signal]))
  }

  private storedRuns(): Run[] {
    return this.deps.domain.repository.projectManifestStates(runPrefix, ({ state }) => state === null ? undefined : runStorageSchema.parse(state)).filter((run): run is Run => run !== undefined)
  }

  private listHistory(args: Record<string, Json>) {
    const input = sourcingHistoryListInputSchema.parse(args), limits = this.deps.config().limits
    if (input.limit !== undefined && input.limit > limits.maxCandidates) throw conflict('The sourcing history page exceeds the configured candidate limit.')
    const histories = new Map<string, SkillHistory>()
    const entries: SourcingHistoryEntry[] = []
    let deletedCount = 0
    for (const run of this.storedRuns()) {
      if (input.skillId !== undefined && run.skill.id !== input.skillId) continue
      if (run.deleted) deletedCount += run.candidates.length
      const history = histories.get(run.skill.id) ?? this.readHistory(run.skill.id)
      histories.set(run.skill.id, history)
      const publicCandidates = this.view(run).candidates
      for (const [index, candidate] of run.candidates.entries()) {
        const dedup = history.entries.find(entry => entry.sourceKey === candidate.sourceKey)
        if (input.status !== undefined && candidate.status !== input.status) continue
        if (input.inDedup !== undefined && input.inDedup !== (dedup !== undefined)) continue
        entries.push({ id: sourcingHistoryEntryIdSchema.parse(`${run.id}:${candidate.id}`), runId: run.id, candidateId: candidate.id,
          skillId: run.skill.id, skillName: run.skill.criteria.name, query: run.query, createdAt: candidate.createdAt ?? run.createdAt,
          deleted: run.deleted === true, inDedup: dedup !== undefined, ...(dedup ? { dedupOutcome: dedup.outcome } : {}), candidate: publicCandidates[index]! })
      }
    }
    entries.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))
    const previous = input.cursor === undefined ? -1 : entries.findIndex(entry => entry.id === input.cursor)
    if (input.cursor !== undefined && previous < 0) throw new CuratorError('invalid-input', 'sourcing-history', 'This history cursor is unavailable for the selected filters.')
    const start = previous + 1, limit = input.limit ?? Math.min(limits.pageSize, limits.maxCandidates)
    const page = entries.slice(start, start + limit)
    return { entries: page, nextCursor: start + page.length < entries.length ? page.at(-1)!.id : null, removeLimit: limits.maxCandidates, deletedCount }
  }

  private clearHistoryCursors(history: SkillHistory): void {
    history.keywordCursors = {}; history.visualSessions = {}; history.nextVisualSeedOffset = 0; history.nextQueryOffset = 0
  }

  private readHistory(skillId: string): SkillHistory {
    const state = this.deps.domain.repository.manifest(historyPrefix + skillId)?.state
    return state === undefined || state === null ? skillHistorySchema.parse({ schemaVersion: 1, entries: [] }) : skillHistorySchema.parse(state)
  }

  private updateHistory(skillId: string, mutate: (history: SkillHistory) => void | null): Promise<void> {
    const previous = this.historyLocks.get(skillId) ?? Promise.resolve()
    const work = previous.catch((error) => { /* The previous caller observes this failed history update. */ void error }).then(async () => {
      const history = this.readHistory(skillId)
      if (mutate(history) === null) { await this.save(historyPrefix + skillId, null); return }
      const byRecent = <T extends { updatedAt: string }>(a: T, b: T) => b.updatedAt.localeCompare(a.updatedAt)
      const hard = history.entries.filter(entry => entry.outcome === 'handed-off' || entry.outcome === 'sample').sort(byRecent)
      const soft = history.entries.filter(entry => entry.outcome !== 'handed-off' && entry.outcome !== 'sample').sort(byRecent)
      history.entries = [...hard, ...soft].slice(0, this.deps.config().limits.sourcingHistoryMaxEntries)
      const cursorCap = this.deps.config().limits.sourcingCursorCacheMaxEntries
      history.keywordCursors = Object.fromEntries(Object.entries(history.keywordCursors).sort((a, b) => byRecent(a[1], b[1])).slice(0, cursorCap))
      history.visualSessions = Object.fromEntries(Object.entries(history.visualSessions).sort((a, b) => byRecent(a[1], b[1])).slice(0, cursorCap))
      await this.save(historyPrefix + skillId, history)
    })
    this.historyLocks.set(skillId, work)
    void work.finally(() => { if (this.historyLocks.get(skillId) === work) this.historyLocks.delete(skillId) }).catch((error) => { /* The update caller observes the failure. */ void error })
    return work
  }

  private skillSampleSourceKeys(skill: Skill, actor: DomainActor): Set<string> {
    const keys = new Set<string>()
    for (const sample of skill.samples) {
      if (builtinSourcingSample(sample.imageId)) continue
      try {
        const { asset } = this.deps.domain.authorizedImage(sample.imageId, actor)
        if (asset.source.kind === 'provider' && asset.source.providerId === 'unsplash') keys.add(contentDigest(asset.source.providerAssetId))
      } catch (error) {
        if (!(error instanceof CuratorError) || error.code !== 'reference-unavailable') throw error
      }
    }
    return keys
  }

  private buildExternalSkipSet(run: Run, actor: DomainActor): Set<string> {
    if (run.allowDuplicates) return new Set()
    const keys = this.skillSampleSourceKeys(run.skill, actor), digest = skillCriteriaDigest(run.skill.criteria)
    for (const entry of this.readHistory(run.skill.id).entries) {
      if (entry.outcome !== 'rejected' || (entry.criteriaDigest === digest && entry.policyVersion === sourcingPolicyVersion)) keys.add(entry.sourceKey)
    }
    return keys
  }

  private isClaimedByOther(skillId: string, runId: string, sourceKey: string): boolean {
    const owner = this.claimedKeys.get(skillId)?.get(sourceKey)
    return owner !== undefined && owner !== runId
  }

  private claimSourceKey(skillId: string, runId: string, sourceKey: string): boolean {
    if (this.isClaimedByOther(skillId, runId, sourceKey)) return false
    const claims = this.claimedKeys.get(skillId) ?? new Map<string, string>()
    claims.set(sourceKey, runId)
    this.claimedKeys.set(skillId, claims)
    return true
  }

  private releaseSourceKey(skillId: string, runId: string, sourceKey: string): void {
    const claims = this.claimedKeys.get(skillId)
    if (claims?.get(sourceKey) === runId) claims.delete(sourceKey)
    if (claims?.size === 0) this.claimedKeys.delete(skillId)
  }

  private releaseAllForRun(skillId: string, runId: string): void {
    const claims = this.claimedKeys.get(skillId)
    for (const [key, owner] of claims ?? []) if (owner === runId) this.releaseSourceKey(skillId, runId, key)
  }

  private async recordHistory(run: Run, candidate: Candidate, outcome: HistoryEntry['outcome']): Promise<void> {
    if (!candidate.galleryPhoto && !candidate.photo) return
    await this.updateHistory(run.skill.id, history => {
      const previous = history.entries.find(entry => entry.sourceKey === candidate.sourceKey)
      if (previous?.outcome === 'sample' || (previous?.outcome === 'handed-off' && outcome !== 'sample')) return
      const entry: HistoryEntry = { sourceKey: candidate.sourceKey, outcome, updatedAt: new Date().toISOString(), runId: run.id,
        ...(outcome === 'rejected' ? { criteriaDigest: skillCriteriaDigest(run.skill.criteria), policyVersion: sourcingPolicyVersion } : {}) }
      history.entries = history.entries.filter(item => item.sourceKey !== entry.sourceKey)
      history.entries.push(entry)
    })
  }

  private skill(id: string, revision?: number): Skill {
    const manifest = this.deps.domain.repository.manifest(skillPrefix + id)
    const builtin = builtinSourcingSkill(id)
    const skill = manifest ? (manifest.state === null ? undefined : sourcingSkillSchema.parse(manifest.state)) : builtin ? structuredClone(builtin) : undefined
    if (!skill) throw unavailable('This sourcing Skill is unavailable.')
    if (revision !== undefined && skill.revision !== revision) throw new CuratorError('revision-conflict', 'sourcing-skill', 'The Skill changed. Reload it before editing.')
    return hydrateBuiltinSampleUrls(skill)
  }

  private async saveSkill(skill: Skill) {
    await this.save(skillPrefix + skill.id, skill)
    return toJson({ skill })
  }

  private readRun(id: string): Run | undefined {
    const state = this.deps.domain.repository.manifest(runPrefix + id)?.state
    if (!state || typeof state !== 'object' || Array.isArray(state) || state.deleted === true) return undefined
    // The versioned public and Host fields are validated together at storage reads.
    return runStorageSchema.parse(state)
  }

  private requireRun(id: string): Run { return this.readRun(id) ?? this.missingRun() }
  private missingRun(): never { throw unavailable('This sourcing run is unavailable.') }
  private settled(id: string): Run {
    const run = this.requireRun(id)
    if (run.status === 'running') throw conflict('Wait for the review to finish or stop the run.')
    return run
  }

  private view(run: Run): SourcingRun {
    const { schemaVersion: _version, requestDigest: _digest, frozenConfig: _config, orientation: _orientation, searchState: _searchState, relatedCursors: _relatedCursors, relatedPageSize: _relatedPageSize, relatedSeedPhotoId: _relatedSeedPhotoId, relatedBuffer: _relatedBuffer, nextPage: _page, nextCursor: _cursor, visionCalls: _calls, reservedBytes: _bytes, handoffs: _handoffs, deleted: _deleted, candidates, ...view } = run
    return { ...view, activity: this.executions.activity(run), candidates: candidates.map(({ sourceKey: _key, imageId, seedSampleId: _seedSampleId, clarityCropIds, photo, galleryPhoto, ...candidate }) => {
      const photoId = galleryPhoto?.id ?? photo?.id
      const clarityCrops = clarityCropIds?.map(({ imageId: cropImageId, ...rest }) => ({ ...rest, image: imagePath(cropImageId) }))
      return {
        ...candidate,
        ...(imageId && candidate.review ? { reviewImage: imagePath(imageId) } : {}),
        ...(clarityCrops?.length ? { clarityCrops } : {}),
        ...(photoId ? { canFindRelated: run.relatedCursors?.[photoId] !== null, canStartRelated: true } : {}),
      }
    }) }
  }

  private async save(aggregateId: string, state: unknown, records: CuratorRecord[] = []) {
    const snapshot = toJson(state), previous = this.saves.get(aggregateId) ?? Promise.resolve()
    const work = previous.catch(() => { /* The previous caller owns its failure; this write still checks the current revision. */ }).then(async () => {
      const revision = this.deps.domain.repository.manifest(aggregateId)?.revision ?? 0
      await this.deps.domain.repository.commit({ aggregateId, expectedRevision: revision, operationId: randomUUID(), request: { revision }, records, state: snapshot, pruneReceipts: true })
    })
    this.saves.set(aggregateId, work)
    try { await work } finally { if (this.saves.get(aggregateId) === work) this.saves.delete(aggregateId) }
  }

  private async start(raw: unknown, actor: DomainActor, signal: AbortSignal, receipt?: HumanApprovalReceipt): Promise<Run> {
    const config = structuredClone(this.deps.config())
    const input = startInput(config).parse(raw)
    const id = sourcingRunSchema.shape.id.parse(input.operationId)
    const prior = this.readRun(id)
    const requestDigest = contentDigest(input)
    if (prior) {
      if (prior.requestDigest !== requestDigest) throw conflict('This run identity belongs to a different request.')
      return prior
    }
    if (this.deps.domain.repository.manifest(runPrefix + id)) throw conflict('This run identity is already in use.')
    this.requireRunCapacity(id)
    if (input.mode === 'local' && !input.files?.length) throw conflict('Choose local images first.')
    const api = input.mode === 'unsplash-api' ? await this.requireUnsplash(config) : undefined
    const vision = await this.deps.vision(config)
    const run: Run = { orientation: input.orientation ?? config.limits.sourcingDefaultOrientation, schemaVersion: 1, requestDigest, frozenConfig: config, id, skill: this.skill(input.skillId), query: input.query, mode: input.mode, createdAt: new Date().toISOString(), status: 'running', candidates: [], hasMore: false, nextPage: 1, nextCursor: null, visionCalls: 0, reservedBytes: 0, handoffs: {} }
    if (input.autoCrop) run.autoCrop = true
    if (input.mode === 'unsplash-api') {
      if (input.allowDuplicates) run.allowDuplicates = true
      if (input.targetPassedCount !== undefined) run.targetPassedCount = input.targetPassedCount
      const mode = input.searchMode ?? config.limits.sourcingDefaultSearchMode
      const positives = run.skill.samples.filter(sample => sample.role === 'positive').sort(compareSampleGrade)
      const selected = input.seedImageId ? positives.find(sample => sample.imageId === input.seedImageId) : undefined
      if (input.seedImageId && !selected) throw conflict('Select a positive sample from this Skill as the visual search seed.')
      if (mode === 'visual' && !positives.length) throw conflict('Add at least one positive sample to use visual search.')
      const history = this.readHistory(run.skill.id)
      const offset = !run.allowDuplicates && !selected && mode !== 'keyword' && positives.length ? history.nextVisualSeedOffset % positives.length : 0
      const orderedPositives = [...positives.slice(offset), ...positives.slice(0, offset)]
      const seeds = mode === 'keyword' ? [] : selected ? [selected] : orderedPositives.slice(0, config.limits.sourcingVisualSeedLimit)
      const batchLimit = Math.min(config.limits.pageSize, config.limits.maxCandidates, config.limits.maxVisionCalls, 30)
      const visualTarget = mode === 'hybrid' && seeds.length && batchLimit > 1 ? Math.max(1, Math.min(batchLimit - 1, Math.round(batchLimit * config.limits.sourcingHybridVisualRatio))) : 0
      run.searchMode = mode
      if (selected) run.seedImageId = selected.imageId
      if (mode === 'hybrid' && !seeds.length) run.retrievalNotice = 'no-positive-samples'
      run.searchState = { mode, keywordCursor: null, keywordExhausted: mode === 'visual', keywordPageSize: Math.min(30, Math.max(1, batchLimit - visualTarget) * 3), visualPageSize: 30,
        visualSessions: seeds.map(sample => ({ seedImageId: sample.imageId, visualSearchId: null, cursor: null, exhausted: false })), activeVisualIndex: 0, visualBuffer: [] }
      if (!run.allowDuplicates && api) {
        const state = run.searchState, now = Date.now()
        const fresh = (updatedAt: string) => now - Date.parse(updatedAt) >= 0 && now - Date.parse(updatedAt) <= config.limits.sourcingCursorTtlMs
        const savedKeyword = history.keywordCursors[keywordScopeKey(run, config, api, state.keywordPageSize)]
        if (mode !== 'visual' && savedKeyword?.pageSize === state.keywordPageSize && fresh(savedKeyword.updatedAt)) {
          state.keywordCursor = savedKeyword.cursor
          state.keywordCursorFromHistory = true
        }
        for (const session of state.visualSessions) {
          const saved = history.visualSessions[session.seedImageId]
          if (saved?.pageSize === state.visualPageSize && fresh(saved.updatedAt)) {
            session.visualSearchId = saved.visualSearchId; session.cursor = saved.cursor; session.fromHistory = true
          }
        }
        const sampleKeys = this.skillSampleSourceKeys(run.skill, actor)
        await this.updateHistory(run.skill.id, latest => {
          for (const sourceKey of sampleKeys) {
            latest.entries = latest.entries.filter(entry => entry.sourceKey !== sourceKey)
            latest.entries.push({ sourceKey, outcome: 'sample', updatedAt: new Date().toISOString() })
          }
        })
      }
    }
    signal.throwIfAborted()
    await this.launch(run, config, vision, actor, input.files ?? [], api, !!run.targetPassedCount && !!api, receipt)
    return run
  }

  private async startRelated(raw: unknown, actor: DomainActor, signal: AbortSignal): Promise<Run> {
    const input = runKey.extend({ operationId: z.uuid(), candidateId: sourcingCandidateSchema.shape.id }).parse(raw)
    const id = sourcingRunSchema.shape.id.parse(input.operationId), requestDigest = contentDigest({ operation: 'sourcing-related-start', ...input })
    const prior = this.readRun(id)
    if (prior) {
      if (prior.requestDigest !== requestDigest) throw conflict('This run identity belongs to a different request.')
      return prior
    }
    if (this.deps.domain.repository.manifest(runPrefix + id)) throw conflict('This run identity is already in use.')
    this.requireRunCapacity(id)
    const source = this.requireRun(input.id), candidate = source.candidates.find(item => item.id === input.candidateId)
    const photoId = candidate?.galleryPhoto?.id ?? candidate?.photo?.id
    if (!candidate || !photoId) throw conflict('Only online Unsplash candidates support finding similar images.')
    const config = structuredClone(source.frozenConfig)
    const api = await this.requireUnsplash(config), vision = await this.deps.vision(config)
    const run: Run = {
      schemaVersion: 1, id, requestDigest, frozenConfig: config, skill: structuredClone(source.skill), query: source.query,
      mode: 'unsplash-api', ...(source.orientation ? { orientation: source.orientation } : {}),
      ...(source.allowDuplicates ? { allowDuplicates: true } : {}), ...(source.targetPassedCount === undefined ? {} : { targetPassedCount: source.targetPassedCount }), ...(source.autoCrop ? { autoCrop: true } : {}),
      relatedSource: { runId: source.id, candidateId: candidate.id, name: candidate.name }, relatedSeedPhotoId: photoId, relatedBuffer: [], relatedCursors: {},
      createdAt: new Date().toISOString(), status: 'running', hasMore: false, candidates: [], nextPage: 1, visionCalls: 0, reservedBytes: 0, handoffs: {},
    }
    signal.throwIfAborted()
    await this.launch(run, config, vision, actor, [], api, run.targetPassedCount !== undefined)
    return run
  }

  private requireRunCapacity(id: string): void {
    this.lifetime.signal.throwIfAborted()
    if (this.active.has(id)) throw conflict('Wait for this sourcing run to finish or stop it.')
    if (this.active.size >= this.deps.config().limits.sourcingMaxConcurrentRuns) throw new CuratorError('SOURCING_RUN_LIMIT', 'sourcing', 'The sourcing run limit is reached. Wait for a run to finish or stop one.')
  }

  private async acquirePreview(limit: number, signal: AbortSignal): Promise<() => void> {
    signal.throwIfAborted()
    return await new Promise((resolve, reject) => {
      const abort = () => {
        this.previewWaiters.delete(grant)
        reject(signal.reason)
      }
      const grant = () => {
        if (this.previewInFlight >= limit) return
        this.previewWaiters.delete(grant)
        signal.removeEventListener('abort', abort)
        this.previewInFlight++
        let released = false
        resolve(() => {
          if (released) return
          released = true
          this.previewInFlight--
          for (const waiter of this.previewWaiters) waiter()
        })
      }
      signal.addEventListener('abort', abort, { once: true })
      this.previewWaiters.add(grant)
      for (const waiter of this.previewWaiters) waiter()
    })
  }

  private sourcingRunDeadlineMs(config: CuratorConfig): number {
    return config.limits.sourcingDeadlineMs ?? config.limits.deadlineMs
  }

  private async launch(run: Run, config: CuratorConfig, vision: StructuredVisionProvider, actor: DomainActor, files: LocalFile[], api: SourcingGallerySession | undefined, autoPaginate = false, receipt?: HumanApprovalReceipt) {
    const cancel = new AbortController(), timeout = AbortSignal.timeout(this.sourcingRunDeadlineMs(config))
    const signal = AbortSignal.any([this.lifetime.signal, cancel.signal, timeout])
    const timedOut = () => timeout.aborted && !cancel.signal.aborted && !this.lifetime.signal.aborted
    run.status = 'running'
    run.activity = { phase: 'searching', text: '', updatedAt: new Date().toISOString(), activeRequests: 0 }
    delete run.issue
    await this.save(runPrefix + run.id, run)
    const entry = { cancel, work: Promise.resolve() }
    entry.work = this.process(run, config, vision, actor, files, api, signal, autoPaginate, receipt, timedOut).finally(() => { if (this.active.get(run.id) === entry) this.active.delete(run.id) })
    const work = entry.work
    this.active.set(run.id, entry)
    void work.catch(() => { /* The saved running checkpoint is reconciled on recovery if storage could not settle. */ })
    return
  }

  private async loadVisualSeed(seedImageId: string, config: CuratorConfig, actor: DomainActor, signal: AbortSignal) {
    if (builtinSourcingSample(seedImageId)) {
      const file = await this.builtinSamples.read(seedImageId, { ...this.bounds(config, signal), maxBytes: config.limits.maxReferenceBytes }, 'visual')
      return { bytes: file.bytes, mime: file.mime }
    }
    const { image } = this.deps.domain.authorizedImage(seedImageId, actor)
    return await this.deps.files.visualSearchImage(image.blob, signal)
  }

  private async fetchRelatedBatch(run: Run, config: CuratorConfig, api: SourcingGallerySession, actor: DomainActor, capacity: number, signal: AbortSignal): Promise<{ items: RetrievedPhoto[] }> {
    const seedPhotoId = run.relatedSeedPhotoId
    if (!seedPhotoId) throw conflict('This related task has no saved source photo.')
    const limits = config.limits, target = Math.min(limits.pageSize, capacity)
    run.relatedPageSize ??= Math.min(30, limits.pageSize)
    const seen = new Set([contentDigest(seedPhotoId), ...run.candidates.map(candidate => candidate.sourceKey)])
    const external = this.buildExternalSkipSet(run, actor), skipped = new Set<string>(), collected: GalleryPhoto[] = []
    const collect = (photos: readonly GalleryPhoto[]) => {
      for (const photo of photos) {
        if (!api.hasAccount && photo.premium) continue
        const key = contentDigest(photo.id)
        if (seen.has(key) || external.has(key) || (!run.allowDuplicates && this.isClaimedByOther(run.skill.id, run.id, key))) {
          if (!skipped.has(key)) { skipped.add(key); run.skippedDuplicateCount = (run.skippedDuplicateCount ?? 0) + 1 }
          continue
        }
        seen.add(key); collected.push(photo)
      }
    }
    collect(run.relatedBuffer ?? [])
    run.relatedBuffer = []
    for (let attempt = 0; collected.length < target && run.nextPage <= limits.maxSearchPages && run.relatedCursors?.[seedPhotoId] !== null; attempt++) {
      const previous = run.relatedCursors?.[seedPhotoId] ?? null
      const page = await api.api.photos({ kind: 'related', photoId: seedPhotoId }, previous, run.relatedPageSize, this.bounds(config, signal))
      run.nextPage++
      const nextCursor = page.nextCursor === previous ? null : page.nextCursor
      run.relatedCursors = { ...(run.relatedCursors ?? {}), [seedPhotoId]: nextCursor }
      collect(page.items)
      if (attempt >= limits.sourcingDuplicateSkipPages) break
    }
    const ranked = rankRunCandidates(run, collected)
    run.relatedBuffer = ranked.slice(target).map(bufferedPhoto)
    return { items: ranked.slice(0, target).map(photo => ({ ...photo, retrievalSource: 'related' })) }
  }

  private async fetchOnlineBatch(run: Run, config: CuratorConfig, api: SourcingGallerySession, actor: DomainActor, capacity: number, signal: AbortSignal): Promise<{ items: RetrievedPhoto[] }> {
    if (run.relatedSeedPhotoId) return await this.fetchRelatedBatch(run, config, api, actor, capacity, signal)
    const limits = config.limits
    const scope: GalleryPhotoScope = { kind: 'search', query: run.query,
      ...(run.orientation && run.orientation !== 'any' ? { orientation: run.orientation } : {}),
      ...(config.source.unsplash.searchOrderBy ? { orderBy: config.source.unsplash.searchOrderBy } : {}),
      ...(!api.hasAccount ? { plus: 'none' } : {}) }
    const state = run.searchState
    const targetCount = Math.min(limits.pageSize, capacity)
    const external = this.buildExternalSkipSet(run, actor), skipped = new Set<string>()
    const seenKeys = new Set(run.candidates.map(item => item.sourceKey))
    const isSeen = (id: string) => {
      const key = contentDigest(id)
      const duplicate = seenKeys.has(key) || external.has(key) || (!run.allowDuplicates && this.isClaimedByOther(run.skill.id, run.id, key))
      if (duplicate && !skipped.has(key)) { skipped.add(key); run.skippedDuplicateCount = (run.skippedDuplicateCount ?? 0) + 1 }
      return duplicate
    }
    const allowed = (photo: GalleryPhoto) => api.hasAccount || !photo.premium
    if (!state) {
      const items: GalleryPhoto[] = []
      for (let attempt = 0; ; attempt++) {
        const previous = run.nextCursor ?? null
        const page = await api.api.photos(scope, previous, Math.min(limits.pageSize, capacity), this.bounds(config, signal))
        run.nextCursor = page.nextCursor === previous ? null : page.nextCursor
        let pageSkipped = 0
        for (const photo of page.items) {
          if (!allowed(photo)) continue
          if (isSeen(photo.id) || items.some(item => item.id === photo.id)) { pageSkipped++; continue }
          items.push(photo)
        }
        if (items.length >= targetCount || !pageSkipped || run.nextCursor === null || attempt >= limits.sourcingDuplicateSkipPages) break
      }
      return { items: rankRunCandidates(run, items).slice(0, targetCount) }
    }
    const unique = <T extends GalleryPhoto>(items: T[]): T[] => [...new Map(items.map(photo => [photo.id, photo])).values()]
    const retainVisual = (items: RetrievedPhoto[]) => {
      state.visualBuffer = unique(items).slice(0, 60).map(bufferedPhoto)
    }
    const fetchKeywordPage = async (needed: number): Promise<GalleryPhoto[]> => {
      const items: GalleryPhoto[] = []
      // Surplus photos earned by one wide page serve later batches instead of another request per page.
      for (const photo of state.keywordBuffer ?? []) { if (allowed(photo) && !isSeen(photo.id)) items.push(photo) }
      state.keywordBuffer = []
      const scopeKey = keywordScopeKey(run, config, api, state.keywordPageSize)
      for (let attempt = 0; items.length < needed && !state.keywordExhausted; attempt++) {
        let previous = state.keywordCursor
        let page: Awaited<ReturnType<UnsplashApi['photos']>>
        try {
          page = await api.api.photos(scope, state.keywordCursor, state.keywordPageSize, this.bounds(config, signal))
        } catch (error) {
          if (!(error instanceof MediaError) || error.code !== 'source-continuation-invalid' || !state.keywordCursorFromHistory) throw error
          signal.throwIfAborted()
          await this.updateHistory(run.skill.id, history => { delete history.keywordCursors[scopeKey] })
          state.keywordCursor = null; state.keywordCursorFromHistory = false; previous = null
          page = await api.api.photos(scope, null, state.keywordPageSize, this.bounds(config, signal))
        }
        state.keywordCursorFromHistory = false
        state.keywordCursor = page.nextCursor
        state.keywordExhausted = page.nextCursor === null || page.nextCursor === previous
        run.nextCursor = state.keywordExhausted ? null : page.nextCursor
        if (!run.allowDuplicates) await this.updateHistory(run.skill.id, history => {
          if (state.keywordExhausted || page.nextCursor === null) delete history.keywordCursors[scopeKey]
          else history.keywordCursors[scopeKey] = { scopeKey, cursor: page.nextCursor, pageSize: state.keywordPageSize, updatedAt: new Date().toISOString() }
        })
        let pageSkipped = 0
        for (const photo of page.items) {
          if (!allowed(photo)) continue
          if (isSeen(photo.id) || items.some(item => item.id === photo.id)) { pageSkipped++; continue }
          items.push(photo)
        }
        if (!pageSkipped || attempt >= limits.sourcingDuplicateSkipPages) break
      }
      const ranked = rankRunCandidates(run, unique(items)), selected = ranked.slice(0, needed)
      state.keywordBuffer = ranked.slice(needed, needed + 20).map(bufferedPhoto)
      return selected
    }
    const fetchVisualPool = async (needed: number): Promise<RetrievedPhoto[]> => {
      const collected: RetrievedPhoto[] = [], localSeen = new Set<string>()
      let roundSkipped = 0, skipRounds = 0
      const eligible = (items: RetrievedPhoto[]) => rankRunCandidates(run, unique(items.filter(photo => {
        if (!allowed(photo)) return false
        if (isSeen(photo.id)) { roundSkipped++; return false }
        return !localSeen.has(photo.id)
      })))
      const buffered = eligible(state.visualBuffer)
      for (const photo of buffered.slice(0, needed)) { collected.push(photo); localSeen.add(photo.id) }
      retainVisual(buffered.slice(needed))
      const total = state.visualSessions.length
      while (collected.length < needed && total > 0) {
        signal.throwIfAborted()
        const first = state.activeVisualIndex % total
        const active = Array.from({ length: total }, (_, offset) => state.visualSessions[(first + offset) % total]!)
          .filter(session => !session.exhausted || !!session.buffer?.length)
        if (!active.length) break
        const share = Math.max(1, Math.ceil((needed - collected.length) / active.length))
        const slices: { session: typeof active[number]; photos: RetrievedPhoto[] }[] = []
        roundSkipped = 0
        // Eligibility is computed in session order before any I/O so skip counters and buffers stay deterministic.
        const plans = active.map(session => { const pool = eligible((session.buffer ?? []).map(photo => ({ ...photo, seedSampleId: photo.seedSampleId ?? session.seedImageId }))); session.buffer = []; return { session, pool } })
        const spawn = plans.filter(plan => plan.pool.length < share && !plan.session.exhausted && !plan.session.visualSearchId)
        const retryVisual = async <T>(work: () => Promise<T>): Promise<T> => {
          try { return await work() }
          catch (error) {
            if (signal.aborted || !(error instanceof MediaError) || !error.retryable || safeFailure(error).code === 'source-access-check') throw error
            await sleepWithSignal(config.limits.retryDelayMs, signal)
            return await work()
          }
        }
        const seedResults = await Promise.allSettled(spawn.map(plan => this.loadVisualSeed(plan.session.seedImageId, config, actor, signal)))
        const loadedSeeds: ({ bytes: Uint8Array; mime: string } | undefined)[] = []
        let firstVisualFailure: unknown
        for (const [index, result] of seedResults.entries()) {
          if (result.status === 'rejected') {
            if (safeFailure(result.reason).code === 'source-access-check') throw result.reason
            firstVisualFailure ??= result.reason
            spawn[index]!.session.exhausted = true
            loadedSeeds.push(undefined)
          } else loadedSeeds.push(result.value)
        }
        // Stagger multi-seed uploads slightly and isolate per-seed failures so one slow seed never aborts healthy seeds.
        const staggerMs = spawn.length > 1 ? Math.min(250, Math.round(config.limits.retryDelayMs * 0.2)) : 0
        const searchResults = await Promise.allSettled(spawn.map(async (_plan, index) => {
          const seed = loadedSeeds[index]
          if (!seed) throw firstVisualFailure
          if (staggerMs > 0 && index > 0) await sleepWithSignal(staggerMs * index, signal)
          return await retryVisual(() => api.api.createVisualSearch(seed, this.bounds(config, signal)))
        }))
        let spawnedCount = 0
        for (const [index, plan] of spawn.entries()) {
          const result = searchResults[index]!
          if (result.status === 'rejected') {
            if (safeFailure(result.reason).code === 'source-access-check') throw result.reason
            firstVisualFailure ??= result.reason
            plan.session.exhausted = true
            continue
          }
          plan.session.visualSearchId = result.value
          spawnedCount++
        }
        if (spawnedCount > 0) await this.save(runPrefix + run.id, run)
        const fetching = plans.filter(plan => plan.pool.length < share && !plan.session.exhausted && plan.session.visualSearchId !== null)
        if (!fetching.length && plans.every(plan => plan.pool.length === 0) && firstVisualFailure !== undefined) throw firstVisualFailure
        const pageResults = await Promise.allSettled(fetching.map(async plan => {
          try {
            return { page: await retryVisual(() => api.api.photos({ kind: 'visual', visualSearchId: plan.session.visualSearchId! }, plan.session.cursor, state.visualPageSize, this.bounds(config, signal))) }
          } catch (error) {
            if (!(error instanceof MediaError) || !plan.session.fromHistory || (error.code !== 'source-continuation-invalid' && error.code !== 'source-protocol-error')) throw error
            return { restart: error }
          }
        }))
        let pageSucceeded = 0
        for (const [index, plan] of fetching.entries()) {
          const outcome = pageResults[index]!
          if (outcome.status === 'rejected') {
            if (safeFailure(outcome.reason).code === 'source-access-check') throw outcome.reason
            firstVisualFailure ??= outcome.reason
            plan.session.exhausted = true
            continue
          }
          const { session, pool } = plan
          let previousCursor = session.cursor, page: Awaited<ReturnType<UnsplashApi['photos']>>
          if ('page' in outcome.value) page = outcome.value.page
          else {
            signal.throwIfAborted()
            await this.updateHistory(run.skill.id, history => { delete history.visualSessions[session.seedImageId] })
            session.visualSearchId = null; session.cursor = null; session.fromHistory = false; previousCursor = null
            try {
              const seed = await this.loadVisualSeed(session.seedImageId, config, actor, signal)
              session.visualSearchId = await retryVisual(() => api.api.createVisualSearch(seed, this.bounds(config, signal)))
              await this.save(runPrefix + run.id, run)
              page = await retryVisual(() => api.api.photos({ kind: 'visual', visualSearchId: session.visualSearchId! }, null, state.visualPageSize, this.bounds(config, signal)))
            } catch (error) {
              if (safeFailure(error).code === 'source-access-check') throw error
              firstVisualFailure ??= error
              session.exhausted = true
              continue
            }
          }
          pageSucceeded++
          session.fromHistory = false
          session.cursor = page.nextCursor
          session.exhausted = page.nextCursor === null || page.nextCursor === previousCursor
          const visualSearchId = session.visualSearchId
          if (!run.allowDuplicates) await this.updateHistory(run.skill.id, history => {
            if (session.exhausted || page.nextCursor === null || !visualSearchId) delete history.visualSessions[session.seedImageId]
            else history.visualSessions[session.seedImageId] = { seedImageId: session.seedImageId, visualSearchId, cursor: page.nextCursor, pageSize: state.visualPageSize, updatedAt: new Date().toISOString() }
          })
          pool.push(...eligible(page.items.map(photo => ({ ...photo, seedSampleId: session.seedImageId }))))
        }
        if (pageSucceeded === 0 && plans.every(plan => plan.pool.length === 0) && firstVisualFailure !== undefined) throw firstVisualFailure
        for (const plan of plans) {
          const ranked = eligible(plan.pool)
          slices.push({ session: plan.session, photos: ranked.slice(0, share) })
          plan.session.buffer = ranked.slice(share, share + 20).map(bufferedPhoto)
        }
        let progress = 0
        for (let index = 0; index < share; index++) {
          for (const slice of slices) {
            const photo = slice.photos[index]
            if (!photo || localSeen.has(photo.id)) continue
            if (collected.length < needed) { collected.push(photo); localSeen.add(photo.id); progress++ }
            else slice.session.buffer = unique([photo, ...(slice.session.buffer ?? [])]).slice(0, 20).map(bufferedPhoto)
          }
        }
        state.activeVisualIndex = (first + 1) % total
        if (collected.length < needed && roundSkipped > 0) {
          if (skipRounds++ >= limits.sourcingDuplicateSkipPages) break
        } else if (!progress) break
      }
      return collected
    }
    if (state.mode === 'keyword' || (state.mode === 'hybrid' && !state.visualSessions.length && !state.visualBuffer.length)) {
      return { items: (await fetchKeywordPage(targetCount)).map(photo => ({ ...photo, retrievalSource: 'keyword' })) }
    }
    if (state.mode === 'visual') return { items: (await fetchVisualPool(targetCount)).map(photo => ({ ...photo, retrievalSource: 'visual' })) }
    const hasKeyword = !state.keywordExhausted || !!state.keywordBuffer?.length
    const hasVisual = state.visualBuffer.length > 0 || state.visualSessions.some(session => !session.exhausted || !!session.buffer?.length)
    const visualTarget = !hasVisual ? 0 : !hasKeyword || targetCount === 1 ? targetCount
      : Math.max(1, Math.min(targetCount - 1, Math.round(targetCount * limits.sourcingHybridVisualRatio)))
    const keywordTarget = targetCount - visualTarget
    const [keywordResult, visualResult] = await Promise.allSettled([
      keywordTarget > 0 ? fetchKeywordPage(keywordTarget) : Promise.resolve([]),
      visualTarget > 0 ? fetchVisualPool(visualTarget) : Promise.resolve([]),
    ])
    signal.throwIfAborted()
    for (const result of [keywordResult, visualResult]) {
      if (result.status === 'rejected' && safeFailure(result.reason).code === 'source-access-check') throw result.reason
    }
    if (keywordResult.status === 'rejected') throw keywordResult.reason
    let keywordItems = keywordResult.value
    let visualItems: RetrievedPhoto[] = []
    if (visualResult.status === 'rejected') {
      const visualIssue = safeFailure(visualResult.reason).code
      run.retrievalNotice = 'visual-fallback-keyword'
      run.retrievalIssue = visualIssue
      await this.save(`sourcing:retrieval:${run.id}`, { schemaVersion: 1, visualIssue, at: new Date().toISOString() })
      if (keywordItems.length < targetCount && (!state.keywordExhausted || !!state.keywordBuffer?.length)) keywordItems = unique([...keywordItems, ...await fetchKeywordPage(Math.max(1, targetCount - keywordItems.length))])
    } else {
      visualItems = visualResult.value
      if (visualItems.length > 0 && run.retrievalNotice === 'visual-fallback-keyword') {
        delete run.retrievalNotice
        delete run.retrievalIssue
      }
    }
    keywordItems = unique(keywordItems)
    visualItems = unique(visualItems)
    const keywordIds = new Set(keywordItems.map(photo => photo.id)), visualIds = new Set(visualItems.map(photo => photo.id))
    const both = rankRunCandidates(run, visualItems.filter(photo => keywordIds.has(photo.id)))
    const visualOnly = rankRunCandidates(run, visualItems.filter(photo => !keywordIds.has(photo.id)))
    const keywordOnly = rankRunCandidates(run, keywordItems.filter(photo => !visualIds.has(photo.id)))
    const remainingSlots = Math.max(0, targetCount - both.length)
    const preferredVisual = Math.min(visualOnly.length, Math.max(0, visualTarget - both.length))
    const preferredKeyword = Math.min(keywordOnly.length, Math.max(0, remainingSlots - preferredVisual))
    const spareSlots = Math.max(0, remainingSlots - preferredVisual - preferredKeyword)
    const extraVisual = Math.min(visualOnly.length - preferredVisual, spareSlots)
    const extraKeyword = Math.min(keywordOnly.length - preferredKeyword, spareSlots - extraVisual)
    const chosenVisual = visualOnly.slice(0, preferredVisual + extraVisual)
    const chosenKeyword = keywordOnly.slice(0, preferredKeyword + extraKeyword)
    const merged: RetrievedPhoto[] = both.map(photo => ({ ...photo, retrievalSource: 'both' }))
    for (let index = 0; index < Math.max(chosenVisual.length, chosenKeyword.length); index++) {
      const visual = chosenVisual[index], keyword = chosenKeyword[index]
      if (visual) merged.push({ ...visual, retrievalSource: 'visual' })
      if (keyword) merged.push({ ...keyword, retrievalSource: 'keyword' })
    }
    const selected = merged.slice(0, targetCount), selectedIds = new Set(selected.map(photo => photo.id))
    retainVisual([...visualOnly.filter(photo => !selectedIds.has(photo.id)), ...state.visualBuffer])
    state.keywordBuffer = unique([...keywordOnly.filter(photo => !selectedIds.has(photo.id)), ...(state.keywordBuffer ?? [])]).slice(0, 20).map(bufferedPhoto)
    return { items: selected }
  }

  private async launchRelated(run: Run, config: CuratorConfig, vision: StructuredVisionProvider, actor: DomainActor, api: SourcingGallerySession, seedPhotoId: string) {
    const cancel = new AbortController(), timeout = AbortSignal.timeout(this.sourcingRunDeadlineMs(config))
    const signal = AbortSignal.any([this.lifetime.signal, cancel.signal, timeout])
    const timedOut = () => timeout.aborted && !cancel.signal.aborted && !this.lifetime.signal.aborted
    run.status = 'running'
    run.activity = { phase: 'searching', text: '', updatedAt: new Date().toISOString(), activeRequests: 0 }
    delete run.issue
    await this.save(runPrefix + run.id, run)
    const entry = { cancel, work: Promise.resolve() }
    entry.work = this.processRelated(run, config, vision, actor, api, seedPhotoId, signal, timedOut).finally(() => { if (this.active.get(run.id) === entry) this.active.delete(run.id) })
    const work = entry.work
    this.active.set(run.id, entry)
    void work.catch(() => { /* Recovery reconciles the running checkpoint if storage cannot settle. */ })
  }

  private async processRelated(run: Run, config: CuratorConfig, vision: StructuredVisionProvider, actor: DomainActor, api: SourcingGallerySession, seedPhotoId: string, signal: AbortSignal, timedOut: () => boolean) {
    const limits = config.limits, capacity = Math.min(limits.maxCandidates - run.candidates.length, limits.maxVisionCalls - run.visionCalls)
    const { serialize, claimVision } = this.runBudgetHelpers(run, config, signal)
    let references: VisionImage[] | undefined
    const streaming = run.autoCrop ? this.createPromoter({ run, config, vision, actor, api, signal, references: async () => references ??= await this.reviewReferences(run.skill, config, actor, signal, run.id), serialize, claimVision }) : undefined
    this.trackLive(run, serialize, streaming)
    try {
      if (capacity <= 0) throw conflict('This sourcing run reached its candidate or review budget.')
      run.relatedPageSize ??= Math.min(30, limits.pageSize)
      const seen = new Set(run.candidates.map(candidate => candidate.sourceKey)), external = this.buildExternalSkipSet(run, actor)
      const skipped = new Set<string>(), collected: GalleryPhoto[] = []
      const target = Math.min(limits.pageSize, capacity)
      for (let attempt = 0; ; attempt++) {
        const previous = run.relatedCursors?.[seedPhotoId] ?? null
        const page = await api.api.photos({ kind: 'related', photoId: seedPhotoId }, previous, run.relatedPageSize, this.bounds(config, signal))
        const nextCursor = page.nextCursor === previous ? null : page.nextCursor
        run.relatedCursors = { ...(run.relatedCursors ?? {}), [seedPhotoId]: nextCursor }
        let pageSkipped = 0
        for (const photo of page.items) {
          if (!api.hasAccount && photo.premium) continue
          const key = contentDigest(photo.id)
          if (seen.has(key) || external.has(key) || (!run.allowDuplicates && this.isClaimedByOther(run.skill.id, run.id, key))) {
            pageSkipped++
            if (!skipped.has(key)) { skipped.add(key); run.skippedDuplicateCount = (run.skippedDuplicateCount ?? 0) + 1 }
            continue
          }
          seen.add(key); collected.push(photo)
        }
        if (collected.length >= target || !pageSkipped || nextCursor === null || attempt >= limits.sourcingDuplicateSkipPages) break
      }
      const photos = rankRunCandidates(run, collected).slice(0, target)
      const inputs: CandidateInput[] = photos.map(photo => ({ key: photo.id, name: (photo.title.trim() || String(photo.id)).slice(0, 160), photo: { ...photo, retrievalSource: 'related' } }))
      const pending = this.buildPendingCandidates(run, inputs, capacity, signal, actor)
      await this.save(runPrefix + run.id, run)
      await this.reviewCandidates(run, config, vision, actor, api, pending, signal, serialize, claimVision, undefined, undefined, undefined, streaming)
      signal.throwIfAborted()
      await streaming?.drain()
      signal.throwIfAborted()
      run.hasMore = run.mode === 'unsplash-api' && hasSearchSupply(run) && run.nextPage <= limits.maxSearchPages && run.candidates.length < limits.maxCandidates && run.visionCalls < limits.maxVisionCalls && run.reservedBytes < limits.maxDownloadBytes
      await this.finish(run, 'complete')
    } catch (error) {
      const storageFull = run.issue === 'storage-limit-exceeded' || isStorageLimitError(error)
      if (storageFull) run.issue = 'storage-limit-exceeded'
      else if (!signal.aborted) run.issue = safeFailure(error).code
      else if (timedOut()) run.issue = 'sourcing-deadline-exceeded'
      await this.finish(run, storageFull ? 'error' : signal.aborted ? 'stopped' : 'error')
    } finally { this.releaseAllForRun(run.skill.id, run.id) }
  }

  private async process(run: Run, config: CuratorConfig, vision: StructuredVisionProvider, actor: DomainActor, files: LocalFile[], api: SourcingGallerySession | undefined, signal: AbortSignal, autoPaginate: boolean, receipt: HumanApprovalReceipt | undefined, timedOut: () => boolean) {
    const limits = config.limits
    const { serialize, claimVision } = this.runBudgetHelpers(run, config, signal)
    let references: VisionImage[] | undefined
    const streaming = run.autoCrop ? this.createPromoter({ run, config, vision, actor, api, signal, ...(receipt ? { receipt } : {}), references: async () => references ??= await this.reviewReferences(run.skill, config, actor, signal, run.id), serialize, claimVision }) : undefined
    this.trackLive(run, serialize, streaming)
    try {
      let firstPage = true
      do {
        const capacity = Math.min(limits.maxCandidates - run.candidates.length, limits.maxVisionCalls - run.visionCalls)
        if (capacity <= 0) {
          if (firstPage) throw conflict('This sourcing run reached its candidate or review budget.')
          break
        }
        firstPage = false
        const pageNumber = run.nextPage
        const page = api ? await this.executions.trackOperation(run, run.relatedSeedPhotoId ? 'search-related' : 'search-images', toJson({ query: run.query, mode: run.searchMode ?? 'keyword', page: run.nextPage, orientation: run.orientation, seedPhotoId: run.relatedSeedPhotoId }), signal,
          async () => await this.fetchOnlineBatch(run, config, api, actor, capacity, signal), result => toJson({ candidateCount: result.items.length, skippedDuplicateCount: run.skippedDuplicateCount ?? 0, nextPage: run.nextPage })) : undefined
        if (page && pageNumber === 1 && !run.allowDuplicates && !run.relatedSeedPhotoId) {
          const mode = run.searchMode ?? config.limits.sourcingDefaultSearchMode
          const positives = run.skill.samples.filter(sample => sample.role === 'positive').sort(compareSampleGrade)
          const sessions = run.searchState?.visualSessions ?? []
          const firstSeedIndex = sessions.length ? positives.findIndex(sample => sample.imageId === sessions[0]!.seedImageId) : -1
          const normalizedQuery = run.query.trim().toLowerCase()
          const matchedQueryIndex = run.skill.criteria.queries.findIndex(item => item.trim().toLowerCase() === normalizedQuery)
          const advanceVisual = mode !== 'keyword' && !run.seedImageId && positives.length > 0 && firstSeedIndex >= 0
          const advanceQuery = mode !== 'visual' && matchedQueryIndex >= 0 && run.skill.criteria.queries.length > 1
          if (advanceVisual || advanceQuery) {
            await this.updateHistory(run.skill.id, latest => {
              if (advanceVisual) latest.nextVisualSeedOffset = (firstSeedIndex + (positives.length > sessions.length ? sessions.length : 1)) % positives.length
              if (advanceQuery) latest.nextQueryOffset = (matchedQueryIndex + 1) % run.skill.criteria.queries.length
            })
          }
        }
        const inputs: CandidateInput[] = page ? page.items.map(photo => ({ key: photo.id, name: (photo.title.trim() || String(photo.id)).slice(0, 160), photo })) : files.map(file => ({ key: file.path, name: file.name, file }))
        const pending = this.buildPendingCandidates(run, inputs, capacity, signal, actor)
        await this.save(runPrefix + run.id, run)
        references ??= pending.length ? await this.reviewReferences(run.skill, config, actor, signal, run.id) : undefined
        await this.reviewCandidates(run, config, vision, actor, api, pending, signal, serialize, claimVision, autoPaginate ? run.targetPassedCount : undefined, receipt, references, streaming)
        signal.throwIfAborted()
        if (!run.relatedSeedPhotoId) run.nextPage = pageNumber + 1
        // Stage 2 decides whether a preview actually became a crop-ready original, so its admissions settle before the target is compared.
        await streaming?.drain()
        signal.throwIfAborted()
        run.hasMore = !!page && hasSearchSupply(run) && (!!run.relatedSeedPhotoId || run.nextPage <= limits.maxSearchPages) && run.candidates.length < limits.maxCandidates && run.visionCalls < limits.maxVisionCalls && run.reservedBytes < limits.maxDownloadBytes
        if (!autoPaginate || !run.targetPassedCount || confirmedPassedCount(run) >= run.targetPassedCount || !run.hasMore || !pending.length || cropIntakeLost(run)) break
      } while (api)
      await this.finish(run, 'complete')
    } catch (error) {
      const storageFull = run.issue === 'storage-limit-exceeded' || isStorageLimitError(error)
      if (storageFull) run.issue = 'storage-limit-exceeded'
      else if (!signal.aborted) run.issue = safeFailure(error).code
      else if (timedOut()) run.issue = 'sourcing-deadline-exceeded'
      await this.finish(run, storageFull ? 'error' : signal.aborted ? 'stopped' : 'error')
    } finally { this.releaseAllForRun(run.skill.id, run.id) }
  }

  private runBudgetHelpers(run: Run, config: CuratorConfig, signal: AbortSignal) {
    const limits = config.limits
    let writes: Promise<unknown> = Promise.resolve()
    const serialize: SerializeRun = work => {
      const next = writes.then(work)
      writes = next.catch(() => { /* Each caller observes its own failed mutation; later workers still drain. */ })
      return next
    }
    const claimVision = () => serialize(async () => {
      signal.throwIfAborted()
      if (run.visionCalls >= limits.maxVisionCalls) throw new CuratorError('budget-exhausted', 'sourcing', 'The sourcing vision budget is exhausted.')
      run.visionCalls++
      await this.save(runPrefix + run.id, run)
    })
    return { serialize, claimVision }
  }

  private buildPendingCandidates(run: Run, inputs: CandidateInput[], capacity: number, signal: AbortSignal, actor: DomainActor): PendingCandidate[] {
    const seen = new Set(run.candidates.map(item => item.sourceKey))
    if (run.relatedSeedPhotoId) seen.add(contentDigest(run.relatedSeedPhotoId))
    // Read after retrieval, immediately before synchronous claiming: another run may have finished its review meanwhile.
    const external = run.mode === 'unsplash-api' ? this.buildExternalSkipSet(run, actor) : new Set<string>()
    const skipped = new Set<string>()
    const pending: PendingCandidate[] = []
    for (const input of inputs) {
      signal.throwIfAborted()
      const key = contentDigest(input.key)
      if (pending.length >= capacity) break
      const online = 'photo' in input && !run.allowDuplicates
      if (seen.has(key) || (online && (external.has(key) || !this.claimSourceKey(run.skill.id, run.id, key)))) {
        if ('photo' in input && !skipped.has(key)) { skipped.add(key); run.skippedDuplicateCount = (run.skippedDuplicateCount ?? 0) + 1 }
        continue
      }
      seen.add(key)
      const photo = 'photo' in input ? input.photo : undefined
      const candidate: Candidate = { id: sourcingCandidateSchema.shape.id.parse(randomUUID()), name: input.name, status: 'pending', createdAt: new Date().toISOString(), sourceKey: key, ...(photo ? { ...(photo.retrievalSource ? { retrievalSource: photo.retrievalSource } : {}), ...(photo.seedSampleId ? { seedSampleId: photo.seedSampleId } : {}), galleryPhoto: { id: photo.id, title: photo.title, thumbnailUrl: photo.thumbnailUrl, referenceUrl: photo.referenceUrl, ...(photo.originalUrl ? { originalUrl: photo.originalUrl } : {}), pageUrl: photo.pageUrl, photographer: photo.photographer, photographerUrl: photo.photographerUrl, premium: photo.premium }, preview: galleryPreviewPath(photo.thumbnailUrl), ...(photo.photographer.trim() ? { photographer: photo.photographer.trim().slice(0, 160) } : {}), photoUrl: photo.pageUrl, photographerUrl: photo.photographerUrl } : {}) }
      run.candidates.push(candidate)
      pending.push({ input, photo, candidate })
    }
    return pending
  }

  private async reviewCandidates(run: Run, config: CuratorConfig, vision: StructuredVisionProvider, actor: DomainActor, api: SourcingGallerySession | undefined, pending: PendingCandidate[], signal: AbortSignal, serialize: SerializeRun, claimVision: () => Promise<void>, stopWhenPassed?: number, receipt?: HumanApprovalReceipt, loaded?: readonly VisionImage[], streaming?: AutoCropIntake) {
    const limits = config.limits
    if (!pending.length) return
    const references = loaded ?? await this.reviewReferences(run.skill, config, actor, signal, run.id)
    const seedRefCache = new Map<string, Promise<VisionImage | undefined>>()
    const effort = api ? await vision.resolveReasoningEffort(limits.sourcingPreviewReasoningEffort, signal) : undefined
    // Auto-crop targets count only confirmed originals, so admitted promotions in flight keep the review going until they settle.
    const satisfied = (stop: number) => streaming ? confirmedPassedCount(run) + streaming.pending() >= stop : passedCount(run) >= stop
    let cursor = 0
    const worker = async () => {
      while (cursor < pending.length) {
        signal.throwIfAborted()
        if (stopWhenPassed !== undefined && satisfied(stopWhenPassed)) break
        const release = await this.acquirePreview(Math.max(this.deps.config().limits.sourcingGlobalPreviewConcurrency, limits.sourcingPreviewConcurrency), signal)
        try {
          signal.throwIfAborted()
          if (cursor >= pending.length || (stopWhenPassed !== undefined && satisfied(stopWhenPassed))) break
          const job = pending[cursor++]!
          const { input, photo, candidate } = job
          try {
            const imported = photo && api ? await this.executions.trackOperation(run, 'download-preview', { photoId: photo.id }, signal,
              async () => await this.importPreview(api, photo, run, config, actor, signal, serialize), result => ({ imageVersionId: result.saved.image.id, bytes: result.saved.image.blob.byteLength }), candidate) : undefined
            const saved = imported?.saved ?? ('file' in input ? await this.importLocal(input.file, actor, signal, receipt) : undefined)
            if (!saved) throw unavailable('The candidate image is unavailable.')
            const stage = photo ? 'preview' : 'original'
            await this.save(sourcingImageManifestKey(saved.image.id), { runId: run.id, policyVersion: sourcingPolicyVersion }, saved.records)
            await serialize(async () => {
              signal.throwIfAborted()
              candidate.imageId = saved.image.id
              if (!photo) candidate.preview = imagePath(saved.preview.id)
              candidate.reviewStage = stage
              if (imported) run.reservedBytes -= imported.releaseBytes
              await this.save(runPrefix + run.id, run)
            })
            const blockedMetadata = matchBlockedCoupleMetadata(searchableCandidateMetadata(candidate, photo))
            const review = blockedMetadata
              ? buildBlockedCoupleMetadataReview(blockedMetadata)
              : await this.review(
                  vision,
                  config,
                  saved.image,
                  stage,
                  run.skill.criteria,
                  signal,
                  await this.candidateReviewReferences(run.skill, config, actor, signal, references, candidate.seedSampleId, seedRefCache),
                  photo ? effort : undefined,
                  claimVision,
                  { run, candidate, actor },
                )
            if (blockedMetadata && stage !== 'preview') await this.save(this.reviewKey(stage, saved.image), review)
            await serialize(async () => {
              signal.throwIfAborted()
              candidate.review = review
              candidate.status = sourcingStatus(review, candidate.styleAccepted === true, candidate.clarityAccepted === true)
              candidate.reviewedAt = new Date().toISOString()
              await this.save(runPrefix + run.id, run)
            })
            signal.throwIfAborted()
            if (candidate.status === 'passed' && streaming) streaming.enqueue(candidate)
            if (photo) await this.recordHistory(run, candidate, candidate.status === 'passed' ? 'passed' : 'rejected')
          } catch (error) {
            if (isStorageLimitError(error)) {
              await serialize(async () => {
                candidate.status = 'error'
                candidate.issue = 'storage-limit-exceeded'
                run.issue = 'storage-limit-exceeded'
                await this.save(runPrefix + run.id, run)
              }).catch((saveError: unknown) => { void saveError /* Settlement writes the authoritative run issue. */ })
              this.active.get(run.id)?.cancel.abort()
              throw error
            }
            signal.throwIfAborted()
            await serialize(async () => {
              candidate.status = 'error'
              candidate.issue = safeFailure(error).code
              await this.save(runPrefix + run.id, run)
            })
          } finally { this.releaseSourceKey(run.skill.id, run.id, candidate.sourceKey) }
        } finally { release() }
      }
    }
    const workers = await Promise.allSettled(Array.from({ length: Math.min(limits.sourcingPreviewConcurrency, pending.length) }, worker))
    const failure = workers.find(result => result.status === 'rejected')
    if (failure?.status === 'rejected') throw failure.reason
    if (stopWhenPassed !== undefined && cursor < pending.length) {
      const untouched = new Set(pending.slice(cursor).map(job => job.candidate.id))
      for (const job of pending.slice(cursor)) this.releaseSourceKey(run.skill.id, run.id, job.candidate.sourceKey)
      run.candidates = run.candidates.filter(candidate => !untouched.has(candidate.id) || candidate.status !== 'pending' || candidate.imageId !== undefined)
      await this.save(runPrefix + run.id, run)
    }
  }

  private async finish(run: Run, status: Run['status']) {
    // Streamed originals are extracted from this run's budget, so they settle before its intake closes.
    const promoter = this.promoters.get(run.id)
    if (promoter) { await promoter.drain(); this.promoters.delete(run.id) }
    this.live.delete(run.id)
    run.status = status
    run.activity = this.executions.activity(run)
    if (run.relatedSeedPhotoId) {
      const limits = run.frozenConfig.limits
      run.hasMore = hasSearchSupply(run) && run.candidates.length < limits.maxCandidates && run.visionCalls < limits.maxVisionCalls && run.reservedBytes < limits.maxDownloadBytes
    }
    if (run.issue === 'storage-limit-exceeded') {
      run.candidates = run.candidates.filter(candidate => candidate.status !== 'pending' || candidate.imageId !== undefined)
    }
    for (const candidate of run.candidates) {
      if (candidate.status === 'pending') { candidate.status = 'error'; candidate.issue = run.issue === 'storage-limit-exceeded' ? 'storage-limit-exceeded' : status === 'stopped' ? 'cancelled' : 'review-interrupted' }
      if (candidate.cropStage === 'promoting' || candidate.cropStage === 'original-reviewing') {
        candidate.cropStage = 'promotion-failed'
        candidate.cropIssue = run.issue === 'storage-limit-exceeded' ? 'storage-limit-exceeded' : status === 'stopped' ? 'cancelled' : 'review-interrupted'
      }
    }
    await this.save(runPrefix + run.id, run)
    this.executions.releaseRun(run.id)
    if (status !== 'stopped' && !this.lifetime.signal.aborted && (!run.autoCropRunId || status === 'error')) {
      const completed = confirmedPassedCount(run)
      const failed = run.candidates.filter(item => item.status === 'error').length
      let outcome: 'completed' | 'error' | 'partial' | 'source-exhausted' | 'budget-exhausted' = 'completed'
      if (status === 'error') outcome = 'error'
      else if (run.issue === 'budget-exhausted') outcome = 'budget-exhausted'
      else if (failed || run.autoCropIssue) outcome = 'partial'
      else if (run.targetPassedCount && completed < run.targetPassedCount) outcome = run.hasMore ? 'partial' : 'source-exhausted'
      this.deps.settled?.(run.id, outcome, completed, failed)
    }
    if (run.autoCropRunId) await this.deps.cropStreamingClose?.(run.autoCropRunId).catch((error: unknown) => { void error /* The batch worker also closes intake when its sourcing run is unreachable. */ })
  }

  private async importLocal(file: LocalFile, actor: DomainActor, signal: AbortSignal, receipt?: HumanApprovalReceipt) {
    if (actor.kind === 'agent') {
      if (!receipt) throw new CuratorError('owner-denied', 'sourcing', 'Local imports require human approval.')
      assertHumanApproval(receipt, { actor, profileId: this.deps.domain.profileId })
    }
    return importedRecords(actor.profileId, actor, await this.deps.files.importFile(file.path, signal), { kind: 'local-import', description: file.name }, 'bytes-allowed', receipt ? { access: { kind: 'profile-library' }, confirmedBy: receipt.confirmedBy } : undefined)
  }

  private async importPreview(session: SourcingGallerySession, photo: GalleryPhoto, run: Run, config: CuratorConfig, actor: DomainActor, signal: AbortSignal, serialize: SerializeRun) {
    const bounds = await serialize(async () => await this.reserve(run, config, signal))
    let image: { bytes: Buffer; mime: string | undefined }
    try {
      image = await this.readGalleryImage(session, photo.referenceUrl, bounds)
    } catch (error) {
      await serialize(async () => {
        run.reservedBytes = Math.max(0, run.reservedBytes - bounds.maxBytes)
        await this.save(runPrefix + run.id, run)
      }).catch((releaseError: unknown) => { void releaseError /* Run settlement persists the authoritative byte reservation. */ })
      throw error
    }
    // The caller folds this released reservation into the commit that already publishes the candidate image.
    const releaseBytes = bounds.maxBytes - image.bytes.length
    try {
      return { saved: await this.importUnsplash(image, photo, session.accountIdentity, actor, signal, false), releaseBytes }
    } catch (error) {
      await serialize(async () => {
        run.reservedBytes -= releaseBytes
        await this.save(runPrefix + run.id, run)
      })
      throw error
    }
  }

  private async readGalleryImage(session: SourcingGallerySession, url: string, bounds: RequestBounds) {
    const response = await session.media.request(url, { ...bounds, method: 'GET', headers: { accept: 'image/jpeg,image/png,image/webp' } })
    if (response.status !== 200) throw new CuratorError('source-protocol-error', 'sourcing', 'The gallery image could not be downloaded.', { retryable: response.status === 429 || response.status >= 500 })
    return { bytes: response.bytes, mime: response.headers['content-type']?.split(';')[0]?.trim().toLowerCase() }
  }

  private async readOriginalImageWithRetry(session: SourcingGallerySession, url: string, bounds: RequestBounds, config: CuratorConfig, signal: AbortSignal) {
    const maxAttempts = config.limits.sourcingOriginalDownloadAttempts ?? 3
    const baseDelayMs = config.limits.sourcingOriginalDownloadRetryDelayMs ?? 1_500
    const attemptBounds: RequestBounds = maxAttempts > 1
      ? {
          ...bounds,
          timeoutMs: bounds.timeoutMs >= 120_000 ? Math.min(bounds.timeoutMs, 120_000) : bounds.timeoutMs,
          ...(bounds.idleTimeoutMs === undefined ? {} : { idleTimeoutMs: bounds.idleTimeoutMs >= 45_000 ? 30_000 : bounds.idleTimeoutMs }),
        }
      : bounds
    for (let attempt = 0; ; attempt++) {
      signal.throwIfAborted()
      try {
        return await this.readGalleryImage(session, url, attemptBounds)
      } catch (error) {
        if (signal.aborted || attempt + 1 >= maxAttempts || !isRetryableGalleryDownload(error)) throw error
        await sleepWithSignal(baseDelayMs * (attempt + 1), signal)
      }
    }
  }

  private async downloadOriginalImage(run: Run, config: CuratorConfig, candidate: Candidate, actor: DomainActor, signal: AbortSignal, serialize: SerializeRun, sessionOverride?: SourcingGallerySession, receipt?: HumanApprovalReceipt): Promise<ImageVersion> {
    const session = sessionOverride ?? await this.requireUnsplash(config)
    const photo = candidate.galleryPhoto ?? await session.api.photo(candidate.photo!.id, this.bounds(config, signal))
    const originalUrl = photo.originalUrl ?? await session.api.download(photo.id, this.bounds(config, signal), photo.referenceUrl)
    const bounds = await serialize(async () => await this.reserve(run, config, signal, true))
    let original: { bytes: Buffer; mime: string | undefined }
    try {
      original = await this.readOriginalImageWithRetry(session, originalUrl, bounds, config, signal)
    } catch (error) {
      await serialize(async () => {
        run.reservedBytes = Math.max(0, run.reservedBytes - bounds.maxBytes)
        await this.save(runPrefix + run.id, run)
      }).catch((releaseError: unknown) => { void releaseError /* Run settlement persists the authoritative byte reservation. */ })
      throw error
    }
    await serialize(async () => {
      run.reservedBytes = Math.max(0, run.reservedBytes - (bounds.maxBytes - original.bytes.length))
      await this.save(runPrefix + run.id, run)
    })
    const saved = await this.importUnsplash(original, photo, session.accountIdentity, actor, signal, true, receipt)
    await this.save(sourcingImageManifestKey(saved.image.id), { runId: run.id, policyVersion: sourcingPolicyVersion }, saved.records)
    return saved.image
  }

  private async importUnsplash(input: { bytes: Uint8Array; mime: string | undefined }, photo: GallerySnapshot, accountIdentity: string, actor: DomainActor, signal: AbortSignal, original: boolean, receipt?: HumanApprovalReceipt) {
    if (original && actor.kind === 'agent') {
      if (!receipt) throw new CuratorError('owner-denied', 'sourcing', 'Original imports require human approval.')
      assertHumanApproval(receipt, { actor, profileId: this.deps.domain.profileId })
    }
    // A preview is a disposable review copy: keep its downloaded encoding instead of expanding it into lossless PNG and WebP versions.
    const files = original ? await this.deps.files.importBytes(input.bytes, input.mime, signal) : await this.deps.files.importPreviewBytes(input.bytes, input.mime, signal)
    return importedRecords(actor.profileId, actor, files, { kind: 'provider', providerId: 'unsplash', providerAssetId: photo.id, accountIdentity, description: photo.title.slice(0, 160) || photo.id, obtainedAt: new Date().toISOString() }, original ? 'bytes-allowed' : 'references-only', actor.kind === 'agent' ? { access: { kind: 'profile-library' }, ...(receipt ? { confirmedBy: receipt.confirmedBy } : {}) } : undefined)
  }

  private bounds(config: CuratorConfig, signal: AbortSignal): RequestBounds {
    return { signal, maxBytes: config.limits.maxResponseBytes, timeoutMs: config.limits.requestTimeoutMs, maxRedirects: config.limits.maxRedirects }
  }

  private async reserve(run: Run, config: CuratorConfig, signal: AbortSignal, original = false): Promise<RequestBounds> {
    const maxBytes = Math.min(original ? config.limits.maxImportBytes : config.limits.maxReferenceBytes, config.limits.maxDownloadBytes - run.reservedBytes)
    if (maxBytes <= 0) throw new CuratorError('budget-exhausted', 'sourcing', 'The sourcing download budget is exhausted.')
    run.reservedBytes += maxBytes
    await this.save(runPrefix + run.id, run)
    return { ...this.bounds(config, signal), maxBytes, ...(original ? { timeoutMs: config.limits.originalDownloadTimeoutMs ?? config.limits.requestTimeoutMs, ...(config.limits.originalDownloadIdleTimeoutMs === undefined ? {} : { idleTimeoutMs: config.limits.originalDownloadIdleTimeoutMs }) } : {}) }
  }

  private async requireUnsplash(config: CuratorConfig) {
    return await this.deps.unsplash(config)
  }

  private async visionImage(image: ImageVersion, role: string, signal: AbortSignal): Promise<VisionImage> {
    const { blob } = image
    return { imageVersionId: image.id, digest: blob.digest, mime: blob.mime, role, storedImage: { storageRef: blob.storageRef, byteLength: blob.byteLength }, bytes: await this.deps.files.read(blob, signal) }
  }

  private async reviewReferences(skill: Skill, config: CuratorConfig, actor: DomainActor, signal: AbortSignal, runId: string): Promise<VisionImage[]> {
    return await this.executions.trackOperation({ id: sourcingRunSchema.shape.id.parse(runId) }, 'load-references', { skillId: skill.id, sampleCount: skill.samples.length }, signal,
      async () => await this.loadReviewReferences(skill, config, actor, signal, runId), images => ({ imageCount: images.length }))
  }

  private async loadSingleSampleReference(sample: Skill['samples'][number], config: CuratorConfig, actor: DomainActor, signal: AbortSignal): Promise<VisionImage> {
    const role = `skill-${sample.role}`
    if (builtinSourcingSample(sample.imageId)) {
      const file = await this.builtinSamples.read(sample.imageId, { ...this.bounds(config, signal), maxBytes: config.limits.maxReferenceBytes }, 'thumbnail')
      return { imageVersionId: sample.imageId, digest: file.digest, mime: file.mime, role, bytes: file.bytes, storedImage: { storageRef: file.storageRef, byteLength: file.byteLength } }
    }
    return await this.visionImage(this.deps.domain.authorizedImage(sample.imageId, actor).image, role, signal)
  }

  private async candidateReviewReferences(skill: Skill, config: CuratorConfig, actor: DomainActor, signal: AbortSignal, baseReferences: readonly VisionImage[], seedSampleId: string | undefined, cache: Map<string, Promise<VisionImage | undefined>>): Promise<readonly VisionImage[]> {
    const limit = config.vision.supportsMultipleImages ? Math.min(config.limits.sourcingReviewReferenceSamples, Math.max(0, config.limits.maxReferenceImages - 1)) : 0
    if (!seedSampleId || limit <= 0) return baseReferences
    const existingIndex = baseReferences.findIndex(reference => reference.imageVersionId === seedSampleId)
    if (existingIndex === 0) return baseReferences
    if (existingIndex > 0) {
      const seed = baseReferences[existingIndex]!
      return [seed, ...baseReferences.filter((_, index) => index !== existingIndex)]
    }
    const sample = skill.samples.find(item => item.role === 'positive' && item.imageId === seedSampleId)
    if (!sample) return baseReferences
    let pending = cache.get(seedSampleId)
    if (!pending) {
      pending = this.loadSingleSampleReference(sample, config, actor, signal).catch((error: unknown) => {
        if (signal.aborted) throw error
        return undefined
      })
      cache.set(seedSampleId, pending)
    }
    const seedImage = await pending
    if (!seedImage) return baseReferences
    const positives = baseReferences.filter(reference => reference.role === 'skill-positive')
    const negatives = baseReferences.filter(reference => reference.role === 'skill-negative')
    const maxPositives = Math.max(1, limit - negatives.length)
    return [seedImage, ...positives.slice(0, maxPositives - 1), ...negatives].slice(0, limit)
  }

  private async loadReviewReferences(skill: Skill, config: CuratorConfig, actor: DomainActor, signal: AbortSignal, runId: string): Promise<VisionImage[]> {
    const limit = config.vision.supportsMultipleImages ? Math.min(config.limits.sourcingReviewReferenceSamples, Math.max(0, config.limits.maxReferenceImages - 1)) : 0
    const rank = (sample: Skill['samples'][number]) => sample.grade === 'S' ? 0 : sample.grade === 'A' ? 1 : 2
    const positives = skill.samples.filter(sample => sample.role === 'positive').sort((a, b) => rank(a) - rank(b))
    const negatives = skill.samples.filter(sample => sample.role === 'negative').sort((a, b) => rank(a) - rank(b))
    const positiveLimit = Math.max(0, limit - (limit >= 2 && negatives.length ? 1 : 0))
    const pickDiversePositives = (items: readonly Skill['samples'][number][], count: number): Skill['samples'][number][] => {
      if (items.length <= count || count <= 2) return items.slice(0, count)
      const sGrade = items.filter(sample => sample.grade === 'S')
      const pool = sGrade.length >= count ? sGrade : items
      const chosen: Skill['samples'][number][] = []
      const seen = new Set<string>()
      for (let index = 0; index < count; index++) {
        const pick = pool[Math.floor((index * pool.length) / count)]
        if (pick && !seen.has(pick.imageId)) { seen.add(pick.imageId); chosen.push(pick) }
      }
      for (const sample of pool) {
        if (chosen.length >= count) break
        if (!seen.has(sample.imageId)) { seen.add(sample.imageId); chosen.push(sample) }
      }
      return chosen
    }
    const selected = [...pickDiversePositives(positives, positiveLimit), ...negatives.slice(0, limit >= 2 || !positives.length ? 1 : 0)].slice(0, limit)
    // Independent anchors load together; the saved order still follows the graded selection.
    const results = await Promise.all(selected.map(async (sample): Promise<{ image?: VisionImage; skipped?: { imageId: string; issue: string } }> => {
      signal.throwIfAborted()
      try {
        return { image: await this.loadSingleSampleReference(sample, config, actor, signal) }
      } catch (error) {
        signal.throwIfAborted()
        return { skipped: { imageId: sample.imageId, issue: safeFailure(error).code } }
      }
    }))
    const images = results.flatMap(result => result.image ? [result.image] : []), skipped = results.flatMap(result => result.skipped ? [result.skipped] : [])
    await this.save(`sourcing:references:${runId}`, { schemaVersion: 1, loaded: images.map(image => image.imageVersionId), skipped })
    return images
  }

  private async ask<T>(vision: StructuredVisionProvider, config: CuratorConfig, operation: SourcingVisionOperation, input: Pick<VisionInput, 'images' | 'taskBrief' | 'usage' | 'reasoningEffort' | 'requestControls'>, schema: z.ZodType<T>, signal: AbortSignal, claimVision?: () => Promise<void>, owner?: { run: Run; candidate: Candidate; stage: SourcingStage; imageVersionId: string }): Promise<T> {
    let outputRepair: VisionInput['outputRepair']
    let formatAttempts = 0, transientAttempts = 0
    // Live activity reaches readers through executions.activity(); only settlement needs a run snapshot.
    const checkpointActivity = () => {
      if (owner) owner.run.activity = this.executions.activity(owner.run)
    }
    for (let attempt = 0; ; attempt++) {
      signal.throwIfAborted()
      await claimVision?.()
      const request: VisionInput = { ...input, requestId: randomUUID(), rules: [], ...(outputRepair ? { outputRepair } : {}) }
      const descriptor = vision.describeRequest(request, operation)
      const execution = await this.executions.start(descriptor, attempt, config, owner ? { runId: owner.run.id, candidateId: owner.candidate.id, imageVersionId: owner.imageVersionId, label: owner.candidate.name, stage: owner.stage } : undefined, outputRepair?.requestId)
      try {
        checkpointActivity()
        // Preview screening yields to downstream analysis under the shared subagent budget; a 429 halves that budget for every consumer.
        const scheduler = this.deps.scheduler, release = scheduler ? await scheduler.acquire({ priority: owner?.stage === 'preview' ? 'screening' : 'analysis', ...(owner ? { scopeId: owner.run.id } : {}), signal }) : undefined
        let raw: unknown
        try {
          raw = await vision.sourcing(request, operation, {
            ...this.bounds(config, signal), onOutput: execution.onOutput,
            onMetadata: async value => { await execution.onMetadata(value); checkpointActivity() },
          })
        } catch (error) {
          if (scheduler && rateLimitedFailure(error)) scheduler.reportRateLimit()
          const rawText = operation === 'sourcing-review' && error instanceof MediaError && error.code === 'vision-invalid-output'
            && error.diagnostics?.modelOutput && typeof error.diagnostics.modelOutput === 'object' && 'rawText' in error.diagnostics.modelOutput
            && typeof (error.diagnostics.modelOutput as { rawText?: unknown }).rawText === 'string'
            ? (error.diagnostics.modelOutput as { rawText: string }).rawText
            : undefined
          const recovered = rawText ? recoverSourcingReviewOutput(rawText) : undefined
          if (recovered !== undefined && schema.safeParse(recovered).success) raw = recovered
          else throw error
        } finally { release?.() }
        scheduler?.reportSuccess()
        signal.throwIfAborted()
        let parsed = schema.safeParse(raw)
        if (!parsed.success && operation === 'sourcing-review' && raw && typeof raw === 'object' && !Array.isArray(raw)) {
          const hoisted = recoverSourcingReviewOutput(JSON.stringify(raw))
          if (hoisted !== undefined) {
            const retried = schema.safeParse(hoisted)
            if (retried.success) parsed = retried
          }
        }
        if (!parsed.success) throw new MediaError('vision-invalid-output', 'sourcing-review', true, 'Vision returned an invalid sourcing response.', 'Retry within the sourcing review budget.', { modelOutput: raw, issues: parsed.error.issues.map(issue => `${issue.code}:${issue.path.join('.')}:${issue.message}`) })
        await execution.complete(parsed.data)
        checkpointActivity()
        return parsed.data
      } catch (error) {
        await execution.fail(error, signal.aborted)
        checkpointActivity()
        if (signal.aborted || !(error instanceof MediaError)) throw error
        if (error.code === 'vision-invalid-output' && formatAttempts < config.limits.sourcingOutputRepairAttempts) {
          formatAttempts++
          outputRepair = { requestId: request.requestId, issues: error.diagnostics?.issues ?? [error.code] }
          continue
        }
        if (error.retryable && (error.code === 'remote-request-failed' || error.code === 'remote-timeout' || error.code === 'remote-idle-timeout') && transientAttempts < config.limits.maxRetryAttempts) {
          transientAttempts++
          const delayMs = config.limits.retryDelayMs * transientAttempts
          if (delayMs > 0) await new Promise<void>((resolve, reject) => {
            const timer = setTimeout(() => { signal.removeEventListener('abort', onAbort); resolve() }, delayMs)
            const onAbort = () => { clearTimeout(timer); reject(signal.reason) }
            signal.addEventListener('abort', onAbort, { once: true })
          })
          continue
        }
        throw error
      }
    }
  }

  /** @param vision Provider for the frozen stage. @param config Frozen run limits. @param image Exact committed source. @param stage Review stage. @param criteria Frozen Skill criteria. @param signal Caller lifetime. @param references Style anchors already loaded for the run. @param reasoningEffort Optional frozen preview effort. @param claimVision Vision budget reservation. @param owner Candidate association for execution history. @returns Validated observations. */
  private async review(vision: StructuredVisionProvider, config: CuratorConfig, image: ImageVersion, stage: SourcingStage, criteria: SourcingCriteria | undefined, signal: AbortSignal, references: readonly VisionImage[] = [], reasoningEffort?: string, claimVision?: () => Promise<void>, owner?: { run: Run; candidate: Candidate; actor?: DomainActor }) {
    // Explicit run limits would override the registered model budget and starve a reasoning model's final answer.
    const controls = config.vision.useModelDefaults === true ? {} : { requestControls: { maxTokens: config.limits.maxVisionOutputTokens, temperature: config.limits.visionTemperature } }
    const candidateImage = await this.visionImage(image, stage, signal)
    const clarityImages: VisionImage[] = []
    let clarityInspection: Json | undefined
    let clarityExtraction: Awaited<ReturnType<typeof extractSourcingClarityCrops>> | undefined
    const priorFocalBox = owner?.candidate.review?.adaptation?.focalBox
    if (stage === 'original' && config.limits.sourcingClarityCheckEnabled !== false && owner?.actor && config.vision.supportsMultipleImages && candidateImage.bytes) {
      clarityExtraction = await extractSourcingClarityCrops(candidateImage.bytes, {
        cropSize: config.limits.sourcingClarityCropSize ?? 512,
        minShortSide: config.limits.sourcingClarityMinShortSide ?? 1200,
        maxPixels: config.limits.maxPixels,
        ...(priorFocalBox ? { focalBox: priorFocalBox } : {}),
      })
      if (clarityExtraction.crops.length > 0 || (clarityExtraction.belowRecommendedResolution && Math.min(clarityExtraction.originalWidth, clarityExtraction.originalHeight) >= 256)) {
        const storedCrops: z.infer<typeof storedClarityCropSchema>[] = []
        for (const [index, crop] of clarityExtraction.crops.entries()) {
          signal.throwIfAborted()
          const files = await this.deps.files.importPreviewBytes(crop.bytes, crop.mime, signal)
          const saved = importedRecords(owner.actor.profileId, owner.actor, files, { kind: 'local-import', description: `clarity-crop-${index + 1}` }, 'references-only')
          await this.save(sourcingImageManifestKey(saved.image.id), { runId: owner.run.id, policyVersion: sourcingPolicyVersion }, saved.records)
          storedCrops.push({ imageId: saved.image.id, label: crop.label, width: crop.width, height: crop.height, rect: crop.rect })
          clarityImages.push({
            imageVersionId: saved.image.id,
            digest: saved.image.blob.digest,
            mime: saved.image.blob.mime,
            role: `clarity-crop-${index + 1}`,
            storedImage: { storageRef: saved.image.blob.storageRef, byteLength: saved.image.blob.byteLength },
            bytes: crop.bytes,
          })
        }
        if (storedCrops.length > 0) owner.candidate.clarityCropIds = storedCrops
        clarityInspection = toJson({
          originalWidth: clarityExtraction.originalWidth,
          originalHeight: clarityExtraction.originalHeight,
          recommendedMinShortSide: clarityExtraction.minShortSide,
          belowRecommendedResolution: clarityExtraction.belowRecommendedResolution,
          cropSource: clarityExtraction.cropSource,
          ...(clarityExtraction.subjectResolution ? { subjectResolution: clarityExtraction.subjectResolution } : {}),
          crops: clarityExtraction.crops.map((crop, index) => ({
            role: `clarity-crop-${index + 1}`,
            label: crop.label,
            width: crop.width,
            height: crop.height,
            rect: crop.rect,
            denoisedGradientMean: crop.denoisedGradientMean,
            strongEdgeRatio: crop.strongEdgeRatio,
            noiseRatio: crop.noiseRatio,
          })),
        })
      }
    }
    const maxStyleRefs = Math.max(0, config.limits.maxReferenceImages - 1 - clarityImages.length)
    const styleRefs = criteria ? references.filter(reference => reference.imageVersionId !== image.id).slice(0, maxStyleRefs) : []
    const rawReview = await this.ask(vision, config, 'sourcing-review', {
      taskBrief: `Review the exact ${stage} image.`,
      usage: { stage, policyVersion: sourcingPolicyVersion, criteria, ...(clarityInspection ? { clarityInspection } : {}) },
      images: [candidateImage, ...clarityImages, ...styleRefs],
      ...(reasoningEffort ? { reasoningEffort } : {}),
      ...controls,
    }, sourcingReviewOutputSchema, signal, claimVision, owner ? { ...owner, stage, imageVersionId: image.id } : undefined)
    const { clarity: rawClarity, ...reviewWithoutClarity } = rawReview
    const effectiveFocalBox = rawReview.adaptation.focalBox ?? priorFocalBox
    const subjectScale = effectiveFocalBox && rawReview.adaptation.potential !== 'unsuitable'
      ? evaluateSourcingSubjectScale(
          effectiveFocalBox,
          image.geometry.width,
          image.geometry.height,
          config.limits.sourcingMinSubjectSpanRatio,
          config.limits.sourcingMinSubjectAreaRatio,
        )
      : undefined
    const normalizedAdaptation: SourcingAdaptation = {
      ...rawReview.adaptation,
      ...(effectiveFocalBox ? { focalBox: effectiveFocalBox } : {}),
      ...(subjectScale?.tooSmall ? {
        potential: 'unsuitable' as const,
        hint: `主体在 9:16 锁屏画幅中占比过小（约 ${(subjectScale.projectedWidth * 100).toFixed(1)}%×${(subjectScale.projectedHeight * 100).toFixed(1)}%，面积 ${(subjectScale.projectedArea * 100).toFixed(2)}%），远景辨识度不足，不适合作为锁屏壁纸。原建议：${rawReview.adaptation.hint}`,
      } : {}),
    }
    const normalizedClarity = stage === 'preview'
      ? undefined
      : clarityExtraction?.belowRecommendedResolution && rawClarity?.decision === 'pass'
        ? {
            decision: 'fail' as const,
            issue: 'low-resolution' as const,
            evidence: `原图实际尺寸 ${clarityExtraction.originalWidth}×${clarityExtraction.originalHeight}，短边低于建议下限 ${clarityExtraction.minShortSide}px，放大至锁屏比例细节不足。`,
          }
        : rawClarity?.decision === 'pass'
          ? { decision: 'pass' as const, evidence: rawClarity.evidence }
          : rawClarity
    const review = {
      ...reviewWithoutClarity,
      adaptation: normalizedAdaptation,
      ...(normalizedClarity ? { clarity: normalizedClarity } : {}),
    }
    if (stage !== 'preview') {
      const key = this.reviewKey(stage, image), prior = this.deps.domain.repository.manifest(key)
      const previous = prior ? sourcingReviewSchema.parse(prior.state) : undefined
      if (previous && sourcingRuleIds.some(rule => previous.policy[rule]?.decision === 'fail')) return { ...review, policy: previous.policy }
      await this.save(key, review)
    }
    return review
  }

  private reviewKey(stage: 'original' | 'final', image: ImageVersion) { return `sourcing:review:${sourcingPolicyVersion}:${stage}:${image.blob.digest}` }

  /** @param stage Admission or delivery stage. @param image Exact committed source or final rendition. @param actor Profile owner. @param signal Caller lifetime. */
  async enforce(stage: 'original' | 'final', image: ImageVersion, actor: DomainActor, signal: AbortSignal): Promise<void> {
    this.lifetime.signal.throwIfAborted()
    this.deps.domain.authorizedImage(image.id, actor)
    const key = this.reviewKey(stage, image), prior = this.deps.domain.repository.manifest(key)
    if (stage === 'original' || prior) {
      if (!prior || sourcingRuleIds.some(rule => sourcingReviewSchema.parse(prior.state).policy[rule]?.decision !== 'pass')) throw conflict('The exact image has not passed the sourcing admission rules.')
      return
    }
    const existing = this.reviews.get(key)
    if (existing) return await existing
    const work = (async () => {
      const config = this.deps.config()
      const vision = await this.deps.vision(config)
      const review = await this.review(vision, config, image, 'final', undefined, AbortSignal.any([signal, this.lifetime.signal]))
      if (sourcingRuleIds.some(rule => review.policy[rule]?.decision !== 'pass')) throw conflict('The exact final file has not passed the sourcing admission rules.')
    })()
    this.reviews.set(key, work)
    try { await work } finally { this.reviews.delete(key) }
  }

  /** Publish a live run's writer so candidate decisions can mutate it while its worker is running.
   * @param run Mutable run owned by the active worker.
   * @param serialize The run's serialized writer.
   * @param streaming Its promotion queue, when automatic crop admission is enabled.
   */
  private trackLive(run: Run, serialize: SerializeRun, streaming?: AutoCropIntake & { drain(): Promise<void> }): void {
    if (streaming) this.promoters.set(run.id, streaming)
    this.live.set(run.id, { run, serialize, ...(streaming ? { enqueuePromotion: streaming.enqueue } : {}), pending: () => streaming?.pending() ?? 0 })
  }

  /** Build the streaming admission queue that turns each preview pass into a confirmed original inside one linked crop batch.
   * @param input Frozen run context, shared review anchors and the run's serialized writer.
   * @returns Enqueue, pending count and a drain that settles every admitted promotion.
   */
  private createPromoter(input: AutoCropPromotion): AutoCropIntake & { drain(): Promise<void> } {
    const { run, config, actor, signal } = input
    const queue: Candidate[] = [], seen = new Set<string>(), idle: (() => void)[] = []
    const depth = Math.min(config.limits.sourcingPromotionConcurrency ?? 3, Math.max(1, config.limits.sourcingPreviewConcurrency))
    let inflight = 0
    // Batch creation and later appends run in confirmation order, so the first confirmed original owns the batch identity.
    let chain: Promise<unknown> = Promise.resolve()
    const ordered = <T>(work: () => Promise<T>): Promise<T> => {
      const next = chain.then(work)
      chain = next.then(() => {}, () => { /* Each promotion observes its own failure. */ })
      return next
    }
    const settleWhenIdle = () => { if (!inflight && !queue.length) for (const wake of idle.splice(0)) wake() }
    const save = async (mutate?: () => void) => await input.serialize(async () => {
      signal.throwIfAborted()
      mutate?.()
      await this.save(runPrefix + run.id, run)
    })
    const fail = async (candidate: Candidate, error: unknown) => {
      const storageFull = isStorageLimitError(error)
      if (!storageFull && signal.aborted) return
      const code = storageFull ? 'storage-limit-exceeded' : safeFailure(error).code
      if (storageFull) {
        run.issue = 'storage-limit-exceeded'
        run.autoCropIssue = 'storage-limit-exceeded'
        candidate.cropStage = 'promotion-failed'
        candidate.cropIssue = code
        this.active.get(run.id)?.cancel.abort()
        return
      }
      try {
        await save(() => {
          candidate.cropStage = 'promotion-failed'
          candidate.cropIssue = code
          if (!run.autoCropRunId) run.autoCropIssue = code
        })
      } catch (saveError: unknown) { void saveError /* Storage settled the run elsewhere; the saved candidate state is authoritative. */ }
    }
    const promote = async (candidate: Candidate): Promise<void> => {
      if (signal.aborted || !run.autoCrop || candidate.status !== 'passed' || candidate.cropStage === 'queued-crop' || !candidate.imageId) return
      try {
        await save(() => { candidate.cropStage = 'promoting'; delete candidate.cropIssue })
        const image = await this.confirmOriginal(input, candidate)
        if (!image) return
        await this.enforce('original', image, actor, signal)
        const note = candidate.review?.adaptation
        if (!note) throw conflict('A confirmed original needs pixel-grounded composition guidance before crop admission.')
        await ordered(async () => {
          if (!run.autoCropRunId) {
            const start = this.deps.cropStreamingStart
            if (!start) throw unavailable('Automatic crop handoff is unavailable for this profile.')
            const { runId } = await start({ operationId: `sourcing-auto-${run.id}`, name: run.query, imageIds: [image.id], sourcingNotes: { [image.id]: note },
              streamingSourcingRunId: run.id, ...(run.targetPassedCount ? { streamingExpectedCount: Math.min(200, Math.max(1, run.targetPassedCount)) } : {}) }, actor, signal, input.receipt)
            await save(() => {
              run.autoCropRunId = runId
              delete run.autoCropIssue
              candidate.cropStage = 'queued-crop'
              delete candidate.cropIssue
            })
          } else {
            const append = this.deps.cropStreamingAppend
            if (!append) throw unavailable('Automatic crop handoff is unavailable for this profile.')
            const admitted = await append({ runId: run.autoCropRunId, imageId: image.id, sourcingNote: note }, actor, signal)
            if (!admitted.admitted) {
              await save(() => {
                candidate.cropStage = 'promotion-failed'
                candidate.cropIssue = admitted.skippedReason === 'cancelled' ? 'crop-batch-cancelled' : 'crop-batch-unavailable'
              })
              return
            }
            await save(() => { candidate.cropStage = 'queued-crop'; delete candidate.cropIssue })
          }
          await this.recordHistory(run, candidate, 'handed-off')
        })
      } catch (error) { await fail(candidate, error) }
    }
    const pump = () => {
      // An aborted run drops its queue so waiting drains settle instead of hanging on work that cannot start.
      if (signal.aborted) queue.length = 0
      while (!signal.aborted && inflight < depth && queue.length) {
        const candidate = queue.shift()!
        inflight++
        void promote(candidate).finally(() => { inflight--; pump() })
      }
      settleWhenIdle()
    }
    signal.addEventListener('abort', pump, { once: true })
    return {
      enqueue: (candidate: Candidate) => {
        if (seen.has(candidate.id)) return
        seen.add(candidate.id)
        queue.push(candidate)
        pump()
      },
      pending: () => inflight + queue.length,
      drain: async () => {
        if (signal.aborted) queue.length = 0
        if (!inflight && !queue.length) return
        await new Promise<void>(resolve => { idle.push(resolve); pump() })
      },
    }
  }

  /** Download and independently review the exact original of one passed candidate.
   * @param input Frozen run context shared with the promoter.
   * @param candidate Passed candidate whose review may still describe a preview.
   * @returns Admitted original, or `undefined` after the original failed its own review.
   */
  private async confirmOriginal(input: AutoCropPromotion, candidate: Candidate): Promise<ImageVersion | undefined> {
    const { run, config, actor, signal } = input
    const keepStyle = (review: SourcingReview, previous: boolean): boolean => previous === true && review.style.decision === 'unclear'
    if ((candidate.galleryPhoto || candidate.photo) && candidate.reviewStage !== 'original') {
      const image = await this.executions.trackOperation(run, 'download-original', { photoId: candidate.galleryPhoto?.id ?? candidate.photo!.id }, signal,
        async () => await this.downloadOriginalImage(run, config, candidate, actor, signal, input.serialize, input.api, input.receipt),
        image => ({ imageVersionId: image.id, bytes: image.blob.byteLength }), candidate)
      candidate.cropStage = 'original-reviewing'
      await input.serialize(async () => { await this.save(runPrefix + run.id, run) })
      const baseRefs = await input.references()
      const candidateRefs = await this.candidateReviewReferences(run.skill, config, actor, signal, baseRefs, candidate.seedSampleId, new Map())
      const review = await this.review(input.vision, config, image, 'original', run.skill.criteria, signal, candidateRefs, undefined, input.claimVision, { run, candidate, actor })
      return await this.storeConfirmedOriginal(input, candidate, image, review, keepStyle(review, candidate.styleAccepted === true))
    }
    const image = this.deps.domain.authorizedImage(candidate.imageId!, actor).image
    // A local candidate is already reviewed on these exact bytes; only a missing adaptation needs the original review.
    if (candidate.review?.adaptation) return image
    const baseRefs = await input.references()
    const candidateRefs = await this.candidateReviewReferences(run.skill, config, actor, signal, baseRefs, candidate.seedSampleId, new Map())
    const review = await this.review(input.vision, config, image, 'original', run.skill.criteria, signal, candidateRefs, undefined, input.claimVision, { run, candidate, actor })
    return await this.storeConfirmedOriginal(input, candidate, image, review, keepStyle(review, candidate.styleAccepted === true))
  }

  /** @param input Frozen run context. @param candidate Promoted candidate. @param image Reviewed original. @param review Its exact review. @param styleAccepted Whether an earlier unclear style acceptance still applies. @returns Admitted original, or `undefined` when the review blocked it. */
  private async storeConfirmedOriginal(input: AutoCropPromotion, candidate: Candidate, image: ImageVersion, review: SourcingReview, styleAccepted: boolean): Promise<ImageVersion | undefined> {
    const { run, signal } = input, clarityAccepted = candidate.clarityAccepted === true, status = sourcingStatus(review, styleAccepted, clarityAccepted)
    await input.serialize(async () => {
      signal.throwIfAborted()
      candidate.review = review
      candidate.reviewStage = 'original'
      candidate.imageId = image.id
      candidate.styleAccepted = styleAccepted
      if (clarityAccepted) candidate.clarityAccepted = true
      candidate.status = status
      candidate.reviewedAt = new Date().toISOString()
      if (status !== 'passed') { delete candidate.cropStage; delete candidate.cropIssue }
      await this.save(runPrefix + run.id, run)
    })
    signal.throwIfAborted()
    if (status === 'passed') return image
    await this.recordHistory(run, candidate, 'rejected')
  }

  private async handoff(input: z.infer<typeof handoffInput>, actor: DomainActor, signal: AbortSignal, approval?: HumanApprovalReceipt): Promise<SourcingHandoff> {
    const run = this.settled(input.id), selected = [...new Set(input.candidateIds)].sort(), digest = contentDigest({ name: input.name, selected })
    const prior = Object.hasOwn(run.handoffs, input.operationId) ? run.handoffs[input.operationId] : undefined
    if (prior?.digest && prior.digest !== digest) throw conflict('The handoff identity belongs to a different selection.')
    if (prior?.receipt) return prior.receipt
    const candidates = selected.map(id => run.candidates.find(candidate => candidate.id === id))
    if (candidates.some(candidate => !candidate?.imageId || candidate.status !== 'passed')) throw conflict('Select only reviewed candidates that passed.')
    if (!prior) {
      run.handoffs[input.operationId] = { digest }
      await this.save(runPrefix + run.id, run)
    }
    const config = run.frozenConfig
    const imageIds: string[] = []
    const sourcingNotes: Record<string, SourcingAdaptation> = {}
    const references = await this.reviewReferences(run.skill, config, actor, signal, run.id)
    const seedRefCache = new Map<string, Promise<VisionImage | undefined>>()
    const { serialize, claimVision } = this.runBudgetHelpers(run, config, signal)
    // Independent originals download and review together; each shared run mutation stays serialized.
    let cursor = 0
    const worker = async () => {
      while (cursor < candidates.length) {
        signal.throwIfAborted()
        const index = cursor++, candidate = candidates[index]!
        if (!candidate?.imageId) throw unavailable('The selected candidate is unavailable.')
        if (candidate.reviewStage === 'original' && candidate.review?.adaptation) continue
        const vision = await this.deps.vision(config)
        let image: ImageVersion
        if ((candidate.galleryPhoto || candidate.photo) && candidate.reviewStage !== 'original') {
          image = await this.executions.trackOperation(run, 'download-original', { photoId: candidate.galleryPhoto?.id ?? candidate.photo!.id }, signal,
            async () => await this.downloadOriginalImage(run, config, candidate, actor, signal, serialize, undefined, approval),
            image => ({ imageVersionId: image.id, bytes: image.blob.byteLength }), candidate)
        } else {
          image = this.deps.domain.authorizedImage(candidate.imageId, actor).image
        }
        const candidateRefs = await this.candidateReviewReferences(run.skill, config, actor, signal, references, candidate.seedSampleId, seedRefCache)
        const review = await this.review(vision, config, image, 'original', run.skill.criteria, signal, candidateRefs, undefined, claimVision, { run, candidate, actor })
        await serialize(async () => {
          candidate.review = review
          candidate.reviewStage = 'original'
          candidate.imageId = image.id
          candidate.styleAccepted = false
          candidate.status = sourcingStatus(review, false, candidate.clarityAccepted === true)
          candidate.reviewedAt = new Date().toISOString()
          await this.save(runPrefix + run.id, run)
        })
      }
    }
    const workers = await Promise.allSettled(Array.from({ length: Math.min(candidates.length, config.limits.sourcingPreviewConcurrency) }, worker))
    const failure = workers.find(result => result.status === 'rejected')
    if (failure?.status === 'rejected') throw failure.reason
    for (const candidate of candidates) {
      if (!candidate?.imageId) throw unavailable('The selected candidate is unavailable.')
      if (!candidate.review?.adaptation || sourcingStatus(candidate.review, candidate.styleAccepted, candidate.clarityAccepted) !== 'passed') throw conflict('An original needs review or violates the admission rules.')
      await this.enforce('original', this.deps.domain.authorizedImage(candidate.imageId, actor).image, actor, signal)
      imageIds.push(candidate.imageId)
      sourcingNotes[candidate.imageId] = candidate.review.adaptation
    }
    const cropInput = { operationId: approval ? input.operationId : `sourcing-${run.id}-${input.operationId}`, name: input.name, imageIds, sourcingNotes }
    const startCrop = async () => {
      if (!approval) return await this.deps.crop(cropInput, actor, signal)
      const cropApproved = this.deps.cropApproved
      if (!cropApproved) throw unavailable('Approved crop handoff is unavailable for this profile.')
      return await cropApproved(cropInput, actor, approval, signal)
    }
    const { runId } = await startCrop()
    for (const candidate of candidates) if (candidate) await this.recordHistory(run, candidate, 'handed-off')
    const receipt = { runId, batchName: input.name, candidateIds: selected, count: imageIds.length, createdAt: new Date().toISOString() }
    run.handoffs[input.operationId] = { digest, receipt }
    await this.save(runPrefix + run.id, run)
    return receipt
  }
}
