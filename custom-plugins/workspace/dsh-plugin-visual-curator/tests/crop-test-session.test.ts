import { hostSessions } from './helpers/host-sessions.ts'
/** Uses real native turns, image upload admission, workspace storage and Session restart. */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { setImmediate as nextEventLoop } from 'node:timers/promises'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import { mountAgentLoopTestHarness, mountAgentLoopTestDependencies } from '@deepseek-ai/dsh-agent-loop-testkit'
import DefaultModel from '@deepseek-ai/dsh-agent-default-model'
import AgentPresets from '@deepseek-ai/dsh-agent-preset-registry'
import { brandString } from '@deepseek-ai/dsh-brand'
import { LlmAdapter, type GenerateOptions, type StreamChunk } from '@deepseek-ai/dsh-llm'
import { type ToolCallId } from '@deepseek-ai/dsh-llm/types'
import RemoteAccess from '@deepseek-ai/dsh-api-remote-access'
import { ModelController } from '@deepseek-ai/dsh-api-settings-controller'
import SessionController from '@deepseek-ai/dsh-api-session-controller'
import type { SessionRequestId } from '@deepseek-ai/dsh-api-session-controller/types'
import type { SessionId } from '@deepseek-ai/dsh-session'
import { TypertGatewayService } from '@deepseek-ai/dsh-api-gateway'
import Attachments from '@deepseek-ai/dsh-attachment-local'
import FileUploads from '@deepseek-ai/dsh-client-file-upload'
import * as Connection from '@deepseek-ai/dsh-client-connection'
import Commands from '@deepseek-ai/dsh-commands'
import * as ImageOffload from '@deepseek-ai/dsh-compaction-image-offload'
import Credentials from '@deepseek-ai/dsh-credentials-local'
import Typert from '@deepseek-ai/dsh-typert-registry'
import Storage from '@deepseek-ai/dsh-storage'
import * as JsonStorage from '@deepseek-ai/dsh-storage-json'
import * as Domains from '@deepseek-ai/dsh-storage-domain'
import * as Persistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import SessionQuery from '@deepseek-ai/dsh-session-query-sqlite'
import WorkspaceRegistry from '@deepseek-ai/dsh-workspace'
import { defineTool } from '@deepseek-ai/dsh-tools'
import sharp from 'sharp'
import { createCropTestSessions, CROP_TEST_TOOL } from '../src/host/native-crop-test-session.ts'
import { CROP_TEST_PRESET, EXPANSION_TEST_PRESET, EXPANSION_TEST_REQUEST_PREFIX } from '../src/host/crop-test-session-state.ts'
import type { CropTestProposal } from '../src/shared/crop-test.ts'

test('native workflow reuses crop tool receipts and exact expansion replies across restart', { timeout: 30000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'curator-native-crop-'))
  const receipts: { sessionId: string; requestId: string; turn: number; proposal: CropTestProposal }[] = []
  const calls: { model: string; tools: string[]; images: number }[] = []
  const proposals = new Set<string>()
  const interruptedRequestStarted = Promise.withResolvers<void>()
  const expansionStarted = Promise.withResolvers<void>()
  const finishExpansion = Promise.withResolvers<void>()
  const cancellationEntered = Promise.withResolvers<void>(), cancellationAborted = Promise.withResolvers<void>(), finishCancellation = Promise.withResolvers<void>()
  const expansionText = '{"observed":"visible subject within the planned area"}'
  let ctx: Context | undefined
  class Adapter extends LlmAdapter {
    override async resolveModel(provider: string, id: string) {
      return { provider, id, name: id, inputModalities: [id === 'vision' ? 'image' as const : 'text' as const], context: { contextWindow: 100000 } }
    }
    override async listModels(provider: string) { return Promise.all(['text', 'vision'].map(id => this.resolveModel(provider, id))) }
    async *stream(options: GenerateOptions): AsyncGenerator<StreamChunk> {
      const user = options.messages.findLast(message => message.role === 'user' && 'source' in message && message.source.kind === 'user' && 'rpcId' in message.source)
      const images = options.messages.flatMap(message => message.content).filter(part => part.type === 'image' && part.offloaded !== true).length
      calls.push({ model: options.model, tools: options.tools?.map(tool => tool.name) ?? [], images })
      const text = user?.content.find(part => part.type === 'text')?.text
      if (text?.includes('restart this turn')) {
        const signal = options.signal
        assert.ok(signal)
        interruptedRequestStarted.resolve()
        if (!signal.aborted) await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }))
        yield { type: 'finish', reason: { kind: 'stop' } }
        return
      }
      if (text?.includes('Plan this expansion')) {
        if (text.includes('after steering')) {
          expansionStarted.resolve()
          await finishExpansion.promise
        }
        yield { type: 'reasoning-delta', index: 0, text: 'Separate provider reasoning.' }
        yield { type: 'text-delta', index: 1, text: expansionText }
        yield { type: 'finish', reason: { kind: 'stop' } }
        return
      }
      if (!text || text.includes('text-only reply') || proposals.has(text)) {
        yield { type: 'text-delta', index: 0, text: 'No tool call.' }
        yield { type: 'finish', reason: { kind: 'stop' } }
        return
      }
      proposals.add(text)
      yield { type: 'tool-call-delta', index: 0, id: brandString<ToolCallId>(`crop-tool-${calls.length}`), name: CROP_TEST_TOOL, argumentsDelta: JSON.stringify({
        kind: 'crop', left: 0, top: 0, width: 369, summary: 'Centered subject with clear margins.',
        subjectRegions: [{ name: 'subject', role: 'subject', safetyClass: 'general', rect: { x: 0.3, y: 0.3, width: 0.4, height: 0.4 } }],
      }) }
      yield { type: 'finish', reason: { kind: 'tool-calls' } }
    }
  }
  async function mount() {
    const owner = new Context()
    ctx = owner
    owner.baseUrl = new URL('../', import.meta.url).href
    await owner.plugin(Loader)
    await mountAgentLoopTestDependencies(owner, { workingDirectory: true })
    await mountAgentLoopTestHarness(owner)
    await owner.plugin(ImageOffload)
    await owner.plugin(DefaultModel, { provider: 'fixture', model: 'text' })
    await owner.plugin(AgentPresets, { default: 'standard' })
    await owner.effect(async () => owner.agentPresets.register({ id: 'standard', plugins: [] }))
    await owner.plugin(Typert)
    await owner.plugin(Storage)
    await owner.plugin(JsonStorage, { root: join(directory, 'storage') })
    await owner.plugin(Domains, { backend: 'json' })
    await owner.plugin(Persistence, { root: join(directory, 'sessions'), compression: 'none' })
    await owner.plugin(Credentials, { dshHome: directory, watch: false })
    await owner.plugin(Connection)
    await owner.plugin(Commands)
    await owner.plugin(Attachments, { dshHome: directory })
    await owner.plugin(FileUploads)
    await owner.plugin(WorkspaceRegistry)
    await owner.plugin(SessionQuery, { path: ':memory:', openAt: 'never' })
    await owner.plugin(RemoteAccess)
    await owner.plugin(TypertGatewayService)
    await owner.plugin(ModelController)
    const controller = owner.plugin(SessionController)
    await controller.await()
    assert.ok(owner.get('sessionController'), `Session Controller dependencies: ${JSON.stringify(Object.keys(controller.inject).filter(name => owner.get(name) === undefined))}`)
    owner.effect(() => owner.llm.registerAdapter(['fixture'], new Adapter()))
    owner.effect(() => owner.tools.register(defineTool({ name: 'unrelated_tool', description: 'Unrelated tool.', parameters: {},
      output: { schema: { type: 'boolean' }, render: () => [] }, execute: async () => true,
    })))
    const sessions = await createCropTestSessions(owner, async ({ sessionId, requestId, turn, proposal }) => { receipts.push({ sessionId, requestId, turn, proposal }) })
    assert.ok(sessions)
    return { owner, sessions }
  }
  try {
    const initial = await mount(), workspace = await initial.owner.workspaceRegistry.create(directory)
    const alternate = await initial.owner.workspaceRegistry.create(await mkdtemp(join(directory, 'workspace-')))
    await initial.owner.workspaceRegistry.setDefault(alternate.id)
    const vision = { backend: 'native' as const, model: 'vision', provider: 'fixture' }, signal = AbortSignal.timeout(20000)
    const options = await initial.sessions.options(vision, signal)
    assert.equal(options.defaultWorkspaceId, alternate.id)
    assert.equal((await initial.sessions.preflight({}, vision, signal)).workspaceId, alternate.id)
    assert.deepEqual(options.defaultModel, { model: 'vision', provider: 'fixture' })
    assert.deepEqual(options.models.map(model => model.model), ['vision'])
    const binding = { ...await initial.sessions.preflight({ workspaceId: workspace.id }, vision, signal), sessionId: randomUUID() }
    const image = { name: 'source.png', mime: 'image/png', bytes: await sharp({ create: { width: 8, height: 8, channels: 3, background: '#df8c87' } }).png().toBuffer() }
    async function run(runtime: Awaited<ReturnType<typeof mount>>, requestId: string, prompt: string) {
      const ending = Promise.withResolvers<void>()
      const stop = runtime.owner.on('session/event', (session, event) => {
        if (session.id === binding.sessionId && event.type === 'turn/end') ending.resolve()
      })
      try {
        await runtime.sessions.submit(binding, requestId, prompt, [image], signal)
        await ending.promise
        assert.equal(await runtime.sessions.reconcile(binding, requestId, signal), 'completed')
      } finally { stop() }
    }
    await initial.sessions.ensure(binding, signal)
    await run(initial, 'vc-crop:one', 'Crop the attached image.')
    await initial.sessions.submit(binding, 'vc-crop:interrupted', 'Please restart this turn.', [image], signal)
    await interruptedRequestStarted.promise
    assert.equal(await initial.sessions.reconcile(binding, 'vc-crop:interrupted', signal), 'running')
    await initial.owner.fiber.dispose()
    const restored = await mount()
    await restored.sessions.ensure(binding, signal)
    assert.equal(await restored.sessions.reconcile(binding, 'vc-crop:interrupted', signal), 'interrupted')
    await restored.sessions.submit(binding, 'vc-crop:interrupted', 'Do not duplicate the accepted native request.', [image], signal)
    await run(restored, 'vc-crop:two', 'Crop the next attached image.')
    await run(restored, 'vc-crop:three', 'Provide a text-only reply.')
    const listed = await restored.owner.sessionController.list({}, signal)
    assert.deepEqual(listed.items.map(item => [item.sessionId, item.projections?.values.agentPreset]), [[binding.sessionId, CROP_TEST_PRESET]])
    assert.deepEqual(receipts.map(({ sessionId, requestId, turn }) => [sessionId, requestId, turn]), [
      [binding.sessionId, 'vc-crop:one', 1], [binding.sessionId, 'vc-crop:two', 3],
    ])
    assert.deepEqual(calls, Array.from({ length: 4 }, () => ({ model: 'vision', tools: [CROP_TEST_TOOL], images: 1 })))
    assert.equal((await restored.owner.modelController.catalog()).default.model, 'text')
    assert.ok(restored.owner.tools.get('unrelated_tool'))
    assert.equal(restored.owner.tools.get(CROP_TEST_TOOL), undefined)

    const expansion = { ...binding, sessionId: randomUUID(), kind: 'expansion' as const }
    const expansionId = brandString<SessionId>(expansion.sessionId)
    const requestId = `${EXPANSION_TEST_REQUEST_PREFIX}${randomUUID()}`
    await restored.sessions.ensure(expansion, signal)
    assert.equal(await restored.sessions.nextRequestId(expansion, requestId, signal), requestId)
    await restored.owner.sessionController.selectModel({ sessionId: expansionId, provider: 'fixture', model: 'text' })
    assert.deepEqual(await restored.sessions.ask(expansion, requestId, 'Plan this expansion.', [image], signal), { text: expansionText, turn: 1 })
    assert.deepEqual(calls.at(-1), { model: 'vision', tools: [], images: 1 })

    const ordinaryTurn = Promise.withResolvers<void>()
    const stop = restored.owner.on('session/event', (session, event) => {
      if (session.id === expansionId && event.type === 'turn/end') ordinaryTurn.resolve()
    })
    try {
      await restored.owner.sessionController.prompt({
        sessionId: expansionId, requestId: brandString<SessionRequestId>(randomUUID()), mode: 'queue',
        content: [{ type: 'text', text: 'Provide a text-only reply.' }],
      }, signal)
      await ordinaryTurn.promise
    } finally { stop() }
    const beforeReplay = calls.length
    await restored.owner.fiber.dispose()
    const replayed = await mount()
    await replayed.sessions.ensure(expansion, signal)
    assert.equal(await replayed.sessions.reconcile(expansion, requestId, signal), 'completed')
    assert.deepEqual(await replayed.sessions.ask(expansion, requestId, 'Must return the exact previous automation turn.', [], signal), { text: expansionText, turn: 1 })
    assert.equal(calls.length, beforeReplay)
    const expanded = (await replayed.owner.sessionController.list({}, signal)).items.find(item => item.sessionId === expansionId)
    assert.equal(expanded?.projections?.values.agentPreset, EXPANSION_TEST_PRESET)
    const mixedRequestId = `${EXPANSION_TEST_REQUEST_PREFIX}${randomUUID()}`
    const mixed = assert.rejects(replayed.sessions.ask(expansion, mixedRequestId, 'Plan this expansion after steering.', [image], signal), /did not complete for this image/)
    await expansionStarted.promise
    try {
      assert.equal(await replayed.sessions.nextRequestId(expansion, mixedRequestId, signal), mixedRequestId)
      await replayed.owner.sessionController.prompt({
        sessionId: expansionId, requestId: brandString<SessionRequestId>(randomUUID()), mode: 'steer',
        content: [{ type: 'text', text: 'Provide a text-only reply.' }],
      }, signal)
    } finally { finishExpansion.resolve() }
    await mixed
    assert.equal(await replayed.sessions.reconcile(expansion, mixedRequestId, signal), 'failed')
    const retryId = await replayed.sessions.nextRequestId(expansion, mixedRequestId, signal)
    assert.ok(retryId.startsWith(`${mixedRequestId}:retry:`))
    assert.equal((await replayed.sessions.ask(expansion, retryId, 'Plan this expansion again.', [image], signal)).text, expansionText)
    assert.equal(await replayed.sessions.nextRequestId(expansion, mixedRequestId, signal), retryId)
    assert.equal(receipts.length, 2)
    await replayed.sessions.ensure(binding, signal)
    const cropAgent = replayed.owner.agents.get(brandString<SessionId>(binding.sessionId))
    assert.ok(cropAgent)
    const stopCancellationProbe = replayed.owner.on('agent/turn-stopping', async ({ agent, signal }) => {
      if (agent !== cropAgent) return
      cancellationEntered.resolve()
      if (!signal.aborted) await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }))
      cancellationAborted.resolve()
      await finishCancellation.promise
    })
    try {
      await replayed.sessions.submit(binding, 'vc-crop:cancel-wait', 'Crop this image before cancellation.', [image], signal)
      await cancellationEntered.promise
      let cancellationDone = false
      const cancellation = replayed.sessions.cancel(binding).then(() => { cancellationDone = true })
      await cancellationAborted.promise
      assert.equal(await hostSessions(replayed.owner.sessions).flush(cropAgent.session), true)
      await nextEventLoop()
      assert.equal(cancellationDone, false, 'A persisted Session does not mean its active turn finished')
      assert.notEqual(cropAgent.status, 'idle')
      finishCancellation.resolve()
      await cancellation
      assert.equal(cropAgent.status, 'idle')
    } finally { finishCancellation.resolve(); stopCancellationProbe() }
  } finally {
    finishCancellation.resolve()
    await ctx?.fiber.dispose()
    await rm(directory, { recursive: true, force: true })
  }
})
