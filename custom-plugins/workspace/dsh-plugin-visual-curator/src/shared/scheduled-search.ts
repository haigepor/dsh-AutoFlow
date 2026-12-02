/** Saved image-search templates carried by the native Schedule instruction. */
import { z } from 'zod'
import { searchLaunchInputSchema, searchLaunchViewSchema } from './search-launch.ts'
import { runSchema } from './model.ts'

const marker = '[VISUAL_CURATOR_SCHEDULED_SEARCH_V1]'
/** Scheduling owns timing; this payload owns the immutable search choices. */
export const scheduledSearchSchema = z.strictObject({
  version: z.literal(1), styleId: z.string().min(1), datasetName: z.string().min(1),
  search: z.strictObject({
    workspaceId: searchLaunchInputSchema.shape.workspaceId, modelProfileId: searchLaunchInputSchema.shape.modelProfileId,
    taskBrief: searchLaunchInputSchema.shape.taskBrief, targetCount: searchLaunchInputSchema.shape.targetCount,
    includeNegativeDatasets: searchLaunchInputSchema.shape.includeNegativeDatasets,
    directCrop: searchLaunchInputSchema.shape.directCrop,
    datasetId: z.string().min(1), conversationModel: searchLaunchInputSchema.shape.conversationModel.unwrap(), visionModel: searchLaunchInputSchema.shape.visionModel.unwrap(),
  }),
})
/** Validated saved template, independent of any delivery or search Run. */
export type ScheduledSearch = z.infer<typeof scheduledSearchSchema>
/** @param prompt Native task instruction. @returns Whether this plugin owns its editor. */
export function isScheduledSearchPrompt(prompt: string): boolean { return prompt.startsWith(`${marker}\n`) }
/** @param value Saved search choices. @returns A native Schedule instruction that invokes the restricted dispatcher. */
export function scheduledSearchPrompt(value: ScheduledSearch): string {
  return `${marker}\n${JSON.stringify(value)}\nExecute this saved image-search configuration by calling visual_scheduled_search_run with the exact schedule_id supplied by this reminder. The tool reads the saved configuration itself. Report the returned native search task and do not create another schedule, change the dataset, or manually start cropping. The Host starts the existing direct-crop workflow only when directCrop is enabled in the saved configuration and the requested search count is complete. Acceptance is not search completion; the image workbench tracks the real Run.`
}
/** @param prompt Stored task instruction. @returns The validated saved configuration; malformed templates fail visibly. */
export function readScheduledSearch(prompt: string): ScheduledSearch {
  if (!isScheduledSearchPrompt(prompt)) throw new Error('This task does not contain a saved image-search configuration.')
  const payload = prompt.slice(marker.length + 1)
  return scheduledSearchSchema.parse(JSON.parse(payload.slice(0, payload.indexOf('\n'))))
}
/** Safe progress for the automation page; no internal execution specification is exposed. */
export const scheduledSearchProgressSchema = z.object({ pollIntervalMs: z.number().int().positive(), idlePollIntervalMs: z.number().int().positive().optional(), entries: z.array(z.object({ launch: searchLaunchViewSchema, run: z.object({ id: z.string(), status: runSchema.shape.status, outcome: runSchema.shape.outcome }).optional() })) })
