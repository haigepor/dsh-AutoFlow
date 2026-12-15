/** Lightweight lazy Host entrypoint for Visual Curator: defers sharp & CuratorService until first real use. */
import { createHash } from 'node:crypto'
import { resolve } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-plugin-manager'
import type {} from '@deepseek-ai/dsh-client-connection'
import { Config, resolveConfig, type CuratorConfig } from './config.ts'
import type { ClientActionInput } from '../client/contract.ts'
import { CuratorError } from '../shared/errors.ts'
import { CURATOR_ARTWORK_FILES, createCuratorArtwork } from './artwork.ts'
import type { CuratorService } from './service.ts'

export { Config }
export const name = 'dsh-plugin-visual-curator'
export const inject = ['profileContext', 'storageDomain', 'credentials', 'jobs', 'pluginManager', 'configEditor', 'sessions', 'llm', 'attachments', 'tokenMeter']

declare module '@deepseek-ai/cordis' {
  interface Context { visualCurator: CuratorService }
}

/** Convert expected failures into safe fields without copying upstream messages. */
export function safeFailure(error: unknown) {
  if (error instanceof Error && 'code' in error && typeof error.code === 'string' && 'stage' in error && typeof error.stage === 'string'
    && 'safeMessage' in error && typeof error.safeMessage === 'string' && 'suggestedAction' in error && typeof error.suggestedAction === 'string') {
    return {
      code: error.code, stage: error.stage, retryable: 'retryable' in error && error.retryable === true,
      safeMessage: error.safeMessage, suggestedAction: error.suggestedAction,
      ...('attemptId' in error && typeof error.attemptId === 'string' ? { attemptId: error.attemptId } : {}),
    }
  }
  return {
    code: 'operation-failed', stage: 'host', retryable: false,
    safeMessage: 'The operation could not be completed.',
    suggestedAction: 'Inspect saved state and retry with current records.',
  }
}

interface RuntimeHandle {
  readonly service: CuratorService
  readonly dispose: () => Promise<void>
}

interface RuntimeModule {
  activateCuratorRuntime(
    ctx: Context,
    readInput: () => unknown,
    options?: { readonly background?: boolean; readonly provideService?: boolean; readonly registerRoutes?: boolean },
  ): Promise<RuntimeHandle>
}

function unwrapCuratorInput(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object') return raw
  const { vision, compaction: _compaction, ...rest } = raw as Record<string, unknown>
  return {
    ...rest,
    vision: vision && typeof vision === 'object' && 'get' in vision && typeof (vision as { get?: unknown }).get === 'function'
      ? (vision as { get: () => unknown }).get()
      : vision,
  }
}

/** Mount lightweight Visual Curator routes & lazy service proxy; heavy sharp/service runtime loads on first use. */
export function apply(ctx: Context, input: unknown = {}): void {
  const profileId = createHash('sha256').update(resolve(ctx.profileContext.dir)).digest('hex')
  let fallbackConfig: CuratorConfig = resolveConfig(unwrapCuratorInput(input))
  let disposed = false
  let loaded: RuntimeHandle | undefined
  let loading: Promise<CuratorService> | undefined

  const ensureRuntime = (): Promise<CuratorService> => {
    if (disposed) return Promise.reject(new CuratorError('cancelled', 'host', 'Visual Curator has been disposed.'))
    if (loaded !== undefined) return Promise.resolve(loaded.service)
    if (loading !== undefined) return loading
    const runtimeUrl = new URL('./curator-runtime.js', import.meta.url).href
    loading = (import(/* @vite-ignore */ runtimeUrl) as Promise<RuntimeModule>)
      .then(mod => mod.activateCuratorRuntime(ctx, () => input, {
        background: false,
        provideService: false,
        registerRoutes: false,
      }))
      .then(async (handle) => {
        if (disposed) {
          await handle.dispose()
          throw new CuratorError('cancelled', 'host', 'Visual Curator has been disposed.')
        }
        loaded = handle
        return handle.service
      })
      .finally(() => { loading = undefined })
    return loading
  }

  ctx.effect(() => () => {
    disposed = true
    const active = loaded
    loaded = undefined
    if (active !== undefined) return active.dispose()
    const inflight = loading
    if (inflight !== undefined) return inflight.then(s => s.dispose(), () => undefined)
    return undefined
  }, 'Visual Curator lazy runtime teardown')

  ctx.on('loader/volatile-update', () => {
    try { fallbackConfig = resolveConfig(unwrapCuratorInput(input)) } catch { /* validated on next runtime activation */ }
  })

  const lazyService = new Proxy({} as CuratorService, {
    get(_target, prop) {
      if (prop === 'profileId') return profileId
      if (prop === 'config') return loaded !== undefined ? loaded.service.config : fallbackConfig
      if (prop === 'dispose') {
        return async () => {
          disposed = true
          if (loaded !== undefined) {
            const current = loaded
            loaded = undefined
            await current.dispose()
          }
        }
      }
      if (prop === 'then') return undefined
      return async (...args: unknown[]) => {
        const service = await ensureRuntime()
        const member = Reflect.get(service as object, prop)
        if (typeof member === 'function') return Reflect.apply(member, service, args)
        return member
      }
    },
  })

  ctx.provide('visualCurator', lazyService)

  ctx.effect(() => ctx.pluginManager.registerAction(name, 'workbench', async (actionInput, signal) => {
    try {
      if (Object.keys(actionInput).some(key => key !== 'operation' && key !== 'args') || !actionInput.operation || !actionInput.args) {
        throw new CuratorError('invalid-input', 'action', 'The action envelope is incomplete.')
      }
      const args: ClientActionInput['args'] = JSON.parse(actionInput.args)
      const service = await ensureRuntime()
      const result = await service.action({ operation: actionInput.operation, args }, { kind: 'human', id: 'profile-owner', profileId: service.profileId }, signal)
      return JSON.stringify({ ok: true, value: result })
    } catch (error) {
      signal.throwIfAborted()
      return JSON.stringify({ ok: false, error: safeFailure(error) })
    }
  }), 'Visual Curator workbench actions')

  ctx.inject(['connection'], route => route.effect(() => {
    const disposers: (() => void)[] = []
    try {
      for (const file of CURATOR_ARTWORK_FILES) disposers.push(route.connection.fetch.register({
        path: `/api/visual-curator/artwork/${file}`, methods: ['GET', 'HEAD'], requestBody: 'buffered', fetch: createCuratorArtwork(file),
      }))
    } catch (error) {
      for (const dispose of disposers.reverse()) dispose()
      throw error
    }
    return () => { for (const dispose of disposers.reverse()) dispose() }
  }, 'Visual Curator artwork'))

  ctx.inject(['connection'], route => route.effect(() => route.connection.fetch.register({
    path: '/api/visual-curator/resource', methods: ['GET', 'HEAD'], requestBody: 'buffered',
    fetch: async request => (await ensureRuntime()).resource(request),
  }), 'Visual Curator private media'))

  ctx.inject(['connection'], route => route.effect(() => route.connection.fetch.register({
    path: '/api/visual-curator/data', methods: ['POST'], requestBody: 'buffered',
    fetch: async request => (await ensureRuntime()).data(request),
  }), 'Visual Curator paginated workspace data'))

  ctx.inject(['connection'], route => route.effect(() => route.connection.fetch.register({
    path: '/api/visual-curator/wallpaper-model-stream', methods: ['POST'], requestBody: 'buffered',
    fetch: async request => (await ensureRuntime()).followWallpaperModel(request),
  }), 'Visual Curator live wallpaper model output'))

  ctx.inject(['connection'], route => route.effect(() => route.connection.fetch.register({
    path: '/api/visual-curator/sourcing-execution-stream', methods: ['POST'], requestBody: 'buffered',
    fetch: async request => (await ensureRuntime()).followSourcingExecution(request),
  }), 'Visual Curator live sourcing execution output'))

  ctx.inject(['connection'], route => route.effect(() => route.connection.fetch.register({
    path: '/api/visual-curator/gallery', methods: ['POST'], requestBody: 'buffered',
    fetch: async request => (await ensureRuntime()).gallery(request),
  }), 'Visual Curator account galleries'))

  ctx.inject(['connection'], route => route.effect(() => route.connection.fetch.register({
    path: '/api/visual-curator/local-reference', methods: ['POST'], requestBody: 'buffered',
    fetch: async request => (await ensureRuntime()).localReferenceData(request),
  }), 'Visual Curator original-path references'))
}
