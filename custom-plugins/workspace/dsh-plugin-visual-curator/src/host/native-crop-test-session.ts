/** Native, tool-limited conversations for Visual Curator's image workflow. */
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-agent-preset-registry'
import type {} from '@deepseek-ai/dsh-api-session-controller'
import type {} from '@deepseek-ai/dsh-client-file-upload'
import type {} from '@deepseek-ai/dsh-session-persistence'
import type {} from '@deepseek-ai/dsh-workspace'
import type {} from '@deepseek-ai/dsh-compaction-image-offload'
import type { SessionRequestId } from '@deepseek-ai/dsh-api-session-controller/types'
import type { SessionId } from '@deepseek-ai/dsh-session'
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace/types'
import { brandString } from '@deepseek-ai/dsh-brand'
import { HarnessError, type ReasoningEffortId } from '@deepseek-ai/dsh-llm'
import { ToolArgsError, ToolContextUnavailableError, type ToolDefinition } from '@deepseek-ai/dsh-tools'
import { randomUUID } from 'node:crypto'
import { access, realpath } from 'node:fs/promises'
import { constants } from 'node:fs'
import { resolve } from 'node:path'
import * as z from 'zod'
import { cropTestProposalSchema, type CropTestBinding, type CropTestOptions, type CropTestProposal, type CropTestSelection } from '../shared/crop-test.ts'
import { CuratorError } from '../shared/errors.ts'
import type { CuratorConfig } from './config.ts'
import { cropTestAspect } from './crop-test-geometry.ts'
import { CROP_TEST_PRESET, EXPANSION_TEST_PRESET, cropTestSessionProjection, isWorkflowRequest } from './crop-test-session-state.ts'
import { listVisionModels, requireVisionModel } from './vision-models.ts'

/** The only model-facing tool in the dedicated crop-test preset. */
export const CROP_TEST_TOOL = 'submit_wallpaper_crop'

type ConfigVision = Pick<CuratorConfig['vision'], 'provider' | 'model' | 'backend' | 'reasoningEffort'>
type CropAttachment = { name: string; mime: string; bytes: Uint8Array }
type RequestStatus = 'missing' | 'pending' | 'running' | 'completed' | 'failed' | 'interrupted'
type AcceptProposal = (call: { sessionId: string; requestId: string; callId: string; turn: number; proposal: CropTestProposal; signal: AbortSignal }) => Promise<void>

/** Native Session access stays independent of the crop-test aggregate and renderer. */
export interface CropTestSessions {
  /** @param vision Current Visual Curator vision settings. @param signal Catalog read lifetime. @returns Registered workspaces and image-capable routes. */
  options(vision: ConfigVision, signal: AbortSignal): Promise<CropTestOptions>
  /** @param selection Launch choices. @param vision Current default route. @param signal Launch lifetime. @returns Workspace and validated model to freeze before creating a Session. */
  preflight(selection: CropTestSelection, vision: ConfigVision, signal: AbortSignal): Promise<Omit<CropTestBinding, 'sessionId'>>
  /** @param binding Persisted reservation. @param signal Launch lifetime. @returns After binding the reserved Session; recovery reuses its identity. */
  ensure(binding: CropTestBinding, signal: AbortSignal): Promise<void>
  /** @param binding Existing owner Session. @param requestId Persisted image request. @param prompt Public model instructions. @param images Original and cropped evidence, in prompt order. @param signal Admission lifetime. @returns After native prompt admission. */
  submit(binding: CropTestBinding, requestId: string, prompt: string, images: readonly CropAttachment[], signal: AbortSignal): Promise<void>
  /** @param binding Existing expansion Session. @param logicalId Stable identity for one planning request. @param signal Resolution lifetime. @returns Exact native request ID to record and pass to ask. */
  nextRequestId(binding: CropTestBinding, logicalId: string, signal: AbortSignal): Promise<string>
  /** @param binding Existing expansion Session. @param requestId Persisted planning request. @param prompt Public model instructions. @param images Evidence in prompt order. @param signal Admission and wait lifetime. @param reasoningEffort Selected effort, overriding the binding if supplied. @returns Assistant text and turn for the completed request. */
  ask(binding: CropTestBinding, requestId: string, prompt: string, images: readonly CropAttachment[], signal: AbortSignal, reasoningEffort?: string): Promise<{ text: string; turn: number }>
  /** @param binding Existing owner Session. @param requestId Persisted image request. @param signal Optional read lifetime. @returns Native request state, independently of the domain proposal receipt. */
  reconcile(binding: CropTestBinding, requestId: string, signal?: AbortSignal): Promise<RequestStatus>
  /** @param binding Owner Session to stop without starting an unloaded Agent. @returns After its native turn stops and the Session checkpoint is saved. */
  cancel(binding: CropTestBinding): Promise<void>
}

const proposalProperties = cropTestProposalSchema.options[0].shape
const toolParameters = z.toJSONSchema(z.strictObject({
  ...proposalProperties,
  kind: z.enum(['crop', 'no-crop']).describe('Choose no-crop when source pixels cannot produce a compliant crop.'),
  left: proposalProperties.left.optional().describe('Crop only. Left coordinate in full-source pixels.'),
  top: proposalProperties.top.optional().describe('Crop only. Top coordinate in full-source pixels.'),
  width: proposalProperties.width.optional().describe(`Crop only. Width in full-source pixels. Use a multiple of ${cropTestAspect.width} for the ${cropTestAspect.width}:${cropTestAspect.height} crop ratio.`),
  subjectRegions: proposalProperties.subjectRegions.describe('Bounds in normalized full-source coordinates for each subject and distinct critical part.'),
  summary: proposalProperties.summary.describe('Short user-facing summary of visible evidence and the crop decision.'),
  edges: proposalProperties.edges.describe('Inspect each labelled edge strip provided in the prompt. Report its exact ID and name any visible subject part.'),
}), { io: 'input', target: 'draft-7' })

const presetFor = (binding: CropTestBinding) => binding.kind === 'expansion' ? EXPANSION_TEST_PRESET : CROP_TEST_PRESET

/** @param ctx Cordis owner for the optional desktop/Web integration. @param accept Authoritative validation and persistence of the tool proposal. @returns Native adapter after registration, or absence in a profile without GUI services. */
export async function createCropTestSessions(ctx: Context, accept: AcceptProposal): Promise<CropTestSessions | undefined> {
  const controller = ctx.get('sessionController'), registry = ctx.get('workspaceRegistry'), uploads = ctx.get('fileUploads')
  const agents = ctx.get('agents'), presets = ctx.get('agentPresets'), projections = ctx.get('sessionProjections')
  const llm = ctx.get('llm'), sessions = ctx.get('sessions'), persistence = ctx.get('sessionPersistence')
  if (!controller || !registry || !uploads || !agents || !presets || !projections || !llm || !sessions || !persistence) return undefined
  const native = { controller, presets, uploads }

  const projection = await projections.register(cropTestSessionProjection)
  ctx.fiber.assertActive()
  const boundTools = new Map<Agent, () => Promise<void>>()
  function bindTools(agent: Agent): void {
    const preset = native.presets.presetForSession(agent.session)
    if ((preset !== CROP_TEST_PRESET && preset !== EXPANSION_TEST_PRESET) || boundTools.has(agent)) return
    const tool: ToolDefinition = {
      name: CROP_TEST_TOOL,
      description: 'Submit the crop geometry, visible subject bounds, and edge evidence for this image. The workspace checks the crop against its safety rules.',
      parameters: toolParameters,
      output: { schema: { type: 'boolean' }, render: () => [{ type: 'text', text: 'Crop-test decision recorded.' }] },
      presentCall: () => ({ card: 'generic', title: 'Submit wallpaper crop', kind: 'execute' }),
      async execute(input, exec) {
        const { turn, active } = projection.stateOf(agent.session)
        if (exec.agent !== agent || exec.parent !== undefined || !active?.logged || active.mixed || turn === null) throw new ToolContextUnavailableError('Submit a crop only inside the active workspace crop-test request.')
        const parsed = cropTestProposalSchema.safeParse(input)
        if (!parsed.success) throw new ToolArgsError(parsed.error.issues.map(issue => `${issue.path.join('.')}: ${issue.message}`))
        exec.signal.throwIfAborted()
        try { await accept({ sessionId: agent.id, requestId: active.requestId, callId: exec.callId, turn, proposal: parsed.data, signal: exec.signal }) }
        catch (error) {
          exec.signal.throwIfAborted()
          if (error instanceof CuratorError) throw new HarnessError(error.safeMessage, error.code, { cause: error })
          throw error
        }
        exec.concludeTurn()
        return true
      },
    }
    const stop = agent.ctx.effect(() => {
      const releaseRestriction = agent.ctx.tools.restrict({ allow: [] })
      const releaseTool = preset === CROP_TEST_PRESET ? agent.ctx.tools.register(tool) : undefined
      return () => { releaseTool?.(); releaseRestriction() }
    }, 'Visual Curator workflow tools')
    boundTools.set(agent, stop)
  }
  ctx.on('agent/created', ({ agent }) => { bindTools(agent) })
  ctx.on('agent/disposed', ({ agent }) => { boundTools.delete(agent) })
  ctx.effect(() => async () => { await Promise.all([...boundTools.values()].map(stop => stop())); boundTools.clear() }, 'Visual Curator crop-test scoped tools')
  await ctx.effect(async () => presets.register({
    id: CROP_TEST_PRESET, name: 'Visual Curator crop test', inCatalog: false,
    plugins: [{ name: '@deepseek-ai/dsh-tool-registry-native' }],
  }), 'Visual Curator crop-test preset')
  await ctx.effect(async () => presets.register({
    id: EXPANSION_TEST_PRESET, name: 'Visual Curator expansion test', inCatalog: false, plugins: [],
  }), 'Visual Curator expansion-test preset')
  ctx.fiber.assertActive()
  for (const agent of agents.list()) bindTools(agent)

  const workspaces = () => registry.list()
  const defaultWorkspace = (items: ReturnType<typeof workspaces>) => registry.defaultWorkspace ?? items[0]
  const configuredModel = (vision: ConfigVision) => vision.backend !== 'compatible' && vision.provider && vision.model
    ? { provider: vision.provider, model: vision.model } : undefined

  async function ownedAgent(binding: CropTestBinding): Promise<Agent> {
    const result = await native.controller.resolveAgent(brandString<SessionId>(binding.sessionId))
    if ('error' in result) throw result.error
    const { agent } = result
    if (native.presets.presetForSession(agent.session) !== presetFor(binding) || !agent.session.header.cwd || resolve(agent.session.header.cwd) !== resolve(binding.workspacePath)) {
      throw new CuratorError('owner-denied', 'crop-test-session', 'The reserved conversation belongs to another workspace or purpose.')
    }
    return agent
  }

  const flush = async (agent: Agent) => {
    if (!await sessions.flush(agent.session)) throw new CuratorError('storage-commit-failed', 'crop-test-session', 'The native conversation checkpoint could not be confirmed.', { retryable: true })
  }

  function selectModel(agent: Agent, binding: CropTestBinding, reasoningEffort = binding.reasoningEffort): void {
    agent.model.select({ provider: binding.provider, model: binding.model, ...(reasoningEffort ? { reasoningEffort: brandString<ReasoningEffortId>(reasoningEffort) } : {}) })
  }

  function requestState(agent: Agent, requestId: string): RequestStatus {
    const state = projection.stateOf(agent.session)
    if (state.active?.requestId === requestId) return 'running'
    if (state.pending?.requestId === requestId) return 'pending'
    if (state.settled?.requestId === requestId) return state.settled.status
    return 'missing'
  }

  function canSubmit(agent: Agent, requestId: string): boolean {
    if (requestState(agent, requestId) !== 'missing') return false
    const { active, pending } = projection.stateOf(agent.session)
    if (active || pending) throw new CuratorError('operation-conflict', 'crop-test-session', 'Another image request is already active in this conversation.', { retryable: true })
    return true
  }

  async function submitPrompt(agent: Agent, binding: CropTestBinding, requestId: string, prompt: string, images: readonly CropAttachment[], signal: AbortSignal, reasoningEffort?: string): Promise<void> {
    if (!canSubmit(agent, requestId)) return
    const receipts = []
    for (const image of images) receipts.push(await native.uploads.uploadImageStream({
      sessionId: agent.id, name: image.name, mediaType: image.mime,
      data: (async function* () { yield image.bytes })(), signal,
    }))
    signal.throwIfAborted()
    if (!canSubmit(agent, requestId)) return
    // The next workflow request supplies its own visual evidence. The earlier attachments remain in native history.
    ctx.get('inputImageOffload')?.omitPreviousInputs(agent.session)
    selectModel(agent, binding, reasoningEffort)
    await native.controller.prompt({ sessionId: agent.id, requestId: brandString<SessionRequestId>(requestId), mode: 'queue', content: [
      { type: 'text', text: prompt }, ...receipts.map(receipt => ({ type: 'file' as const, receiptId: receipt.receiptId })),
    ] }, signal)
    await flush(agent)
  }

  return {
    async options(vision, signal) {
      const available = workspaces()
      const workspace = defaultWorkspace(available)
      const models = (await listVisionModels(llm, signal)).models.map(entry => ({ provider: entry.provider, model: entry.id, label: `${entry.providerName} / ${entry.name}` }))
      const preferred = configuredModel(vision)
      return {
        workspaces: available.map(workspace => ({ id: workspace.id, title: workspace.title, path: registry.environments.mainDirectory(workspace.defaultEnvironmentId) })), models,
        ...(workspace ? { defaultWorkspaceId: workspace.id } : {}),
        ...(preferred && models.some(model => model.model === preferred.model && model.provider === preferred.provider) ? { defaultModel: preferred } : {}),
      }
    },
    async preflight(selection, vision, signal) {
      signal.throwIfAborted()
      const preferred = configuredModel(vision)
      const selected = selection.model ?? preferred
      if (!selected) throw new CuratorError('configuration-required', 'crop-test-model', 'Select a registered vision model for the crop test.')
      const workspace = selection.workspaceId === undefined ? defaultWorkspace(workspaces()) : registry.get(brandString<WorkspaceId>(selection.workspaceId))
      if (!workspace) throw new CuratorError('configuration-required', 'crop-test-workspace', 'Select an existing workspace for the crop test.')
      const workspacePath = await realpath(registry.environments.mainDirectory(workspace.defaultEnvironmentId))
      await access(workspacePath, constants.W_OK)
      await requireVisionModel(llm, selected.provider, selected.model, signal)
      const effort = preferred?.provider === selected.provider && preferred.model === selected.model ? vision.reasoningEffort : undefined
      const resolved = await llm.resolveCallConfig({ ...selected, ...(effort ? { reasoningEffort: brandString<ReasoningEffortId>(effort) } : {}) }, signal)
      signal.throwIfAborted()
      return { ...selected, workspaceId: workspace.id, workspacePath, ...(resolved.reasoningEffort ? { reasoningEffort: resolved.reasoningEffort } : {}) }
    },
    async ensure(binding, signal) {
      signal.throwIfAborted()
      const sessionId = brandString<SessionId>(binding.sessionId)
      const workspace = registry.get(brandString<WorkspaceId>(binding.workspaceId))
      if (!workspace || resolve(await realpath(registry.environments.mainDirectory(workspace.defaultEnvironmentId))) !== resolve(binding.workspacePath)) throw new CuratorError('owner-denied', 'crop-test-workspace', 'The crop-test workspace was removed or changed.')
      if (registry.archivedSessionIds.includes(sessionId)) throw new CuratorError('operation-conflict', 'crop-test-session', 'Restore the archived crop-test conversation before continuing.')
      if (!workspace.sessionIds.includes(sessionId) && !sessions.get(sessionId) && !await persistence.stat(sessionId, { signal })) {
        signal.throwIfAborted()
        const created = await controller.create({ workspaceId: workspace.id, sessionId, agentPreset: presetFor(binding) })
        if (created.sessionId !== sessionId) throw new CuratorError('operation-conflict', 'crop-test-session', 'The reserved crop-test conversation could not be created.')
      }
      const agent = await ownedAgent(binding)
      if (!workspace.sessionIds.includes(sessionId)) await workspace.attachSession(sessionId)
      selectModel(agent, binding)
      await flush(agent)
      signal.throwIfAborted()
    },
    async submit(binding, requestId, prompt, images, signal) {
      signal.throwIfAborted()
      if (binding.kind === 'expansion' || !isWorkflowRequest(requestId, 'crop')) throw new CuratorError('invalid-input', 'crop-test-session', 'The native crop-test request identity is invalid.')
      const agent = await ownedAgent(binding)
      await submitPrompt(agent, binding, requestId, prompt, images, signal)
    },
    async nextRequestId(binding, logicalId, signal) {
      signal.throwIfAborted()
      if (binding.kind !== 'expansion' || !isWorkflowRequest(logicalId, 'expansion')) throw new CuratorError('invalid-input', 'crop-test-session', 'The native expansion-test request identity is invalid.')
      const agent = await ownedAgent(binding)
      signal.throwIfAborted()
      const { active, pending, settled } = projection.stateOf(agent.session)
      const retryPrefix = `${logicalId}:retry:`
      const existing = [active, pending, settled].find(request => request && (request.requestId === logicalId || request.requestId.startsWith(retryPrefix)))
      if (!existing) return logicalId
      const status = requestState(agent, existing.requestId)
      return status === 'failed' || status === 'interrupted' ? `${retryPrefix}${randomUUID()}` : existing.requestId
    },
    async ask(binding, requestId, prompt, images, signal, reasoningEffort) {
      signal.throwIfAborted()
      if (binding.kind !== 'expansion' || !isWorkflowRequest(requestId, 'expansion')) throw new CuratorError('invalid-input', 'crop-test-session', 'The native expansion-test request identity is invalid.')
      const agent = await ownedAgent(binding)
      signal.throwIfAborted()
      const runDone = Promise.withResolvers<void>()
      const wake = () => runDone.resolve()
      const stop = ctx.on('session/event', (session) => {
        if (session !== agent.session) return
        const status = requestState(agent, requestId)
        if (status === 'completed' || status === 'interrupted' || status === 'failed') wake()
      })
      const dispose = ctx.on('agent/disposed', snapshot => { if (snapshot.agent === agent) wake() })
      signal.addEventListener('abort', wake, { once: true })
      try {
        await submitPrompt(agent, binding, requestId, prompt, images, signal, reasoningEffort)
        const status = requestState(agent, requestId)
        if (status === 'pending' || status === 'running') await runDone.promise
        signal.throwIfAborted()
        const { settled } = projection.stateOf(agent.session)
        if (settled?.requestId !== requestId || settled.status !== 'completed') throw new CuratorError('operation-conflict', 'crop-test-session', 'The native expansion turn did not complete for this image.', { retryable: true })
        const { answer } = settled
        if (!answer?.text.trim() || answer.provider !== binding.provider || answer.model !== binding.model) {
          throw new CuratorError('vision-invalid-output', 'crop-test-session', 'The native expansion turn did not return planning text from the bound model.', { retryable: true })
        }
        await flush(agent)
        signal.throwIfAborted()
        return { text: answer.text, turn: answer.turn }
      } finally {
        signal.removeEventListener('abort', wake)
        dispose()
        stop()
      }
    },
    async reconcile(binding, requestId, signal) {
      signal?.throwIfAborted()
      const agent = await ownedAgent(binding)
      signal?.throwIfAborted()
      return requestState(agent, requestId)
    },
    async cancel(binding) {
      const agent = agents.get(brandString<SessionId>(binding.sessionId))
      if (agent && presets.presetForSession(agent.session) === presetFor(binding) && projection.stateOf(agent.session).active) {
        agent.cancel({ kind: 'user' })
        await agent.whenIdle()
        await flush(agent)
      }
    },
  }
}
