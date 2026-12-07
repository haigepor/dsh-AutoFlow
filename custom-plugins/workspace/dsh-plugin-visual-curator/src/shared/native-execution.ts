/** Navigation facts for reading existing native worker transcripts. */
import * as z from 'zod'
import type { SessionProjectionSummaryExcluded } from '@deepseek-ai/dsh-session-projection/types'

/** Existing task identity, source image, phase and native history location; no model payload. */
export const nativeExecutionTaskSchema = z.strictObject({
  taskId: z.string(), label: z.string(), stage: z.string(),
  status: z.enum(['ready', 'dispatched', 'claimed', 'completed', 'failed', 'cancelled']),
  imageVersionId: z.string().optional(), imageIndex: z.number().int().positive().optional(),
  childSessionId: z.string().optional(), turn: z.number().int().optional(),
})

/** Read-only task navigation for one Host-dispatched batch. */
export type NativeExecutionTask = z.infer<typeof nativeExecutionTaskSchema>

declare module '@deepseek-ai/dsh-session-projection/types' {
  interface SessionProjectionMap {
    /** Full-session navigation only; excluded from workspace list summaries. */
    visualCuratorBatchAgent: SessionProjectionSummaryExcluded<NativeExecutionTask[]> | null
  }
}
