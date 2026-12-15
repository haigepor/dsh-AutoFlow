/** Direct-original batches retain their crop root and can display historical source origins. */
import * as z from 'zod'
import { galleryAccountIdSchema, galleryMediaUrlSchema } from './gallery.ts'
import { runSchema } from './model.ts'
import { runContinuationSchema } from './run-continuation.ts'
import { sourcingNotesSchema } from './sourcing.ts'
import { cropTestSelectionSchema } from './crop-test.ts'

const localFile = z.strictObject({ path: z.string().min(1), name: z.string().min(1).max(512) })
const galleryPhoto = z.strictObject({ id: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/), title: z.string().max(512), width: z.number().int().positive(), height: z.number().int().positive(), referenceUrl: galleryMediaUrlSchema, thumbnailUrl: galleryMediaUrlSchema })
/** An explicit current layout creates a new preview from confirmed original facts, retaining its source task. */
export const wallpaperPlanningSourceSchema = z.strictObject({
  runId: z.string().min(1), imageVersionId: z.string().min(1), revision: z.number().int().positive(), layoutPolicy: z.literal('current').optional(),
})
/** Explicit pipeline profile separates full OPPO auditing from lightweight daily safe-area cropping. */
export const directCropProfileSchema = z.enum(['oppo', 'daily'])
/** Direct-crop pipeline selection; historical batches without this field default to OPPO. */
export type DirectCropProfile = z.infer<typeof directCropProfileSchema>
/** Explicit selections identify original images for direct cropping. */
export const directCropStartSchema = z.strictObject({
  operationId: z.string().min(1), name: z.string().trim().min(1).max(160),
  workspaceId: z.string().min(1).optional(),
  cropProfile: directCropProfileSchema.optional(),
  reasoningEffort: z.enum(['low', 'medium', 'high']).optional(),
  cropTest: cropTestSelectionSchema.optional(),
  preparationPreview: cropTestSelectionSchema.optional(),
  expansionTest: z.literal(true).optional(),
  planningSource: wallpaperPlanningSourceSchema.optional(),
  expansionSession: cropTestSelectionSchema.optional(),
  imageRoute: z.strictObject({ imageProvider: z.enum(['autoflow-codex', 'visual-curator-openai']), imageSourceId: z.string(), imageModel: z.string() }).optional(),
  source: z.discriminatedUnion('kind', [z.strictObject({ kind: z.literal('local'), files: z.array(localFile).min(1) }), z.strictObject({ kind: z.literal('gallery'), accountId: galleryAccountIdSchema, photos: z.array(galleryPhoto).min(1) }), z.strictObject({ kind: z.literal('server'), photos: z.array(z.strictObject({ id: z.string().min(1), title: z.string().max(512) })).min(1) })]),
})
/** Human-selected inputs, before original acquisition and pixel observations. */
export type DirectCropStart = z.infer<typeof directCropStartSchema>
/** Host-only handoff of images already committed by sourcing. */
export const sourcingDirectCropStartSchema = directCropStartSchema.pick({ operationId: true, name: true }).extend({
  imageIds: z.array(z.string().min(1)).min(1).readonly(), sourcingNotes: sourcingNotesSchema.optional(),
  streamingSourcingRunId: z.string().min(1).optional(), streamingExpectedCount: z.number().int().min(1).max(200).optional(),
}).refine(({ imageIds, sourcingNotes }) => {
  const selected = new Set(imageIds)
  return Object.keys(sourcingNotes ?? {}).every(id => selected.has(id))
}, { path: ['sourcingNotes'], message: 'Sourcing notes must refer to a selected original.' })
/** Archived originals and optional per-original composition guidance. */
export type SourcingDirectCropStart = z.infer<typeof sourcingDirectCropStartSchema>
/** Mutable intake state that lets one frozen crop batch accept live sourcing originals. */
export const streamingIntakeSchema = z.strictObject({
  open: z.boolean(), sourcingRunId: z.string().min(1),
  appendedIds: z.array(z.string().min(1)).default([]), sourcingNotes: sourcingNotesSchema.default({}),
})
/** Live intake state read from the batch checkpoint. */
export type StreamingIntake = z.infer<typeof streamingIntakeSchema>
/** The owner may explicitly stop unfinished work before hiding this root batch. */
export const directCropDeleteSchema = z.strictObject({ runId: z.string().min(1), operationId: z.string().min(1), stopActive: z.literal(true).optional() })
/** One confirmation freezes all root identities before any scoped queue entry is released. */
export const directCropStopDeleteSchema = z.strictObject({ runIds: z.array(z.string().min(1)).min(1).refine(ids => new Set(ids).size === ids.length, 'Choose each batch once.'), operationId: z.string().min(1), stopActive: z.literal(true) })
/** Each root retains its own cancellation or visibility failure without cancelling other results. */
export const directCropStopDeleteReceiptSchema = z.strictObject({ results: z.array(z.discriminatedUnion('deleted', [z.strictObject({ runId: z.string(), deleted: z.literal(true) }), z.strictObject({ runId: z.string(), deleted: z.literal(false), error: z.strictObject({ code: z.string(), stage: z.string() }) })])) })
/** Per-root results from an explicitly confirmed batch stop and removal. */
export type DirectCropStopDeleteReceipt = z.infer<typeof directCropStopDeleteReceiptSchema>
/** Review saved previews or explicitly complete them in a new task without regenerating images. */
export const previewQualityReviewStartSchema = z.strictObject({
  operationId: z.string().min(1), name: z.string().trim().min(1).max(160).optional(),
  complete: z.literal(true).optional(),
  sources: z.array(z.strictObject({ runId: z.string().min(1), imageVersionId: z.string().min(1).optional() })).min(1).max(100),
})
/** Frozen admission metadata is independent of learned styles and search receipts. */
export const directCropMetadataSchema = z.strictObject({ version: z.literal('direct-crop-v1'), name: z.string(), origin: z.enum(['local', 'gallery', 'server', 'search']), inputDigest: z.string(), cropProfile: directCropProfileSchema.optional() })
const imageSchema = z.object({ imageVersionId: z.string(), name: z.string(), width: z.number(), height: z.number(), previewPath: z.string(), thumbnailPath: z.string().optional() })
const wallpaperSummary = z.object({ runId: runSchema.shape.id, status: runSchema.shape.status, total: z.number().int().nonnegative(), planned: z.number().int().nonnegative(), rendered: z.number().int().nonnegative(), reviewed: z.number().int().nonnegative(), passed: z.number().int().nonnegative(), cropped: z.number().int().nonnegative().optional(), expansionPreviews: z.number().int().nonnegative().optional(), stopAfter: z.literal('expansion-preview').optional(), previewReady: z.number().int().nonnegative().optional(), attention: z.number().int().nonnegative(), errorCode: z.string().optional(), budgetStopped: z.boolean(), counts: z.record(z.string(), z.number().int().nonnegative()).optional() })

/** Summary of a direct crop batch and its current wallpaper work. */
export const directCropBatchSchema = z.object({ runId: runSchema.shape.id, sessionId: z.string().optional(), kind: z.enum(['search', 'crop']), status: runSchema.shape.status, progress: z.object({ stage: runSchema.shape.stage, counts: z.record(z.string(), z.number()), requests: z.number().int().nonnegative() }).optional(), continuation: runContinuationSchema.optional(), createdAt: z.string(), taskBrief: z.string(), matched: z.number().int().nonnegative(), unavailable: z.boolean(), images: z.array(imageSchema), nextImagePageToken: z.string().optional(), wallpaper: wallpaperSummary.optional(), postProcessingError: z.string().optional(), errorCode: z.string().optional(), outcome: runSchema.shape.outcome.optional(), directCrop: z.literal(true), cropProfile: directCropProfileSchema.optional(), cropTest: z.literal(true).optional(), preparationPreview: z.literal(true).optional(), expansionTest: z.literal(true).optional(), previewQualityReview: z.literal(true).optional(), previewCompletion: z.literal(true).optional(), name: z.string(), origin: z.enum(['local', 'gallery', 'server', 'search']), removable: z.boolean(), streamingIntakeOpen: z.boolean().optional() })
/** Authorized batch summary for the direct-crop page. */
export type DirectCropBatch = z.infer<typeof directCropBatchSchema>
export { directCropPolicySchema } from './direct-crop-policy.ts'
