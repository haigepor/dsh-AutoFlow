/** Pre-claimed native coordinator and host-direct modes preserve 1-turn pre-claimed children and local operations. */
import assert from 'node:assert/strict'
import { mkdtemp, rm, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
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
import * as Connection from '@deepseek-ai/dsh-client-connection'
import FileUploads from '@deepseek-ai/dsh-client-file-upload'
import Commands from '@deepseek-ai/dsh-commands'
import Credentials from '@deepseek-ai/dsh-credentials-local'
import { LlmAdapter, type ReasoningEffortId, type GenerateOptions, type StreamChunk } from '@deepseek-ai/dsh-llm'
import { type ToolCallId } from '@deepseek-ai/dsh-llm/types'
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
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session'
import sharp from 'sharp'
import { z } from 'zod'
import { createNativeWallpaperBatchAgent, wallpaperBatchAgentProjection, type WallpaperBatchAgentRequest, type WallpaperBatchModelRequest } from '../src/host/native-wallpaper-batch-agent.ts'
import { configureSharpLimits, withSharpRenderSlot } from '../src/media/sharp-limits.ts'

async function mountTestRuntime(directory: string, adapter: LlmAdapter) {
  const owner = new Context()
  owner.baseUrl = new URL('../', import.meta.url).href
  await owner.plugin(Loader)
  await mountAgentLoopTestDependencies(owner, { workingDirectory: true })
  await mountAgentLoopTestHarness(owner)
  await owner.plugin(DefaultModel, { provider: 'fixture', model: 'vision' })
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
  await owner.plugin(SessionTitles, { fallbackMaxWords: 8, fallbackMaxBytes: 70, maxTitleBytes: 140 })
  await owner.plugin(Subagents, { maxActiveSubagents: 4 })
  await owner.plugin(Spawn)
  await owner.plugin(RemoteAccess)
  await owner.plugin(TypertGatewayService)
  await owner.plugin(SessionController, { nativeOpen: false }).await()
  owner.effect(() => owner.llm.registerAdapter(['fixture'], adapter))
  const workspace = await owner.workspaceRegistry.create(directory)
  await owner.workspaceRegistry.setDefault(workspace.id)
  return owner
}

async function makeEvidenceRequest(tag: string, r: number): Promise<WallpaperBatchAgentRequest> {
  const bytes = await withSharpRenderSlot(async () => new Uint8Array(await sharp({ create: { width: 12, height: 16, channels: 3, background: { r, g: 120, b: 180 } } }).png().toBuffer()))
  return {
    descriptor: {
      requestId: `req-${tag}`, operation: 'wallpaper-plan', provider: 'fixture', model: 'vision',
      declaredModelVersion: null, replayLimitation: null, promptVersion: 'wallpaper-plan-v17', schemaVersion: 1,
      reasoningEffort: 'high', instructions: `Inspect ${tag}. 观察结束后只调用一次structured_output提交完整对象，不返回普通正文。 Return one JSON object matching the supplied schema, without Markdown fences or surrounding prose.`, inputText: `input-tag=${tag}`,
      images: [{ imageVersionId: `img-${tag}`, digest: `digest-${tag}`, mime: 'image/png', role: 'wallpaper-original' }],
      maxOutputTokens: 2048, temperature: 0,
    },
    images: [{ imageVersionId: `img-${tag}`, digest: `digest-${tag}`, mime: 'image/png', bytes, role: 'wallpaper-original' }],
    outputSchema: {
      type: 'object',
      required: ['proposal'],
      additionalProperties: false,
      properties: {
        proposal: {
          type: 'object',
          required: ['tag', 'imageName'],
          additionalProperties: false,
          properties: { tag: { type: 'string', const: tag }, imageName: { type: 'string', const: `img-${tag}` } },
        },
      },
    },
    imageVersionId: `img-${tag}`,
    imageIndex: 1,
    stage: 'planning',
    label: `图片 1 · ${tag}`,
    nativeEvidenceFormatRetries: 2,
  }
}

test('a reused visual worker resets explicit effort back to the model default', { timeout: 60_000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'curator-effort-reset-'))
  const observed: string[] = [], children = new Set<string>()
  class Adapter extends LlmAdapter {
    override async resolveModel(provider: string, id: string) { return { provider, id, name: id, inputModalities: ['image' as const], context: { contextWindow: 100000 },
      reasoning: { efforts: ['low', 'medium', 'high'].map(effort => ({ id: brandString<ReasoningEffortId>(effort), name: effort })), defaultEffort: brandString<ReasoningEffortId>('medium') } } }
    override async listModels(provider: string) { return [await this.resolveModel(provider, 'vision')] }
    async *stream(options: GenerateOptions): AsyncGenerator<StreamChunk> {
      const text = options.messages.flatMap(message => message.content).filter(part => part.type === 'text').map(part => part.text).join('\n')
      const tag = /input-tag=([\w-]+)/.exec(text)?.[1]; assert.ok(tag)
      assert.equal(options.reasoningEffort, tag === 'effort-default' ? 'medium' : tag.slice('effort-'.length))
      observed.push(tag)
      yield { type: 'tool-call-delta', index: 0, id: brandString<ToolCallId>('submit-' + tag), name: 'submit_wallpaper_evidence', argumentsDelta: JSON.stringify({ proposal: { tag, imageName: 'img-' + tag } }) }
      yield { type: 'finish', reason: { kind: 'tool-calls' } }
    }
  }
  const owner = await mountTestRuntime(directory, new Adapter())
  t.after(async () => { await owner.fiber.dispose(); await rm(directory, { recursive: true, force: true }) })
  const batch = await createNativeWallpaperBatchAgent(owner); assert.ok(batch)
  const signal = AbortSignal.timeout(50_000)
  const binding = await batch.preflight({ backend: 'native', provider: 'fixture', model: 'vision' }, 1, signal, undefined, undefined, undefined, 'host-direct-v1')
  await batch.ensure(binding, 'Effort reset', signal)
  for (const effort of ['high', 'low', 'default']) {
    const request = await makeEvidenceRequest('effort-' + effort, 80)
    const { reasoningEffort: _effort, ...descriptor } = request.descriptor
    request.descriptor = { ...descriptor, ...(effort === 'default' ? {} : { reasoningEffort: effort }) }
    await batch.ask(binding, request, signal, async raw => { const meta = z.object({ childSessionId: z.string().optional() }).parse(raw); if (meta.childSessionId) children.add(meta.childSessionId) })
  }
  await batch.release(binding, signal, { summarize: false })
  assert.deepEqual(observed, ['effort-high', 'effort-low', 'effort-default'])
  assert.equal(children.size, 1)
})

test('preclaimed-coordinator-v1 uses native main delegation with pre-claimed 1-turn high-effort children, local operations, and restores main effort on release', { timeout: 60_000 }, async t => {
  configureSharpLimits()
  assert.equal(sharp.concurrency(), 2)
  const directory = await mkdtemp(join(tmpdir(), 'curator-preclaimed-coord-'))
  const modelCalls: WallpaperBatchModelRequest[] = []
  const seenChildSessions = new Set<string>()
  const mainDispatched = new Set<string>()
  let callCounter = 0
  let task2PlainTextInjected = false
  let mainSubagentCalls = 0
  let mainReuseCalls = 0
  let mainSummaryCalls = 0

  class Adapter extends LlmAdapter {
    override async resolveModel(provider: string, id: string) {
      return {
        provider, id, name: id, inputModalities: ['image' as const], context: { contextWindow: 100000 },
        reasoning: { efforts: ['low', 'medium', 'high'].map(effort => ({ id: brandString<ReasoningEffortId>(effort), name: effort })), defaultEffort: brandString<ReasoningEffortId>('medium') },
      }
    }
    override async listModels(provider: string) { return [await this.resolveModel(provider, 'vision')] }
    async *stream(options: GenerateOptions): AsyncGenerator<StreamChunk> {
      callCounter++
      const tools = options.tools?.map(tool => tool.name) ?? []
      const text = options.messages.flatMap(message => message.content).filter(part => part.type === 'text').map(part => part.text).join('\n')

      // Main coordinator session (has finish_wallpaper_batch and native delegation tools)
      if (tools.includes('finish_wallpaper_batch')) {
        assert.equal(options.reasoningEffort, 'low', 'Main coordinator turns must run at fast low effort.')
        const releaseId = /releaseId=([\w-]+)/.exec(text)?.[1]
        if (releaseId) {
          mainSummaryCalls++
          assert.ok(text.includes('"batchSummary"'), 'Expected structured batchSummary payload at final release.')
          yield { type: 'text-delta', index: 0, text: '本批次 4 项规划与 1 项本地扩图已全部完成。' }
          yield { type: 'tool-call-delta', index: 1, id: brandString<ToolCallId>(`finish-${callCounter}`), name: 'finish_wallpaper_batch', argumentsDelta: JSON.stringify({ releaseId }) }
          yield { type: 'finish', reason: { kind: 'tool-calls' } }
          return
        }
        const boardSchema = z.object({
          capacity: z.object({ running: z.number(), limit: z.number() }),
          tasks: z.array(z.object({
            taskId: z.string(), status: z.string(), label: z.string(),
            reusableChildren: z.array(z.object({ childSessionId: z.string() })).optional(),
          })),
        })
        const jsonBlocks = options.messages.flatMap(message => message.content)
          .flatMap(part => part.type === 'text' && part.text.trim().startsWith('{') ? [part.text] : [])
        let board: z.infer<typeof boardSchema> | undefined
        for (let i = jsonBlocks.length - 1; i >= 0; i--) {
          try {
            const parsed: unknown = JSON.parse(jsonBlocks[i]!)
            const wrapped = z.object({ dispatchSnapshot: boardSchema }).safeParse(parsed)
            if (wrapped.success) { board = wrapped.data.dispatchSnapshot; break }
            const direct = boardSchema.safeParse(parsed)
            if (direct.success) { board = direct.data; break }
          } catch { /* ignore non-board JSON */ }
        }
        if (!board) {
          yield { type: 'text-delta', index: 0, text: '等待任务板状态更新。' }
          yield { type: 'finish', reason: { kind: 'stop' } }
          return
        }
        const slots = Math.max(0, board.capacity.limit - board.capacity.running)
        const ready = board.tasks.filter(task => task.status === 'ready' && !mainDispatched.has(task.taskId)).slice(0, slots)
        if (!ready.length) {
          yield { type: 'text-delta', index: 0, text: '当前并发已满，等待子智能体完成通知。' }
          yield { type: 'finish', reason: { kind: 'stop' } }
          return
        }
        const usedReuse = new Set<string>()
        yield { type: 'text-delta', index: 0, text: `正在并行分派 ${ready.map(row => row.label).join('、')}。` }
        let idx = 1
        for (const task of ready) {
          mainDispatched.add(task.taskId)
          const reuse = task.reusableChildren?.find(candidate => !usedReuse.has(candidate.childSessionId))
          if (reuse) {
            usedReuse.add(reuse.childSessionId)
            mainReuseCalls++
            yield { type: 'tool-call-delta', index: idx++, id: brandString<ToolCallId>(`send-${callCounter}-${idx}`), name: 'send_message', argumentsDelta: JSON.stringify({ agent: reuse.childSessionId, message: `请处理 taskId=${task.taskId}（${task.label}）。` }) }
          } else if (tools.includes('subagent')) {
            mainSubagentCalls++
            yield { type: 'tool-call-delta', index: idx++, id: brandString<ToolCallId>(`spawn-${callCounter}-${idx}`), name: 'subagent', argumentsDelta: JSON.stringify({ description: task.label, prompt: `请处理 taskId=${task.taskId}（${task.label}）。` }) }
          } else {
            mainDispatched.delete(task.taskId)
          }
        }
        yield { type: 'finish', reason: { kind: idx > 1 ? 'tool-calls' : 'stop' } }
        return
      }

      // Pre-claimed child worker session
      assert.equal(options.reasoningEffort, 'high', 'Child visual inspection workers must strictly run at user-selected high effort.')
      assert.equal(tools.includes('claim_wallpaper_task'), false, 'Pre-claimed children must not see claim_wallpaper_task.')
      assert.equal(tools.includes('submit_wallpaper_evidence'), true, 'Pre-claimed children immediately see submit_wallpaper_evidence on turn 1.')
      assert.ok(options.sessionId)
      seenChildSessions.add(options.sessionId)
      assert.equal(text.includes('Return one JSON object matching the supplied schema, without Markdown fences or surrounding prose.'), false, 'Conflicting HTTP-JSON instruction must be rewritten for native tool submission.')
      assert.equal(text.includes('structured_output'), false, 'Legacy structured_output tool name must be rewritten to submit_wallpaper_evidence.')
      const images = options.messages.flatMap(message => message.content).filter(part => part.type === 'image')
      assert.equal(images.length, 1, 'Each pre-claimed child turn receives only the current task image attachment.')
      const taskLabel = /input-tag=([\w-]+)/.exec(text)?.[1]
      assert.ok(taskLabel, `Expected input-tag in pre-claimed prompt: ${text.slice(0, 200)}`)
      const args = { proposal: { tag: taskLabel, imageName: images[0]!.attachment.name } }
      // Simulate the red-fox bug on task-2: raw JSON text without invoking submit_wallpaper_evidence.
      if (taskLabel === 'task-2' && !task2PlainTextInjected) {
        task2PlainTextInjected = true
        yield { type: 'text-delta', index: 0, text: JSON.stringify(args) }
        yield { type: 'finish', reason: { kind: 'stop' } }
        return
      }
      yield { type: 'tool-call-delta', index: 0, id: brandString<ToolCallId>(`submit-${callCounter}`), name: 'submit_wallpaper_evidence', argumentsDelta: JSON.stringify(args) }
      yield { type: 'finish', reason: { kind: 'tool-calls' } }
    }
  }

  const owner = await mountTestRuntime(directory, new Adapter())
  t.after(async () => {
    await owner.fiber.dispose()
    await rm(directory, { recursive: true, force: true })
  })

  const batchAgents = await createNativeWallpaperBatchAgent(owner)
  assert.ok(batchAgents)
  const signal = AbortSignal.timeout(50_000)
  const binding = await batchAgents.preflight(
    { backend: 'native', provider: 'fixture', model: 'vision', reasoningEffort: 'high' },
    2,
    signal,
    undefined,
    { coordination: { maxTokens: 4096, temperature: 0, reasoningEffort: 'low' }, operation: { maxTokens: 1024, temperature: 0, reasoningEffort: 'low' } },
    undefined,
    'preclaimed-coordinator-v1',
  )
  assert.equal(binding.dispatchMode, 'preclaimed-coordinator-v1')
  await batchAgents.ensure(binding, 'Preclaimed coordinator test batch', signal, async req => { modelCalls.push(req) })
  const mainAgent = owner.agents.get(brandString<SessionId>(binding.sessionId))
  assert.ok(mainAgent)
  assert.equal(mainAgent.model.current()?.reasoningEffort, 'low', 'During active coordination, Main Agent uses fast low effort.')

  const results = await Promise.all([
    batchAgents.ask(binding, await makeEvidenceRequest('task-1', 40), signal),
    batchAgents.ask(binding, await makeEvidenceRequest('task-2', 80), signal),
    batchAgents.ask(binding, await makeEvidenceRequest('task-3', 120), signal),
    batchAgents.ask(binding, await makeEvidenceRequest('task-4', 160), signal),
  ])
  const parsed = results.map(row => z.object({ proposal: z.object({ tag: z.string(), imageName: z.string() }) }).parse(row).proposal)
  assert.deepEqual(parsed, [
    { tag: 'task-1', imageName: 'img-task-1' },
    { tag: 'task-2', imageName: 'img-task-2' },
    { tag: 'task-3', imageName: 'img-task-3' },
    { tag: 'task-4', imageName: 'img-task-4' },
  ])

  // Local operation executes in Host with 0 LLM calls and replays idempotently.
  let opRuns = 0
  const opResult = await batchAgents.perform(binding, { requestId: 'op-gen-1', stage: 'rendering', label: '图片 1 · 扩图', summary: 'Generate expansion.' }, signal, async () => {
    opRuns++
    return { generated: true }
  })
  assert.deepEqual(opResult, { generated: true })
  const replayed = await batchAgents.perform(binding, { requestId: 'op-gen-1', stage: 'rendering', label: '图片 1 · 扩图', summary: 'Generate expansion.' }, signal, async () => {
    opRuns++
    return { generated: false }
  })
  assert.deepEqual(replayed, { generated: true })
  assert.equal(opRuns, 1)

  await batchAgents.release(binding, signal)

  // Verify native main delegation, pre-claimed 1-turn children, non-surface bookkeeping, and restored high effort.
  assert.equal(mainAgent.model.current()?.reasoningEffort, 'high', 'After release settles, Main Agent picker restores to user-selected high effort.')
  assert.equal(task2PlainTextInjected, true)
  assert.equal(mainSubagentCalls, 2, 'Main Agent spawns 2 native children via real subagent tool calls.')
  assert.equal(mainReuseCalls, 2, 'Main Agent reuses idle workers via real send_message tool calls.')
  assert.equal(mainSummaryCalls, 1, 'Main Agent writes final native summary and calls finish_wallpaper_batch.')
  assert.equal(modelCalls.filter(req => req.role === 'child').length, 5, 'Expected 5 child calls (4 tasks + 1 NO_TOOL_CALL recovery on task-2, 0 claim calls).')
  assert.equal(modelCalls.filter(req => req.role === 'child').every(req => req.phase === 'execution'), true, 'Every child call executes directly without a claim turn.')
  assert.ok(seenChildSessions.size <= 2, `Expected worker reuse within maxActiveSubagents=2, observed ${seenChildSessions.size} sessions.`)
  const mainEvents = mainAgent.session.snapshotEvents()
  const nonWakingContextRows = mainEvents.filter(event => event.type === 'user/message' && event.surfaceOp === 'append' && event.data.source.kind === 'visual-curator-batch' && ['binding', 'execution-started', 'dispatched', 'claimed', 'completed', 'failed', 'worker-controls', 'main-controls'].includes(event.data.source.update.kind))
  assert.equal(nonWakingContextRows.length, 0, 'Non-waking machine state updates must stay in non-surface plugin records instead of polluting chat with context-injection rows.')
  assert.ok(mainEvents.some(event => event.type === 'tool/call' && event.data.name === 'subagent'), 'Main transcript must record real subagent tool calls for native UI process grouping.')
})

test('host-direct-v1 retains zero-coordinator dispatch with pre-claimed children and final summary for historical sessions', { timeout: 60_000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'curator-host-direct-'))
  const modelCalls: WallpaperBatchModelRequest[] = []
  let mainSummaryCalls = 0
  let callCounter = 0

  class Adapter extends LlmAdapter {
    override async resolveModel(provider: string, id: string) {
      return {
        provider, id, name: id, inputModalities: ['image' as const], context: { contextWindow: 100000 },
        reasoning: { efforts: ['low', 'medium', 'high'].map(effort => ({ id: brandString<ReasoningEffortId>(effort), name: effort })), defaultEffort: brandString<ReasoningEffortId>('medium') },
      }
    }
    override async listModels(provider: string) { return [await this.resolveModel(provider, 'vision')] }
    async *stream(options: GenerateOptions): AsyncGenerator<StreamChunk> {
      callCounter++
      const tools = options.tools?.map(tool => tool.name) ?? []
      const text = options.messages.flatMap(message => message.content).filter(part => part.type === 'text').map(part => part.text).join('\n')
      if (tools.includes('finish_wallpaper_batch')) {
        mainSummaryCalls++
        const releaseId = /releaseId=([\w-]+)/.exec(text)?.[1]
        assert.ok(releaseId)
        yield { type: 'text-delta', index: 0, text: '历史直派模式汇总完成。' }
        yield { type: 'tool-call-delta', index: 1, id: brandString<ToolCallId>(`hd-fin-${callCounter}`), name: 'finish_wallpaper_batch', argumentsDelta: JSON.stringify({ releaseId }) }
        yield { type: 'finish', reason: { kind: 'tool-calls' } }
        return
      }
      const images = options.messages.flatMap(message => message.content).filter(part => part.type === 'image')
      const taskLabel = /input-tag=([\w-]+)/.exec(text)?.[1]
      assert.ok(taskLabel)
      yield { type: 'tool-call-delta', index: 0, id: brandString<ToolCallId>(`hd-sub-${callCounter}`), name: 'submit_wallpaper_evidence', argumentsDelta: JSON.stringify({ proposal: { tag: taskLabel, imageName: images[0]!.attachment.name } }) }
      yield { type: 'finish', reason: { kind: 'tool-calls' } }
    }
  }

  const owner = await mountTestRuntime(directory, new Adapter())
  t.after(async () => {
    await owner.fiber.dispose()
    await rm(directory, { recursive: true, force: true })
  })

  const batchAgents = await createNativeWallpaperBatchAgent(owner)
  assert.ok(batchAgents)
  const signal = AbortSignal.timeout(50_000)
  const binding = await batchAgents.preflight({ backend: 'native', provider: 'fixture', model: 'vision', reasoningEffort: 'high' }, 2, signal, undefined, undefined, undefined, 'host-direct-v1')
  await batchAgents.ensure(binding, 'Host-direct compat batch', signal, async req => { modelCalls.push(req) })
  const result = await batchAgents.ask(binding, await makeEvidenceRequest('hd-1', 60), signal)
  assert.deepEqual(result, { proposal: { tag: 'hd-1', imageName: 'img-hd-1' } })
  await batchAgents.release(binding, signal)
  const root = owner.agents.get(brandString<SessionId>(binding.sessionId))
  assert.ok(root)
  const view = owner.sessionProjections.snapshot(root.session).values.visualCuratorBatchAgent
  assert.ok(view)
  const expected: unknown = JSON.parse(await readFile(new URL('./fixtures/native-execution.expected.json', import.meta.url), 'utf8'))
  assert.deepEqual(view.map(({ label, stage, status, imageVersionId, imageIndex, turn }) => ({ label, stage, status, imageVersionId, imageIndex, turn })), expected)
  const savedTask = view[0]
  assert.ok(savedTask?.childSessionId)
  await using childLog = await owner.sessionPersistence.open(brandString<SessionId>(savedTask.childSessionId), 'read')
  const child = await childLog.read()
  assert.ok(child.events.some(event => event.type === 'assistant/message' && event.data.turn === savedTask.turn))
  assert.equal(owner.sessionProjections.snapshot(root.session, owner.sessionProjections.summaryKeys()).values.visualCuratorBatchAgent, undefined)
  const definition = wallpaperBatchAgentProjection
  const events = root.session.snapshotEvents()
  const prefix = events.slice(0, Math.floor(events.length / 2)).reduce<z.infer<typeof definition.stateSchema>>((state, event) => definition.apply(state, event), definition.init(root.session.header))
  const restored = definition.stateSchema.parse(JSON.parse(JSON.stringify(prefix)))
  const replayed = events.slice(Math.floor(events.length / 2)).reduce((state, event) => definition.apply(state, event), restored)
  assert.deepEqual(definition.wire.view(replayed), view)
  assert.equal(definition.wire.view({ ...replayed, userRevision: replayed.userRevision + 1 }), definition.wire.view(replayed))
  assert.equal(mainSummaryCalls, 1)
  assert.equal(modelCalls.filter(req => req.role === 'child').length, 1)
})

test('visual-search-v1 with host-direct-v1 dispatches without main turns, hides dispatch tool, and isolates per-task onRequest', { timeout: 60_000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'curator-search-host-direct-'))
  const ensureCalls: WallpaperBatchModelRequest[] = []
  const taskACalls: WallpaperBatchModelRequest[] = []
  const taskBCalls: WallpaperBatchModelRequest[] = []
  let mainPreReleaseCalls = 0
  let mainSummaryCalls = 0
  let summaryHadSkillPrompt = false
  let summaryTools: string[] = []
  let callCounter = 0

  class Adapter extends LlmAdapter {
    override async resolveModel(provider: string, id: string) {
      return {
        provider, id, name: id, inputModalities: ['image' as const], context: { contextWindow: 100000 },
        reasoning: { efforts: ['low', 'medium', 'high'].map(effort => ({ id: brandString<ReasoningEffortId>(effort), name: effort })), defaultEffort: brandString<ReasoningEffortId>('medium') },
      }
    }
    override async listModels(provider: string) { return [await this.resolveModel(provider, 'vision')] }
    async *stream(options: GenerateOptions): AsyncGenerator<StreamChunk> {
      callCounter++
      const tools = options.tools?.map(tool => tool.name) ?? []
      const text = options.messages.flatMap(message => message.content).filter(part => part.type === 'text').map(part => part.text).join('\n')
      if (tools.includes('finish_visual_batch')) {
        mainSummaryCalls++
        summaryTools = tools
        const systemText = [options.system ?? '', ...options.messages.filter(message => message.role === 'system').flatMap(message => message.content).filter(part => part.type === 'text').map(part => part.text)].join('\n')
        summaryHadSkillPrompt = systemText.includes('visual-search-coordination')
        const releaseId = /releaseId=([\w-]+)/.exec(text)?.[1]
        assert.ok(releaseId)
        yield { type: 'text-delta', index: 0, text: '找图直派汇总完成。' }
        yield { type: 'tool-call-delta', index: 1, id: brandString<ToolCallId>(`shd-fin-${callCounter}`), name: 'finish_visual_batch', argumentsDelta: JSON.stringify({ releaseId }) }
        yield { type: 'finish', reason: { kind: 'tool-calls' } }
        return
      }
      if (!tools.includes('submit_visual_evidence')) {
        mainPreReleaseCalls++
        throw new Error(`Unexpected main turn before release; tools=${tools.join(',')}`)
      }
      const images = options.messages.flatMap(message => message.content).filter(part => part.type === 'image')
      const taskLabel = /input-tag=([\w-]+)/.exec(text)?.[1]
      assert.ok(taskLabel)
      yield { type: 'tool-call-delta', index: 0, id: brandString<ToolCallId>(`shd-sub-${callCounter}`), name: 'submit_visual_evidence', argumentsDelta: JSON.stringify({ proposal: { tag: taskLabel, imageName: images[0]!.attachment.name } }) }
      yield { type: 'finish', reason: { kind: 'tool-calls' } }
    }
  }

  const owner = await mountTestRuntime(directory, new Adapter())
  t.after(async () => {
    await owner.fiber.dispose()
    await rm(directory, { recursive: true, force: true })
  })

  const batchAgents = await createNativeWallpaperBatchAgent(owner)
  assert.ok(batchAgents)
  const signal = AbortSignal.timeout(50_000)
  const preflighted = await batchAgents.preflight({ backend: 'native', provider: 'fixture', model: 'vision', reasoningEffort: 'high' }, 2, signal, undefined, undefined, undefined, 'host-direct-v1')
  const binding = {
    ...preflighted,
    protocol: 'visual-search-v1' as const,
    skills: [{ name: 'visual-search-coordination', content: 'SKILL: call dispatch_visual_task via visual-search-coordination' }],
  }
  await batchAgents.ensure(binding, 'Search host-direct batch', signal, async req => { ensureCalls.push(req) })

  const [resA, resB] = await Promise.all([
    batchAgents.ask(binding, await makeEvidenceRequest('shd-a', 60), signal),
    batchAgents.ask(binding, { ...await makeEvidenceRequest('shd-b', 61), stage: 'reviewing' }, signal),
  ])
  assert.deepEqual(resA, { proposal: { tag: 'shd-a', imageName: 'img-shd-a' } })
  assert.deepEqual(resB, { proposal: { tag: 'shd-b', imageName: 'img-shd-b' } })

  await batchAgents.release(binding, signal)
  assert.equal(mainPreReleaseCalls, 0)
  assert.equal(mainSummaryCalls, 1)
  assert.equal(summaryHadSkillPrompt, false)
  assert.ok(!summaryTools.includes('dispatch_visual_task'))
  assert.ok(!summaryTools.includes('list_visual_tasks'))
  assert.ok(summaryTools.includes('finish_visual_batch'))
  assert.equal(ensureCalls.filter(req => req.role === 'child').length, 2)
  assert.equal(ensureCalls.filter(req => req.role === 'main').length, 1)

  // Shared analysis coordinator with sharedAccounting isolates per-task onRequest callbacks.
  const sharedBase = await batchAgents.preflight({ backend: 'native', provider: 'fixture', model: 'vision', reasoningEffort: 'high' }, 2, signal, undefined, undefined, undefined, 'host-direct-v1')
  const sharedBinding = { ...sharedBase, protocol: 'visual-search-v1' as const }
  await batchAgents.ensure(sharedBinding, 'Shared isolated accounting batch', signal, async () => {}, undefined, { sharedAccounting: true })
  const [sharedA, sharedB] = await Promise.all([
    batchAgents.ask(sharedBinding, await makeEvidenceRequest('shd-sa', 62), signal, undefined, undefined, async req => { taskACalls.push(req) }),
    batchAgents.ask(sharedBinding, await makeEvidenceRequest('shd-sb', 63), signal, undefined, undefined, async req => { taskBCalls.push(req) }),
  ])
  assert.deepEqual(sharedA, { proposal: { tag: 'shd-sa', imageName: 'img-shd-sa' } })
  assert.deepEqual(sharedB, { proposal: { tag: 'shd-sb', imageName: 'img-shd-sb' } })
  await batchAgents.release(sharedBinding, signal, { summarize: false })
  assert.equal(taskACalls.filter(req => req.role === 'child').length, 1)
  assert.equal(taskBCalls.filter(req => req.role === 'child').length, 1)
})

test('Host-direct retrieval reports running progress, resumes paused work and replays completed work without another execution', { timeout: 60_000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'curator-search-direct-resume-'))
  class Adapter extends LlmAdapter {
    override async resolveModel(provider: string, id: string) { return { provider, id, name: id, inputModalities: ['image' as const], context: { contextWindow: 100000 } } }
    override async listModels(provider: string) { return [await this.resolveModel(provider, 'vision')] }
    async *stream(): AsyncGenerator<StreamChunk> { throw new Error('A Host retrieval must not invoke the main model.') }
  }
  const owner = await mountTestRuntime(directory, new Adapter())
  t.after(async () => { await owner.fiber.dispose(); await rm(directory, { recursive: true, force: true }) })
  const agents = await createNativeWallpaperBatchAgent(owner)
  assert.ok(agents)
  const lifetime = AbortSignal.timeout(50_000), pause = new AbortController()
  const binding = { ...await agents.preflight({ backend: 'native', provider: 'fixture', model: 'vision' }, 2, lifetime, undefined, undefined, undefined, 'host-direct-v1'), protocol: 'visual-search-v1' as const }
  const request = { requestId: 'source-page-1', stage: 'retrieving', label: 'Source page', summary: 'Retrieve one frozen page.' }
  const phases: string[] = []
  const metadata = async (raw: import('../src/shared/model.ts').Json) => { phases.push(z.object({ phase: z.string() }).parse(raw).phase) }
  const execution = { runId: 'search-resume', resumePausedTasks: false, stopDisposition: () => 'paused' as const }
  await agents.ensure(binding, 'Paused source retrieval', pause.signal, undefined, execution)
  const started = Promise.withResolvers<void>()
  const pending = agents.perform(binding, request, pause.signal, async signal => {
    started.resolve()
    await new Promise<void>((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }))
    return null
  }, metadata)
  const stopped = assert.rejects(pending)
  await started.promise; pause.abort(new Error('Paused by the owning Run.')); await stopped
  await agents.ensure(binding, 'Resumed source retrieval', lifetime, undefined, { ...execution, resumePausedTasks: true })
  let executions = 0
  const execute = async () => { executions++; return { retrieved: 1 } }
  assert.deepEqual(await agents.perform(binding, request, lifetime, execute, metadata), { retrieved: 1 })
  assert.deepEqual(await agents.perform(binding, request, lifetime, execute, metadata), { retrieved: 1 })
  assert.equal(executions, 1)
  assert.deepEqual(phases, ['running', 'running', 'settled'])
  await agents.release(binding, lifetime, { summarize: false })
})

test('plugin reload stops tracked children without draining a still-live host root agent', { timeout: 60_000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'curator-plugin-reload-'))
  let blockFirstChild = true
  const firstChildStarted = Promise.withResolvers<void>()
  let callCounter = 0

  class Adapter extends LlmAdapter {
    override async resolveModel(provider: string, id: string) {
      return {
        provider, id, name: id, inputModalities: ['image' as const], context: { contextWindow: 100000 },
        reasoning: { efforts: ['low', 'medium', 'high'].map(effort => ({ id: brandString<ReasoningEffortId>(effort), name: effort })), defaultEffort: brandString<ReasoningEffortId>('medium') },
      }
    }
    override async listModels(provider: string) { return [await this.resolveModel(provider, 'vision')] }
    async *stream(options: GenerateOptions): AsyncGenerator<StreamChunk> {
      callCounter++
      const text = options.messages.flatMap(message => message.content).filter(part => part.type === 'text').map(part => part.text).join('\n')
      const tools = (options.tools ?? []).map(tool => tool.name)
      if (tools.includes('finish_visual_batch')) {
        const releaseId = /releaseId=([\w-]+)/.exec(text)?.[1]
        assert.ok(releaseId)
        yield { type: 'tool-call-delta', index: 0, id: brandString<ToolCallId>(`reload-fin-${callCounter}`), name: 'finish_visual_batch', argumentsDelta: JSON.stringify({ releaseId }) }
        yield { type: 'finish', reason: { kind: 'tool-calls' } }
        return
      }
      const tag = /input-tag=([\w-]+)/.exec(text)?.[1]
      assert.ok(tag)
      if (tag === 'reload-a' && blockFirstChild) {
        blockFirstChild = false
        firstChildStarted.resolve()
        await new Promise<void>((_resolve, reject) => {
          if (options.signal?.aborted) reject(options.signal.reason)
          else options.signal?.addEventListener('abort', () => reject(options.signal?.reason), { once: true })
        })
      }
      const images = options.messages.flatMap(message => message.content).filter(part => part.type === 'image')
      yield { type: 'tool-call-delta', index: 0, id: brandString<ToolCallId>(`reload-sub-${callCounter}`), name: 'submit_visual_evidence', argumentsDelta: JSON.stringify({ proposal: { tag, imageName: images[0]!.attachment.name } }) }
      yield { type: 'finish', reason: { kind: 'tool-calls' } }
    }
  }

  const owner = await mountTestRuntime(directory, new Adapter())
  t.after(async () => { await owner.fiber.dispose(); await rm(directory, { recursive: true, force: true }) })
  const signal = AbortSignal.timeout(50_000)

  // First plugin instance: start an in-flight child, then unload the plugin while the host root Agent stays resident.
  const firstScope = owner.plugin(function visualCuratorFirst() {})
  const firstAgents = await createNativeWallpaperBatchAgent(firstScope.ctx)
  assert.ok(firstAgents)
  const binding = {
    ...await firstAgents.preflight({ backend: 'native', provider: 'fixture', model: 'vision' }, 2, signal, undefined, undefined, undefined, 'host-direct-v1'),
    protocol: 'visual-search-v1' as const,
  }
  const execution = { runId: 'reload-run', resumePausedTasks: false, stopDisposition: () => 'paused' as const }
  await firstAgents.ensure(binding, 'Reloadable host-direct batch', signal, undefined, execution)
  const reqA = await makeEvidenceRequest('reload-a', 70)
  const inflight = assert.rejects(firstAgents.ask(binding, reqA, signal), /service stopped|aborted/i)
  await firstChildStarted.promise

  await firstScope.dispose()
  await inflight

  const rootAgent = owner.agents.get(brandString<SessionId>(binding.sessionId))
  assert.ok(rootAgent, 'Host-owned root agent should remain resident across plugin reload')
  assert.equal(owner.subagents.capacityOf(rootAgent).running, 0, 'Owned child activation should be disposed on plugin unload')

  // Second plugin instance: rebind the exact same live root Agent, resume the interrupted task, and run a new task.
  const secondScope = owner.plugin(function visualCuratorSecond() {})
  const secondAgents = await createNativeWallpaperBatchAgent(secondScope.ctx)
  assert.ok(secondAgents)
  await secondAgents.ensure(binding, 'Reloadable host-direct batch', signal, undefined, { ...execution, resumePausedTasks: true })
  const [resA, resB] = await Promise.all([
    secondAgents.ask(binding, reqA, signal),
    secondAgents.ask(binding, await makeEvidenceRequest('reload-b', 75), signal),
  ])
  assert.deepEqual(resA, { proposal: { tag: 'reload-a', imageName: 'img-reload-a' } })
  assert.deepEqual(resB, { proposal: { tag: 'reload-b', imageName: 'img-reload-b' } })
  await secondAgents.release(binding, signal, { summarize: false })
  await secondScope.dispose()

  // Third plugin instance: reload while idle and verify full task + main summary release on the same live root Agent.
  const thirdScope = owner.plugin(function visualCuratorThird() {})
  const thirdAgents = await createNativeWallpaperBatchAgent(thirdScope.ctx)
  assert.ok(thirdAgents)
  await thirdAgents.ensure(binding, 'Reloadable host-direct batch', signal, async () => {})
  const resC = await thirdAgents.ask(binding, await makeEvidenceRequest('reload-c', 80), signal)
  assert.deepEqual(resC, { proposal: { tag: 'reload-c', imageName: 'img-reload-c' } })
  await thirdAgents.release(binding, signal)
  await thirdScope.dispose()
})

test('native batch compresses oversized multi-image payloads, retries truncated stream failures, and surfaces invalid-request explicitly', { timeout: 60_000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'curator-payload-retry-'))
  let observedTotalAttachmentBytes = 0
  let transientAttempts = 0
  let callCounter = 0

  class Adapter extends LlmAdapter {
    override async resolveModel(provider: string, id: string) {
      return {
        provider, id, name: id, inputModalities: ['image' as const], context: { contextWindow: 100000 },
        reasoning: { efforts: ['low', 'medium', 'high'].map(effort => ({ id: brandString<ReasoningEffortId>(effort), name: effort })), defaultEffort: brandString<ReasoningEffortId>('medium') },
      }
    }
    override async listModels(provider: string) { return [await this.resolveModel(provider, 'vision')] }
    async *stream(options: GenerateOptions): AsyncGenerator<StreamChunk> {
      callCounter++
      const text = options.messages.flatMap(message => message.content).filter(part => part.type === 'text').map(part => part.text).join('\n')
      const tag = /input-tag=([\w-]+)/.exec(text)?.[1]
      assert.ok(tag)
      if (tag === 'payload-retry') {
        const images = options.messages.flatMap(message => message.content).filter(part => part.type === 'image')
        observedTotalAttachmentBytes = images.reduce((sum, img) => sum + img.attachment.bytes, 0)
        transientAttempts++
        if (transientAttempts === 1) {
          yield { type: 'finish', reason: { kind: 'error', failure: { code: 'PI_AI_ERROR', message: 'Command Code Plan: the reply ended before it was complete' } } }
          return
        }
        yield { type: 'tool-call-delta', index: 0, id: brandString<ToolCallId>(`pr-sub-${callCounter}`), name: 'submit_visual_evidence', argumentsDelta: JSON.stringify({ proposal: { tag, imageName: images[0]!.attachment.name } }) }
        yield { type: 'finish', reason: { kind: 'tool-calls' } }
        return
      }
      if (tag === 'bad-400') {
        yield { type: 'finish', reason: { kind: 'error', failure: { code: 'INVALID_REQUEST', message: '400: invalid_request_error (param: messages)' } } }
        return
      }
      throw new Error(`Unexpected tag: ${tag}`)
    }
  }

  const owner = await mountTestRuntime(directory, new Adapter())
  t.after(async () => { await owner.fiber.dispose(); await rm(directory, { recursive: true, force: true }) })
  const maxBytes = 120 * 1024
  const batchAgents = await createNativeWallpaperBatchAgent(owner, undefined, () => ({
    nativeVisionMaxTotalImageBytes: maxBytes,
    nativeTransientRequestRetries: 2,
    retryDelayMs: 5,
  }))
  assert.ok(batchAgents)
  const signal = AbortSignal.timeout(50_000)
  const binding = {
    ...await batchAgents.preflight({ backend: 'native', provider: 'fixture', model: 'vision' }, 2, signal, undefined, undefined, undefined, 'host-direct-v1'),
    protocol: 'visual-search-v1' as const,
  }
  await batchAgents.ensure(binding, 'Payload & retry batch', signal)

  // Build 4 realistic photographic-texture lossless PNGs (> 500 KB total) that exceed maxBytes (120 KB) and compress cleanly under budget as lossy WebP.
  const makePhotoTexturePng = async (seed: number) => {
    const w = 512, h = 512
    const raw = Buffer.alloc(w * h * 3)
    let s = seed
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        s = (s * 1103515245 + 12345) & 0x7fffffff
        const grain = ((s >> 16) & 15) - 8
        const idx = (y * w + x) * 3
        raw[idx] = Math.max(0, Math.min(255, Math.round(128 + 90 * Math.sin((x + seed) / 19) * Math.cos(y / 23)) + grain))
        raw[idx + 1] = Math.max(0, Math.min(255, Math.round(128 + 80 * Math.cos((x - y) / 29)) + grain))
        raw[idx + 2] = Math.max(0, Math.min(255, Math.round(128 + 85 * Math.sin((y + seed) / 17)) + grain))
      }
    }
    return new Uint8Array(await sharp(raw, { raw: { width: w, height: h, channels: 3 } }).png({ compressionLevel: 1 }).toBuffer())
  }
  const baseReq = await makeEvidenceRequest('payload-retry', 50)
  const noisyImages = await Promise.all([1, 2, 3, 4].map(async (n) => ({
    imageVersionId: n === 1 ? 'img-payload-retry' : `crop-${n}`,
    digest: `digest-${n}`,
    mime: 'image/png' as const,
    bytes: await makePhotoTexturePng(n * 997),
    role: n === 1 ? 'wallpaper-original' : `edge-crop-${n}`,
  })))
  const uncompressedTotal = noisyImages.reduce((sum, img) => sum + img.bytes.byteLength, 0)
  assert.ok(uncompressedTotal > maxBytes, `Expected noisy test bundle (${uncompressedTotal} B) > ${maxBytes} B`)

  const result = await batchAgents.ask(binding, { ...baseReq, images: noisyImages }, signal)
  assert.deepEqual(result, { proposal: { tag: 'payload-retry', imageName: 'img-payload-retry' } })
  assert.equal(transientAttempts, 2, 'Truncated PI_AI_ERROR stream should automatically retry once and succeed')
  assert.ok(observedTotalAttachmentBytes > 0 && observedTotalAttachmentBytes <= maxBytes, `Expected compressed payload (${observedTotalAttachmentBytes} B) <= ${maxBytes} B`)

  // Deterministic HTTP 400 INVALID_REQUEST must surface explicitly without masquerading as remote-request-failed.
  await assert.rejects(
    batchAgents.ask(binding, await makeEvidenceRequest('bad-400', 60), signal),
    (error: unknown) => error instanceof Error && 'code' in error && error.code === 'invalid-request' && error.message.includes('invalid_request_error'),
  )
  await batchAgents.release(binding, signal, { summarize: false })
})
