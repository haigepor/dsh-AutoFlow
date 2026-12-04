import { hostSessions } from './helpers/host-sessions.ts'
/** Real service/worker/native delegation with scripted external models; this does not accept visual image quality. */
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import AgentPresets from '@deepseek-ai/dsh-agent-preset-registry'
import DefaultModel from '@deepseek-ai/dsh-agent-default-model'
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } from '@deepseek-ai/dsh-agent-loop-testkit'
import RemoteAccess from '@deepseek-ai/dsh-api-remote-access'
import SessionController from '@deepseek-ai/dsh-api-session-controller'
import { TypertGatewayService } from '@deepseek-ai/dsh-api-gateway'
import Attachments from '@deepseek-ai/dsh-attachment-local'
import { brandString } from '@deepseek-ai/dsh-brand'
import * as Connection from '@deepseek-ai/dsh-client-connection'
import FileUploads from '@deepseek-ai/dsh-client-file-upload'
import Commands from '@deepseek-ai/dsh-commands'
import Credentials from '@deepseek-ai/dsh-credentials-local'
import { createUserMessage, LlmAdapter, type ReasoningEffortId, type GenerateOptions, type ImageGenerationRequest, type ImageGenerationTask, type ImageGenerationTaskId, type StreamChunk } from '@deepseek-ai/dsh-llm'
import { type ToolCallId } from '@deepseek-ai/dsh-llm/types'
import type { SessionId } from '@deepseek-ai/dsh-session'
import * as Persistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import SessionQuery from '@deepseek-ai/dsh-session-query-sqlite'
import SessionTitles from '@deepseek-ai/dsh-session-title'
import Storage from '@deepseek-ai/dsh-storage'
import * as Domains from '@deepseek-ai/dsh-storage-domain'
import * as JsonStorage from '@deepseek-ai/dsh-storage-json'
import Subagents from '@deepseek-ai/dsh-subagent'
import * as Spawn from '@deepseek-ai/dsh-subagent-spawn-in-process'
import Typert from '@deepseek-ai/dsh-typert-registry'
import WorkspaceRegistry from '@deepseek-ai/dsh-workspace'
import sharp from 'sharp'
import { z } from 'zod'
import { dataOf, modelCallLimit, specOf } from '../src/host/runtime.ts'
import { wallpaperBatchAgentBindingSchema, wallpaperBatchAgentProjection } from '../src/host/native-wallpaper-batch-agent.ts'
import { resolveWallpaperProcessing } from '../src/shared/wallpaper-policy.ts'
import { wallpaperGenerationOutcomeUnknown, wallpaperStateSchema } from '../src/shared/wallpaper.ts'
import { wallpaperGeometry } from '../src/shared/wallpaper-geometry.ts'
import { CuratorError } from '../src/shared/errors.ts'
import { serviceFixture } from './helpers/service-fixture.ts'
import { wallpaperFixtureResponse } from './helpers/wallpaper-response.ts'

const boardSchema = z.object({ capacity: z.object({ effectiveLimit: z.number(), activeCount: z.number() }), producerComplete: z.boolean(), releaseId: z.string().optional(), tasks: z.array(z.object({ taskId: z.string(), status: z.string(), label: z.string(), reasoningEffort: z.string().optional(), reusableChildren: z.array(z.object({ childSessionId: z.string() })).optional() })) })
const descriptorSchema = z.object({ outputSchema: z.object({ properties: z.record(z.string(), z.unknown()) }).passthrough(), input: z.object({ operation: z.string(), requestId: z.string(), images: z.array(z.object({ imageVersionId: z.string(), role: z.string() })) }).passthrough() }).passthrough()

test('formal native direct crop preserves receipts through preview, full review and explicit recovery', { timeout: process.env.VC_TEST_MEDIAPIPE === '1' ? 360_000 : 90_000 }, async t => {
  const f = await serviceFixture(undefined, { maxVisionCalls: 160 }), owner = new Context()
  t.after(async () => { await f.cleanup(); await owner.fiber.dispose() })
  owner.on('agent/error', ({ agent, error }) => { t.diagnostic(JSON.stringify({ nativeAgentError: agent.id, message: error instanceof Error ? error.message : String(error) })) })
  const requests: { runId: string; sessionId: string; tools: string[] }[] = [], images: ImageGenerationRequest[] = []
  const recorded: Record<string, unknown> = {}
  const generations = new Map<string, ImageGenerationTask>(), delegated = new Set<string>(), mainLast = new Map<string, string>()
  const mainTurns = new Map<string, number>()
  const childClaims = new Map<string, string>()
  const descriptors: z.infer<typeof descriptorSchema>[] = []
  const pauseEntered = Promise.withResolvers<void>()
  let pauseNextEvidence = false
  let maskCorrectionMode: 'repair' | 'exhaust' | 'none' | 'zero' | 'timeout' | undefined
  let localMaskVersion: 'mediapipe-interactive-v2' | 'mediapipe-interactive-v3' = 'mediapipe-interactive-v2'
  let acceptLocalMasks = false
  let interruptGeneration = false, interruptedOperation: string | undefined
  let unknownGeneration = false
  const interruptedRoots = new Set<string>()
  const observedRect = { x: 0.22, y: 0.1, width: 0.56, height: 0.8 }
  const observation = (sourceId: string) => ({
    version: 1, imageVersionId: sourceId, mode: 'single', subject: 'Scripted tall geometric object', sourceMedium: 'photograph',
    evidence: 'The independent fixture rectangle is fully visible inside the original.', priorities: ['Preserve its original visible outline.'], anchors: ['Uniform blue background.'], truncations: [], uncertainties: [],
    objectRoles: [{ entityId: 'object', name: 'Tall geometric object', role: 'primary', safetyClass: 'general', rect: observedRect, sourceEdges: [],
      evidence: 'The known synthetic rectangle is the only focal object.', sourceIntent: { framing: 'whole', visibility: 'visible', preserve: ['All four visible edges and the colored interior.'], relationships: [] } }],
    regions: [{ entityId: 'object', name: 'Tall geometric object', role: 'subject', safetyClass: 'general', rect: observedRect }],
    reason: 'Retain the source object and extend only its uniform background.', editPrompt: 'Continue the same blue background around the fixed source object without moving, scaling or redrawing the existing object.',
  })
  class Adapter extends LlmAdapter {
    override async resolveModel(provider: string, id: string) { return { provider, id, name: id, inputModalities: ['image' as const], context: { contextWindow: 100000 }, reasoning: { efforts: ['low', 'medium', 'high'].map(id => ({ id: brandString<ReasoningEffortId>(id), name: id })), defaultEffort: brandString<ReasoningEffortId>('medium') } } }
    override async listModels(provider: string) { return [await this.resolveModel(provider, 'vision')] }
    async *stream(options: GenerateOptions): AsyncGenerator<StreamChunk> {
      assert.ok(options.sessionId)
      const run = f.repository.list('run').find(run => ['running', 'pausing', 'cancelling'].includes(run.status))
      assert.ok(run, 'Every native physical request belongs to an admitted formal Run')
      const binding = wallpaperBatchAgentBindingSchema.parse(specOf(run).fixed.wallpaperBatchAgent)
      const session = hostSessions(owner.sessions).get(options.sessionId); assert.ok(session)
      assert.ok(session.id === binding.sessionId || session.header.parentSession === binding.sessionId)
      const tools = options.tools?.map(tool => tool.name) ?? []
      requests.push({ runId: run.id, sessionId: options.sessionId, tools })
      if (interruptedRoots.has(options.sessionId)) throw new CuratorError('budget-exhausted', 'fixture-model', 'Scripted controller budget failure after provider completion.')
      assert.ok(dataOf(run).budget.vision >= requests.filter(request => request.runId === run.id).length, 'The worker ensure callback reserves the real Run budget before native dispatch')
      const main = hostSessions(owner.sessions).get(brandString<SessionId>(binding.sessionId)); assert.ok(main)
      const board = main.snapshotEvents().reduce(wallpaperBatchAgentProjection.apply, wallpaperBatchAgentProjection.init(main.header))
      const assigned = Object.values(board.tasks).findLast(task => task.childSessionId === options.sessionId)
      const claimOnly = options.sessionId !== binding.sessionId && assigned?.status !== 'claimed'
      const controls = options.sessionId === binding.sessionId ? binding.nativeAgentControls?.coordination : claimOnly || assigned?.kind === 'operation' ? binding.nativeAgentControls?.operation : assigned?.requestControls ?? undefined
      assert.equal(options.maxTokens, controls?.maxTokens, 'Coordination and claim/operation requests have explicit caps; claimed evidence uses its current descriptor.')
      if (controls) { if (!claimOnly && 'reasoningEffort' in controls) assert.equal(options.reasoningEffort, controls.reasoningEffort); assert.equal(options.temperature, controls.temperature) }
      const call = (name: string, args: object, index = 0): StreamChunk => ({ type: 'tool-call-delta', index, id: brandString<ToolCallId>(`formal-${requests.length}-${index}`), name, argumentsDelta: JSON.stringify(args) })
      const texts = options.messages.flatMap(message => message.content).flatMap(part => part.type === 'text' ? [part.text] : [])
      const currentTaskId = [...texts.join('\n').matchAll(/taskId=([\w:-]+)/gu)].at(-1)?.[1]
      if (tools.includes('list_wallpaper_tasks')) {
        const turn = session.snapshotEvents().findLast(event => event.type === 'turn/start')?.data.turn
        assert.ok(turn !== undefined, 'A native main request belongs to a started turn')
        if (mainTurns.get(options.sessionId) !== turn) {
          mainLast.delete(options.sessionId)
          mainTurns.set(options.sessionId, turn)
        }
        const snapshotText = texts.findLast(text => text.startsWith('{"dispatchSnapshot":'))
        const snapshot = snapshotText ? z.object({ dispatchSnapshot: boardSchema.extend({ waiting: z.boolean() }) }).parse(JSON.parse(snapshotText)).dispatchSnapshot : undefined
        let dispatchedSnapshot: z.infer<typeof boardSchema> | undefined
        if (!mainLast.has(options.sessionId) && snapshotText) {
          if (snapshot && !snapshot.waiting && snapshot.tasks.some(task => task.status === 'ready' && !delegated.has(task.taskId))) {
            mainLast.set(options.sessionId, 'list')
            dispatchedSnapshot = snapshot
          }
        }
        if (mainLast.get(options.sessionId) !== 'list') { mainLast.set(options.sessionId, 'list'); yield call('list_wallpaper_tasks', {}) }
        else {
          const boards = texts.flatMap(text => {
            if (!text.startsWith('{')) return []
            try { const parsed = boardSchema.safeParse(JSON.parse(text)); return parsed.success ? [parsed.data] : [] }
            catch (_error) { return [] }
          })
          const board = dispatchedSnapshot ?? boards.at(-1); assert.ok(board)
          if (board.producerComplete && board.capacity.activeCount === 0) {
            assert.ok(board.releaseId)
            mainLast.set(options.sessionId, 'finish')
            yield call('finish_wallpaper_batch', { releaseId: board.releaseId })
          } else {
            mainLast.set(options.sessionId, 'delegate')
            const ready = board.tasks.filter(task => task.status === 'ready').slice(0, Math.max(0, board.capacity.effectiveLimit - board.capacity.activeCount))
            const reused = new Set<string>()
            for (const [index, task] of ready.entries()) {
              delegated.add(task.taskId)
              const worker = task.reusableChildren?.find(child => !reused.has(child.childSessionId))
              if (worker) {
                reused.add(worker.childSessionId)
                yield call('send_message', { agent: worker.childSessionId, message: `Claim new taskId=${task.taskId} and use only its current images and submission tool.` }, index)
              } else yield call('subagent', { name: `formal-${delegated.size}`, description: task.label, prompt: `Claim taskId=${task.taskId} and complete only this frozen source task.`, provider: 'fixture', model: 'vision', reasoning_effort: task.reasoningEffort ?? 'low' }, index)
            }
            if (!ready.length) { yield { type: 'text-delta', index: 0, text: 'Waiting for actual tasks or native children.' }; yield { type: 'finish', reason: { kind: 'stop' } }; return }
          }
        }
      } else if (tools.includes('claim_wallpaper_task') && currentTaskId && childClaims.get(options.sessionId) !== currentTaskId) {
        childClaims.set(options.sessionId, currentTaskId)
        yield call('claim_wallpaper_task', { taskId: currentTaskId })
      } else if (tools.includes('execute_wallpaper_operation')) yield call('execute_wallpaper_operation', {})
      else if (tools.includes('submit_wallpaper_evidence')) {
        if (pauseNextEvidence) {
          pauseNextEvidence = false
          assert.ok(options.signal)
          pauseEntered.resolve()
          await new Promise<never>((_resolve, reject) => {
            const signal = options.signal; assert.ok(signal)
            signal.throwIfAborted()
            signal.addEventListener('abort', () => reject(signal.reason), { once: true })
          })
        }
        const encoded = texts.flatMap(text => text.split('\n')).findLast(line => line.startsWith('{"outputSchema":'))
        assert.ok(encoded, 'The real claim must expose the frozen business descriptor')
        const descriptor = descriptorSchema.parse(JSON.parse(encoded)), original = descriptor.input.images.find(image => image.role === 'wallpaper-original') ?? descriptor.input.images.find(image => image.role === 'source-mask-audit-context')
        assert.ok(original)
        descriptors.push(descriptor)
        let evidence: unknown = observation(original.imageVersionId)
        if (descriptor.input.operation === 'wallpaper-review') {
          const actual = descriptor.input.images.find(image => image.role === 'actual-wallpaper'); assert.ok(actual)
          const attempt = wallpaperStateSchema.parse(dataOf(run).checkpoint.wallpaper).items[0]?.attempts.at(-1); assert.ok(attempt)
          const geometry = wallpaperGeometry({ width: 720, height: 1280 }, attempt.plan, f.service.config.wallpaper, f.service.config.wallpaper.sourceIntentPolicy)
          const retained = { result: 'satisfied', reason: 'Independent synthetic fixture retains the original rectangle.' }
          evidence = { reviewVersion: 'wallpaper-review-source-v4', protocol: 'practical-v2', sourceImageVersionId: original.imageVersionId, outputImageVersionId: actual.imageVersionId, mode: maskCorrectionMode ? 'group' : 'single', subject: 'Tall geometric object',
            actualLayout: { imageVersionId: actual.imageVersionId, regions: (maskCorrectionMode ? attempt.plan.objectRoles ?? [] : [{ entityId: 'object', name: 'Tall geometric object', rect: observedRect }]).map(object => ({ entityId: object.entityId, name: object.name, role: 'subject', scope: 'core', rect: { x: (geometry.left + object.rect.x * geometry.width) / 1845, y: (geometry.top + object.rect.y * geometry.height) / 3280, width: object.rect.width * geometry.width / 1845, height: object.rect.height * geometry.height / 3280 } })) },
            defects: [], uncertainties: [], sourcePreservation: (maskCorrectionMode ? attempt.plan.objectRoles ?? [] : [{ entityId: 'object' }]).map(object => ({ entityId: object.entityId, framing: retained, appearance: retained, relationships: retained })), sourceStyle: retained,
            ...(descriptor.outputSchema.properties.sourceMeasurements ? { sourceMeasurements: { sourceImageVersionId: original.imageVersionId, measurements: [{ entityId: 'object', result: 'measured', rect: observedRect, reason: 'Known original SVG rectangle.' }] } } : {}) }
        }
        const proposal = descriptor.outputSchema.properties.sourceType
          ? { ...observation(original.imageVersionId), sourceType: 'still-life', ...(maskCorrectionMode ? { mode: 'group' } : {}), ...(maskCorrectionMode ? { objectRoles: [...observation(original.imageVersionId).objectRoles, { ...observation(original.imageVersionId).objectRoles[0], entityId: 'neighbor', name: 'Separate green block', rect: { x: 0.84, y: 0.4, width: 0.12, height: 0.2 } }] } : {}), focalSubject: { name: 'Tall geometric object', entityIds: maskCorrectionMode ? ['object', 'neighbor'] : ['object'], reason: 'The known rectangle is the only source focus.' },
              sourceMedium: 'graphic', backgroundBrief: { version: 'background-only-v1', setting: 'Blue field', light: 'Flat', palette: 'Blue', texture: 'Flat', perspective: 'Frontal' },
              segmentationPrompts: [{ entityId: 'object', positive: localMaskVersion === 'mediapipe-interactive-v3' && maskCorrectionMode ? Array.from({ length: 8 }, (_, index) => ({ x: 0.4 + index * 0.02, y: 0.3 })) : [{ x: 0.5, y: 0.3 }], negative: [{ x: 0.95, y: 0.95 }, ...(localMaskVersion === 'mediapipe-interactive-v3' && maskCorrectionMode ? [{ x: 0.9, y: 0.5 }] : [])] }, ...(maskCorrectionMode ? [{ entityId: 'neighbor', positive: [{ x: 0.9, y: 0.5 }], negative: [{ x: 0.95, y: 0.95 }, ...(localMaskVersion === 'mediapipe-interactive-v3' ? [{ x: 0.5, y: 0.3 }] : [])] }] : [])],
              ...(descriptor.outputSchema.properties.sourceStructure ? { sourceStructure: { version: localMaskVersion === 'mediapipe-interactive-v3' ? 'entity-structure-v2' : 'entity-structure-v1', parts: [{ partId: 'object-body', entityId: 'object', name: 'Visible rectangular body', ...(localMaskVersion === 'mediapipe-interactive-v3' ? {} : { seed: { x: 0.5, y: 0.3 } }) }, ...(maskCorrectionMode ? [{ partId: 'neighbor-body', entityId: 'neighbor', name: 'Separate block body', ...(localMaskVersion === 'mediapipe-interactive-v3' ? {} : { seed: { x: 0.9, y: 0.5 } }) }] : [])], relations: [] } } : {}) }
          : descriptor.outputSchema.properties.entities ? { ...(descriptor.outputSchema.properties.pointChecks ? { pointChecks: z.object({ usage: z.object({ positivePointPatches: z.array(z.object({ pointId: z.string(), entityId: z.string() })) }) }).parse(descriptor.input).usage.positivePointPatches.map(point => ({ pointId: point.pointId, result: 'inside', owner: { kind: 'entity', entityId: point.entityId } })) } : {}), entities: (maskCorrectionMode ? z.object({ usage: z.object({ auditEntityIds: z.array(z.string()) }) }).parse(descriptor.input).usage.auditEntityIds : ['object']).map(entityId => ({ entityId,
              result: maskCorrectionMode ? entityId === 'neighbor' || maskCorrectionMode === 'repair' && descriptor.input.requestId.includes(':mask-audit:1:') ? 'accepted' : 'missing-parts' : acceptLocalMasks ? 'accepted' : 'uncertain', reason: 'Independent scripted audit exercises local repair admission, not real visual accuracy.', ...(maskCorrectionMode || localMaskVersion === 'mediapipe-interactive-v3' ? { pixelEvidence: maskCorrectionMode && entityId !== 'neighbor' && !(maskCorrectionMode === 'repair' && descriptor.input.requestId.includes(':mask-audit:1:')) ? descriptor.outputSchema.properties.pointChecks ? z.object({ usage: z.object({ maskEvidenceSamples: z.array(z.object({ pointId: z.string(), entityId: z.string(), sourcePixel: z.object({ maskSelected: z.boolean() }) })) }) }).parse(descriptor.input).usage.maskEvidenceSamples.filter(sample => sample.entityId === entityId && !sample.sourcePixel.maskSelected).slice(0, 1).map(sample => ({ sampleId: sample.pointId, kind: 'missing-part', owner: { kind: 'entity', entityId } })) : [{ kind: 'missing-part', point: { x: 0.99, y: 0.99 } }] : [] } : {}),
              ...(maskCorrectionMode || localMaskVersion === 'mediapipe-interactive-v3' ? { correction: !maskCorrectionMode || entityId === 'neighbor' || maskCorrectionMode === 'none' || maskCorrectionMode === 'repair' && descriptor.input.requestId.includes(':mask-audit:1:') ? null : { roi: { x: 0.45, y: 0.25, width: 0.2, height: 0.2 }, positive: [{ x: 0.55, y: 0.35 }], negative: [] } } : {}) })) }
          : wallpaperFixtureResponse(descriptor, evidence, f.repository.list('imageVersion'))
        if (descriptor.outputSchema.properties.sourceType) {
          const compact = z.object({ imageVersionId: z.string(), sourceType: z.literal('still-life'), mode: z.enum(['single','group','uncertain']), sourceMedium: z.string(), subject: z.string(), objectRoles: z.unknown(), focalSubject: z.unknown(), truncations: z.unknown(), uncertainties: z.unknown(), backgroundBrief: z.unknown(), editPrompt: z.string(), segmentationPrompts: z.unknown(), sourceStructure: z.unknown().optional() }).parse(proposal)
          yield call('submit_wallpaper_evidence', { proposal: compact })
        } else {
        yield call('submit_wallpaper_evidence', { proposal })
        }
      } else {
        assert.ok(tools.includes('claim_wallpaper_task'))
        assert.ok(currentTaskId)
        yield call('claim_wallpaper_task', { taskId: currentTaskId })
      }
      yield { type: 'finish', reason: { kind: 'tool-calls' } }
    }
  }
  owner.baseUrl = new URL('../', import.meta.url).href
  await owner.plugin(Loader)
  await mountAgentLoopTestDependencies(owner, { workingDirectory: true })
  await mountAgentLoopTestHarness(owner)
  await owner.plugin(DefaultModel, { provider: 'fixture', model: 'vision' })
  await owner.plugin(AgentPresets, { default: 'standard' })
  await owner.effect(async () => owner.agentPresets.register({ id: 'standard', plugins: [] }))
  await owner.plugin(Typert)
  await owner.plugin(Storage)
  await owner.plugin(JsonStorage, { root: join(f.root, 'native-storage') })
  await owner.plugin(Domains, { backend: 'json' })
  await owner.plugin(Persistence, { root: join(f.root, 'sessions'), compression: 'none' })
  await owner.plugin(Credentials, { dshHome: f.root, watch: false })
  await owner.plugin(Connection)
  await owner.plugin(Commands)
  await owner.plugin(Attachments, { dshHome: f.root })
  await owner.plugin(FileUploads)
  await owner.plugin(WorkspaceRegistry)
  await owner.plugin(SessionQuery, { path: ':memory:', openAt: 'never' })
  await owner.plugin(SessionTitles, { fallbackMaxWords: 8, fallbackMaxBytes: 70, maxTitleBytes: 140 })
  await owner.plugin(Subagents)
  await owner.plugin(Spawn)
  await owner.plugin(RemoteAccess)
  await owner.plugin(TypertGatewayService)
  await owner.plugin(SessionController, { nativeOpen: false }).await()
  owner.effect(() => owner.llm.registerAdapter(['fixture'], new Adapter()))
  owner.on('tools/execute', async (exec, next) => {
    if (exec.name === 'execute_wallpaper_operation' && exec.agent?.session.header.parentSession) {
      const parent = hostSessions(owner.sessions).get(exec.agent.session.header.parentSession)
      if (parent) {
        const board = parent.snapshotEvents().reduce(wallpaperBatchAgentProjection.apply, wallpaperBatchAgentProjection.init(parent.header))
        const task = Object.values(board.tasks).find(task => task.childSessionId === exec.agent?.id && task.status === 'claimed')
        if (maskCorrectionMode === 'timeout' && task?.requestId.includes(':mediapipe:repair:')) await new Promise<never>((_resolve, reject) => { exec.signal.throwIfAborted(); exec.signal.addEventListener('abort', () => reject(exec.signal.reason), { once: true }) })
        if (task?.requestId.includes(':mediapipe')) {
          const importBytes = f.files.importBytes
          let imports = 0
          f.files.importBytes = async (...args) => {
            assert.equal(args[2], exec.signal, 'Mask and overlay imports must use the local operation cancellation signal')
            imports++
            return importBytes.apply(f.files, args)
          }
          try { const result = await next(); assert.ok(imports > 0); return result }
          finally { f.files.importBytes = importBytes }
        }
      }
    }
    return next()
  })
  owner.effect(() => owner.llm.registerImageProvider('autoflow-codex', {
    listModels: async () => [{ id: 'fixture-canvas', name: 'Local fixture canvas' }],
    listSources: async () => [{ id: 'fixture-subscription', name: 'Fixture subscription', available: true, models: [{ id: 'fixture-canvas', name: 'Local fixture canvas' }] }],
    generate: async () => { throw new Error('The worker must use the recoverable image task interface') },
    async start(request) {
      request.signal.throwIfAborted()
      assert.equal(generations.has(request.id), false, 'A saved image operation must not be generated twice')
      const reference = request.references[0]; assert.ok(reference)
      const canvas = await owner.attachments.readImage(reference)
      const pixels = await sharp(canvas.data).resize(1845, 3280, { fit: 'fill' }).flatten({ background: '#587181' }).png().toBuffer()
      images.push(request)
      const original = await owner.attachments.saveFile({ name: 'scripted-provider-canvas.png', data: pixels })
      const [preview] = await owner.attachments.saveImages([{ name: 'scripted-provider-canvas.png', mediaType: 'image/png', data: pixels }]); assert.ok(preview)
      const task: ImageGenerationTask = { id: request.id, provider: request.provider, model: request.model, taskId: brandString<ImageGenerationTaskId>('fixture-' + request.id), state: 'succeeded', images: [{ original, preview }] }
      generations.set(request.id, unknownGeneration ? { ...task, state: 'outcome-unknown', images: [] } : task)
      if (interruptGeneration) { interruptGeneration = false; interruptedOperation = request.id; return { ...task, state: 'sent', images: [] } }
      return task
    },
    async get(handle, options) {
      const task = generations.get(handle.id); if (!task) throw Object.assign(new Error('No fixture receipt yet'), { code: 'IMAGE_GENERATION_NOT_FOUND' })
      if (handle.id === interruptedOperation && options?.waitMs) {
        interruptedOperation = undefined
        const run = f.repository.list('run').find(run => run.status === 'running'); assert.ok(run)
        const root = owner.agents.get(brandString<SessionId>(wallpaperBatchAgentBindingSchema.parse(specOf(run).fixed.wallpaperBatchAgent).sessionId)); assert.ok(root)
        interruptedRoots.add(root.id)
        root.steer(createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'Isolated fixture: simulate a controller failure after the provider has saved its image.' }] }))
        const signal = options.signal; assert.ok(signal)
        await new Promise<never>((_resolve, reject) => { signal.throwIfAborted(); signal.addEventListener('abort', () => reject(signal.reason), { once: true }) })
      }
      return task
    },
  }))
  await owner.workspaceRegistry.create(f.root)
  f.host.llm = owner.llm; f.host.attachments = owner.attachments
  Object.assign(f.service.config.vision, { backend: 'native', provider: 'fixture', model: 'vision', reasoningEffort: 'medium', useModelDefaults: true })
  f.service.config.wallpaper.processing = resolveWallpaperProcessing(undefined, 'native')
  f.service.config.wallpaper.imageProvider = 'autoflow-codex'; f.service.config.wallpaper.imageModel = 'fixture-canvas'
  f.http.request = async () => { throw new Error('The native batch must not fall back to compatible HTTP or external image routes') }
  await f.service.initialize()
  await f.service.restoreWallpaperBatchAgents(owner)
  const source = await sharp(Buffer.from('<svg width="720" height="1280"><rect width="720" height="1280" fill="#587181"/><rect x="158.4" y="128" width="403.2" height="1024" fill="#e5a15c"/><path d="M170 200L540 300M170 400L540 500M170 600L540 700M170 800L540 900M170 1000L540 1100" stroke="#713d35" stroke-width="25"/></svg>')).png().toBuffer()
  const path = join(f.root, 'formal-native-original.png'); await writeFile(path, source)
  const v2Path = join(f.root, 'formal-native-two-objects.png')
  await writeFile(v2Path, await sharp(source).composite([{ input: await sharp({ create: { width: 86, height: 256, channels: 3, background: '#44cc66' } }).png().toBuffer(), left: 605, top: 512 }]).png().toBuffer())
  const input = { operationId: 'formal-native-preview', name: 'Isolated formal native preview', expansionTest: true, imageRoute: { imageProvider: 'autoflow-codex', imageSourceId: 'fixture-subscription', imageModel: 'fixture-canvas' }, source: { kind: 'local', files: [{ path, name: 'formal-native-original.png' }] } }
  const { runId } = z.object({ runId: z.string() }).parse(await f.action('direct-crop-start', input))
  await f.jobs.drain()
  const run = f.domain.require('run', runId), data = dataOf(run), fixed = specOf(run).fixed
  const state = wallpaperStateSchema.parse(data.checkpoint.wallpaper), item = state.items[0]
  assert.ok(item)
  assert.equal(run.status, 'completed', JSON.stringify(data.error))
  assert.equal(item.status, 'expansion-ready', JSON.stringify({ status: item.status, reason: item.reason, failedStep: item.failedStep, errorCode: item.errorCode }))
  const attempt = item.attempts[0]; assert.ok(attempt?.expansionPreview)
  assert.equal(fixed.expansionTest, true)
  assert.equal(attempt.expansionPreview.kind, 'expansion')
  assert.equal(images.length, 1)
  assert.equal(attempt.generation?.id, images[0]?.id)
  assert.equal(attempt.review, undefined); assert.equal(attempt.preResolutionReview, undefined); assert.equal(attempt.backgroundResolution, undefined)
  assert.equal(f.repository.list('selection').length, 0); assert.equal(f.repository.list('export').length, 0)
  const preview = f.domain.require('imageVersion', attempt.expansionPreview.imageVersionId)
  assert.deepEqual({ width: preview.geometry.width, height: preview.geometry.height }, { width: 1845, height: 3280 })
  assert.deepEqual(await readFile(path), source)
  assert.equal(data.budget.vision, requests.length, 'Physical main and child requests share the actual formal Run budget')
  assert.equal(data.budget.visionByRole?.main, requests.filter(request => request.sessionId === wallpaperBatchAgentBindingSchema.parse(fixed.wallpaperBatchAgent).sessionId).length)
  assert.equal(attempt.generationReceipt?.state, 'succeeded')
  assert.ok(attempt.generatedImageId)
  const binding = wallpaperBatchAgentBindingSchema.parse(fixed.wallpaperBatchAgent), rootId = brandString<SessionId>(binding.sessionId)
  assert.equal(binding.dispatchMode, 'host-direct-v1')
  using native = await owner.sessionQuery.observeSession(rootId)
  const board = native.events.reduce(wallpaperBatchAgentProjection.apply, wallpaperBatchAgentProjection.init(native.header))
  const tasks = Object.values(board.tasks)
  assert.equal(data.budget.visionByRole?.main, 0, 'Host-direct mode eliminates Main Agent LLM dispatch round trips')
  assert.ok(tasks.some(task => task.kind === 'evidence') && tasks.some(task => task.kind === 'operation'))
  assert.ok(tasks.every(task => task.status === 'completed' && task.childSessionId && task.commitCallId !== undefined && task.turn !== undefined))
  assert.ok(tasks.every(task => task.imageVersionId === item.imageVersionId && task.stage !== 'reviewing'))
  assert.ok(requests.every(request => request.sessionId !== binding.sessionId), 'Main session does not invoke LLM under host-direct-v1')
  assert.ok(requests.some(request => request.sessionId !== binding.sessionId && request.tools.includes('submit_wallpaper_evidence')))
  assert.ok(requests.every(request => !request.tools.includes('claim_wallpaper_task')), 'Pre-claimed workers skip claim_wallpaper_task')
  let nativeHeaders = native.events.filter(event => event.type === 'request/header').length
  let nativeResponses = native.events.filter(event => event.type === 'assistant/message' || event.type === 'assistant/attempt').length
  assert.equal(nativeResponses, requests.filter(request => request.sessionId === binding.sessionId).length)
  const canonical = f.repository.list('request').filter(request => request.runId === runId)
  assert.ok(canonical.length && canonical.every(request => request.state === 'committed'))
  const countedChildren = new Set<string>()
  for (const task of tasks) {
    assert.ok(task.childSessionId)
    if (task.kind === 'operation') {
      assert.equal(task.commitCallId, 'host-direct-operation')
      continue
    }
    using child = await owner.sessionQuery.observeSession(brandString<SessionId>(task.childSessionId))
    assert.equal(child.header.parentSession, rootId)
    assert.ok(child.events.some(event => event.type === 'tool/result' && event.data.message.source.callId === task.commitCallId))
    const responses = child.events.filter(event => event.type === 'assistant/message' || event.type === 'assistant/attempt').length
    assert.equal(responses, requests.filter(request => request.sessionId === task.childSessionId).length)
    if (!countedChildren.has(task.childSessionId)) {
      countedChildren.add(task.childSessionId)
      nativeHeaders += child.events.filter(event => event.type === 'request/header').length
      nativeResponses += responses
    }
    assert.ok(canonical.some(request => z.object({ metadata: z.object({ childSessionId: z.literal(task.childSessionId), commitCallId: z.literal(task.commitCallId) }) }).safeParse(request.data).success))
  }
  assert.equal(nativeResponses, requests.length)
  const beforeReplay = requests.length
  assert.deepEqual(await f.action('direct-crop-start', input), { runId })
  await f.jobs.drain()
  assert.equal(images.length, 1); assert.equal(requests.length, beforeReplay)
  t.diagnostic(JSON.stringify({ formalRun: runId, outcome: item.status, physicalRequests: requests.length, nativeHeaders, nativeResponses, reservedVision: data.budget.vision, nativeTasks: tasks.length, nativeChildren: countedChildren.size, imageGenerations: images.length, canonicalRequests: canonical.length, finishReceipt: true, externalCalls: 0 }))
  await t.test('full native direct crop reaches final review and qualification without expansionTest', async () => {
    const beforeImages = images.length
    const originalProcessing = f.service.config.wallpaper.processing
    f.service.config.wallpaper.processing = resolveWallpaperProcessing({ ...originalProcessing, sourceInspectionCoordinates: 'crop-local-grid-v2', sourceInspectionCoverage: 'full-strips-v1' }, 'native')
    const { expansionTest: _preview, ...fullInput } = input
    const completeInput = { ...fullInput, operationId: 'formal-native-complete', name: 'Isolated full native workflow' }
    const completeId = z.object({ runId: z.string() }).parse(await f.action('direct-crop-start', completeInput)).runId
    f.service.config.wallpaper.processing = originalProcessing
    await f.jobs.drain()
    const complete = f.domain.require('run', completeId), saved = dataOf(complete)
    const item = wallpaperStateSchema.parse(saved.checkpoint.wallpaper).items[0]; assert.ok(item)
    assert.equal(complete.status, 'completed', JSON.stringify(saved.error))
    const main = hostSessions(owner.sessions).get(brandString<SessionId>(wallpaperBatchAgentBindingSchema.parse(specOf(complete).fixed.wallpaperBatchAgent).sessionId)); assert.ok(main)
    const board = main.snapshotEvents().reduce(wallpaperBatchAgentProjection.apply, wallpaperBatchAgentProjection.init(main.header))
    assert.equal(item.status, 'passed', JSON.stringify({ reason: item.reason, errors: Object.values(board.tasks).filter(task => task.status === 'failed').map(task => task.error) }))
    assert.equal(images.length, beforeImages + 1)
    assert.match(images.at(-1)!.prompt,/安全区横向[\d.]+%–[\d.]+%、纵向[\d.]+%–[\d.]+%/)
    assert.match(images.at(-1)!.prompt,/现有完整可见轮廓在横向/)
    assert.ok(item.attempts.at(-1)?.review)
    assert.ok(f.repository.list('selection').some(row => row.runId === completeId && row.qualification === 'auto-qualified'))
    assert.equal(saved.budget.vision, requests.filter(row => row.runId === completeId).length)
    assert.equal(saved.budget.visionByRole?.other, 0)
    const beforeReplay = requests.length
    assert.deepEqual(await f.action('direct-crop-start', completeInput), { runId: completeId })
    await f.jobs.drain()
    assert.equal(requests.length, beforeReplay)
    const roles = saved.budget.visionByRole; assert.ok(roles)
    const modelInputs = f.repository.list('request').filter(row => row.runId === completeId).flatMap(row => {
      const bundle = z.object({ bundle: z.object({ inputText: z.string() }) }).safeParse(row.data)
      return bundle.success ? [z.object({ schemaLocation: z.string(), outputSchema: z.unknown().optional() }).parse(JSON.parse(bundle.data.bundle.inputText))] : []
    })
    assert.ok(modelInputs.length > 0)
    recorded.full = { status: item.status, explicitPositionedCoordinates: /现有完整可见轮廓在横向/.test(images.at(-1)!.prompt), generations: images.length - beforeImages, reviewed: !!item.attempts.at(-1)?.review, qualified: f.repository.list('selection').some(row => row.runId === completeId && row.qualification === 'auto-qualified'), expansionTest: specOf(complete).fixed.expansionTest === true, budgetBalanced: roles.main + roles.child + roles.other === saved.budget.vision, coordinates: specOf(complete).config.wallpaper.processing?.sourceInspectionCoordinates, coverage: specOf(complete).config.wallpaper.processing?.sourceInspectionCoverage, schemaToolOnly: modelInputs.every(input => input.schemaLocation === 'submission-tool-v1' && input.outputSchema === undefined), nativeAgentControls: wallpaperBatchAgentBindingSchema.parse(specOf(complete).fixed.wallpaperBatchAgent).nativeAgentControls }
    t.diagnostic(JSON.stringify({ workflow: 'full-native', physicalRequests: saved.budget.vision, roles: saved.budget.visionByRole, generation: 'synthetic', outcome: item.status }))
  })
  await t.test('native MediaPipe mask audit preserves local pixel evidence and blocks generation on uncertainty', { skip: process.env.VC_TEST_MEDIAPIPE !== '1' }, async () => {
    const previous = f.service.config.wallpaper.processing, beforeImages = images.length
    f.service.config.wallpaper.processing = resolveWallpaperProcessing({ ...previous, sourceSegmentation: { version: 'mediapipe-interactive-v1', browserChannel: 'chrome', timeoutMs: 60000, threshold: 0.5, maxPixels: 8000000 } }, 'native')
    try {
      const { expansionTest: _preview, ...complete } = input
      const id = z.object({ runId: z.string() }).parse(await f.action('direct-crop-start', { ...complete, operationId: 'formal-native-mediapipe', name: 'Isolated local-mask protocol' })).runId
      await f.jobs.drain()
      const run = f.domain.require('run', id), item = wallpaperStateSchema.parse(dataOf(run).checkpoint.wallpaper).items[0]; assert.ok(item)
      const segmentation = item.sourceSegmentation; assert.ok(segmentation?.review)
      const requests = f.repository.list('request').filter(request => request.runId === id).map(request => z.object({ bundle: z.object({ requestId: z.string() }) }).parse(request.data).bundle.requestId)
      const binding = wallpaperBatchAgentBindingSchema.parse(specOf(run).fixed.wallpaperBatchAgent)
      using native = await owner.sessionQuery.observeSession(brandString<SessionId>(binding.sessionId))
      const board = native.events.reduce(wallpaperBatchAgentProjection.apply, wallpaperBatchAgentProjection.init(native.header))
      const protocols = f.repository.list('request').filter(request => request.runId === id).map(request => z.object({ bundle: z.object({ promptVersion: z.string() }) }).parse(request.data).bundle.promptVersion).sort()
      const recorded = { localNativeOperation: Object.values(board.tasks).some(task => task.kind === 'operation' && task.requestId.endsWith(':mediapipe')), protocols, status: item.status, masks: segmentation.masks.length, audited: segmentation.review.entities.map(entity => entity.result),
        imageRequests: images.length - beforeImages, nativeMaskAudit: requests.some(request => request.endsWith(':mask-audit')), repeatedOutline: requests.some(request => request.includes(':source-outline:')),
        persistedMasks: segmentation.masks.every(mask => !!f.repository.get('imageVersion', mask.maskId) && !!f.repository.get('imageVersion', mask.overlayId)), runtimeVersion: segmentation.runtimeVersion }
      assert.deepEqual(recorded, JSON.parse(await readFile(new URL('expected/native-mediapipe-source.json', import.meta.url), 'utf8')))
    } finally { f.service.config.wallpaper.processing = previous }
  })
  await t.test('native local-mask completion reviews the delivery once without original-coordinate recalibration or super-resolution', { skip: process.env.VC_TEST_MEDIAPIPE !== '1' }, async () => {
    const previous = f.service.config.wallpaper.processing, beforeImages = images.length
    f.service.config.wallpaper.processing = resolveWallpaperProcessing({ ...previous, sourceSegmentation: { version: 'mediapipe-interactive-v1', browserChannel: 'chrome', timeoutMs: 60000, threshold: 0.5, maxPixels: 8000000 } }, 'native')
    acceptLocalMasks = true
    try {
      const { expansionTest: _preview, ...complete } = input
      const id = z.object({ runId: z.string() }).parse(await f.action('direct-crop-start', { ...complete, operationId: 'formal-native-mediapipe-complete', name: 'Isolated complete local-mask workflow' })).runId
      await f.jobs.drain()
      const run = f.domain.require('run', id), item = wallpaperStateSchema.parse(dataOf(run).checkpoint.wallpaper).items[0]; assert.ok(item)
      const attempt = item.attempts.at(-1); assert.ok(attempt?.outputId)
      const final = f.repository.get('imageVersion', attempt.outputId); assert.ok(final)
      const requests = f.repository.list('request').filter(request => request.runId === id).map(request => z.object({ bundle: z.object({ requestId: z.string(), operation: z.string(), promptVersion: z.string() }) }).parse(request.data).bundle)
      const recorded = { status: item.status, imageRequests: images.length - beforeImages, qualified: f.repository.list('selection').some(row => row.runId === id && row.qualification === 'auto-qualified'),
        reviewRequests: requests.filter(request => request.operation === 'wallpaper-review').length, repeatedOriginalMeasurements: requests.some(request => /source-outline|source-calibration/.test(request.requestId)),
        reviewProtocols: requests.filter(request => request.operation === 'wallpaper-review').map(request => request.promptVersion), finalDimensions: [final.geometry.width, final.geometry.height], learnedResolution: !!attempt.backgroundResolution || !!attempt.clarity?.enhancedOutputId }
      assert.equal(item.status, 'passed')
      assert.deepEqual(recorded, JSON.parse(await readFile(new URL('expected/native-mediapipe-complete.json', import.meta.url), 'utf8')))
    } finally { f.service.config.wallpaper.processing = previous; acceptLocalMasks = false }
  })
  await t.test('versioned mask correction preserves history and terminates by success, round allowance or missing new evidence', { skip: process.env.VC_TEST_MEDIAPIPE !== '1' }, async () => {
    const previous = f.service.config.wallpaper.processing, snapshot: unknown[] = []
    try {
      for (const mode of ['repair', 'exhaust', 'none', 'zero', 'timeout'] as const) {
        maskCorrectionMode = mode
        f.service.config.wallpaper.processing = resolveWallpaperProcessing({ ...previous, sourceSegmentation: { version: 'mediapipe-interactive-v2', browserChannel: 'chrome', repair: { maxRounds: mode === 'zero' ? 0 : 1, maxMs: mode === 'timeout' ? 1000 : 60000 } } }, 'native')
        const beforeImages = images.length, { expansionTest: _preview, ...complete } = input
        const id = z.object({ runId: z.string() }).parse(await f.action('direct-crop-start', { ...complete, source: { kind: 'local', files: [{ path: v2Path, name: 'two-independent-objects.png' }] }, operationId: `native-mask-correction-${mode}`, name: `Local mask correction ${mode}` })).runId
        await f.jobs.drain()
        const run = f.domain.require('run', id), item = wallpaperStateSchema.parse(dataOf(run).checkpoint.wallpaper).items[0]; assert.ok(item)
        const saved = item.sourceSegmentation; assert.ok(saved?.structure && saved.rounds)
        const binding = wallpaperBatchAgentBindingSchema.parse(specOf(run).fixed.wallpaperBatchAgent)
        assert.deepEqual(binding.nativeAgentControls, f.service.config.wallpaper.processing.nativeAgentControls)
        const rows = f.repository.list('request').filter(request => request.runId === id).map(request => z.object({ bundle: z.object({ requestId: z.string(), promptVersion: z.string() }) }).parse(request.data).bundle)
        assert.equal(saved.rounds.length, mode === 'repair' || mode === 'exhaust' ? 2 : 1)
        assert.equal(saved.repair?.stop, mode === 'repair' ? 'complete' : mode === 'timeout' ? 'time-limit' : mode === 'exhaust' || mode === 'zero' ? 'round-limit' : 'no-correction')
        const toolErrors: unknown[] = []
        if (item.status !== (mode === 'repair' ? 'passed' : 'needs-review')) {
          const main = hostSessions(owner.sessions).get(brandString<SessionId>(binding.sessionId)); assert.ok(main)
          const board = main.snapshotEvents().reduce(wallpaperBatchAgentProjection.apply, wallpaperBatchAgentProjection.init(main.header))
          for (const childId of new Set(Object.values(board.tasks).flatMap(task => task.childSessionId ? [task.childSessionId] : []))) toolErrors.push(await (async () => {
        using observation = await owner.sessionQuery.observeSession(brandString<SessionId>(childId), { signal: t.signal, projectionMode: 'none' })
return observation.events.flatMap(event => event.type === 'tool/result' && event.data.message.isError ? event.data.message.content.flatMap(part => part.type === 'text' ? [part.text.slice(0,1200)] : []) : [])

      })())
        }
        assert.equal(item.status, mode === 'repair' ? 'passed' : 'needs-review', JSON.stringify({ reason: item.reason, toolErrors }))
        assert.equal(images.length - beforeImages, mode === 'repair' ? 1 : 0)
        assert.ok(saved.rounds[0]?.audit?.entities.some(entity => entity.result === 'missing-parts'))
        assert.ok(saved.rounds.every(round => round.changedEntityIds.every(id => saved.structure?.parts.some(part => part.entityId === id))))
        const neighbor = saved.rounds[0]?.masks.find(mask => mask.entityId === 'neighbor'); assert.ok(neighbor)
        assert.equal(saved.masks.find(mask => mask.entityId === 'neighbor')?.maskId, neighbor.maskId)
        assert.equal(saved.rounds[0]?.audit?.entities.find(entity => entity.entityId === 'neighbor')?.result, 'accepted')
        assert.ok(saved.rounds.slice(1).every(round => !round.changedEntityIds.includes('neighbor') && round.audit?.entities.every(entity => entity.entityId !== 'neighbor')))
        assert.deepEqual(saved.rounds[0]?.prompts[0]?.positive, [{ x: 0.5, y: 0.3 }])
        if (mode === 'repair' || mode === 'exhaust') assert.deepEqual(saved.rounds[1]?.prompts[0]?.positive, [{ x: 0.5, y: 0.3 }, { x: 0.55, y: 0.35 }])
        snapshot.push({ mode, status: item.status, rounds: saved.rounds.length, stop: saved.repair?.stop, imageRequests: images.length - beforeImages,
          overviewCalls: rows.filter(row => row.promptVersion === 'wallpaper-segmentation-plan-v2').length, audits: rows.filter(row => row.promptVersion === 'wallpaper-segmentation-audit-v2').length,
          repeatedCoordinateStages: rows.some(row => /source-outline|source-calibration/.test(row.requestId)), retainedFirstFailure: saved.rounds[0]?.audit?.entities.find(entity => entity.entityId === 'object')?.result, retainedAcceptedNeighbor: true, partOwners: saved.structure.parts.map(part => `${part.partId}:${part.entityId}`), changedEntities: saved.rounds.map(round => round.changedEntityIds), auditedEntities: saved.rounds.map(round => round.audit?.entities.map(entity => entity.entityId) ?? []) })
      }
      assert.deepEqual(snapshot, JSON.parse(await readFile(new URL('expected/native-mediapipe-repair.json', import.meta.url), 'utf8')))
    } finally { f.service.config.wallpaper.processing = previous; maskCorrectionMode = undefined }
  })
  await t.test('version 3 saturated prompts repair through native agents and reach final acceptance', { skip: process.env.VC_TEST_MEDIAPIPE !== '1' }, async () => {
    const previous = f.service.config.wallpaper.processing, beforeImages = images.length
    acceptLocalMasks = true; localMaskVersion = 'mediapipe-interactive-v3'; maskCorrectionMode = 'repair'
    f.service.config.wallpaper.processing = resolveWallpaperProcessing({ ...previous, sourceSegmentation: { version: 'mediapipe-interactive-v3', browserChannel: 'chrome', auditView: { version: 'focused-v1', entitiesPerRequest: 1, frameContactTolerancePixels: 1 }, repair: { maxRounds: 1, maxMs: 60000 } } }, 'native')
    try {
      const { expansionTest: _preview, ...complete } = input
      const id = z.object({ runId: z.string() }).parse(await f.action('direct-crop-start', { ...complete, source: { kind: 'local', files: [{ path: v2Path, name: 'two-independent-objects.png' }] }, operationId: 'native-mask-evidence-v3', name: 'Versioned semantic and point evidence' })).runId
      await f.jobs.drain()
      const run = f.domain.require('run', id), item = wallpaperStateSchema.parse(dataOf(run).checkpoint.wallpaper).items[0]; assert.ok(item)
      const binding = wallpaperBatchAgentBindingSchema.parse(specOf(run).fixed.wallpaperBatchAgent)
      const main = hostSessions(owner.sessions).get(brandString<SessionId>(binding.sessionId)); assert.ok(main)
      const board = main.snapshotEvents().reduce(wallpaperBatchAgentProjection.apply, wallpaperBatchAgentProjection.init(main.header))
      const errors: unknown[] = []
      if (item.status !== 'passed') for (const childId of new Set(Object.values(board.tasks).flatMap(task => task.childSessionId ? [task.childSessionId] : []))) errors.push(await (async () => {
        using observation = await owner.sessionQuery.observeSession(brandString<SessionId>(childId), { signal: t.signal, projectionMode: 'none' })
return observation.events.flatMap(event => event.type === 'tool/result' && event.data.message.isError ? event.data.message.content.flatMap(part => part.type === 'text' ? [part.text.slice(0,1800)] : []) : [])

      })())
      assert.equal(item.status, 'passed', JSON.stringify({ reason: item.reason, code: item.errorCode, errors }))
      assert.equal(item.sourceSegmentation?.version, 'mediapipe-interactive-v3')
      assert.equal(item.sourceSegmentation?.structure?.version, 'entity-structure-v2')
      assert.equal(item.sourceSegmentation?.rounds?.length, 2)
      assert.equal(item.sourceSegmentation?.rounds?.[1]?.prompts[0]?.positive.length, 8)
      assert.deepEqual(item.sourceSegmentation?.rounds?.[1]?.changedEntityIds, ['object'])
      assert.equal(item.sourceSegmentation?.masks.find(mask => mask.entityId === 'neighbor')?.maskId, item.sourceSegmentation?.rounds?.[0]?.masks.find(mask => mask.entityId === 'neighbor')?.maskId)
      assert.equal(images.length - beforeImages, 1)
      assert.equal(f.repository.list('request').filter(row => row.runId === id && z.object({ bundle: z.object({ operation: z.literal('wallpaper-review') }) }).safeParse(row.data).success).length, 1)
      assert.deepEqual({ status: item.status, identityVersion: item.sourceSegmentation.identityVersion, graph: item.sourceSegmentation.structure.version, rounds: item.sourceSegmentation.rounds.length, initialAuditRequests: item.sourceSegmentation.rounds[0]?.audit?.requestIds.length, retainedCandidateMasks: item.sourceSegmentation.masks.every(mask => !!mask.candidateMaskId), explicitPointOwners: item.sourceSegmentation.rounds.every(round => round.audit?.pointChecks?.every(check => check.owner?.kind === 'entity')), pixelEvidenceRecorded: item.sourceSegmentation.rounds.every(round => round.audit?.entities.every(entity => !!entity.pixelEvidence)), sampleBoundDefects: item.sourceSegmentation.rounds.some(round => round.audit?.entities.some(entity => entity.pixelEvidence?.some(claim => !!claim.sampleId))), generations: images.length - beforeImages, reviewRequests: 1 }, JSON.parse(await readFile(new URL('expected/native-mask-evidence-v3.json', import.meta.url), 'utf8')))
    } finally { f.service.config.wallpaper.processing = previous; acceptLocalMasks = false; localMaskVersion = 'mediapipe-interactive-v2'; maskCorrectionMode = undefined }
  })
  await t.test('formal pause reaches the real native execution stop-disposition callback', async () => {
    const beforeImages = images.length
    pauseNextEvidence = true
    const pausedId = z.object({ runId: z.string() }).parse(await f.action('direct-crop-start', { ...input, operationId: 'formal-native-pause', name: 'Isolated native pause' })).runId
    await pauseEntered.promise
    await f.action('wallpaper-control', { runId: pausedId, command: 'pause' })
    await f.jobs.drain()
    const paused = f.domain.require('run', pausedId), saved = dataOf(paused)
    assert.equal(paused.status, 'paused')
    assert.equal(saved.autoResume, false)
    assert.equal(saved.budget.vision, requests.filter(request => request.runId === pausedId).length)
    const pausedBinding = wallpaperBatchAgentBindingSchema.parse(specOf(paused).fixed.wallpaperBatchAgent)
    using stopped = await owner.sessionQuery.observeSession(brandString<SessionId>(pausedBinding.sessionId))
    const stoppedBoard = stopped.events.reduce(wallpaperBatchAgentProjection.apply, wallpaperBatchAgentProjection.init(stopped.header))
    const cancelledTasks = Object.values(stoppedBoard.tasks).filter(task => task.status === 'cancelled')
    assert.ok(cancelledTasks.length)
    assert.ok(cancelledTasks.every(task => task.stopDisposition === 'paused'), 'A missing real Run stop callback would incorrectly mark this work cancelled')
    assert.equal(images.length, beforeImages)
  })
  await t.test('native calls have no quota while preserving the saved configured count and physical accounting', async () => {
    const beforeImages = images.length
    f.service.config.limits.maxVisionCalls = 14
    try {
      const { expansionTest: _preview, ...fullInput } = input
      const id = z.object({ runId: z.string() }).parse(await f.action('direct-crop-start', { ...fullInput, operationId: 'formal-native-budget', name: 'Isolated closure budget' })).runId
      await f.jobs.drain()
      const run = f.domain.require('run', id), saved = dataOf(run)
      const items = wallpaperStateSchema.parse(saved.checkpoint.wallpaper).items
      assert.equal(items.length, 1)
      for (const item of items) {
        assert.equal(item.status, 'passed', item.reason)
        assert.equal(item.edits, 1)
        assert.ok(item.attempts.at(-1)?.generation)
      }
      assert.equal(images.length, beforeImages + 1)
      assert.equal(specOf(run).config.limits.maxVisionCalls, 14)
      assert.equal(modelCallLimit(specOf(run)), null)
      assert.equal(saved.budget.vision, requests.filter(request => request.runId === id).length)
      recorded.budget = { generations: images.length - beforeImages, edits: items.reduce((sum, item) => sum + item.edits, 0), frozenLimit: specOf(run).config.limits.maxVisionCalls, limit: modelCallLimit(specOf(run)), actualCountBalanced: saved.budget.vision === requests.filter(request => request.runId === id).length }
    } finally { f.service.config.limits.maxVisionCalls = 160 }
  })
  for (const unknown of [false, true]) await t.test((unknown ? 'an unknown provider outcome remains explicitly unknown' : 'a completed provider image survives a controller failure') + ' without another generation', async () => {
    const beforeImages = images.length
    interruptGeneration = true
    unknownGeneration = unknown
    const { expansionTest: _preview, ...fullInput } = input
    const id = z.object({ runId: z.string() }).parse(await f.action('direct-crop-start', { ...fullInput, operationId: `formal-native-lost-receipt-${unknown}`, name: 'Isolated provider receipt recovery' })).runId
    await f.jobs.drain()
    const run = f.domain.require('run', id), saved = dataOf(run)
    const item = wallpaperStateSchema.parse(saved.checkpoint.wallpaper).items[0]; assert.ok(item)
    const attempt = item.attempts.at(-1); assert.ok(attempt)
    assert.equal(images.length, beforeImages + 1)
    assert.equal(attempt.generationReceipt?.state, unknown ? 'outcome-unknown' : 'succeeded')
    assert.equal(wallpaperGenerationOutcomeUnknown(item), unknown)
    if (unknown) {
      assert.equal(attempt.generatedImageId, undefined)
      assert.equal(item.status, 'technical-failed')
    } else {
      assert.ok(attempt.generatedImageId)
      assert.ok(f.domain.require('imageVersion', attempt.generatedImageId).blob)
      assert.equal(item.status, 'needs-review', JSON.stringify({ reason: item.reason, code: item.errorCode }))
      assert.equal(item.failedStep, 'rendering')
    }
    assert.equal(attempt.review, undefined)
    assert.equal(f.repository.list('selection').some(row => row.runId === id), false)
    recorded[unknown ? 'unknown' : 'received'] = { state: attempt.generationReceipt?.state, status: item.status, savedImage: !!attempt.generatedImageId, unknown: wallpaperGenerationOutcomeUnknown(item), generations: images.length - beforeImages, qualified: f.repository.list('selection').some(row => row.runId === id) }
    if (!unknown) {
      const originalSpec = specOf(run)
      interruptedRoots.delete(wallpaperBatchAgentBindingSchema.parse(originalSpec.fixed.wallpaperBatchAgent).sessionId)
      const retry = z.object({ runId: z.string() }).parse(await f.action('wallpaper-continue', { runId: id, operationId: 'explicit-recover-saved-provider-image', retryImage: { imageVersionId: item.imageVersionId, revision: attempt.revision, step: 'rendering' } }))
      await f.jobs.drain()
      const recovered = wallpaperStateSchema.parse(dataOf(f.domain.require('run', retry.runId)).checkpoint.wallpaper).items[0]; assert.ok(recovered)
      assert.equal(recovered.status, 'passed', JSON.stringify({ reason: recovered.reason, code: recovered.errorCode }))
      assert.equal(images.length, beforeImages + 1, 'Explicit recovery composes and reviews the already saved provider image without another start')
      assert.deepEqual(specOf(f.domain.require('run', id)), originalSpec)
      recorded.recovery = { status: recovered.status, newGenerations: images.length - beforeImages - 1, preservedFrozenSpec: true }
    }
  })
  assert.deepEqual(recorded, JSON.parse(await readFile(new URL('expected/native-wallpaper-full-flow.json', import.meta.url), 'utf8')))
})
