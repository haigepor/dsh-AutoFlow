/** Read-only request receipts shown beside a wallpaper canvas. */
import * as z from 'zod'
import { jsonSchema } from './model.ts'

/** Request identity and actual response for the selected wallpaper image. */
export const wallpaperExecutionRecordSchema = z.strictObject({
  id: z.string(), imageVersionId: z.string(), createdAt: z.string(),
  stage: z.enum(['planning', 'rendering', 'reviewing']),
  state: z.enum(['reserved', 'committed', 'outcome-unknown']),
  model: z.string(), promptVersion: z.string(), requestId: z.string().optional(),
  reusedFromRunId: z.string().optional(),
  summary: z.string().optional(), output: jsonSchema.optional(),
  error: z.strictObject({ code: z.string(), safeMessage: z.string().optional() }).optional(),
  metadata: z.strictObject({ transport: z.string().optional(), childSessionId: z.string().optional(), parentSessionId: z.string().optional(), elapsedMs: z.number().finite().nonnegative().optional(), modelRequests: z.number().int().nonnegative().optional() }).optional(),
})
/** One saved model request; a committed response is evidence, not image approval. */
export type WallpaperExecutionRecord = z.infer<typeof wallpaperExecutionRecordSchema>
