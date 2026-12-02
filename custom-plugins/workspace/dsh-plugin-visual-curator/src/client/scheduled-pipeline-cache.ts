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

const configurationSchema = z.object({
  vision: z.object({ provider: z.string(), model: z.string() }),
  visionConfigured: z.boolean(),
  wallpaperImage: z.object({ imageProvider: z.string(), imageSourceId: z.string(), imageModel: z.string() }).optional(),
})

/** Choices and configuration required by the S/A pipeline form. */
export interface ScheduledPipelineBaseOptions {
  readonly options: z.infer<typeof scheduledPipelineOptionsSchema>
  readonly configuration: z.infer<typeof configurationSchema>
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

type LoadOptions<T> = (invoke: ClientTransport['invoke'], signal?: AbortSignal, opts?: { force?: boolean }) => Promise<T>

/** Each catalog retains its last successful read until the owning scope changes. */
export interface ScheduledPipelineOptionsCache {
  getBaseSnapshot(): ScheduledPipelineBaseOptions | null
  loadBase: LoadOptions<ScheduledPipelineBaseOptions>
  getImageOptionsSnapshot(): ImageOptions | null
  loadImageOptions: LoadOptions<ImageOptions>
  /** Mark both catalogs stale and keep their last successful values available while refreshing. */
  invalidate(): void
  /** Drop both catalogs and revoke outstanding reads belonging to the previous scope. */
  clear(): void
}

function waitForSubscriber<T>(work: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return work
  return new Promise((resolve, reject) => {
    const cancel = () => reject(signal.reason)
    signal.addEventListener('abort', cancel, { once: true })
    if (signal.aborted) cancel()
    void work.then(resolve, reject).finally(() => signal.removeEventListener('abort', cancel))
  })
}

function optionGroup<T>(now: () => number, read: (invoke: ClientTransport['invoke'], signal: AbortSignal) => Promise<T>) {
  let snapshot: T | null = null
  let freshUntil = 0
  let pending: Promise<T> | undefined
  let lifetime = new AbortController()

  const load: LoadOptions<T> = async (invoke, signal, opts) => {
    signal?.throwIfAborted()
    if (!pending) {
      if (snapshot !== null && !opts?.force && now() < freshUntil) return snapshot
      const { signal: owner } = lifetime
      freshUntil = 0
      pending = read(invoke, owner).then(value => {
        owner.throwIfAborted()
        snapshot = value
        freshUntil = now() + FRESH_TTL_MS
        return value
      }).finally(() => { if (!owner.aborted) pending = undefined })
    }
    return waitForSubscriber(pending, signal)
  }
  function invalidate() {
    lifetime.abort()
    lifetime = new AbortController()
    freshUntil = 0
    pending = undefined
  }
  return { getSnapshot: () => snapshot, load, invalidate, clear() { invalidate(); snapshot = null } }
}

/** @param now Clock for cache freshness. @returns Independent base and image catalog reads shared by the modal's consumers. */
export function createScheduledPipelineOptionsCache(now: () => number = Date.now): ScheduledPipelineOptionsCache {
  const base = optionGroup(now, async (invoke, signal) => {
    const [options, configuration] = await Promise.all([
      invoke('search-launch-options', { executionMode: 'agent-batch' }, signal),
      invoke('config-read', {}, signal),
    ])
    return { options: scheduledPipelineOptionsSchema.parse(options), configuration: configurationSchema.parse(configuration) }
  })
  const images = optionGroup(now, async (invoke, signal) => imageOptionsSchema.parse(await invoke('wallpaper-options', {}, signal)))
  return {
    getBaseSnapshot: base.getSnapshot, loadBase: base.load,
    getImageOptionsSnapshot: images.getSnapshot, loadImageOptions: images.load,
    invalidate() { base.invalidate(); images.invalidate() },
    clear() { base.clear(); images.clear() },
  }
}
