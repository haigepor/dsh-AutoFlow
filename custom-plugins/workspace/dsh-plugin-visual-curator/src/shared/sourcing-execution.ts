/** Owner-visible native model requests belonging to one sourcing task. */
import * as z from 'zod'
import { jsonSchema } from './model.ts'
import { sourcingCandidateSchema, sourcingRunSchema, sourcingStageSchema, sourcingExecutionOperationSchema } from './sourcing.ts'

/** Unique model request identifier retained across task detail reads. */
export const sourcingExecutionRequestIdSchema = z.string().min(1).brand<'SourcingExecutionRequestId'>()
/** Request settlement, including interrupted work recovered after restart. */
export const sourcingExecutionStatusSchema = z.enum(['running', 'complete', 'error', 'cancelled', 'interrupted'])
/** Small request entries returned independently from model input and output text. */
export const sourcingExecutionSummarySchema = z.strictObject({
  requestId: sourcingExecutionRequestIdSchema,
  runId: sourcingRunSchema.shape.id,
  candidateId: sourcingCandidateSchema.shape.id.optional(),
  imageVersionId: z.string().min(1).optional(),
  label: z.string(),
  kind: z.enum(['model', 'operation']).default('model'),
  operation: sourcingExecutionOperationSchema.optional(),
  stage: z.enum([...sourcingStageSchema.options, 'retrieval', 'download', 'references']),
  status: sourcingExecutionStatusSchema,
  attempt: z.number().int().nonnegative(),
  createdAt: z.iso.datetime(),
  completedAt: z.iso.datetime().optional(),
  elapsedMs: z.number().nonnegative().optional(),
  hasReasoning: z.boolean(),
  hasResponse: z.boolean(),
  historical: z.boolean(),
  issue: z.string().optional(),
})
/** One request's actual available native inputs, provider output and parsed result. */
export const sourcingExecutionDetailSchema = sourcingExecutionSummarySchema.extend({
  descriptor: jsonSchema,
  request: jsonSchema.optional(),
  metadata: jsonSchema.optional(),
  reasoning: z.string(),
  response: z.string(),
  result: jsonSchema.optional(),
  outputRecorded: z.boolean(),
  truncated: z.boolean(),
})
/** Paged request summaries; only an open details window follows active entries. */
export const sourcingExecutionListSchema = z.strictObject({
  requests: z.array(sourcingExecutionSummarySchema),
  nextCursor: z.string().nullable(),
  pollIntervalMs: z.number().int().positive(),
})
/** Read response for a request whose ownership matches the supplied task. */
export const sourcingExecutionReadSchema = z.strictObject({ detail: sourcingExecutionDetailSchema })
/** Exact task and request to follow; another task's request is unavailable. */
export const sourcingExecutionStreamInputSchema = z.strictObject({ id: sourcingRunSchema.shape.id, requestId: sourcingExecutionRequestIdSchema })
/** SSE snapshots coalesce live deltas and end after the terminal detail; output is bounded by capture limits. */
export const sourcingExecutionStreamFrameSchema = z.strictObject({ detail: sourcingExecutionDetailSchema })
/** Live request snapshot delivered over the authenticated sourcing stream. */
export type SourcingExecutionStreamFrame = z.infer<typeof sourcingExecutionStreamFrameSchema>

/** Task-owned model request summary. */
export type SourcingExecutionSummary = z.infer<typeof sourcingExecutionSummarySchema>
/** Task-owned actual request and captured provider output. */
export type SourcingExecutionDetail = z.infer<typeof sourcingExecutionDetailSchema>
