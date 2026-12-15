/** Independent profile provider; all registrations and in-flight work leave with its Cordis fiber. */
import type { Context } from '@deepseek-ai/cordis'
import * as z from 'zod'
import { CuratorService } from './service.ts'
import { Config } from './config.ts'
import type { ClientActionInput } from '../client/contract.ts'
import { CuratorError } from '../shared/errors.ts'
import { configureSharpLimits } from '../media/sharp-limits.ts'
import { bindSessionCancellation } from './session-cancellation.ts'
import { CURATOR_ARTWORK_FILES, createCuratorArtwork } from './artwork.ts'
import BasicCompactionEngine from '@deepseek-ai/dsh-compaction-basic'
import type { BasicCompactionConfig } from '@deepseek-ai/dsh-compaction-basic'
import type {} from '@deepseek-ai/dsh-plugin-manager'
import type {} from '@deepseek-ai/dsh-client-connection'
import type {} from '@deepseek-ai/dsh-skill'
import type {} from '@deepseek-ai/dsh-subagent'
import type { JobOutcome } from '@deepseek-ai/dsh-jobs'

export { Config }
export const name = 'dsh-plugin-visual-curator'
export const inject = ['profileContext', 'storageDomain', 'credentials', 'jobs', 'pluginManager', 'configEditor', 'sessions', 'llm', 'attachments', 'tokenMeter']

declare module '@deepseek-ai/cordis' {
  interface Context { visualCurator: CuratorService }
}

/** Convert expected failures into safe fields without copying upstream messages.
 * @param error Operation rejection.
 * @returns JSON-safe failure fields for authenticated Client callers.
 */
export function safeFailure(error: unknown) {
  if (error instanceof Error && 'code' in error && typeof error.code === 'string' && 'stage' in error && typeof error.stage === 'string'
    && 'safeMessage' in error && typeof error.safeMessage === 'string' && 'suggestedAction' in error && typeof error.suggestedAction === 'string') {
    return { code: error.code, stage: error.stage, retryable: 'retryable' in error && error.retryable === true,
      safeMessage: error.safeMessage, suggestedAction: error.suggestedAction,
      ...('attemptId' in error && typeof error.attemptId === 'string' ? { attemptId: error.attemptId } : {}) }
  }
  return { code: 'operation-failed', stage: 'host', retryable: false, safeMessage: 'The operation could not be completed.', suggestedAction: 'Inspect saved state and retry with current records.' }
}

/** Activate the full CuratorService runtime, native sharp limits, jobs controller, wallpaper skill, and restore hooks.
 * @param ctx Profile-launched Cordis context.
 * @param readInput Live reader returning the current plugin configuration input.
 * @param options Controls whether recovery runs in the background and whether `visualCurator` is provided on `ctx`.
 * @returns The initialized service handle and its teardown callback.
 */
export async function activateCuratorRuntime(
  ctx: Context,
  readInput: () => unknown,
  options: { readonly background?: boolean; readonly provideService?: boolean; readonly registerRoutes?: boolean } = {},
): Promise<{ readonly service: CuratorService; readonly dispose: () => Promise<void> }> {
  configureSharpLimits()
  const raw = readInput()
  const { compaction } = z.object({ compaction: z.record(z.string(), z.unknown()).optional() }).parse(raw)
  const scope = await nativeContextScope(ctx, compaction)
  const read = () => {
    const { vision, compaction: _compaction, ...rest } = z.object({ vision: z.unknown().optional(), compaction: z.unknown().optional() }).passthrough().parse(readInput())
    return { ...rest, vision: vision && typeof vision === 'object' && 'get' in vision && typeof vision.get === 'function' ? vision.get() : vision }
  }
  const service = new CuratorService(scope, read())
  const stopVolatile = ctx.on('loader/volatile-update', () => service.updateConfiguration(read()))
  if (options.registerRoutes !== false) {
    await mountCurator(scope, service, options.background ?? true)
  } else {
    scope.effect(() => scope.jobs.attachController('visual-curator'), 'Visual Curator profile jobs')
    scope.effect(() => () => service.dispose(), 'Visual Curator task drain')
    try { await service.initialize() } catch (error) { stopVolatile(); await service.dispose(); throw error }
    if (options.provideService !== false) scope.provide('visualCurator', service)
    scope.inject(['skills'], owner => afterCuratorReady(owner, service, () => { owner.effect(() => {
      let current = service.wallpaperSkill(), dispose = owner.skills.register({ name: 'visual-wallpaper-composition', source: 'bundled', provider: 'dsh-plugin-visual-curator', description: 'Identify arbitrary visual subjects, plan lock-screen wallpaper layouts, preserve originals and inspect actual final pixels.', content: current.content })
      const stop = service.subscribeWallpaperSkill(() => {
        const next = service.wallpaperSkill()
        if (next.id === current.id) return
        dispose(); current = next
        dispose = owner.skills.register({ name: 'visual-wallpaper-composition', source: 'bundled', provider: 'dsh-plugin-visual-curator', description: 'Source-grounded wallpaper composition with profile-private evaluated case guidance.', content: current.content })
      })
      return () => { stop(); dispose() }
    }, 'Visual Curator profile wallpaper Skill') }))
    bindSessionCancellation(scope, service)
  }
  ctx.inject(['sessionController', 'sessionPersistence', 'workspaceRegistry', 'fileUploads', 'agents', 'agentPresets', 'sessionProjections', 'tools'], owner => afterCuratorReady(owner, service, signal => service.restoreCropTestSessions(scope, signal)))
  ctx.inject(['sessionController', 'sessionPersistence', 'sessionQuery', 'sessionTitle', 'workspaceRegistry', 'agents', 'agentPresets', 'sessionProjections', 'tools', 'subagents', 'skills'], owner => afterCuratorReady(owner, service, signal => service.restoreWallpaperPreparationSessions(scope, signal)))
  ctx.inject(['sessionController', 'sessionPersistence', 'workspaceRegistry', 'agents', 'agentPresets', 'sessions', 'llm', 'subagents', 'attachments'], owner => afterCuratorReady(owner, service, signal => service.restoreWallpaperInspectionSessions(scope, signal)))
  ctx.inject(['sessionController', 'sessionPersistence', 'sessionQuery', 'sessionTitle', 'workspaceRegistry', 'agents', 'agentPresets', 'sessionProjections', 'sessions', 'llm', 'subagents', 'attachments'], owner => afterCuratorReady(owner, service, signal => service.restoreWallpaperBatchAgents(scope, signal)))
  return {
    service,
    dispose: async () => {
      stopVolatile()
      await service.dispose()
    },
  }
}

/** Mount the provider and authenticated private resources; no built-in profile is changed.
 * @param ctx Profile-launched Cordis context.
 * @param input Deployment configuration, validated by the shared service.
 * @returns Settles after registrations; Curator operations wait for its owned recovery job.
 */
export async function apply(ctx: Context, input: unknown = {}): Promise<void> {
  await activateCuratorRuntime(ctx, () => input, { background: true, provideService: true, registerRoutes: true })
}

function afterCuratorReady(ctx: Context, service: CuratorService, mount: (signal: AbortSignal) => void | Promise<void>): void {
  ctx.effect(() => {
    const lifetime = new AbortController()
    const ready = service.whenInitialized(lifetime.signal).then(() => {
      if (!lifetime.signal.aborted) return mount(lifetime.signal)
    }, () => { /* The initialization job reports failures; disposal cancels only this registration. */ })
    const unregister = service.registerReadiness(ready)
    void ready.catch(error => { if (!lifetime.signal.aborted) ctx.logger.error('Visual Curator registration failed: %s', safeFailure(error).code) })
    return async () => { unregister(); lifetime.abort(); await Promise.allSettled([ready]) }
  }, 'Visual Curator ready registration')
}

/**
 * Reuse a profile backend or mount native input-only compaction in this plugin's private scope.
 * @param ctx Owner fiber with native LLM, token meter and Session storage.
 * @param config Optional native Basic policy; specifying it selects a private backend.
 * @returns Context whose compaction service is available until its owner fiber is disposed.
 */
export async function nativeContextScope(ctx: Context, config?: BasicCompactionConfig): Promise<Context> {
  if (config === undefined && ctx.get('compaction')) return ctx
  const scope = ctx.isolate('compaction')
  // 工作台没有 Agent turn；该实例仅供任务输入压缩，不能注册自动会话压缩监听。
  await scope.plugin(BasicCompactionEngine, { ...config, auto: false })
  if (!scope.get('compaction')) throw new CuratorError('capability-unavailable', 'context-compaction', 'The native input compaction backend did not load.')
  return scope
}

/** Mount an existing provider through the production registration path.
 * @param ctx Owner fiber for registrations and task drain.
 * @param service Uninitialized provider; test fixtures may inject its external HTTP adapters.
 * @param background Whether profile startup runs recovery as a controlled job; omission waits for recovery before returning.
 * @returns Settles after entry-point registration, and after recovery when background is false.
 */
export async function mountCurator(ctx: Context, service: CuratorService, background = false): Promise<void> {
  // 初始化可能立即恢复任务，必须先注册可控制这些任务的能力。
  ctx.effect(() => ctx.jobs.attachController('visual-curator'), 'Visual Curator profile jobs')
  ctx.effect(() => () => service.dispose(), 'Visual Curator task drain')
  if (background) {
    ctx.jobs.start({ kind: 'visual-curator', label: 'Visual curator: restore saved tasks', run: () => {
      let cancelled = false
      let stopping: Promise<void> | undefined
      const done = service.initialize().then<JobOutcome, JobOutcome>(
        async () => { if (stopping) await stopping; return { status: cancelled ? 'killed' : 'completed' } },
        async error => { await (stopping ?? service.dispose()); return { status: cancelled ? 'killed' : 'failed', detail: safeFailure(error).code } },
      )
      return { cancel: () => { cancelled = true; stopping = service.dispose() }, done }
    } })
  }
  if (!background) {
    try { await service.initialize() } catch (error) { await service.dispose(); throw error }
  }
  ctx.provide('visualCurator', service)
  ctx.inject(['skills'], owner => afterCuratorReady(owner, service, () => { owner.effect(() => {
    let current = service.wallpaperSkill(), dispose = owner.skills.register({ name: 'visual-wallpaper-composition', source: 'bundled', provider: 'dsh-plugin-visual-curator', description: 'Identify arbitrary visual subjects, plan lock-screen wallpaper layouts, preserve originals and inspect actual final pixels.', content: current.content })
    const stop = service.subscribeWallpaperSkill(() => {
      const next = service.wallpaperSkill()
      if (next.id === current.id) return
      dispose(); current = next
      dispose = owner.skills.register({ name: 'visual-wallpaper-composition', source: 'bundled', provider: 'dsh-plugin-visual-curator', description: 'Source-grounded wallpaper composition with profile-private evaluated case guidance.', content: current.content })
    })
    return () => { stop(); dispose() }
  }, 'Visual Curator profile wallpaper Skill') }))
  bindSessionCancellation(ctx, service)
  ctx.effect(() => ctx.pluginManager.registerAction(name, 'workbench', async (input, signal) => {
    try {
      if (Object.keys(input).some(key => key !== 'operation' && key !== 'args') || !input.operation || !input.args) {
        throw new CuratorError('invalid-input', 'action', 'The action envelope is incomplete.')
      }
      const args: ClientActionInput['args'] = JSON.parse(input.args)
      // Only the authenticated owner Remote reaches this registration; caller JSON cannot supply authorship.
      const result = await service.action({ operation: input.operation, args }, { kind: 'human', id: 'profile-owner', profileId: service.profileId }, signal)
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
    path: '/api/visual-curator/resource', methods: ['GET', 'HEAD'], requestBody: 'buffered', fetch: request => service.resource(request),
  }), 'Visual Curator private media'))
  ctx.inject(['connection'], route => route.effect(() => route.connection.fetch.register({
    path: '/api/visual-curator/data', methods: ['POST'], requestBody: 'buffered', fetch: request => service.data(request),
  }), 'Visual Curator paginated workspace data'))
  ctx.inject(['connection'], route => route.effect(() => route.connection.fetch.register({
    path: '/api/visual-curator/wallpaper-model-stream', methods: ['POST'], requestBody: 'buffered', fetch: request => service.followWallpaperModel(request),
  }), 'Visual Curator live wallpaper model output'))
  ctx.inject(['connection'], route => route.effect(() => route.connection.fetch.register({
    path: '/api/visual-curator/sourcing-execution-stream', methods: ['POST'], requestBody: 'buffered', fetch: request => service.followSourcingExecution(request),
  }), 'Visual Curator live sourcing execution output'))
  ctx.inject(['connection'], route => route.effect(() => route.connection.fetch.register({
    path: '/api/visual-curator/gallery', methods: ['POST'], requestBody: 'buffered', fetch: request => service.gallery(request),
  }), 'Visual Curator account galleries'))
  ctx.inject(['connection'], route => route.effect(() => route.connection.fetch.register({
    path: '/api/visual-curator/local-reference', methods: ['POST'], requestBody: 'buffered', fetch: request => service.localReferenceData(request),
  }), 'Visual Curator original-path references'))
}
