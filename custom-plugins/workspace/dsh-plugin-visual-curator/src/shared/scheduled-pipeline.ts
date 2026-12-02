/** Saved S/A server-reference automation pipeline templates carried by native Schedule instructions. */
import { z } from 'zod'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { ScheduleId } from '@deepseek-ai/dsh-schedule/client'
import type { MessageId } from '@deepseek-ai/dsh-llm'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { directCropStartSchema } from './direct-crop.ts'
import { searchLaunchInputSchema } from './search-launch.ts'
import { jsonSchema } from './model.ts'

const marker = '[VISUAL_CURATOR_SCHEDULED_PIPELINE_V1]'

export const scheduledPipelineGradeSchema = z.enum(['S', 'A'])
export const scheduledPipelineDedupePolicySchema = z.enum(['skip-processed', 'allow-repeat'])

/** Immutable S/A server-reference automation choices stored in the Schedule prompt. */
export const scheduledPipelineSchema = z.strictObject({
  version: z.literal(1),
  grades: z.array(scheduledPipelineGradeSchema).min(1).max(2).refine(list => new Set(list).size === list.length, 'Grades must be unique.'),
  selectedImageKeys: z.array(z.string().regex(/^[a-f0-9]{64}$/)).min(1).max(50).refine(list => new Set(list).size === list.length, 'Selected image keys must be unique.').optional(),
  dedupePolicy: scheduledPipelineDedupePolicySchema.default('skip-processed'),
  maxImagesPerRun: z.number().int().min(1).max(50),
  targetCountPerImage: z.number().int().min(1).max(100),
  workspaceId: searchLaunchInputSchema.shape.workspaceId,
  taskBrief: searchLaunchInputSchema.shape.taskBrief,
  conversationModel: searchLaunchInputSchema.shape.conversationModel.unwrap(),
  visionModel: searchLaunchInputSchema.shape.visionModel.unwrap(),
  reasoningEffort: directCropStartSchema.shape.reasoningEffort,
  directCrop: z.boolean().default(true),
  imageRoute: directCropStartSchema.shape.imageRoute,
  allowPartialDirectCrop: z.boolean().default(true),
  uploadPolicy: z.enum(['disabled']).default('disabled'),
})
export type ScheduledPipeline = z.infer<typeof scheduledPipelineSchema>

/** Validated runtime launch envelope resolved strictly from a real Schedule delivery. */
export const scheduledPipelineLaunchSchema = z.strictObject({
  operationId: z.string().uuid(),
  pipeline: scheduledPipelineSchema,
  automation: z.strictObject({
    scheduleId: z.string().min(1).transform(value => brandString<ScheduleId>(value)),
    deliveryMessageId: z.string().uuid().transform(value => brandString<MessageId>(value)),
    coordinatorSessionId: z.string().min(1).transform(value => brandString<SessionId>(value)),
  }),
})
export type ScheduledPipelineLaunch = z.infer<typeof scheduledPipelineLaunchSchema>

export const scheduledPipelineItemStageSchema = z.enum([
  'queued', 'importing', 'analyzing', 'searching', 'cropping', 'paused', 'awaiting-upload', 'completed', 'failed', 'skipped',
])
export const scheduledPipelineUploadStatusSchema = z.enum(['not-configured', 'pending', 'uploaded', 'failed'])

export const scheduledPipelineDownloadProgressSchema = z.strictObject({
  phase: z.enum(['locating', 'downloading', 'saving', 'done']),
  receivedBytes: z.number().int().nonnegative(),
  totalBytes: z.number().int().positive().optional(),
})
export type ScheduledPipelineDownloadProgress = z.infer<typeof scheduledPipelineDownloadProgressSchema>

export const scheduledPipelineTokenUsageSchema = z.strictObject({
  inputTokens: z.number().int().nonnegative(),
  outputTokens: z.number().int().nonnegative(),
  cacheHitTokens: z.number().int().nonnegative().optional(),
  totalTokens: z.number().int().nonnegative().optional(),
  calls: z.number().int().nonnegative(),
})
export type ScheduledPipelineTokenUsage = z.infer<typeof scheduledPipelineTokenUsageSchema>

export const scheduledPipelineTimelineEntrySchema = z.strictObject({
  at: z.string(),
  stage: z.string(),
  action: z.string(),
  detail: z.string().optional(),
  tokenUsage: scheduledPipelineTokenUsageSchema.optional(),
})
export type ScheduledPipelineTimelineEntry = z.infer<typeof scheduledPipelineTimelineEntrySchema>

export const scheduledPipelineItemSchema = z.strictObject({
  key: z.string().min(1),
  itemId: z.string().min(1),
  name: z.string().min(1),
  grade: scheduledPipelineGradeSchema,
  score: z.number().nullable(),
  stage: scheduledPipelineItemStageSchema,
  pausedFromStage: z.enum(['queued', 'importing', 'analyzing', 'searching', 'cropping']).optional(),
  downloadProgress: scheduledPipelineDownloadProgressSchema.optional(),
  timeline: z.array(scheduledPipelineTimelineEntrySchema).max(60).optional(),
  tokenUsage: scheduledPipelineTokenUsageSchema.optional(),
  styleId: z.string().optional(),
  previewPath: z.string().optional(),
  analysisRunId: z.string().optional(),
  modelProfileId: z.string().optional(),
  datasetId: z.string().optional(),
  searchLaunchId: z.string().optional(),
  searchSessionId: z.string().optional(),
  searchRunId: z.string().optional(),
  qualifiedCount: z.number().int().nonnegative().default(0),
  cropRunId: z.string().optional(),
  cropSessionId: z.string().optional(),
  cropPassedCount: z.number().int().nonnegative().default(0),
  cropTotalCount: z.number().int().nonnegative().default(0),
  uploadStatus: scheduledPipelineUploadStatusSchema.default('not-configured'),
  partialSummary: z.strictObject({
    qualifiedCount: z.number().int().nonnegative(),
    targetCount: z.number().int().positive(),
    cropPassedCount: z.number().int().nonnegative(),
    cropTotalCount: z.number().int().nonnegative(),
  }).optional(),
  error: jsonSchema.optional(),
})
export type ScheduledPipelineItem = z.infer<typeof scheduledPipelineItemSchema>

export const scheduledPipelineViewSchema = z.strictObject({
  version: z.literal(1),
  id: z.string().uuid(),
  scheduleId: z.string().min(1),
  coordinatorSessionId: z.string().min(1),
  config: scheduledPipelineSchema,
  status: z.enum(['running', 'paused', 'awaiting-upload', 'completed', 'failed', 'stopped']),
  stage: z.enum(['pulling', 'processing', 'paused', 'awaiting-upload', 'completed', 'failed', 'stopped']),
  catalogWindow: z.strictObject({ startDate: z.string(), endDate: z.string() }).optional(),
  totalMatched: z.number().int().nonnegative().default(0),
  skippedExisting: z.number().int().nonnegative().default(0),
  items: z.array(scheduledPipelineItemSchema),
  tokenUsage: scheduledPipelineTokenUsageSchema.optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
  error: jsonSchema.optional(),
})
export type ScheduledPipelineView = z.infer<typeof scheduledPipelineViewSchema>

export const scheduledPipelineProgressSchema = z.object({
  pollIntervalMs: z.number().int().positive(),
  idlePollIntervalMs: z.number().int().positive().optional(),
  entries: z.array(scheduledPipelineViewSchema),
})

/** @param prompt Native Schedule instruction. @returns Whether this plugin owns the S/A pipeline template. */
export function isScheduledPipelinePrompt(prompt: string): boolean {
  return prompt.startsWith(`${marker}\n`)
}

/** @param value Validated S/A pipeline template. @returns Native Schedule instruction invoking the bounded dispatcher tool once without busy-wait polling. */
export function scheduledPipelinePrompt(value: ScheduledPipeline): string {
  return `${marker}\n${JSON.stringify(value)}\nExecute this saved S/A server-reference automation pipeline by calling visual_scheduled_pipeline_run once with the exact schedule_id supplied by this reminder. The tool starts or reuses an asynchronous Host background pipeline (pulling S/A server images, creating one dataset per image, analyzing, searching, and handing matched images to direct cropping automatically; server upload is disabled). As soon as visual_scheduled_pipeline_run returns, briefly report the accepted pipeline status/items to the user and end your turn immediately. Do NOT call wait_agent, do NOT poll visual_scheduled_pipeline_run repeatedly, do NOT call visual_run_get on profile-owned child runs, and do NOT create another schedule or manually start searches or crops.`
}

/** @param prompt Stored Schedule instruction. @returns Validated S/A pipeline configuration. */
export function readScheduledPipeline(prompt: string): ScheduledPipeline {
  if (!isScheduledPipelinePrompt(prompt)) throw new Error('This task does not contain a saved S/A image pipeline configuration.')
  const payload = prompt.slice(marker.length + 1)
  return scheduledPipelineSchema.parse(JSON.parse(payload.slice(0, payload.indexOf('\n'))))
}
