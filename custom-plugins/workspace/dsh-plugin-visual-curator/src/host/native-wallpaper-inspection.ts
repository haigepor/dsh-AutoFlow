/** Isolated native subagents with ordinary tool-error recovery for wallpaper inspections. */
import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { access, realpath } from 'node:fs/promises'
import { basename, resolve } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { installModelSelection, type Agent, type AgentHandle } from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-agent-preset-registry'
import type {} from '@deepseek-ai/dsh-api-session-controller'
import { brandString } from '@deepseek-ai/dsh-brand'
import { type ReasoningEffortId, type ContentBlock } from '@deepseek-ai/dsh-llm'
import type { SessionId } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-session-persistence'
import type {} from '@deepseek-ai/dsh-session-title'
import type { SubagentActivation, SubagentResult } from '@deepseek-ai/dsh-subagent'
import { ToolArgsError, validateJsonSchemaValue, type ObjectJsonSchema, type ToolExecution } from '@deepseek-ai/dsh-tools'
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace/types'
import * as z from 'zod'
import type { VisionImage, VisionRequestDescriptor } from '../media/vision.ts'
import type { VisionDelta } from '../media/vision-stream.ts'
import { MediaError } from '../media/errors.ts'
import { CuratorError } from '../shared/errors.ts'
import type { Json } from '../shared/model.ts'
import type { CuratorConfig } from './config.ts'
import { toJson } from './runtime.ts'
import { requireVisionModel } from './vision-models.ts'

/** Native composition shared by the model-free coordinator and its restricted children. */
export const WALLPAPER_INSPECTION_PRESET = 'visual-curator-source-inspection-v1'

/** Persisted route and coordinator identity, reserved before any child can run. */
export const wallpaperInspectionBindingSchema = z.strictObject({
  version: z.literal('native-inspection-v1'),
  parentSessionId: z.string().uuid(),
  workspaceId: z.string().min(1),
  workspacePath: z.string().min(1),
  provider: z.string().min(1),
  model: z.string().min(1),
  reasoningEffort: z.string().min(1).optional(),
})

/** Frozen inspection coordinator, independent from ordinary crop and expansion conversations. */
export type WallpaperInspectionBinding = z.infer<typeof wallpaperInspectionBindingSchema>

/** One already-admitted inspection; image labels and coordinates live in the frozen descriptor. */
export interface WallpaperInspectionRequest {
  descriptor: VisionRequestDescriptor
  images: readonly VisionImage[]
  outputSchema: ObjectJsonSchema
  label: string
}

/** Host dispatch into real native child Sessions without a model-driven coordinator. */
export interface WallpaperInspectionSessions {
  /** @param vision Selected native route. @param signal Admission lifetime. @returns Reserved coordinator and validated vision route; no model request is sent. */
  preflight(vision: Pick<CuratorConfig['vision'], 'backend' | 'provider' | 'model' | 'reasoningEffort'>, signal: AbortSignal): Promise<WallpaperInspectionBinding>
  /** @param binding Persisted coordinator. @param title Batch title. @param signal Creation lifetime. @returns After creating or validating the model-free parent. */
  ensure(binding: WallpaperInspectionBinding, title: string, signal: AbortSignal): Promise<void>
  /** @param binding Coordinator to unload after its last inspection. @returns After releasing this factory's parent Agent; persisted Sessions remain available to ensure. */
  release(binding: WallpaperInspectionBinding): Promise<void>
  /** @param binding Coordinator identity. @param request Frozen task and prepared pixels. @param signal Task cancellation. @param onMetadata Optional awaited durable receipt sink; omitted leaves native Session logging. @param onDelta Optional actual provider deltas; omitted disables live forwarding. @returns The schema-validated inspection result after native recovery and settlement. */
  ask(binding: WallpaperInspectionBinding, request: WallpaperInspectionRequest, signal: AbortSignal, onMetadata?: (metadata: Json) => Promise<void>, onDelta?: (delta: VisionDelta) => void): Promise<unknown>
}

type Inspection = {
  schema: ObjectJsonSchema
  evidence?: { value: unknown }
  parentSessionId: string; modelRequests: number; responseStarted: boolean; callConfig?: Json; usage?: Json; failure?: { code: string; status?: number }; onDelta?: (delta: VisionDelta) => void }
const imageMediaType = z.enum(['image/png', 'image/jpeg', 'image/webp', 'image/gif'])

/** @param ctx Host lifecycle owning the preset and child restrictions. @returns Native operations when the required Session services are mounted. */
export async function createWallpaperInspectionSessions(ctx: Context): Promise<WallpaperInspectionSessions | undefined> {
  const controller = ctx.get('sessionController'), workspaces = ctx.get('workspaceRegistry'), agents = ctx.get('agents')
  const presets = ctx.get('agentPresets'), persistence = ctx.get('sessionPersistence'), sessions = ctx.get('sessions')
  const llm = ctx.get('llm'), subagents = ctx.get('subagents'), attachments = ctx.get('attachments'), titles = ctx.get('sessionTitle')
  if (!controller || !workspaces || !agents || !presets || !persistence || !sessions || !llm || !subagents || !attachments || !titles) return undefined
  const native = { controller, workspaces, agents, presets, persistence, sessions, llm, subagents, attachments }
  const inspections = new Map<SessionId, Inspection>()
  const parents = new Map<SessionId, AgentHandle>()
  const activations = new Map<SessionId, SubagentActivation>()
  const lifetime = new AbortController()

  await ctx.effect(async () => native.presets.register({
    id: WALLPAPER_INSPECTION_PRESET, name: 'Visual Curator source inspection', inCatalog: false,
    plugins: [{ name: '@deepseek-ai/dsh-tool-registry-native' }],
  }), 'Wallpaper source inspection preset')

  ctx.on('agent/created', ({ agent }) => {
    if (native.presets.presetForSession(agent.session) !== WALLPAPER_INSPECTION_PRESET) return
    agent.ctx.effect(() => agent.ctx.tools.restrict({ allow: [] }), 'Wallpaper inspection tool isolation')
    const task = inspections.get(agent.id)
    if (task) {
      const staged = new Map<ToolExecution, { value: unknown }>()
      agent.ctx.effect(() => agent.ctx.tools.register({
        name: 'structured_output',
        description: 'Submit final inspection evidence matching the required fields.',
        parameters: { ...task.schema },
        host: 'independent',
        output: {
          schema: {
            type: 'object',
            properties: { recorded: { type: 'boolean', const: true } },
            required: ['recorded'],
            additionalProperties: false,
          },
          render: () => [{ type: 'text', text: 'Inspection evidence recorded.' }],
        },
        async execute(args, execution) {
          const violations = validateJsonSchemaValue(task.schema, args)
          if (violations.length) throw new ToolArgsError(violations)
          staged.set(execution, { value: args })
          execution.concludeTurn()
          return { recorded: true }
        },
      }), 'Wallpaper inspection evidence')
      agent.ctx.effect(() => agent.ctx.tools.guard(() => task.evidence === undefined ? undefined : 'Inspection evidence already submitted.'),
        'Close completed wallpaper inspections')
      // Only the final tool result can commit evidence, after output processing and cancellation.
      agent.ctx.on('tools/result', (execution, result) => {
        const entry = staged.get(execution)
        if (!entry) return
        staged.delete(execution)
        if (!result.isError) task.evidence = entry
      })
    }
    agent.ctx.on('agent/pre-step', async (_payload, next) => inspections.has(agent.id) ? await next() : { kind: 'reject' }, { prepend: true })
    agent.ctx.on('agent/request-finish', async ({ reason }, next) => {
      if (reason.kind !== 'error' && reason.kind !== 'aborted') return await next()
      const { failure } = reason
      const inspection = inspections.get(agent.id)
      if (inspection) inspection.failure = { code: failure.code, ...(failure.status === undefined ? {} : { status: failure.status }) }
      return await next()
    }, { prepend: true })
    agent.ctx.on('agent/assistant-stream', ({ frame }) => {
      const inspection = inspections.get(agent.id)
      if (!inspection) return
      if (frame.type === 'start') inspection.modelRequests++
      if (frame.type !== 'chunk') return
      if (frame.chunk.type === 'reasoning-delta' || frame.chunk.type === 'text-delta' || frame.chunk.type === 'tool-call-delta') inspection.responseStarted = true
      if (frame.chunk.type === 'usage') inspection.usage = toJson(frame.chunk.usage)
      if (frame.chunk.type === 'reasoning-delta') inspection.onDelta?.({ reasoning: frame.chunk.text })
      if (frame.chunk.type === 'text-delta') inspection.onDelta?.({ content: frame.chunk.text })
    })
    agent.ctx.on('session/event', (session, event) => {
      if (session.id !== agent.id || event.type !== 'request/header') return
      const inspection = inspections.get(agent.id)
      if (inspection) inspection.callConfig = toJson(event.data.header.config)
    })
  })
  ctx.effect(() => async () => {
    lifetime.abort(new Error('Wallpaper inspection service stopped.'))
    const children = await Promise.allSettled([...activations.values()].map(activation => activation.dispose()))
    const coordinators = await Promise.allSettled([...parents.values()].map(parent => parent.dispose()))
    const failures = [...children, ...coordinators].filter(result => result.status === 'rejected').map(result => result.reason)
    if (failures.length > 0) throw new AggregateError(failures, 'Wallpaper inspection disposal failed.')
  }, 'Wallpaper inspection owned agents')

  async function flush(id: SessionId) {
    const session = native.sessions.get(id)
    if (session && !await native.sessions.flush(session)) {
      throw new CuratorError('storage-commit-failed', 'wallpaper-source-inspection', 'The native inspection receipt could not be saved.', { retryable: true })
    }
  }

  async function workspaceFor(binding: WallpaperInspectionBinding) {
    const workspace = native.workspaces.get(brandString<WorkspaceId>(binding.workspaceId))
    if (!workspace || resolve(await realpath(native.workspaces.environments.mainDirectory(workspace.defaultEnvironmentId))) !== resolve(binding.workspacePath)) {
      throw new CuratorError('owner-denied', 'wallpaper-source-inspection', 'The inspection workspace was removed or changed.')
    }
    return workspace
  }

  function parentFor(binding: WallpaperInspectionBinding): Agent {
    const agent = native.agents.get(brandString<SessionId>(binding.parentSessionId))
    if (!agent || native.presets.presetForSession(agent.session) !== WALLPAPER_INSPECTION_PRESET
      || !agent.session.header.cwd || resolve(agent.session.header.cwd) !== resolve(binding.workspacePath)) {
      throw new CuratorError('owner-denied', 'wallpaper-source-inspection', 'The reserved inspection coordinator belongs to another workflow.')
    }
    return agent
  }

  function spawnProvider() {
    const provider = native.subagents.getProvider('spawn')
    if (!provider || provider.inheritsParentContext || !provider.continuable
      || !provider.capabilities.agentOptions || !provider.capabilities.agentPreset) {
      throw new CuratorError('capability-unavailable', 'wallpaper-source-inspection', 'Native source inspections require an isolated spawn provider with model and preset selection.')
    }
  }

  return {
    async preflight(vision, signal) {
      spawnProvider()
      if (vision.backend === 'compatible' || !vision.provider || !vision.model) {
        throw new CuratorError('configuration-required', 'wallpaper-source-inspection', 'Select a registered native vision model for inspection subagents.')
      }
      const available = native.workspaces.list()
      const workspace = available.find(item => basename(native.workspaces.environments.mainDirectory(item.defaultEnvironmentId)).toLowerCase() === 'dsh')
        ?? available.find(item => resolve(native.workspaces.environments.mainDirectory(item.defaultEnvironmentId)) === resolve(process.cwd()))
        ?? available.find(item => basename(native.workspaces.environments.mainDirectory(item.defaultEnvironmentId)).toLowerCase() === 'deepseek-harness') ?? available[0]
      if (!workspace) throw new CuratorError('reference-unavailable', 'wallpaper-source-inspection', 'Select an existing workspace before running inspection subagents.')
      const workspacePath = await realpath(native.workspaces.environments.mainDirectory(workspace.defaultEnvironmentId))
      await access(workspacePath, constants.W_OK)
      await requireVisionModel(native.llm, vision.provider, vision.model, signal)
      const route = await native.llm.resolveCallConfig({
        provider: vision.provider, model: vision.model,
        ...(vision.reasoningEffort ? { reasoningEffort: brandString<ReasoningEffortId>(vision.reasoningEffort) } : {}),
      }, signal)
      return {
        version: 'native-inspection-v1', parentSessionId: randomUUID(), workspaceId: workspace.id, workspacePath,
        provider: route.provider, model: route.model,
        ...(route.reasoningEffort ? { reasoningEffort: route.reasoningEffort } : {}),
      }
    },
    async ensure(binding, title, signal) {
      const workspace = await workspaceFor(binding), id = brandString<SessionId>(binding.parentSessionId)
      if (native.workspaces.archivedSessionIds.includes(id)) {
        throw new CuratorError('operation-conflict', 'wallpaper-source-inspection', 'Restore the archived inspection conversation before continuing.')
      }
      signal.throwIfAborted()
      if (!native.agents.get(id)) {
        const options = {
          agentOptions: { provider: binding.provider, model: binding.model }, signal,
          setup: async (agentCtx: Context) => {
            installModelSelection(agentCtx)
            await native.presets.mount(agentCtx, WALLPAPER_INSPECTION_PRESET)
          },
        }
        const handle = await native.persistence.stat(id, { signal })
          ? await native.agents.resume({ ...options, resumeSessionId: id })
          : await native.agents.create({ ...options, sessionId: id, meta: { cwd: binding.workspacePath, agentPreset: WALLPAPER_INSPECTION_PRESET } })
        parents.set(id, handle)
      }
      const parent = parentFor(binding)
      parent.model.select({ provider: binding.provider, model: binding.model,
        ...(binding.reasoningEffort ? { reasoningEffort: brandString<ReasoningEffortId>(binding.reasoningEffort) } : {}),
      })
      await workspace.attachSession(id)
      await native.controller.rename({ sessionId: id, title })
      await flush(id)
    },
    async release(binding) {
      if ([...inspections.values()].some(inspection => inspection.parentSessionId === binding.parentSessionId)) {
        throw new CuratorError('operation-conflict', 'wallpaper-source-inspection', 'Wait for active inspection children before releasing their coordinator.')
      }
      const id = brandString<SessionId>(binding.parentSessionId), handle = parents.get(id)
      if (!handle) return
      await flush(id)
      await handle.dispose()
      parents.delete(id)
    },
    async ask(binding, request, signal, onMetadata, onDelta) {
      signal = AbortSignal.any([signal, lifetime.signal])
      signal.throwIfAborted()
      spawnProvider()
      await workspaceFor(binding)
      const parent = parentFor(binding), descriptor = request.descriptor
      if (descriptor.model !== binding.model || (descriptor.provider !== undefined && descriptor.provider !== binding.provider)) {
        throw new CuratorError('configuration-required', 'wallpaper-source-inspection', 'The frozen inspection request differs from its native route.')
      }
      const images = await native.attachments.saveImages(request.images.map(image => {
        if (image.remoteSource !== undefined) throw new CuratorError('invalid-input', 'wallpaper-source-inspection', 'Inspection subagents require the prepared local image pixels.')
        return { name: image.imageVersionId, mediaType: imageMediaType.parse(image.mime), data: image.bytes }
      }))
      signal.throwIfAborted()
      const childId = brandString<SessionId>(randomUUID()), startedAt = Date.now()
      const inspection: Inspection = { schema: request.outputSchema, parentSessionId: binding.parentSessionId, modelRequests: 0, responseStarted: false, ...(onDelta ? { onDelta } : {}) }
      const prompt: ContentBlock[] = [
        { type: 'text', text: descriptor.instructions },
        { type: 'text', text: descriptor.inputText },
        { type: 'text', text: 'Submit your final evidence with structured_output. Only a successful tool call completes the inspection.' },
        ...images.map(attachment => ({ type: 'image' as const, attachment })),
      ]
      let activation: SubagentActivation | undefined, result: SubagentResult | undefined, completed = false
      const metadata = (phase: 'reserved' | 'running' | 'settled' | 'failed') => toJson({
        transport: 'native-subagent', requestId: descriptor.requestId,
        parentSessionId: binding.parentSessionId, childSessionId: childId, label: request.label, phase,
        provider: binding.provider, model: binding.model, reasoningEffort: descriptor.reasoningEffort ?? binding.reasoningEffort,
        imageCount: images.length, promptVersion: descriptor.promptVersion,
        modelRequests: inspection.modelRequests, elapsedMs: Date.now() - startedAt,
        ...(inspection.failure ? { failure: inspection.failure, responseStarted: inspection.responseStarted } : {}),
        ...(inspection.callConfig === undefined ? {} : { callConfig: inspection.callConfig }),
        ...(inspection.usage === undefined ? {} : { usage: inspection.usage }),
        ...(activation ? { nativeMessageId: activation.messageId } : {}),
        ...(result ? { stopReason: result.stopReason } : {}),
      })
      await onMetadata?.(metadata('reserved'))
      inspections.set(childId, inspection)
      try {
        const depth = native.subagents.resolveMaxDepth()
        const effort = descriptor.reasoningEffort ?? binding.reasoningEffort
        activation = await native.subagents.startActivation({
          parent, provider: 'spawn', delivery: 'caller', childId, label: request.label,
          name: `inspect-${childId.slice(0, 12)}`, agentPreset: WALLPAPER_INSPECTION_PRESET,
          agentOptions: { provider: binding.provider, model: binding.model,
            ...(effort ? { reasoningEffort: brandString<ReasoningEffortId>(effort) } : {}),
          },
          prompt, signal,
          ...(depth === undefined ? {} : { maxDepth: Math.min(1, depth) }),
        })
        activations.set(childId, activation)
        await onMetadata?.(metadata('running'))
        const cancelled = Promise.withResolvers<never>()
        void cancelled.promise.catch(() => {})
        const abort = () => { cancelled.reject(signal.reason) }
        signal.addEventListener('abort', abort, { once: true })
        if (signal.aborted) abort()
        try { result = await Promise.race([activation.result, cancelled.promise]) }
        finally { signal.removeEventListener('abort', abort) }
        signal.throwIfAborted()
        if (result.stopReason !== 'completed' && inspection.failure) {
          const timeout = inspection.failure.code === 'TIMEOUT' || inspection.failure.code === 'LLM_STREAM_IDLE_TIMEOUT'
          throw new MediaError(timeout ? 'remote-timeout' : 'remote-request-failed', 'planning', false,
            timeout
              ? inspection.responseStarted ? 'The model response timed out before the inspection completed. The original image and saved progress are retained.' : 'The model did not return its first response before the connection timed out. The original image and saved progress are retained.'
              : 'The native inspection model request failed. The original image and saved progress are retained.',
            'Inspect the saved model failure and explicitly continue when the configured model route is available.',
            { modelOutput: null, issues: [inspection.failure.code, ...(inspection.failure.status === undefined ? [] : [`status:${inspection.failure.status}`])] })
        }
        if (result.stopReason !== 'completed' || !inspection.evidence) {
          throw new CuratorError('vision-invalid-output', 'wallpaper-source-inspection', 'The inspection subagent stopped without submitting valid evidence.')
        }
        completed = true
        return inspection.evidence.value
      } finally {
        try {
          if (activation) await activation.dispose()
          await flush(childId)
          await flush(parent.id)
          await onMetadata?.(metadata(completed ? 'settled' : 'failed'))
        } finally { activations.delete(childId); inspections.delete(childId) }
      }
    },
  }
}
