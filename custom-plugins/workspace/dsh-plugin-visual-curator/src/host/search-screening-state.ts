/** Durable candidate positions, separately saved public media references and conservative screening results. */
import { z } from 'zod'
import type { RunRecord } from '../shared/model.ts'
import { galleryMediaUrlSchema } from '../shared/gallery.ts'
import { searchIssueSchema } from '../shared/search-feedback.ts'
import { contactSheetStyleGateItemSchema, contactSheetStyleGateVerdictSchema } from '../media/contact-sheet-calibration.ts'

const contactSheetStyleGateAuditSchema = contactSheetStyleGateItemSchema.safeExtend({
  modelVerdict: contactSheetStyleGateVerdictSchema,
  effectiveVerdict: contactSheetStyleGateVerdictSchema,
  axisContradiction: z.boolean(),
})

const decisionSchema = z.strictObject({ decision: z.enum(['obvious-reject', 'deep-review', 'uncertain']), reason: z.string() })
const candidateSchema = z.strictObject({ providerAssetId: z.string().min(1), queryIndex: z.number().int().nonnegative(), pageCursor: z.string().nullable(), origin: z.enum(['visual', 'related', 'keyword']).optional() })
/** Public CDN addresses can survive a search attempt; expiring download grants stay in memory. */
export const searchScreeningPublicUrlSchema = galleryMediaUrlSchema.pipe(z.string().refine(value => !new URL(value).searchParams.has('expires'), 'Use a public Unsplash media address without expiry.'))
/** Optional companion checkpoint for photos returned by the Unsplash search pages. */
export const searchScreeningPublicLocationsSchema = z.record(z.string().min(1), z.strictObject({
  previewUrl: searchScreeningPublicUrlSchema, thumbnailUrl: searchScreeningPublicUrlSchema.optional(), originalUrl: searchScreeningPublicUrlSchema.optional(),
  width: z.number().int().positive().optional(), height: z.number().int().positive().optional(), originalUnavailable: z.literal('restricted').optional(),
  promoted: z.boolean().optional(), photographer: z.string().optional(),
}))
/** Page yield advances when the last position on that page is consumed, including duplicate and excluded positions. */
export const searchSourceYieldsSchema = z.array(z.strictObject({
  examinedPages: z.number().int().nonnegative(), eligibleCandidates: z.number().int().nonnegative(),
  lastPageEligible: z.number().int().nonnegative(), pendingEligible: z.number().int().nonnegative(),
}))
/** The pool and its source continuations are committed together before any model work. */
export const searchScreeningCheckpointSchema = z.strictObject({
  version: z.union([z.literal(1), z.literal(2)]), nextQuery: z.number().int().nonnegative(), nextPool: z.number().int().nonnegative(),
  pages: z.array(z.strictObject({ cursor: z.string().nullable(), pageCursor: z.string().nullable(), seenCursors: z.array(z.string()), ids: z.array(z.string()), exhausted: z.boolean() })),
  queryCandidates: z.array(z.array(z.string())),
  seenIds: z.array(z.string()), candidateCount: z.number().int().nonnegative(), seenDigests: z.array(z.string()),
  excluded: z.record(z.string(), z.enum(['negative-reference', 'reference', 'previous-selection', 'previous-rejection'])),
  screened: z.record(z.string(), decisionSchema), fallbacks: z.record(z.string(), z.string()),
  importedImages: z.record(z.string(), z.string()), deepDone: z.array(z.string()), deepReviewed: z.number().int().nonnegative(),
  failedQueries: z.number().int().nonnegative(), sourceLimited: z.boolean(),
  issues: z.array(searchIssueSchema),
  pool: z.strictObject({ sequence: z.number().int().nonnegative(), candidates: z.array(candidateSchema), filled: z.boolean() }).optional(),
  sourceRoots: z.record(z.string(), z.union([z.number().int().nonnegative(), z.literal('visual'), z.literal('unknown')])).optional(),
  candidateOrigins: z.record(z.string(), candidateSchema.shape.origin.unwrap()).optional(),
  lastFeedbackEvidence: z.string().optional(),
  revisedProbe: z.number().int().nonnegative().optional(),
  revisedFollowup: z.enum(['selected-seed', 'review-neighbours']).optional(),
  relatedExpandedIds: z.array(z.string()).optional(),
  relatedQueue: z.array(candidateSchema).optional(),
  visualSearchDone: z.boolean().optional(),
  visualAllowance: z.strictObject({ remaining: z.number().int().nonnegative(), photographers: z.array(z.string()) }).optional(),
  photographerByAssetId: z.record(z.string(), z.string()).optional(),
  contactSheetExcludedIds: z.array(z.string()).optional(),
  contactSheetCalibration: z.union([
    z.strictObject({
      requestDigest: z.string(), summary: z.string(), scores: z.record(z.string(), z.number()), tiers: z.record(z.string(), z.enum(['A', 'B', 'C', 'D'])),
    }),
    z.strictObject({
      protocol: z.literal('style-gate-v2'), requestDigest: z.string(), summary: z.string(),
      scores: z.record(z.string(), z.number().finite()), verdicts: z.record(z.string(), contactSheetStyleGateVerdictSchema),
      items: z.record(z.string(), contactSheetStyleGateAuditSchema),
    }),
  ]).optional(),
})
/** Frozen source positions and committed per-source decisions for one search. */
export type SearchScreeningCheckpoint = z.infer<typeof searchScreeningCheckpointSchema>

/** Read only the versioned screening checkpoint; legacy Runs have no screening state.
 * @param run Saved Run whose caller already checked ownership.
 * @returns Validated state, or absence before the first pool and for legacy tasks.
 */
export function searchScreeningState(run: RunRecord): SearchScreeningCheckpoint | undefined {
  const data = z.object({ checkpoint: z.record(z.string(), z.json()).optional() }).parse(run.data)
  return data.checkpoint?.searchScreening === undefined ? undefined : searchScreeningCheckpointSchema.parse(data.checkpoint.searchScreening)
}

/** Project screening evidence without promoting it to a final visual assessment.
 * @param run Saved Run whose caller already checked ownership.
 * @returns Separate coarse/deep counters and exact source identities, or absence for a legacy task.
 */
export function searchScreeningSummary(run: RunRecord) {
  const state = searchScreeningState(run)
  if (!state) return undefined
  return {
    screeningReviewed: Object.keys(state.screened).length,
    screeningRejected: Object.values(state.screened).filter(item => item.decision === 'obvious-reject').length,
    screeningFallback: Object.keys(state.fallbacks).length,
    deepReviewed: state.deepReviewed,
    screenedSources: Object.entries(state.screened).map(([providerAssetId, item]) => ({ providerAssetId, ...item })),
    pendingSourceIds: state.pool?.candidates.filter(item => !state.deepDone.includes(item.providerAssetId) && state.screened[item.providerAssetId]?.decision !== 'obvious-reject').map(item => item.providerAssetId) ?? [],
  }
}
