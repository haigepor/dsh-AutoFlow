/** The mounted client reads and updates configuration without depending on batch history. */
import * as z from 'zod'
import { configurationViewSchema, type ActionArgs, type ConfigurationView, type SafeFailure } from './contract.ts'
import type { ClientTransport } from './transport.ts'

/** Configuration reading and saving have independent visible failure states. */
export interface ConfigurationState {
  configuration?: ConfigurationView
  loading: boolean
  readError: boolean
  saving: boolean
  saveError: SafeFailure | null
}

const initial: ConfigurationState = { loading: true, readError: false, saving: false, saveError: null }
const saveReceipt = z.object({ configuration: configurationViewSchema })
const failureSchema = z.object({ code: z.string(), stage: z.string(), retryable: z.boolean(), safeMessage: z.string(), suggestedAction: z.string() })

/** @param transport Authenticated configuration operations. @returns The observable source and update commands. */
export function createConfigurationStore(transport: ClientTransport) {
  let state = initial
  let generation = 0
  let reading: AbortController | undefined
  let saving: AbortController | undefined
  let reloadAfterSave = false
  let disposed = false
  let observers = 0
  const listeners = new Set<() => void>()

  function publish(next: ConfigurationState) {
    state = next
    for (const listener of listeners) listener()
  }

  async function reload(): Promise<void> {
    if (disposed) return
    if (saving) { reloadAfterSave = true; return }
    reading?.abort()
    const request = new AbortController()
    reading = request
    publish({ ...state, loading: true, readError: false })
    try {
      const configuration = configurationViewSchema.parse(await transport.invoke('config-read', {}, request.signal))
      if (!request.signal.aborted) publish({ ...state, configuration, loading: false })
    } catch (error) {
      if (!request.signal.aborted) publish({ ...state, loading: false, readError: true })
    } finally { if (reading === request) reading = undefined }
  }

  async function save(args: ActionArgs, beforeSave?: () => Promise<void>): Promise<void> {
    if (disposed || saving) throw new Error('configuration-save-unavailable')
    reading?.abort()
    const request = new AbortController(), current = generation
    saving = request
    publish({ ...state, loading: false, saving: true, saveError: null })
    try {
      await beforeSave?.()
      request.signal.throwIfAborted()
      const { configuration } = saveReceipt.parse(await transport.invoke('config-save', args, request.signal))
      if (!request.signal.aborted) publish({ ...state, configuration })
    } catch (error) {
      if (!request.signal.aborted) {
        const failure = failureSchema.safeParse(error)
        publish({ ...state, saveError: failure.success ? failure.data : { code: 'operation-failed', stage: 'client', retryable: false, safeMessage: '', suggestedAction: '' } })
      }
      throw error
    } finally {
      if (current === generation) {
        saving = undefined
        publish({ ...state, saving: false })
        if (reloadAfterSave) { reloadAfterSave = false; await reload() }
      }
    }
  }

  function reset() {
    ++generation
    reading?.abort(); reading = undefined
    saving?.abort(); saving = undefined
    reloadAfterSave = false
    publish(initial)
  }

  function subscribe(listener: () => void) {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  }

  return {
    getSnapshot: () => state, subscribe, reload, save, reset,
    async refreshIfObserved() { if (observers > 0) await reload() },
    observe(listener: () => void) {
      const unsubscribe = subscribe(listener)
      if (++observers === 1) void reload()
      let active = true
      return () => {
        if (!active) return
        active = false
        --observers
        unsubscribe()
      }
    },
    dispose() { disposed = true; reset(); listeners.clear() },
  }
}

/** @param path Host-projected preview or export path. @returns A same-origin Visual Curator resource path, or an empty string. */
export function safeResourcePath(path: string): string {
  if (!/^\/?api\/visual-curator\/resource\?/.test(path) || /[\\\u0000-\u001f]/.test(path)) return ''
  return path.startsWith('/') ? path : `/${path}`
}
