/** Admit only the saved configuration in a real native Schedule delivery. */
import { createHash } from 'node:crypto'
import { z } from 'zod'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-schedule'
import { ReasoningEffortId } from '@deepseek-ai/dsh-llm/brand'
import { isScheduledSearchPrompt, readScheduledSearch } from '../shared/scheduled-search.ts'
import { isScheduledPipelinePrompt, readScheduledPipeline, scheduledPipelineLaunchSchema, type ScheduledPipelineLaunch } from '../shared/scheduled-pipeline.ts'
import { searchLaunchInputSchema, type SearchLaunchInput } from '../shared/search-launch.ts'
import { toJson } from './runtime.ts'
import type {} from './plugin.ts'

const reminder = z.object({ schedule_id: z.string(), reminder_prompt: z.string() })
function reminderInputs(text: string) {
  const field = (name: string) => {
    const line = text.split('\n').find(line => line.startsWith(`${name}: `))
    if (!line) throw new Error(`Missing native Schedule field: ${name}`)
    const value: unknown = JSON.parse(line.slice(name.length + 2))
    return value
  }
  return text.startsWith('[SCHEDULE REMINDER BATCH]\n')
    ? z.array(reminder).parse(field('reminders_json'))
    : [reminder.parse({ schedule_id: field('schedule_id_json'), reminder_prompt: field('reminder_prompt_json') })]
}
function deterministicOperationId(seed: string): string {
  const digest = createHash('sha256').update(seed).digest('hex')
  return `${digest.slice(0, 8)}-${digest.slice(8, 12)}-8${digest.slice(13, 16)}-a${digest.slice(17, 20)}-${digest.slice(20, 32)}`
}
/** @param ctx Plugin scope. @returns Installs model routing and immediate S/A pipeline admission before a native automation wakes its Agent. */
export function mountScheduledSearch(ctx: Context): void {
  ctx.inject(['schedule', 'llm'], scope => scope.on('schedule/prepare-message', async (agent, message) => {
    const text = message.content.filter(part => part.type === 'text').map(part => part.text).join('\n')
    const items = reminderInputs(text)
    const routes = items.flatMap(item =>
      isScheduledSearchPrompt(item.reminder_prompt)
        ? [{ route: readScheduledSearch(item.reminder_prompt).search.conversationModel, isPipeline: false }]
        : isScheduledPipelinePrompt(item.reminder_prompt)
          ? [{ route: readScheduledPipeline(item.reminder_prompt).conversationModel, isPipeline: true }]
          : [],
    )
    const first = routes[0]
    if (!first) return
    if (routes.some(entry => JSON.stringify(entry.route) !== JSON.stringify(first.route))) throw new Error('Image automations sharing one delivery must select the same coordinator model. Choose a new Session for each delivery.')
    // S/A pipeline coordinator turns only dispatch one deterministic tool call; always prefer low effort so they never stall on multi-minute high reasoning (even for schedules saved with catalog-default high effort).
    const explicitEffort = first.route.reasoningEffort
    const preferredEffort = first.isPipeline ? 'low' : explicitEffort
    let selection = { provider: first.route.provider, model: first.route.model, ...(preferredEffort ? { reasoningEffort: ReasoningEffortId(preferredEffort) } : {}) }
    try {
      await scope.llm.resolveCallConfig(selection)
    } catch (error) {
      if (first.isPipeline) {
        selection = { provider: first.route.provider, model: first.route.model, ...(explicitEffort && explicitEffort !== 'low' ? { reasoningEffort: ReasoningEffortId(explicitEffort) } : {}) }
        try {
          await scope.llm.resolveCallConfig(selection)
        } catch {
          selection = { provider: first.route.provider, model: first.route.model }
          await scope.llm.resolveCallConfig(selection)
        }
      } else {
        throw error
      }
    }
    agent.model.select(selection)
    // Start S/A pipelines idempotently on the Host at delivery time so pulling/analysis begins immediately without blocking on Turn 1 LLM latency.
    const service = scope.get('visualCurator')
    if (service) {
      for (const item of items) {
        if (!isScheduledPipelinePrompt(item.reminder_prompt)) continue
        const request = scheduledPipelineRequest(item.schedule_id, { id: message.id, text }, agent.id)
        void service.action(
          { operation: 'scheduled-pipeline-start', args: { input: toJson(request) } },
          { kind: 'agent', id: agent.id, profileId: service.profileId, sessionId: agent.id },
          new AbortController().signal,
        ).catch(() => { /* The Agent tool call or recovery path surfaces admission failures visibly. */ })
      }
    }
  }))
}
/**
 * Resolve one task in a solo or batched Schedule message without accepting model-authored search inputs.
 * @param scheduleId Exact task selected from the native delivery framing.
 * @param message Durable scheduled message identity and original text.
 * @param sessionId Session that received the delivery.
 * @returns Idempotent native multi-agent launch input.
 */
export function scheduledSearchRequest(scheduleId: string, message: { id: string; text: string }, sessionId: string): SearchLaunchInput {
  const reminders = reminderInputs(message.text)
  const selected = reminders.find(item => item.schedule_id === scheduleId)
  if (!selected) throw new Error('This task was not included in the scheduled delivery.')
  const config = readScheduledSearch(selected.reminder_prompt)
  const operationId = deterministicOperationId(`${scheduleId}\0${message.id}`)
  return searchLaunchInputSchema.parse({ ...config.search, operationId, output: { kind: 'preview' }, executionMode: 'agent-batch', wallpaper: false,
    automation: { scheduleId, deliveryMessageId: message.id, coordinatorSessionId: sessionId } })
}

/**
 * Resolve one S/A server-reference pipeline task from a native Schedule delivery.
 * @param scheduleId Exact task selected from the native delivery framing.
 * @param message Durable scheduled message identity and original text.
 * @param sessionId Session that received the delivery.
 * @returns Idempotent S/A pipeline launch input.
 */
export function scheduledPipelineRequest(scheduleId: string, message: { id: string; text: string }, sessionId: string): ScheduledPipelineLaunch {
  const reminders = reminderInputs(message.text)
  const selected = reminders.find(item => item.schedule_id === scheduleId)
  if (!selected) throw new Error('This task was not included in the scheduled delivery.')
  const pipeline = readScheduledPipeline(selected.reminder_prompt)
  const operationId = deterministicOperationId(`pipeline\0${scheduleId}\0${message.id}`)
  return scheduledPipelineLaunchSchema.parse({
    operationId,
    pipeline,
    automation: { scheduleId, deliveryMessageId: message.id, coordinatorSessionId: sessionId },
  })
}
