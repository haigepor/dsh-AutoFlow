/** Memory cache for S/A pipeline modal options (SWR) and localStorage persistence for the last saved config. */
import { z } from 'zod'
import { searchConversationModelSchema } from '../shared/search-launch.ts'
import { visionModelsSchema } from '../shared/vision-models.ts'
import { scheduledPipelineSchema, type ScheduledPipeline } from '../shared/scheduled-pipeline.ts'
import type { ClientTransport } from './store.ts'
import { imageOptionsSchema, type ImageOptions } from './image-sources.ts'

export const scheduledPipelineOptionsSchema = z.object({
  workspaces: z.array(z.object({ id: z.string(), title: z.string(), path: z.string() })),
  conversationModels: z.array(searchConversationModelSchema.extend({ label: z.string() })),
  defaultConversationModel: searchConversationModelSchema.optional(),
  visionModels: visionModelsSchema.shape.models,
  defaultTargetCount: z.number().int().positive(),
  maxTargetCount: z.number().int().positive(),
  agentBatchExecution: z.literal(true),
  previewSearch: z.literal(true),
})

export const scheduledPipelineConfigSnapshotSchema = z.object({
  configuration: z.object({
    vision: z.object({ provider: z.string(), model: z.string() }),
    visionConfigured: z.boolean(),
  }),
})

export interface ScheduledPipelineLoadedOptions {
  readonly options: z.infer<typeof scheduledPipelineOptionsSchema>
  readonly snapshot: z.infer<typeof scheduledPipelineConfigSnapshotSchema>
  readonly imageOptions: ImageOptions
  readonly loadedAt: number
}

const STORAGE_KEY = 'vc:scheduled-pipeline:last-config:v1'
const FRESH_TTL_MS = 15_000

export interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

function browserStorage(): StorageLike | undefined {
  try {
    return typeof window !== 'undefined' ? window.localStorage : undefined
  } catch (_error) {
    // Restricted browser contexts may forbid localStorage access.
    return undefined
  }
}

/** @param storage Optional storage adapter for tests. @returns Last saved valid S/A pipeline configuration, or null. */
export function readRememberedScheduledPipeline(storage: StorageLike | undefined = browserStorage()): ScheduledPipeline | null {
  if (!storage) return null
  try {
    const raw = storage.getItem(STORAGE_KEY)
    if (!raw) return null
    const parsed = scheduledPipelineSchema.safeParse(JSON.parse(raw))
    return parsed.success ? parsed.data : null
  } catch (_error) {
    // Ignore malformed or unreadable local preference entries.
    return null
  }
}

/** @param value Validated S/A pipeline configuration to remember for the next new task. @param storage Optional storage adapter. */
export function saveRememberedScheduledPipeline(value: ScheduledPipeline, storage: StorageLike | undefined = browserStorage()): void {
  if (!storage) return
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(scheduledPipelineSchema.parse(value)))
  } catch (_error) {
    // Persistence is best-effort; quota or privacy restrictions must not block saving the schedule.
  }
}

/** In-memory SWR cache for modal options so repeated opens render immediately without re-fetching on every open. */
export interface ScheduledPipelineOptionsCache {
  getSnapshot(): ScheduledPipelineLoadedOptions | null
  load(invoke: ClientTransport['invoke'], signal?: AbortSignal, opts?: { force?: boolean }): Promise<ScheduledPipelineLoadedOptions>
  invalidate(): void
}

/** @param now Clock injection for deterministic TTL tests. @returns Shared options cache for the S/A pipeline modal. */
export function createScheduledPipelineOptionsCache(now: () => number = () => Date.now()): ScheduledPipelineOptionsCache {
  let cached: ScheduledPipelineLoadedOptions | null = null
  let inflight: Promise<ScheduledPipelineLoadedOptions> | null = null
  let generation = 0

  return {
    getSnapshot: () => cached,
    async load(invoke, signal, opts) {
      const force = opts?.force === true
      if (cached && !force && now() - cached.loadedAt < FRESH_TTL_MS) return cached
      if (inflight && !force) return inflight
      const capturedGeneration = generation
      const fetchNow = (async () => {
        const [rawOptions, rawSnapshot, rawImages] = await Promise.all([
          invoke('search-launch-options', { executionMode: 'agent-batch' }, signal),
          invoke('snapshot', { includeStyleSamples: false }, signal),
          invoke('wallpaper-options', {}, signal),
        ])
        const next: ScheduledPipelineLoadedOptions = {
          options: scheduledPipelineOptionsSchema.parse(rawOptions),
          snapshot: scheduledPipelineConfigSnapshotSchema.parse(rawSnapshot),
          imageOptions: imageOptionsSchema.parse(rawImages),
          loadedAt: now(),
        }
        if (generation === capturedGeneration) cached = next
        return next
      })().finally(() => {
        if (inflight === fetchNow) inflight = null
      })
      inflight = fetchNow
      return fetchNow
    },
    invalidate() {
      generation += 1
      cached = null
      inflight = null
    },
  }
}
