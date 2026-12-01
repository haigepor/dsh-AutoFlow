/** Direct-original batches retain their crop root; search origins link the complete qualified upstream set. */
import { z } from 'zod'
import { galleryAccountIdSchema, galleryMediaUrlSchema } from './gallery.ts'
import { searchBatchSchema } from './search-batches.ts'
import { cropTestSelectionSchema } from './crop-test.ts'

const localFile = z.strictObject({ path: z.string().min(1), name: z.string().min(1).max(512) })
const galleryPhoto = z.strictObject({ id: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/), title: z.string().max(512), width: z.number().int().positive(), height: z.number().int().positive(), referenceUrl: galleryMediaUrlSchema, thumbnailUrl: galleryMediaUrlSchema })
/** An explicit current layout creates a new preview from confirmed original facts, retaining its source task. */
export const wallpaperPlanningSourceSchema = z.strictObject({
  runId: z.string().min(1), imageVersionId: z.string().min(1), revision: z.number().int().positive(), layoutPolicy: z.literal('current').optional(),
})
/** Explicit original selections and completed qualified searches may admit direct work. */
export const directCropStartSchema = z.strictObject({
  operationId: z.string().min(1), name: z.string().trim().min(1).max(160),
  workspaceId: z.string().min(1).optional(),
  reasoningEffort: z.enum(['low', 'medium', 'high']).optional(),
  cropTest: cropTestSelectionSchema.optional(),
  preparationPreview: cropTestSelectionSchema.optional(),
  expansionTest: z.literal(true).optional(),
  planningSource: wallpaperPlanningSourceSchema.optional(),
  expansionSession: cropTestSelectionSchema.optional(),
  imageRoute: z.strictObject({ imageProvider: z.enum(['autoflow-codex', 'visual-curator-openai']), imageSourceId: z.string(), imageModel: z.string() }).optional(),
  source: z.discriminatedUnion('kind', [z.strictObject({ kind: z.literal('search'), runId: z.string().min(1) }), z.strictObject({ kind: z.literal('local'), files: z.array(localFile).min(1) }), z.strictObject({ kind: z.literal('gallery'), accountId: galleryAccountIdSchema, photos: z.array(galleryPhoto).min(1) }), z.strictObject({ kind: z.literal('server'), photos: z.array(z.strictObject({ id: z.string().min(1), title: z.string().max(512) })).min(1) })]),
})
/** Human-selected inputs, before original acquisition and pixel observations. */
export type DirectCropStart = z.infer<typeof directCropStartSchema>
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
export const directCropMetadataSchema = z.strictObject({ version: z.literal('direct-crop-v1'), name: z.string(), origin: z.enum(['local', 'gallery', 'server', 'search']), inputDigest: z.string() })
/** Actual crop batches reuse image-flow controls without presenting themselves as searches. */
export const directCropBatchSchema = searchBatchSchema.extend({ directCrop: z.literal(true), cropTest: z.literal(true).optional(), preparationPreview: z.literal(true).optional(), expansionTest: z.literal(true).optional(), previewQualityReview: z.literal(true).optional(), previewCompletion: z.literal(true).optional(), name: z.string(), origin: z.enum(['local', 'gallery', 'server', 'search']), removable: z.boolean() })
/** Authorized batch summary for the direct-crop page. */
export type DirectCropBatch = z.infer<typeof directCropBatchSchema>
export { directCropPolicySchema } from './direct-crop-policy.ts'
