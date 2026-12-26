/** Real spawn children exercise isolation, native correction, concurrent execution and durable cancellation. */
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import DefaultModel from '@deepseek-ai/dsh-agent-default-model'
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } from '@deepseek-ai/dsh-agent-loop-testkit'
import AgentPresets from '@deepseek-ai/dsh-agent-preset-registry'
import { TypertGatewayService } from '@deepseek-ai/dsh-api-gateway'
import RemoteAccess from '@deepseek-ai/dsh-api-remote-access'
import SessionController from '@deepseek-ai/dsh-api-session-controller'
import Attachments from '@deepseek-ai/dsh-attachment-local'
import { brandString } from '@deepseek-ai/dsh-brand'
import * as Connection from '@deepseek-ai/dsh-client-connection'
import FileUploads from '@deepseek-ai/dsh-client-file-upload'
import Commands from '@deepseek-ai/dsh-commands'
import Credentials from '@deepseek-ai/dsh-credentials-local'
import { createUserMessage, LlmAdapter, type ReasoningEffortId, type GenerateOptions, type StreamChunk } from '@deepseek-ai/dsh-llm'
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
import { defineTool } from '@deepseek-ai/dsh-tools'
import Typert from '@deepseek-ai/dsh-typert-registry'
import WorkspaceRegistry from '@deepseek-ai/dsh-workspace'
import sharp from 'sharp'
import { z } from 'zod'
import { createWallpaperInspectionSessions, wallpaperInspectionBindingSchema, type WallpaperInspectionRequest } from '../src/host/native-wallpaper-inspection.ts'
import { wallpaperInspectionToolSchema } from '../src/host/wallpaper-inspection-tool-schema.ts'
import { CuratorError } from '../src/shared/errors.ts'
import { MediaError } from '../src/media/errors.ts'
import { wallpaperFramingInspectionSchema } from '../src/shared/wallpaper-framing.ts'
import { wallpaperFramingObservationSchema } from '../src/shared/wallpaper.ts'

const receiptSchema = z.object({
  phase: z.enum(['reserved', 'running', 'settled', 'failed']),
  parentSessionId: z.string(), childSessionId: z.string(), requestId: z.string(),
  modelRequests: z.number(), elapsedMs: z.number(), nativeMessageId: z.string().optional(),
  failure: z.object({ code: z.string(), status: z.number().optional() }).optional(), responseStarted: z.boolean().optional(),
})

test('native inspection workers keep isolated Sessions and recover through the native loop', { timeout: 30_000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'curator-native-inspection-'))
  const owner = new Context()
  const calls: GenerateOptions[] = []
  const receipts: z.infer<typeof receiptSchema>[] = []
  let mode: 'parallel' | 'invalid' | 'unknown-tool' | 'failure-recovery' | 'failure' | 'timeout' | 'cancel' | 'success' | 'framing-missing' = 'parallel'
  let missingFraming: unknown
  let correctedFraming: unknown
  const attempts = new Map<string, number>()
  let waveCalls = 0
  let wave = Promise.withResolvers<void>()
  class Adapter extends LlmAdapter {
    override async resolveModel(provider: string, id: string) {
      return { provider, id, name: id, inputModalities: ['image' as const], context: { contextWindow: 100000 },
        reasoning: { efforts: ['low', 'medium'].map(id => ({ id: brandString<ReasoningEffortId>(id), name: id })), defaultEffort: brandString<ReasoningEffortId>('medium') },
      }
    }
    override async listModels(provider: string) { return [await this.resolveModel(provider, 'vision')] }
    async *stream(options: GenerateOptions): AsyncGenerator<StreamChunk> {
      const group = options.messages.flatMap(message => message.content).find(part => part.type === 'text' && part.text.startsWith('group='))
      assert.ok(group?.type === 'text')
      const groupId = group.text.slice(6), attempt = (attempts.get(groupId) ?? 0) + 1
      attempts.set(groupId, attempt)
      calls.push(options)
      waveCalls++
      if (waveCalls === 2) wave.resolve()
      if (mode === 'parallel') await wave.promise
      if (mode === 'cancel') {
        const signal = options.signal
        assert.ok(signal)
        if (!signal.aborted) await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }))
        yield { type: 'finish', reason: { kind: 'aborted', failure: { code: 'ABORTED', message: 'Stopped fixture.' } } }
        return
      }
      if (mode === 'failure' || mode === 'failure-recovery' && attempt === 1) {
        yield { type: 'finish', reason: { kind: 'error', failure: { code: 'RATE_LIMIT', message: 'Fixture rate limit.', status: 429 } } }
        return
      }
      if (mode === 'timeout') {
        yield { type: 'finish', reason: { kind: 'error', failure: { code: 'TIMEOUT', message: 'Private upstream idle-timeout details.' } } }
        return
      }
      yield { type: 'reasoning-delta', index: 0, text: 'Measured supplied edge pixels.' }
      yield { type: 'tool-call-delta', index: 1, id: brandString<ToolCallId>(`inspection-${calls.length}`), name: mode === 'unknown-tool' && attempt === 1 ? 'bash' : 'structured_output',
        argumentsDelta: JSON.stringify(mode === 'framing-missing' ? attempt === 1 ? missingFraming : correctedFraming : { group: groupId, complete: mode === 'invalid' && attempt === 1 ? 'unknown-value' : true }),
      }
      yield { type: 'finish', reason: { kind: 'tool-calls' } }
    }
  }
  try {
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
    await owner.plugin(Subagents)
    await owner.plugin(Spawn)
    await owner.plugin(RemoteAccess)
    await owner.plugin(TypertGatewayService)
    await owner.plugin(SessionController).await()
    owner.effect(() => owner.llm.registerAdapter(['fixture'], new Adapter()))
    owner.effect(() => owner.tools.register(defineTool({ name: 'unrelated_tool', description: 'Unrelated tool.', parameters: {},
      output: { schema: { type: 'boolean' }, render: () => [] }, execute: async () => true,
    })))
    owner.on('agent/request-finish', async ({ reason }, next) =>
      mode === 'failure-recovery' && reason.kind === 'error' ? { kind: 'retry' } : await next())
    const sessions = await createWallpaperInspectionSessions(owner)
    assert.ok(sessions)
    await owner.workspaceRegistry.create(directory)
    const signal = AbortSignal.timeout(25_000)
    const binding = await sessions.preflight({ backend: 'native', provider: 'fixture', model: 'vision', reasoningEffort: 'medium' }, signal)
    assert.deepEqual(wallpaperInspectionBindingSchema.parse(binding), binding)
    await sessions.ensure(binding, 'Inspection fixture', signal)
    assert.equal(calls.length, 0, 'Creating the coordinator must not ask a model to dispatch children.')
    const parentId = brandString<SessionId>(binding.parentSessionId), parent = owner.agents.get(parentId)
    assert.ok(parent)
    parent.session.append('user/message', createUserMessage({ content: [{ type: 'text', text: 'PRIVATE PARENT HISTORY' }], source: { kind: 'user' } }), { surfaceOp: 'append' })
    const bytes = await sharp({ create: { width: 12, height: 12, channels: 3, background: '#dddddd' } }).png().toBuffer()
    const request = (group: string): WallpaperInspectionRequest => ({
      label: `Inspection ${group}`,
      descriptor: { requestId: group, operation: 'wallpaper-plan', model: 'vision', provider: 'fixture',
        declaredModelVersion: null, replayLimitation: null, promptVersion: 'wallpaper-source-outline-visible-v4', schemaVersion: 1,
        instructions: 'Measure only this supplied group. Record uncertainty rather than inventing missing endpoints.', inputText: `group=${group}`,
        images: [{ imageVersionId: group, digest: 'fixture-digest', mime: 'image/png', role: 'edge-crop' }],
        maxOutputTokens: 2048, temperature: 0, reasoningEffort: 'low',
      },
      images: [{ imageVersionId: group, digest: 'fixture-digest', mime: 'image/png', role: 'edge-crop', bytes }],
      outputSchema: { type: 'object', additionalProperties: false, required: ['group', 'complete'], properties: { group: { type: 'string' }, complete: { type: 'boolean' } } },
    })
    const save = async (value: unknown) => { receipts.push(receiptSchema.parse(value)) }
    await t.test('two actual children overlap, exclude parent history and retain exact route controls', async () => {
      const deltas: string[] = []
      const results = await Promise.all(['left', 'right'].map(group => sessions.ask(binding, request(group), signal, save, delta => {
        if (delta.reasoning) deltas.push(delta.reasoning)
      })))
      assert.deepEqual(results, [{ group: 'left', complete: true }, { group: 'right', complete: true }])
      assert.equal(calls.length, 2)
      assert.equal(deltas.length, 2)
      for (const call of calls) {
        assert.deepEqual(call.tools?.map(tool => tool.name), ['structured_output'])
        assert.equal(call.reasoningEffort, 'low')
        assert.equal(call.maxTokens, undefined, 'Native children inherit the selected model output controls.')
        assert.equal(call.messages.flatMap(message => message.content).filter(part => part.type === 'image').length, 1)
        assert.ok(!JSON.stringify(call.messages).includes('PRIVATE PARENT HISTORY'))
        assert.equal(call.messages.flatMap(message => message.content).filter(part => part.type === 'text' && part.text.startsWith('group=')).length, 1)
      }
      const settled = receipts.filter(receipt => receipt.phase === 'settled')
      assert.equal(new Set(settled.map(receipt => receipt.childSessionId)).size, 2)
      for (const receipt of settled) {
        assert.equal(receipt.modelRequests, 1)
        assert.ok(receipt.nativeMessageId)
        const child = await (async () => {
        using observation = await owner.sessionQuery.observeSession(brandString<SessionId>(receipt.childSessionId), { signal: signal, projectionMode: 'none' })
return ({ header: observation.header, events: observation.events })

      })()
        assert.equal(child.header.origin, 'subagent')
        assert.equal(child.header.parentSession, binding.parentSessionId)
        assert.equal(child.events.filter(event => event.type === 'assistant/message').length, 1)
        assert.ok(child.events.some(event => event.type === 'tool/result'))
      }
    })
    await t.test('native recovery corrects invalid arguments, an unknown tool and a transient provider failure', async () => {
      for (const correctionMode of ['invalid', 'unknown-tool', 'failure-recovery'] as const) {
        mode = correctionMode
        const before = calls.length
        assert.deepEqual(await sessions.ask(binding, request(correctionMode), signal, save), { group: correctionMode, complete: true })
        assert.equal(calls.length - before, 2)
        const receipt = receipts.at(-1)
        assert.equal(receipt?.phase, 'settled')
        assert.equal(receipt?.modelRequests, 2)
        assert.ok(receipt)
        const events = await (async () => {
        using observation = await owner.sessionQuery.observeSession(brandString<SessionId>(receipt.childSessionId), { signal: signal, projectionMode: 'none' })
return observation.events

      })()
        if (correctionMode !== 'failure-recovery') {
          assert.equal(events.filter(event => event.type === 'step/start').length, 2)
          const toolResults = events.filter(event => event.type === 'tool/result')
          assert.equal(toolResults.length, 2)
          assert.equal(toolResults[0]?.data.message.isError, true)
          assert.equal(toolResults[1]?.data.message.isError, false)
        }
      }
    })
    await t.test('permanent provider failures settle without an unlimited fixture retry policy', async () => {
      for (const failureMode of ['failure', 'timeout'] as const) {
        mode = failureMode
        const before = calls.length
        await assert.rejects(sessions.ask(binding, request(failureMode), signal, save), error => {
          assert.ok(error instanceof MediaError)
          assert.equal(error.code, failureMode === 'timeout' ? 'remote-timeout' : 'remote-request-failed')
          assert.equal(error.retryable, false, 'Only the workflow owner may explicitly continue after a dispatched failure.')
          assert.deepEqual(error.diagnostics?.issues, failureMode === 'timeout' ? ['TIMEOUT'] : ['RATE_LIMIT', 'status:429'])
          assert.ok(!error.safeMessage.includes('Private upstream'))
          if (failureMode === 'timeout') assert.ok(error.safeMessage.includes('first response'))
          return true
        })
        assert.equal(calls.length - before, 1)
        assert.equal(receipts.at(-1)?.phase, 'failed')
        assert.equal(receipts.at(-1)?.modelRequests, 1)
        assert.deepEqual(receipts.at(-1)?.failure, failureMode === 'timeout' ? { code: 'TIMEOUT' } : { code: 'RATE_LIMIT', status: 429 })
        assert.equal(receipts.at(-1)?.responseStarted, false)
      }
    })
    await t.test('a v4 framing child cannot omit four required edge assessment arrays or synthesize them', async () => {
      const entities = ['foundation-bottle-left', 'powder-compact-front', 'eyeshadow-palette', 'makeup-brush']
      const objects = entities.map((entityId, index) => ({
        entityId, name: entityId, role: 'primary', safetyClass: 'general', evidence: 'The scripted complete product outline.',
        rect: { x: 0.1 + index * 0.15, y: 0.3, width: 0.1, height: 0.3 }, sourceEdges: [],
        sourceIntent: { framing: 'whole', visibility: 'visible', preserve: ['All visible product structure'], relationships: [] },
      }))
      const observed = wallpaperFramingObservationSchema.parse({
        version: 1, imageVersionId: 'framing-source', mode: 'group', subject: 'Four products', sourceMedium: 'photograph',
        evidence: 'Independent fixture geometry.', priorities: [], anchors: [], truncations: [], uncertainties: [], regions: [], objectRoles: objects, reason: 'Inspect the four visible source outlines.', editPrompt: 'Preserve all original products and extend only background.',
      })
      const crops = [{ imageVersionId: 'edge-crop', sourceRect: { x: 0, y: 0, width: 1, height: 1 } }]
      const strict = wallpaperFramingInspectionSchema(observed, ['edge-crop'], 'verified-v4', crops, entities)
      const output = { version: 'wallpaper-source-framing-v1', imageVersionId: observed.imageVersionId, result: 'confirmed', reason: 'Original outlines confirmed by the fixture.',
        findings: objects.map(object => ({ entityId: object.entityId, rect: object.rect, sourceEdges: [], evidenceImageVersionIds: ['edge-crop'], reason: 'The complete visible boundary is inside the original.' })),
      }
      const refused = strict.safeParse(output)
      assert.equal(refused.success, false)
      if (!refused.success) assert.deepEqual(refused.error.issues.map(issue => issue.path), entities.map((_entity, index) => ['findings', index, 'frameEdgeAssessments']))
      assert.equal(strict.safeParse({ ...output, findings: output.findings.map(finding => ({ ...finding, frameEdgeAssessments: [] })) }).success, true)
      const preserve = wallpaperFramingInspectionSchema(observed, ['edge-crop'], undefined, crops, entities)
      assert.equal(preserve.safeParse(output).success, true, 'The preserve protocol must not acquire v4-only fields.')
      assert.ok(!wallpaperInspectionToolSchema(preserve).properties?.findings?.items?.required?.includes('frameEdgeAssessments'))
      const parameters = wallpaperInspectionToolSchema(strict)
      assert.ok(parameters.properties?.findings?.items?.required?.includes('frameEdgeAssessments'))
      assert.deepEqual(parameters.properties?.findings?.items?.properties?.entityId?.enum, entities)
      const framing = { ...request('framing-missing'), outputSchema: parameters }
      mode = 'framing-missing'; missingFraming = output
      correctedFraming = { ...output, result: 'uncertain', reason: 'The fixture retains uncertainty after correcting the required response fields.', findings: output.findings.map(finding => ({ ...finding, frameEdgeAssessments: [] })) }
      assert.equal(strict.safeParse(correctedFraming).success, true)
      const before = calls.length
      assert.deepEqual(await sessions.ask(binding, framing, signal, save), correctedFraming)
      assert.equal(calls.length, before + 2)
      assert.equal(receipts.at(-1)?.modelRequests, 2)
      const receipt = receipts.at(-1)
      assert.ok(receipt)
      const events = await (async () => {
        using observation = await owner.sessionQuery.observeSession(brandString<SessionId>(receipt.childSessionId), { signal: signal, projectionMode: 'none' })
return observation.events

      })()
      const toolResults = events.filter(event => event.type === 'tool/result')
      assert.equal(toolResults.length, 2)
      assert.equal(toolResults[0]?.data.message.isError, true)
      assert.equal(toolResults[1]?.data.message.isError, false)
      assert.ok(output.findings.every(finding => !Object.hasOwn(finding, 'frameEdgeAssessments')))
    })
    await t.test('cancelling a concurrent wave stops both children and preserves their Session evidence', async () => {
      mode = 'cancel'
      wave = Promise.withResolvers<void>()
      waveCalls = 0
      const cancellation = new AbortController(), taskSignal = AbortSignal.any([signal, cancellation.signal])
      const jobs = ['cancel-left', 'cancel-right'].map(group => sessions.ask(binding, request(group), taskSignal, save))
      const outcomes = Promise.allSettled(jobs)
      await wave.promise
      await assert.rejects(sessions.release(binding), error => error instanceof CuratorError && error.code === 'operation-conflict')
      cancellation.abort()
      assert.deepEqual((await outcomes).map(result => result.status), ['rejected', 'rejected'])
      for (const receipt of receipts.filter(receipt => receipt.requestId.startsWith('cancel-') && receipt.phase === 'failed')) {
        assert.equal(receipt.modelRequests, 1)
        assert.ok(await owner.sessionPersistence.stat(brandString<SessionId>(receipt.childSessionId), { signal }))
        assert.ok(!owner.agents.get(brandString<SessionId>(receipt.childSessionId)))
      }
    })
    await t.test('releasing and resuming the coordinator preserves history and sends no coordinator model call', async () => {
      const before = calls.length
      await sessions.release(binding)
      assert.equal(owner.agents.get(parentId), undefined)
      assert.ok(await owner.sessionPersistence.stat(parentId, { signal }))
      await sessions.ensure(binding, 'Inspection fixture restored', signal)
      assert.equal(calls.length, before)
      mode = 'success'
      assert.deepEqual(await sessions.ask(binding, request('resumed'), signal, save), { group: 'resumed', complete: true })
      assert.equal(calls.length, before + 1)
      await sessions.release(binding)
    })
  } finally {
    await owner.fiber.dispose()
    await rm(directory, { recursive: true, force: true })
  }
})
