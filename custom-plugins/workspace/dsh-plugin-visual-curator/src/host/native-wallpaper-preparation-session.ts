/** Native batch dispatch and stage-specific evidence tools for the wallpaper preview pipeline. */
import { realpath, access } from 'node:fs/promises'
import { constants } from 'node:fs'
import { basename, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { agentPresetProjectionDefinition } from '@deepseek-ai/dsh-agent-preset-registry'
import type { SessionRequestId } from '@deepseek-ai/dsh-api-session-controller/types'
import type { ImageMediaType } from '@deepseek-ai/dsh-attachment'
import { brandString } from '@deepseek-ai/dsh-brand'
import type {} from '@deepseek-ai/dsh-compaction-image-offload'
import { createUserMessage, HarnessError, type ReasoningEffortId, type ContentBlock } from '@deepseek-ai/dsh-llm'
import type { SessionId } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-session-persistence'
import type {} from '@deepseek-ai/dsh-session-query'
import type {} from '@deepseek-ai/dsh-session-title'
import { renderSkillContent } from '@deepseek-ai/dsh-skill'
import type {} from '@deepseek-ai/dsh-subagent'
import { ToolArgsError, ToolContextUnavailableError, type ToolDefinition } from '@deepseek-ai/dsh-tools'
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace/types'
import * as z from 'zod'
import type { CropTestOptions, CropTestSelection } from '../shared/crop-test.ts'
import { CuratorError } from '../shared/errors.ts'
import {
  wallpaperPreparationEdgesSchema, wallpaperPreparationExpansionSchema, wallpaperPreparationObservationSchema,
  type WallpaperPreparationBinding,
} from '../shared/wallpaper-preparation.ts'
import { wallpaperPreparationRoleSkills, wallpaperPreparationRoleSkillsV2, wallpaperPreparationExpansionSkillV3, type WallpaperPreparationRoleSkills } from '../shared/wallpaper-preparation-role-skills.ts'
import {
  WALLPAPER_PREPARATION_PRESET, wallpaperDispatchTool, wallpaperEvidenceTool, wallpaperNativeReceiptSchema,
  wallpaperPreparationRequestPrefix, wallpaperRequestMarker, wallpaperSpecialistPresets, type WallpaperNativeReceipt,
} from '../shared/wallpaper-preparation-session.ts'
import type { CuratorConfig } from './config.ts'
import { toJson } from './runtime.ts'
import {
  wallpaperPreparationSessionProjection, wallpaperRequestId, wallpaperRoleForPreset, type WallpaperPreparationSessionState,
} from './wallpaper-preparation-session-state.ts'
import { listVisionModels, requireVisionModel } from './vision-models.ts'

const stageSchema = z.enum(['observation', 'edges', 'expansion'])
const proposalSchemas = {
  observation: wallpaperPreparationObservationSchema,
  edges: wallpaperPreparationEdgesSchema,
  expansion: wallpaperPreparationExpansionSchema,
}
const dispatchInput = z.strictObject({ requestId: z.string().min(1) })
const workerInput = dispatchInput.extend({ stage: stageSchema, proposal: z.unknown() })
const stageParameters = (role: 'crop' | 'expansion' | 'specialist') => z.toJSONSchema(dispatchInput.extend({
  stage: role === 'crop' ? z.enum(['observation', 'edges']) : role === 'expansion' ? z.literal('expansion') : stageSchema,
  proposal: role === 'crop' ? z.union([proposalSchemas.observation, proposalSchemas.edges])
    : role === 'expansion' ? proposalSchemas.expansion : z.union([proposalSchemas.observation, proposalSchemas.edges, proposalSchemas.expansion]),
}), { io: 'input', target: 'draft-7' })
const dispatchParameters = z.toJSONSchema(dispatchInput, { io: 'input', target: 'draft-7' })

const nativeReceiptOutput: ToolDefinition['output'] = {
  schema: {
    type: 'object', additionalProperties: false,
    required: ['kind', 'requestId', 'childSessionId', 'callId', 'turn', 'proposal'],
    properties: {
      kind: { type: 'string', const: 'wallpaper-preparation-receipt-v1' },
      requestId: { type: 'string' }, childSessionId: { type: 'string' }, callId: { type: 'string' },
      turn: { type: 'integer' }, proposal: { type: 'object' },
    },
  },
  presentationMeta: (_input, result) => result,
  render: () => [{ type: 'text', text: 'Wallpaper evidence recorded for this request.' }],
}

type Vision = Pick<CuratorConfig['vision'], 'provider' | 'model' | 'backend' | 'reasoningEffort'>
type JsonValue = WallpaperNativeReceipt['proposal']

/** Case-specific evidence sent to one native specialist after the Lead dispatches it. */
export interface WallpaperPreparationRequest {
  requestId: string
  stage: z.infer<typeof stageSchema>
  prompt: string
  skill?: string
  /** Frozen role text; absence keeps the original v1 registered roles for existing tasks. */
  roleSkills?: WallpaperPreparationRoleSkills
  images: readonly { name: string; mime: ImageMediaType; bytes: Uint8Array }[]
  validateProposal?: (proposal: JsonValue) => void
}

/** Native Session operations owned by the single wallpaper preview Run. */
export interface WallpaperPreparationSessions {
  /** @param vision Configured route. @param signal Read lifetime. @returns Available workspaces and vision models. */
  options(vision: Vision, signal: AbortSignal): Promise<CropTestOptions>
  /** @param selection Launch choices. @param vision Default route. @param signal Read lifetime. @returns Validated selections to freeze. */
  preflight(selection: CropTestSelection, vision: Vision, signal: AbortSignal): Promise<Omit<WallpaperPreparationBinding, 'sessionId' | 'cropSessionId' | 'expansionSessionId' | 'title'>>
  /** @param binding Reserved native identities. @param signal Creation lifetime. @returns After ensuring the one Lead Session. */
  ensure(binding: WallpaperPreparationBinding, signal: AbortSignal): Promise<void>
  /** @param binding Batch Session identities. @param request Next persisted work. @param signal Execution lifetime. @returns Native tool receipt, including after replay. */
  ask(binding: WallpaperPreparationBinding, request: WallpaperPreparationRequest, signal: AbortSignal): Promise<WallpaperNativeReceipt>
  /** @param binding Batch Session identities. @returns After the native child tree and Lead turn stop and the Session checkpoint is saved. */
  cancel(binding: WallpaperPreparationBinding): Promise<void>
}

type Work = { binding: WallpaperPreparationBinding; request: WallpaperPreparationRequest; signal: AbortSignal }

function roleRoute(binding: WallpaperPreparationBinding) {
  return {
    provider: binding.provider, model: binding.model,
    ...(binding.reasoningEffort ? { reasoningEffort: brandString<ReasoningEffortId>(binding.reasoningEffort) } : {}),
  }
}

function activeWorker(work: Work) {
  const { binding, request } = work
  if (binding.cropSessionId === binding.expansionSessionId) return {
    role: 'specialist' as const, id: brandString<SessionId>(binding.cropSessionId),
    preset: WALLPAPER_PREPARATION_PRESET, label: '裁剪与扩图',
  }
  const role = request.stage === 'expansion' ? 'expansion' : 'crop'
  return {
    role, id: brandString<SessionId>(role === 'crop' ? binding.cropSessionId : binding.expansionSessionId),
    preset: wallpaperSpecialistPresets[role], label: role === 'crop' ? '主体与边缘核对' : '扩图规划',
  }
}

function configuredRoute(vision: Vision) {
  if (vision.backend !== 'compatible' && vision.provider && vision.model) return { provider: vision.provider, model: vision.model }
}

function parseToolInput<T>(schema: z.ZodType<T>, args: unknown): T {
  const result = schema.safeParse(args)
  if (!result.success) throw new ToolArgsError(result.error.issues.map(issue => `${issue.path.join('.')}: ${issue.message}`))
  return result.data
}

function settledWithoutReceipt(state: WallpaperPreparationSessionState, requestId: string) {
  return state.settled?.requestId === requestId && state.pending?.requestId !== requestId && state.active?.requestId !== requestId
}

/** @param ctx Host owns the native preset and tool lifetimes. @returns Bound native workflow operations when services are present. */
export async function createWallpaperPreparationSessions(ctx: Context): Promise<WallpaperPreparationSessions | undefined> {
  const controller = ctx.get('sessionController'), workspaces = ctx.get('workspaceRegistry'), agents = ctx.get('agents')
  const presets = ctx.get('agentPresets'), projections = ctx.get('sessionProjections'), query = ctx.get('sessionQuery')
  const persistence = ctx.get('sessionPersistence'), sessions = ctx.get('sessions'), llm = ctx.get('llm')
  const subagents = ctx.get('subagents'), skills = ctx.get('skills'), attachments = ctx.get('attachments')
  if (!controller || !workspaces || !agents || !presets || !projections || !query || !persistence || !sessions || !llm || !subagents || !skills || !attachments) return undefined
  const native = { controller, workspaces, agents, presets, query, persistence, sessions, subagents, skills, attachments }
  const titles = ctx.get('sessionTitle')
  const projection = await projections.register(wallpaperPreparationSessionProjection)
  ctx.effect(() => () => projection.dispose(), 'Wallpaper preparation Session projection')
  ctx.fiber.assertActive()
  const active = new Map<string, Work>()
  const bindings = new Map<Agent, () => Promise<void>>()
  const sessionRole = (session: Agent['session']) =>
    wallpaperRoleForPreset(native.presets.presetForSession(session), session.header.origin === 'subagent')

  function currentWork(agent: Agent) {
    const role = sessionRole(agent.session)
    if (role === null) return
    const leadId = role === 'lead' ? agent.id : agent.session.header.parentSession
    if (!leadId) return
    const work = active.get(leadId)
    if (!work || (role !== 'lead' && (activeWorker(work).role !== role || activeWorker(work).id !== agent.id))) return
    return { role, work }
  }

  async function flush(id: SessionId) {
    const session = native.sessions.get(id)
    if (session && !await native.sessions.flush(session)) {
      throw new CuratorError('storage-commit-failed', 'wallpaper-preparation-session', 'The native wallpaper receipt could not be saved.', { retryable: true })
    }
  }

  async function readChild(id: SessionId, work: Work, signal: AbortSignal) {
    const worker = activeWorker(work)
    const read = (session: NonNullable<ReturnType<typeof native.sessions.get>>) => {
      if (session.header.origin !== 'subagent' || session.header.parentSession !== work.binding.sessionId
        || native.presets.presetForSession(session) !== worker.preset) {
        throw new CuratorError('owner-denied', 'wallpaper-preparation-session', 'The reserved specialist belongs to another workflow.')
      }
      return projection.stateOf(session)
    }
    const live = native.sessions.get(id)
    if (live) return read(live)
    if (!await native.persistence.stat(id, { signal })) return
    using observed = await native.query.observeSession(id, { signal, projectionMode: 'none' })
    const preset = observed.events.reduce(agentPresetProjectionDefinition.apply, agentPresetProjectionDefinition.init(observed.header))
    if (observed.header.origin !== 'subagent' || observed.header.parentSession !== work.binding.sessionId || preset !== worker.preset) {
      throw new CuratorError('owner-denied', 'wallpaper-preparation-session', 'The reserved specialist belongs to another workflow.')
    }
    return observed.events.reduce<WallpaperPreparationSessionState>((state, event) => wallpaperPreparationSessionProjection.apply(state, event), wallpaperPreparationSessionProjection.init(observed.header))
  }

  function watch(id: SessionId, signal: AbortSignal) {
    let next = Promise.withResolvers<void>()
    const wake = () => { next.resolve(); next = Promise.withResolvers<void>() }
    const stop = ctx.on('session/event', session => { if (session.header.id === id) wake() })
    const disposed = ctx.on('agent/disposed', ({ agent }) => { if (agent.id === id) wake() })
    signal.addEventListener('abort', wake, { once: true })
    return {
      async until<T>(read: () => T | Promise<T>) {
        while (true) {
          signal.throwIfAborted()
          const changed = next.promise
          const value = await read()
          if (value !== undefined) return value
          signal.throwIfAborted()
          await changed
        }
      },
      close() { signal.removeEventListener('abort', wake); disposed(); stop() },
    }
  }

  async function dispatch(parent: Agent, work: Work, toolSignal: AbortSignal) {
    const { request, binding } = work, worker = activeWorker(work)
    const signal = AbortSignal.any([work.signal, toolSignal])
    let state = await readChild(worker.id, work, signal)
    if (state?.receipt?.requestId === request.requestId) {
      await flush(worker.id)
      return state.receipt
    }
    const watcher = watch(worker.id, signal)
    try {
      const pending = state?.pending?.requestId === request.requestId || state?.active?.requestId === request.requestId
      if (!pending) {
        if (state?.active || state?.pending) throw new CuratorError('operation-conflict', 'wallpaper-preparation-session', 'The specialist is still working on another request.', { retryable: true })
        const refs = await native.attachments.saveImages(request.images.map(image => ({ name: image.name, mediaType: image.mime, data: image.bytes })))
        signal.throwIfAborted()
        const prompt: ContentBlock[] = [
          { type: 'text', text: wallpaperRequestMarker + request.requestId },
          { type: 'text', text: request.prompt },
          ...refs.map(attachment => ({ type: 'image' as const, attachment })),
        ]
        if (state) {
          await native.subagents.sendMessage(parent, worker.id, prompt, { signal })
        } else {
          const depth = native.subagents.resolveMaxDepth()
          await native.subagents.startActivation({
            parent, provider: 'spawn', delivery: 'caller', name: worker.role, label: worker.label,
            childId: worker.id, agentPreset: worker.preset, agentOptions: roleRoute(binding),
            prompt, signal, ...(depth === undefined ? {} : { maxDepth: Math.min(1, depth) }),
          })
        }
      }
      const result = await watcher.until(async () => {
        state = await readChild(worker.id, work, signal)
        if (!state) return
        if (state.receipt?.requestId === request.requestId && state.turn === null) return state.receipt
        if (settledWithoutReceipt(state, request.requestId)) {
          throw new CuratorError('vision-invalid-output', 'wallpaper-preparation-session', 'The specialist finished without saving evidence for this request.', { retryable: true })
        }
      })
      await flush(worker.id)
      return result
    } finally {
      watcher.close()
      if (signal.aborted && native.agents.get(parent.id) === parent) native.subagents.interrupt(worker.id, { kind: 'ancestor', agent: parent })
    }
  }

  function bindTools(agent: Agent): void {
    const role = sessionRole(agent.session)
    if (role === null || bindings.has(agent)) return
    const lead = role === 'lead'
    const name = lead ? wallpaperDispatchTool : wallpaperEvidenceTool
    const tool: ToolDefinition = {
      name,
      description: lead
        ? 'Dispatch this active wallpaper preparation request to its native specialist and wait for the evidence receipt.'
        : 'Record structured visual evidence for the wallpaper step assigned to this specialist.',
      parameters: lead ? dispatchParameters : stageParameters(role),
      output: nativeReceiptOutput,
      presentCall: () => ({ card: 'generic', title: lead ? 'Dispatch wallpaper step' : 'Submit wallpaper evidence', kind: 'execute' }),
      async execute(args, exec) {
        const assignment = currentWork(agent)
        const state = projection.stateOf(agent.session)
        if (exec.agent !== agent || exec.parent !== undefined || !assignment || !state.active?.logged || state.mixed || state.turn === null
          || state.active.requestId !== assignment.work.request.requestId) {
          throw new ToolContextUnavailableError('This tool is available only in the active native wallpaper workflow request.')
        }
        const { work } = assignment
        const input = lead ? parseToolInput(dispatchInput, args) : parseToolInput(workerInput, args)
        if (input.requestId !== work.request.requestId) throw new ToolArgsError(['Use the requestId from the current work request.'])
        try {
          const saved = state.receipt?.requestId === input.requestId ? state.receipt : undefined
          if (saved) {
            exec.concludeTurn()
            return saved
          }
          if (lead) {
            const result = await dispatch(agent, work, exec.signal)
            exec.concludeTurn()
            return result
          }
          if (!('stage' in input) || !('proposal' in input) || input.stage !== work.request.stage) {
            throw new ToolArgsError(['Use the stage and proposal for the current work request.'])
          }
          const parsed = proposalSchemas[work.request.stage].safeParse(input.proposal)
          if (!parsed.success) throw new ToolArgsError(parsed.error.issues.map(issue => `${issue.path.join('.')}: ${issue.message}`))
          const proposal = toJson(parsed.data)
          work.request.validateProposal?.(proposal)
          work.signal.throwIfAborted()
          exec.signal.throwIfAborted()
          const result: WallpaperNativeReceipt = {
            kind: 'wallpaper-preparation-receipt-v1', requestId: input.requestId, childSessionId: agent.id,
            callId: exec.callId, turn: state.turn, proposal,
          }
          exec.concludeTurn()
          return result
        } catch (error) {
          if (error instanceof CuratorError) throw new HarnessError(error.safeMessage, error.code, { cause: error })
          throw error
        }
      },
    }
    bindings.set(agent, agent.ctx.effect(() => {
      const restriction = agent.ctx.tools.restrict({ allow: [] })
      const release = agent.ctx.tools.register(tool)
      return () => { release(); restriction() }
    }, 'Native wallpaper preparation tools'))
  }

  await ctx.effect(async () => native.presets.register({
    id: WALLPAPER_PREPARATION_PRESET, name: 'Visual Curator', inCatalog: false,
    description: 'Coordinate wallpaper subject, crop and expansion preparation.',
    plugins: [{ name: '@deepseek-ai/dsh-tool-registry-native' }],
  }), 'Wallpaper preparation Lead preset')
  for (const [role, id] of Object.entries(wallpaperSpecialistPresets)) {
    await ctx.effect(async () => native.presets.register({
      id, name: `Visual Curator wallpaper ${role} specialist`, inCatalog: false, plugins: [{ name: '@deepseek-ai/dsh-tool-registry-native' }],
    }), `Wallpaper preparation ${role} preset`)
  }
  for (const skill of [...Object.values(wallpaperPreparationRoleSkills), ...Object.values(wallpaperPreparationRoleSkillsV2), wallpaperPreparationExpansionSkillV3]) {
    ctx.effect(() => native.skills.register({ ...skill, source: 'bundled', provider: 'dsh-plugin-visual-curator',
      invocation: { modelInvocable: false, userInvocable: false },
    }), `Wallpaper preparation skill ${skill.name}`)
  }
  ctx.on('agent/pre-step', async ({ agent, messages, signal }, next) => {
    const decision = await next()
    if (decision.kind === 'reject') return decision
    const role = sessionRole(agent.session)
    if (role === null) return decision
    // Dispatch returns the same receipt to the Lead. A native continuation's
    // separate settlement notice must not start another batch model request.
    const inputs = role === 'lead' && decision.messages.some(message => message.source.kind === 'subagent-settled')
      ? decision.messages.filter(message => message.source.kind !== 'subagent-settled')
      : decision.messages
    const assignment = currentWork(agent)
    if (!assignment || !messages.some(message => wallpaperRequestId(message) === assignment.work.request.requestId)) {
      return inputs === decision.messages ? decision : { ...decision, messages: inputs }
    }
    if (role !== 'lead') {
      if (!projection.stateOf(agent.session).firstChildInputSeen) {
        titles?.rename(agent.session, `壁纸准备 · ${activeWorker(assignment.work).label}`)
      }
      ctx.get('inputImageOffload')?.omitPreviousInputs(agent.session)
    }
    const skillRole = role === 'specialist' ? assignment.work.request.stage === 'expansion' ? 'expansion' : 'crop' : role
    const frozen = assignment.work.request.roleSkills?.[skillRole]
    const name = frozen?.name ?? wallpaperPreparationRoleSkills[skillRole].name
    const skill = frozen ? { ...frozen, provider: 'dsh-plugin-visual-curator' } : await native.skills.get(name, { scope: agent, signal })
    if (!skill) throw new CuratorError('configuration-required', 'wallpaper-preparation-session', 'The wallpaper preparation Skill is unavailable.')
    return { ...decision, messages: [...inputs, createUserMessage({
      source: { kind: 'skill-invocation', name, form: 'instructions' },
      content: [{ type: 'text', text: renderSkillContent({
        ...skill, content: assignment.work.request.skill ? skill.content + '\n' + assignment.work.request.skill : skill.content,
      }) }],
    })] }
  })
  ctx.on('agent/created', ({ agent }) => { bindTools(agent) })
  ctx.on('agent/disposed', ({ agent }) => { bindings.delete(agent) })
  ctx.effect(() => async () => { await Promise.all([...bindings.values()].map(stop => stop())); bindings.clear() }, 'Wallpaper preparation scoped tools')
  ctx.fiber.assertActive()
  for (const agent of native.agents.list()) bindTools(agent)

  const defaultWorkspace = (available: ReturnType<typeof native.workspaces.list>) => available.find(workspace => basename(native.workspaces.environments.mainDirectory(workspace.defaultEnvironmentId)).toLowerCase() === 'dsh')
    ?? available.find(workspace => resolve(native.workspaces.environments.mainDirectory(workspace.defaultEnvironmentId)) === resolve(process.cwd()))
    ?? available.find(workspace => basename(native.workspaces.environments.mainDirectory(workspace.defaultEnvironmentId)).toLowerCase() === 'deepseek-harness') ?? available[0]

  async function ownerWorkspace(binding: WallpaperPreparationBinding) {
    const workspace = native.workspaces.get(brandString<WorkspaceId>(binding.workspaceId))
    if (!workspace || resolve(await realpath(native.workspaces.environments.mainDirectory(workspace.defaultEnvironmentId))) !== resolve(binding.workspacePath)) {
      throw new CuratorError('owner-denied', 'wallpaper-preparation-session', 'The batch workspace was removed or changed.')
    }
    return workspace
  }

  async function ownerAgent(binding: WallpaperPreparationBinding) {
    const result = await native.controller.resolveAgent(brandString<SessionId>(binding.sessionId))
    if ('error' in result) throw result.error
    const { agent } = result
    if (sessionRole(agent.session) !== 'lead' || !agent.session.header.cwd
      || resolve(agent.session.header.cwd) !== resolve(binding.workspacePath)) {
      throw new CuratorError('owner-denied', 'wallpaper-preparation-session', 'The reserved Lead conversation belongs to another workflow.')
    }
    return agent
  }

  return {
    async options(vision, signal) {
      const available = native.workspaces.list(), workspace = defaultWorkspace(available), preferred = configuredRoute(vision)
      const models = (await listVisionModels(llm, signal)).models.map(entry => ({ provider: entry.provider, model: entry.id, label: `${entry.providerName} / ${entry.name}` }))
      return {
        workspaces: available.map(workspace => ({ id: workspace.id, title: workspace.title, path: native.workspaces.environments.mainDirectory(workspace.defaultEnvironmentId) })), models,
        ...(workspace ? { defaultWorkspaceId: workspace.id } : {}),
        ...(preferred && models.some(model => model.model === preferred.model && model.provider === preferred.provider) ? { defaultModel: preferred } : {}),
      }
    },
    async preflight(selection, vision, signal) {
      const preferred = configuredRoute(vision), selected = selection.model ?? preferred
      if (!selected) throw new CuratorError('configuration-required', 'wallpaper-preparation-session', 'Select a registered vision model.')
      const workspace = selection.workspaceId === undefined ? defaultWorkspace(native.workspaces.list()) : native.workspaces.get(brandString<WorkspaceId>(selection.workspaceId))
      if (!workspace) throw new CuratorError('reference-unavailable', 'wallpaper-preparation-session', 'Select an existing workspace.')
      const workspacePath = await realpath(native.workspaces.environments.mainDirectory(workspace.defaultEnvironmentId))
      await access(workspacePath, constants.W_OK)
      await requireVisionModel(llm, selected.provider, selected.model, signal)
      const effort = preferred?.provider === selected.provider && preferred.model === selected.model ? vision.reasoningEffort : undefined
      const resolved = await llm.resolveCallConfig({ ...selected, ...(effort ? { reasoningEffort: brandString<ReasoningEffortId>(effort) } : {}) }, signal)
      return { ...selected, workspaceId: workspace.id, workspacePath, ...(resolved.reasoningEffort ? { reasoningEffort: resolved.reasoningEffort } : {}) }
    },
    async ensure(binding, signal) {
      const id = brandString<SessionId>(binding.sessionId), workspace = await ownerWorkspace(binding)
      if (native.workspaces.archivedSessionIds.includes(id)) {
        throw new CuratorError('operation-conflict', 'wallpaper-preparation-session', 'Restore the archived Lead conversation before continuing.')
      }
      if (workspace.sessionIds.includes(id) || native.sessions.get(id) || await native.persistence.stat(id, { signal })) return
      signal.throwIfAborted()
      const created = await native.controller.create({ workspaceId: workspace.id, sessionId: id, agentPreset: WALLPAPER_PREPARATION_PRESET })
      if (created.sessionId !== id) throw new CuratorError('operation-conflict', 'wallpaper-preparation-session', 'The reserved Lead conversation could not be created.')
      const agent = await ownerAgent(binding)
      agent.model.select(roleRoute(binding))
      await native.controller.rename({ sessionId: id, title: binding.title })
      await flush(id)
    },
    async ask(binding, request, signal) {
      signal.throwIfAborted()
      if (active.has(binding.sessionId)) throw new CuratorError('operation-conflict', 'wallpaper-preparation-session', 'Another step is active in this batch.', { retryable: true })
      const work = { binding, request, signal }
      active.set(binding.sessionId, work)
      try {
        const agent = await ownerAgent(binding)
        const read = () => projection.stateOf(agent.session)
        const prior = read()
        if (prior.receipt?.requestId === request.requestId && prior.turn === null) {
          await flush(agent.id)
          return prior.receipt
        }
        const watcher = watch(agent.id, signal)
        try {
          const pending = prior.pending?.requestId === request.requestId || prior.active?.requestId === request.requestId
          if (!pending) {
            if (prior.active || prior.pending) throw new CuratorError('operation-conflict', 'wallpaper-preparation-session', 'Another input is active in the Lead conversation.', { retryable: true })
            agent.model.select(roleRoute(binding))
            await native.controller.prompt({
              sessionId: agent.id, mode: 'queue', requestId: brandString<SessionRequestId>(`${wallpaperPreparationRequestPrefix}${request.requestId}:${randomUUID()}`),
              content: [
                { type: 'text', text: wallpaperRequestMarker + request.requestId },
                { type: 'text', text: `当前步骤为 ${request.stage}。用 ${wallpaperDispatchTool} 调度此请求。` },
              ],
            }, signal)
            await flush(agent.id)
          }
          const result = await watcher.until(() => {
            const state = read()
            if (state.receipt?.requestId === request.requestId && state.turn === null) return state.receipt
            if (settledWithoutReceipt(state, request.requestId)) {
              throw new CuratorError('vision-invalid-output', 'wallpaper-preparation-session', 'The Lead finished without dispatching this request successfully.', { retryable: true })
            }
          })
          await flush(agent.id)
          return result
        } finally {
          watcher.close()
          if (signal.aborted && native.agents.get(agent.id) === agent) agent.cancel({ kind: 'user' })
        }
      } finally { active.delete(binding.sessionId) }
    },
    async cancel(binding) {
      const id = brandString<SessionId>(binding.sessionId), parent = native.agents.get(id)
      if (!parent || sessionRole(parent.session) !== 'lead') return
      for (const child of new Set([binding.cropSessionId, binding.expansionSessionId])) {
        native.subagents.interrupt(brandString<SessionId>(child), { kind: 'ancestor', agent: parent })
      }
      parent.cancel({ kind: 'user' })
      await native.subagents.waitForTreeWork(parent)
      await parent.whenIdle()
      await flush(id)
    },
  }
}
