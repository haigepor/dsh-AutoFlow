import { hostSessions } from './helpers/host-sessions.ts'
/** Scripted models exercise the shipped native main loop, delegation tools, image claims and authoritative receipts. */
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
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
import { brandString } from '@deepseek-ai/dsh-brand'
import * as Connection from '@deepseek-ai/dsh-client-connection'
import FileUploads from '@deepseek-ai/dsh-client-file-upload'
import Commands from '@deepseek-ai/dsh-commands'
import Credentials from '@deepseek-ai/dsh-credentials-local'
import { createUserMessage, LlmAdapter, LlmError, type ReasoningEffortId, type GenerateOptions, type StreamChunk } from '@deepseek-ai/dsh-llm'
import { type ToolCallId } from '@deepseek-ai/dsh-llm/types'
import type { SessionRequestId } from '@deepseek-ai/dsh-api-session-controller/types'
import { foldSurface } from '@deepseek-ai/dsh-session-store'
import { deriveEventMessage, type SessionId } from '@deepseek-ai/dsh-session'
import * as Persistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import SessionQuery from '@deepseek-ai/dsh-session-query-sqlite'
import SessionTitles, { foldSessionTitle } from '@deepseek-ai/dsh-session-title'
import Storage from '@deepseek-ai/dsh-storage'
import * as Domains from '@deepseek-ai/dsh-storage-domain'
import * as JsonStorage from '@deepseek-ai/dsh-storage-json'
import Subagents from '@deepseek-ai/dsh-subagent'
import * as Spawn from '@deepseek-ai/dsh-subagent-spawn-in-process'
import Typert from '@deepseek-ai/dsh-typert-registry'
import WorkspaceRegistry from '@deepseek-ai/dsh-workspace'
import sharp from 'sharp'
import { z } from 'zod'
import { createNativeWallpaperBatchAgent, wallpaperBatchAgentProjection, type WallpaperBatchAgentBinding, type WallpaperBatchAgentRequest, type WallpaperBatchModelRequest } from '../src/host/native-wallpaper-batch-agent.ts'
import { wallpaperSourceEdgeEvidence, validateFreshEndpointReasons } from '../src/host/wallpaper-source-edges.ts'
import { wallpaperInspectionToolSchema } from '../src/host/wallpaper-inspection-tool-schema.ts'
import { CuratorError } from '../src/shared/errors.ts'
import { MediaError } from '../src/media/errors.ts'

const taskBoard = z.object({ model: z.object({ provider: z.string(), model: z.string(), reasoningEffort: z.string().optional() }), capacity: z.object({ limit: z.number(), running: z.number() }), producerComplete: z.boolean(), releaseId: z.string().optional(), tasks: z.array(z.object({ taskId: z.string(), status: z.string(), label: z.string(), reasoningEffort: z.string().optional(), riskSummary: z.string().optional(), childSessionId: z.string().optional(), modelRoute: z.object({ provider: z.string(), model: z.string() }).optional(), reusableChildren: z.array(z.object({ childSessionId: z.string(), previousTaskId: z.string() })).optional() })) })
const metadata = z.object({ phase: z.string(), taskId: z.string(), requestId: z.string(), userRevision: z.number(), childSessionId: z.string().optional(), commitCallId: z.string().optional(), turn: z.number().optional(), modelRequests: z.number(), replayed: z.boolean().optional(), reusedFromTaskId: z.string().optional(), failure: z.object({ code: z.string() }).optional(), worker: z.object({ displayName: z.string(), imageIndexes: z.array(z.number()), imageVersionIds: z.array(z.string()) }).optional(),
  recovery: z.object({ code: z.enum(['MALFORMED_RESPONSE', 'INVALID_ARGS']), status: z.enum(['retrying', 'recovered', 'exhausted', 'failed']), attempt: z.number(), limit: z.number(), childSessionId: z.string(), claimId: z.string(), turn: z.number(), step: z.number() }).optional(),
  timing: z.object({ queuedAt: z.number(), dispatchedAt: z.number().optional(), claimedAt: z.number().optional(), requests: z.array(z.object({ startedAt: z.number(), endedAt: z.number().optional(), firstOutputAt: z.number().optional(), finish: z.string().optional(), provider: z.string(), model: z.string() })) }).optional() })

test('a conversational native main delegates across images, corrects tool errors and preserves real task receipts', { timeout: 60_000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'curator-native-batch-'))
  const owner = new Context(), requests: GenerateOptions[] = [], budgets: WallpaperBatchModelRequest[] = []
  const receipts: z.infer<typeof metadata>[] = [], executions: string[] = []
  const mainLast = new Map<string, string>(), dispatched = new Set<string>(), childStep = new Map<string, number>(), childAssignment = new Map<string, { taskId: string; step: number }>()
  let incompatibleReuseTarget: string | undefined, incompatibleReuseAttempted = false
  let invalidModelSelectionSubmitted = false
  let initialChildren = 0, peak = 0, active = 0
  const firstSix = Promise.withResolvers<void>()
  const initialWave = new Set<string>(), resumed = new Set<string>()
  const mainBehavior = new Map<string, 'failure' | 'no-finish' | 'hold-summary' | 'poll-empty' | 'wait-empty' | 'stale-wait-once' | 'stale-wait-always'>()
  const summaryEntered = Promise.withResolvers<void>()
  const poolGates = Array.from({ length: 11 }, () => Promise.withResolvers<void>()), poolEntered = Promise.withResolvers<void>(), poolRefilled = Promise.withResolvers<void>()
  const poolAssignments = new Set<string>()
  const preferenceEntered = Promise.withResolvers<void>(), preferenceContinue = Promise.withResolvers<void>()
  let mainId: SessionId | undefined, firstWaveInstructionSent = false
  let reusableCase: { binding: WallpaperBatchAgentBinding; sourceImageVersionId: string; finalChild: string; record: unknown } | undefined
  let searchCaseBinding: WallpaperBatchAgentBinding | undefined
  class Adapter extends LlmAdapter {
    override async resolveModel(provider: string, id: string) { return { provider, id, name: id, inputModalities: ['image' as const], context: { contextWindow: 100000 }, reasoning: { efforts: ['low', 'medium', 'high'].map(id => ({ id: brandString<ReasoningEffortId>(id), name: id })), defaultEffort: brandString<ReasoningEffortId>('medium') } } }
    override async listModels(provider: string) { return [await this.resolveModel(provider, 'vision')] }
    async *stream(options: GenerateOptions): AsyncGenerator<StreamChunk> {
      requests.push(options)
      assert.ok(options.sessionId)
      const aliases: Record<string, string> = { list_visual_tasks: 'list_wallpaper_tasks', claim_visual_task: 'claim_wallpaper_task', submit_visual_evidence: 'submit_wallpaper_evidence', execute_visual_operation: 'execute_wallpaper_operation', finish_visual_batch: 'finish_wallpaper_batch' }
      const actualTools = options.tools?.map(tool => tool.name) ?? []
      const tools = actualTools.map(name => aliases[name] ?? name)
      const call = (name: string, args: object, index = 0): StreamChunk => ({ type: 'tool-call-delta', index, id: brandString<ToolCallId>(`batch-${requests.length}-${index}`), name: Object.keys(aliases).find(alias => aliases[alias] === name && actualTools.includes(alias)) ?? name, argumentsDelta: JSON.stringify(args) })
      if (tools.includes('list_wallpaper_tasks')) {
        if (mainBehavior.get(options.sessionId) === 'failure') throw new LlmError('The fixture model route is unavailable.', 'UNSUPPORTED_OPTION')
        if (mainBehavior.get(options.sessionId) === 'stale-wait-once' || mainBehavior.get(options.sessionId) === 'stale-wait-always') {
          if (mainBehavior.get(options.sessionId) === 'stale-wait-once') mainBehavior.delete(options.sessionId)
          yield { type: 'text-delta', index: 0, text: 'All three old workers occupy the slots. Wait for a completion notification.' }
          yield { type: 'finish', reason: { kind: 'stop' } }; return
        }
        if (mainBehavior.get(options.sessionId) === 'poll-empty') { yield call('list_wallpaper_tasks', {}); yield { type: 'finish', reason: { kind: 'tool-calls' } }; return }
        if (mainLast.get(options.sessionId) !== 'list') {
          mainLast.set(options.sessionId, 'list')
          yield call('list_wallpaper_tasks', {})
        } else {
          const boards = options.messages.flatMap(message => message.content).flatMap(part => {
            if (part.type !== 'text' || !part.text.startsWith('{')) return []
            try { const parsed = taskBoard.safeParse(JSON.parse(part.text)); return parsed.success ? [parsed.data] : [] }
            catch (_error) { return [] }
          })
          const board = boards.at(-1); assert.ok(board)
          assert.equal(board.model.provider, 'fixture'); assert.equal(board.model.model, 'vision')
          for (const task of board.tasks.filter(task => task.label === 'complex source' || task.label.startsWith('source '))) {
            assert.equal(task.riskSummary, task.label === 'complex source' ? 'Host: complex relationships; high reasoning suggested.' : 'Host: clear independent crop measurement; low reasoning suggested.')
          }
          if (board.producerComplete && board.capacity.running === 0) {
            if (mainBehavior.get(options.sessionId) === 'wait-empty') {
              mainBehavior.delete(options.sessionId)
              yield call('wait_agent', { timeout_ms: 120000 })
              yield { type: 'finish', reason: { kind: 'tool-calls' } }; return
            }
            if (mainBehavior.get(options.sessionId) === 'no-finish') { yield { type: 'text-delta', index: 0, text: 'Summary text without the finish receipt.' }; yield { type: 'finish', reason: { kind: 'stop' } }; return }
            if (mainBehavior.get(options.sessionId) === 'hold-summary') {
              summaryEntered.resolve()
              await new Promise<never>((_resolve, reject) => { options.signal?.addEventListener('abort', () => reject(options.signal?.reason), { once: true }) })
            }
            mainLast.set(options.sessionId, 'finish')
            yield call('finish_wallpaper_batch', { releaseId: board.releaseId })
            yield { type: 'finish', reason: { kind: 'tool-calls' } }; return
          }
          const ready = board.tasks.filter(task => task.status === 'ready').slice(0, Math.max(0, board.capacity.limit - board.capacity.running))
          mainLast.set(options.sessionId, 'dispatch')
          const first = ready.find(task => task.label === 'source 0')
          if (first && options.sessionId === mainId && !invalidModelSelectionSubmitted) {
            invalidModelSelectionSubmitted = true
            yield call('subagent', { name: 'invalid-model-selection', description: first.label, prompt: `Claim taskId=${first.taskId}`, reasoning_effort: 'low' })
            yield { type: 'finish', reason: { kind: 'tool-calls' } }; return
          }
          const continuation = board.tasks.find(task => (task.status === 'claimed' || task.status === 'dispatched') && task.childSessionId && !resumed.has(task.taskId))
          if (continuation && board.capacity.running === 0) {
            resumed.add(continuation.taskId)
            yield tools.includes('dispatch_visual_task') ? call('dispatch_visual_task', { taskId: continuation.taskId }) : call('send_message', { agent: continuation.childSessionId, message: `Continue frozen taskId=${continuation.taskId}; do not claim another task.` })
            yield { type: 'finish', reason: { kind: 'tool-calls' } }; return
          }
          if (!ready.length) { yield { type: 'text-delta', index: 0, text: 'Waiting for native results or further user instructions.' }; yield { type: 'finish', reason: { kind: 'stop' } }; return }
          const used = new Set<string>()
          for (const [index, task] of ready.entries()) {
            if (tools.includes('dispatch_visual_task')) {
              assert.equal(tools.includes('subagent') || tools.includes('send_message'), false)
              yield call('dispatch_visual_task', { taskId: task.taskId }, index)
              continue
            }
            if (task.label === 'source reuse-route' && incompatibleReuseTarget && !incompatibleReuseAttempted) {
              incompatibleReuseAttempted = true
              yield call('send_message', { agent: incompatibleReuseTarget, message: `Claim taskId=${task.taskId}; label=${task.label}` }, index)
              continue
            }
            dispatched.add(task.taskId)
            const reusable = task.reusableChildren?.find(candidate => !used.has(candidate.childSessionId))
            if (reusable) {
              used.add(reusable.childSessionId)
              yield call('send_message', { agent: reusable.childSessionId, message: `The previous task is completed. Claim new taskId=${task.taskId}; label=${task.label}. Only the new claim's images, inputVersion and submission tool apply; earlier observations are not current measurements.` }, index)
              continue
            }
            yield call('subagent', { name: `work-${dispatched.size}`, description: task.label, prompt: `Claim taskId=${task.taskId} and finish only that assigned task; label=${task.label}`, provider: task.modelRoute?.provider ?? 'fixture', model: task.modelRoute?.model ?? 'vision', reasoning_effort: task.reasoningEffort ?? 'low' }, index)
          }
        }
        yield { type: 'finish', reason: { kind: 'tool-calls' } }; return
      }
      if (!tools.some(name => ['claim_wallpaper_task', 'submit_wallpaper_evidence', 'execute_wallpaper_operation'].includes(name))) { yield { type: 'text-delta', index: 0, text: 'An ordinary Session Controller conversation.' }; yield { type: 'finish', reason: { kind: 'stop' } }; return }
      if (tools.includes('submit_wallpaper_evidence') || tools.includes('execute_wallpaper_operation')) assert.equal(tools.includes('claim_wallpaper_task'), false, 'A claimed worker only sees its current submission tool.')
      childStep.set(options.sessionId, (childStep.get(options.sessionId) ?? 0) + 1)
      const text = options.messages.flatMap(message => message.content).filter(part => part.type === 'text').map(part => part.text).join('\n')
      if (text.includes('tail-accounting-after-summary')) { yield { type: 'text-delta', index: 0, text: 'The native tail request settled.' }; yield { type: 'finish', reason: { kind: 'stop' } }; return }
      const taskId = [...text.matchAll(/taskId=([\w:-]+)/g)].at(-1)?.[1]; assert.ok(taskId, text.slice(0, 100))
      const assignment = childAssignment.get(options.sessionId), step = assignment?.taskId === taskId ? assignment.step : 0
      childAssignment.set(options.sessionId, { taskId, step: step + 1 })
      const reuseSecond = [...text.matchAll(/label=source ([\w-]+)/g)].at(-1)?.[1] === 'reuse-second'
      if (reuseSecond) {
        if (step === 0) {
          assert.equal(tools.includes('submit_wallpaper_evidence'), false, 'A new task cannot see the completed task submission tool before claiming.')
          assert.ok(assignment)
          yield call('claim_wallpaper_task', { taskId: assignment.taskId })
        } else if (step === 1 || step === 2) yield call('claim_wallpaper_task', { taskId })
        else {
          const images = options.messages.flatMap(message => message.content).filter(part => part.type === 'image')
          assert.equal(images.length, 1, 'The new task header includes its current crop without the previous source pixels.')
          assert.deepEqual(images.map(image => ({ name: image.attachment.name, width: image.attachment.width, height: image.attachment.height })), [{ name: 'new-crop', width: 8, height: 16 }])
          const submit = options.tools?.find(tool => tool.name === 'submit_wallpaper_evidence'); assert.ok(submit)
          assert.equal(z.object({ properties: z.object({ cropId: z.object({ const: z.string() }) }) }).parse(submit.parameters).properties.cropId.const, 'new-crop')
          yield call('submit_wallpaper_evidence', step === 3 ? { group: 'reuse-first', complete: true, cropId: 'old-crop' } : { group: 'reuse-second', complete: true, cropId: 'new-crop' })
        }
        yield { type: 'finish', reason: { kind: 'tool-calls' } }; return
      }
      const crossSecond = [...text.matchAll(/label=source ([\w-]+)/g)].at(-1)?.[1] === 'cross-second'
      if (crossSecond) {
        assert.equal(text.includes('group=cross-first'), false)
        assert.equal(options.reasoningEffort, 'high')
        const images = options.messages.flatMap(message => message.content).filter(part => part.type === 'image')
        if (step === 0) {
          assert.equal(images.length, 0)
          assert.equal(tools.includes('submit_wallpaper_evidence'), false)
          assert.ok(assignment)
          yield call('claim_wallpaper_task', { taskId: assignment.taskId })
        } else if (step === 1 || step === 2) yield call('claim_wallpaper_task', { taskId })
        else {
          assert.deepEqual(images.map(image => ({ name: image.attachment.name, width: image.attachment.width, height: image.attachment.height })), [{ name: 'cross-second-crop', width: 8, height: 16 }])
          yield call('submit_wallpaper_evidence', step === 3 ? { group: 'cross-first', complete: true, cropId: 'old-crop' } : { group: 'cross-second', complete: true, cropId: 'cross-second-crop' })
        }
        yield { type: 'finish', reason: { kind: 'tool-calls' } }; return
      }
      if (step === 0 && text.includes('label=source format-unclaimed')) {
        yield { type: 'finish', reason: { kind: 'error', failure: { code: 'MALFORMED_RESPONSE', message: 'Fixture response is malformed before claiming.' } } }; return
      }
      if (step === 0 && text.includes('label=source unclaimed')) { yield { type: 'text-delta', index: 0, text: 'No claim was made.' }; yield { type: 'finish', reason: { kind: 'stop' } }; return }
      if (step === 0) {
        if (text.includes('label=source cross-first')) {
          const worker = owner.agents.get(options.sessionId); assert.ok(worker)
          worker.ctx.systemPrompt.section({ name: 'cross-image-retained-guidance', order: 105, text: 'Keep source-specific evidence separate across assignments.' })
        }
        const poolIndex = /label=source pool-(\d+)/.exec(text)?.[1]
        if (poolIndex !== undefined) {
          poolAssignments.add(taskId)
          if (poolAssignments.size === 10) poolEntered.resolve()
          if (poolAssignments.size === 11) poolRefilled.resolve()
          const gate = poolGates[Number(poolIndex)]; assert.ok(gate)
          await gate.promise
        }
        initialChildren++; active++; peak = Math.max(peak, active)
        if (initialChildren <= 6) initialWave.add(options.sessionId)
        if (initialChildren >= 6) firstSix.resolve()
        if (initialWave.has(options.sessionId)) {
          await firstSix.promise
          if (!firstWaveInstructionSent) {
            firstWaveInstructionSent = true
            assert.ok(mainId)
            const main = owner.agents.get(mainId); assert.ok(main)
            main.followup(createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'Apply this accepted instruction only to tasks dispatched later.' }] }))
          }
        }
        yield call('claim_wallpaper_task', { taskId })
      } else {
        if (initialChildren <= 6) await firstSix.promise
        const group = [...text.matchAll(/group=([\w-]+)/g)].at(-1)?.[1]; assert.ok(group)
        if (group === 'bound-reason' || group === 'bound-obstacle') {
          if (step > 1) {
            assert.match(text, group === 'bound-reason' ? /measurements\.m1\.reason/ : /measurements\.m1\.obstacle/)
            active--
          }
          yield call('submit_wallpaper_evidence', { proposal: { measurements: { m1: { entityId: 'child', cropImageVersionId: 'detail-top', edge: 'top', status: 'unknown', reason: step === 1 ? group === 'bound-reason' ? 'PLACEHOLDER' : '待核对底部裁片细节' : 'The head top blends into the obscuring leaves.', ...(group === 'bound-obstacle' && step === 1 ? {} : { obstacle: { kind: 'ambiguous-owner', part: 'Head top', detail: 'Leaves overlap the hair contour.' } }) } } } })
          yield { type: 'finish', reason: { kind: 'tool-calls' } }; return
        }
        if (group === 'bound-draft') {
          const fixed = { entityId: 'child', cropImageVersionId: 'detail-top', edge: 'top' }
          if (step === 1) {
            // One response submits a draft and then the real measurement; only the draft may be refused.
            yield call('submit_wallpaper_evidence', { proposal: { measurements: { m1: { ...fixed, status: 'unknown', reason: '待像素分析', obstacle: { kind: 'insufficient-crop', part: '手', detail: '初始化占位，随后替换' } } } } }, 0)
            yield call('submit_wallpaper_evidence', { proposal: { measurements: { m1: { ...fixed, status: 'measured', coordinate: 0.42, part: 'Head top' } } } }, 1)
            active--
          }
          yield { type: 'finish', reason: { kind: 'tool-calls' } }; return
        }
        if (group === 'preference-review' && step === 1) { preferenceEntered.resolve(); await preferenceContinue.promise }
        if (group.startsWith('preference-review')) {
          assert.equal(text.includes('group=preference-plan'), false)
          assert.equal(text.includes('group=preference-next-plan'), false)
          const images = options.messages.flatMap(message => message.content).filter(part => part.type === 'image')
          assert.equal(images.length, 1)
          assert.equal(images[0]?.attachment.name, `source-${group}`)
          const submit = options.tools?.find(tool => tool.name === 'submit_wallpaper_evidence'); assert.ok(submit)
          const parameters = z.object({ properties: z.object({ reviewOf: z.object({ const: z.string() }) }) }).parse(submit.parameters)
          assert.equal(parameters.properties.reviewOf.const, `source-${group}`)
          yield call('submit_wallpaper_evidence', { group, complete: true, reviewOf: `source-${group}` })
          yield { type: 'finish', reason: { kind: 'tool-calls' } }; return
        }
        if (group.startsWith('args-') && (group === 'args-exhausted' || group === 'args-mixed' || step === 1)) {
          if (group === 'args-mixed' && step === 1) {
            yield { type: 'finish', reason: { kind: 'error', failure: { code: 'MALFORMED_RESPONSE', message: 'Fixture invalid JSON consumes the shared repair allowance.' } } }; return
          }
          yield call('submit_wallpaper_evidence', { group, complete: true, obsoleteField: 'Rejected by the actual tool schema before its handler.' })
          yield { type: 'finish', reason: { kind: 'tool-calls' } }; return
        }
        const malformed = group.startsWith('format-') && group !== 'format-independent'
          && (group === 'format-exhausted' || group === 'format-exhausted-two' || step === 1)
        if (malformed) {
          if (group === 'format-other-error') { yield { type: 'finish', reason: { kind: 'error', failure: { code: 'TIMEOUT', message: 'Fixture upstream timeout.' } } }; return }
          yield { type: 'tool-call-delta', index: 0, id: brandString<ToolCallId>(`malformed-${requests.length}`), name: tools.includes('execute_wallpaper_operation') ? 'execute_wallpaper_operation' : 'submit_wallpaper_evidence', argumentsDelta: '{"group":"not-a-complete-json-object"' }
          yield { type: 'finish', reason: { kind: 'error', failure: { code: 'MALFORMED_RESPONSE', message: 'Tool call arguments are not valid JSON.' } } }; return
        }
        if (group === 'typed-source-failure' && step > 1) {
          yield { type: 'text-delta', index: 0, text: 'The source operation failed; its Host receipt is authoritative.' }; yield { type: 'finish', reason: { kind: 'stop' } }; return
        }
        if (group === 'failure') {
          active--
          yield { type: 'text-delta', index: 0, text: 'The supplied task cannot be completed.' }; yield { type: 'finish', reason: { kind: 'stop' } }; return
        }
        if (tools.includes('execute_wallpaper_operation')) {
          active--
          yield call('execute_wallpaper_operation', {})
        } else if (group === '0' && step === 1) {
          yield call('bash', { command: 'unavailable' })
        } else {
          const images = options.messages.flatMap(message => message.content).filter(part => part.type === 'image')
          if (group.startsWith('reuse-')) assert.equal(images.at(-1)?.attachment.name, `source-${group}`)
          else assert.equal(images.length, 1)
          const wrong = group === '1' && step === 1
          if (!wrong) active--
          yield call('submit_wallpaper_evidence', { group: wrong ? 'wrong-semantic-group' : group, complete: true })
        }
      }
      yield { type: 'finish', reason: { kind: 'tool-calls' } }
    }
  }
  async function initialize(context: Context, globalCapacity = 8) {
    context.baseUrl = new URL('../', import.meta.url).href
    await context.plugin(Loader)
    await mountAgentLoopTestDependencies(context, { workingDirectory: true })
    await mountAgentLoopTestHarness(context)
    await context.plugin(DefaultModel, { provider: 'fixture', model: 'vision' })
    await context.plugin(AgentPresets, { default: 'standard' })
    await context.effect(async () => context.agentPresets.register({ id: 'standard', plugins: [] }))
    await context.plugin(Typert)
    await context.plugin(Storage)
    await context.plugin(JsonStorage, { root: join(directory, 'storage') })
    await context.plugin(Domains, { backend: 'json' })
    await context.plugin(Persistence, { root: join(directory, 'sessions'), compression: 'none' })
    await context.plugin(Credentials, { dshHome: directory, watch: false })
    await context.plugin(Connection)
    await context.plugin(Commands)
    await context.plugin(Attachments, { dshHome: directory })
    await context.plugin(FileUploads)
    await context.plugin(WorkspaceRegistry)
    await context.plugin(SessionQuery, { path: ':memory:', openAt: 'never' })
    await context.plugin(SessionTitles, { fallbackMaxWords: 8, fallbackMaxBytes: 70, maxTitleBytes: 140 })
    await context.plugin(Subagents, { maxActiveSubagents: globalCapacity })
    await context.plugin(Spawn)
    await context.plugin(RemoteAccess)
    await context.plugin(TypertGatewayService)
    await context.plugin(SessionController).await()
    context.effect(() => context.llm.registerAdapter(['fixture'], new Adapter()))
    context.on('session/event', (session, event) => { if (event.type === 'turn/start') mainLast.delete(session.id) })
  }
  try {
    await initialize(owner)
    const removed = new Set<SessionId>()
    owner.on('api-session/removed', id => { removed.add(id) })
    const service = await createNativeWallpaperBatchAgent(owner); assert.ok(service)
    await assert.rejects(service.preflight({ backend: 'native', provider: 'fixture', model: 'vision' }, 6, AbortSignal.timeout(50_000)),
      error => error instanceof CuratorError && error.code === 'configuration-required' && error.stage === 'wallpaper-batch-workspace')
    const workspace = await owner.workspaceRegistry.create(directory)
    const alternate = await owner.workspaceRegistry.create(await mkdtemp(join(directory, 'workspace-')))
    await owner.workspaceRegistry.setDefault(alternate.id)
    assert.equal((await service.preflight({ backend: 'native', provider: 'fixture', model: 'vision' }, 6, AbortSignal.timeout(50_000))).workspaceId, alternate.id)
    assert.equal((await service.preflight({ backend: 'native', provider: 'fixture', model: 'vision' }, 6, AbortSignal.timeout(50_000), undefined, undefined, workspace.id)).workspaceId, workspace.id)
    await assert.rejects(service.preflight({ backend: 'native', provider: 'fixture', model: 'vision' }, 6, AbortSignal.timeout(50_000), undefined, undefined, 'removed-workspace'),
      error => error instanceof CuratorError && error.stage === 'wallpaper-batch-workspace')
    await owner.workspaceRegistry.setDefault(workspace.id)
    const signal = AbortSignal.timeout(50_000)
    const binding = await service.preflight({ backend: 'native', provider: 'fixture', model: 'vision', reasoningEffort: 'medium' }, 6, signal)
    await service.ensure(binding, 'Native wallpaper batch', signal)
    const root = owner.agents.get(brandString<SessionId>(binding.sessionId)); assert.ok(root)
    mainId = root.id
    const bytes = await sharp({ create: { width: 12, height: 12, channels: 3, background: '#dddddd' } }).png().toBuffer()
    const invalidReviewSeen = new Set<string>()
    const input = (group: string, formatRetries: number | null = 2): WallpaperBatchAgentRequest => ({ ...(formatRetries === null ? {} : { nativeEvidenceFormatRetries: formatRetries }), imageVersionId: `source-${group}`, stage: 'planning', label: group === '6' ? 'complex source' : `source ${group}`,
      riskSummary: group === '6' ? 'Host: complex relationships; high reasoning suggested.' : 'Host: clear independent crop measurement; low reasoning suggested.',
      descriptor: { requestId: `request-${group}`, operation: 'wallpaper-plan', model: 'vision', provider: 'fixture', declaredModelVersion: null, replayLimitation: null, promptVersion: 'wallpaper-source-outline-visible-v5', schemaVersion: 1, reasoningEffort: group === '6' ? 'high' : 'low',
        instructions: 'Inspect only this fixture; no visual quality acceptance is implied.', inputText: `group=${group}`, images: [{ imageVersionId: `source-${group}`, digest: 'fixture-image', mime: 'image/png', role: 'original' }], maxOutputTokens: 2048, temperature: 0 },
      images: [{ imageVersionId: `source-${group}`, digest: 'fixture-image', mime: 'image/png', role: 'original', bytes }],
      outputSchema: { type: 'object', additionalProperties: false, required: ['group', 'complete'], properties: { group: { type: 'string' }, complete: { type: 'boolean' } } },
      validateOutput: output => {
        z.object({ group: z.literal(group), complete: z.literal(true) }).parse(output)
        if (group === 'review-diagnostic' && !invalidReviewSeen.has(group)) {
          invalidReviewSeen.add(group)
          throw new MediaError('vision-invalid-output', 'vision', false, 'The structured review is invalid.', 'Correct the region.', { modelOutput: null, issues: ['custom:ruleResults.0.region: Region must remain inside the image: x + width <= 1 and y + height <= 1.'] })
        }
      },
    })
    const save = async (value: unknown) => { receipts.push(metadata.parse(value)) }
    const budget = async (value: WallpaperBatchModelRequest) => { budgets.push(value); const caller = owner.agents.get(brandString<SessionId>(value.sessionId)); assert.ok(caller); assert.ok(owner.subagents.capacityOf(caller).running <= 6) }
    await t.test('six actual children overlap across seven images and the main model refills the released slot', async () => {
      const results = await Promise.all(Array.from({ length: 7 }, (_, index) => service.ask(binding, input(String(index)), signal, save, undefined, budget)))
      assert.deepEqual(results, Array.from({ length: 7 }, (_, index) => ({ group: String(index), complete: true })))
      await owner.subagents.waitForTreeWork(root); await root.whenIdle()
      assert.equal(peak, 6)
      assert.ok(budgets.some(request => request.role === 'main'))
      assert.ok(budgets.some(request => request.role === 'child' && request.requestId === 'request-0'), 'The child’s initial claim request is budgeted with its dispatched task identity.')
      assert.equal(requests.length, budgets.length, 'Every physical model request has one awaited budget admission.')
      const childRequests = requests.filter(request => request.sessionId !== root.id)
      assert.ok(childRequests.some(request => request.reasoningEffort === 'high'))
      assert.ok(childRequests.some(request => request.reasoningEffort === 'low'))
      assert.ok(requests.every(request => request.maxTokens === undefined))
      assert.ok([...childStep.values()].some(count => count >= 3), 'Unknown tools and semantic submission errors retain the native recovery loop.')
      const settled = receipts.filter(receipt => receipt.phase === 'settled')
      assert.equal(settled.length, 7)
      for (const receipt of settled) {
        const timing = receipt.timing; assert.ok(timing)
        assert.ok(timing.dispatchedAt !== undefined && timing.dispatchedAt >= timing.queuedAt)
        assert.ok(timing.claimedAt !== undefined && timing.claimedAt >= timing.dispatchedAt)
        assert.equal(timing.requests.length, receipt.modelRequests)
        assert.ok(timing.requests.every(request => request.endedAt !== undefined && request.endedAt >= request.startedAt && (request.firstOutputAt === undefined || request.firstOutputAt <= request.endedAt)))
      }
      assert.equal(new Set(settled.map(receipt => receipt.childSessionId)).size, 7)
      assert.ok(settled.every(receipt => receipt.commitCallId && receipt.turn !== undefined))
      assert.ok(settled.filter(receipt => receipt.requestId === 'request-0' || receipt.requestId === 'request-1').every(receipt => receipt.modelRequests >= 3))
      const running = receipts.filter(receipt => receipt.phase === 'running' && !receipt.recovery)
      assert.ok(running.slice(0, 6).every(receipt => receipt.userRevision === 0))
      assert.equal(running[6]?.userRevision, 1)
      const rootEvents = root.session.snapshotEvents()
      assert.ok(rootEvents.some(event => event.type === 'tool/call' && event.data.name === 'subagent'))
      const parallel = new Map<string, number>()
      for (const event of rootEvents) if (event.type === 'tool/call' && event.data.name === 'subagent') {
        const key = `${event.data.turn}:${event.data.step}`
        parallel.set(key, (parallel.get(key) ?? 0) + 1)
      }
      assert.ok(Math.max(...parallel.values()) >= 2, 'Independent ready tasks use multiple native subagent calls in the same model step.')
      const full = rootEvents.reduce(wallpaperBatchAgentProjection.apply, wallpaperBatchAgentProjection.init(root.session.header))
      assert.equal(Object.values(full.tasks).filter(task => task.status === 'completed').length, 7)
      const split = Math.floor(rootEvents.length / 2)
      const checkpoint = wallpaperBatchAgentProjection.stateSchema.parse(rootEvents.slice(0, split).reduce(wallpaperBatchAgentProjection.apply, wallpaperBatchAgentProjection.init(root.session.header)))
      assert.deepEqual(rootEvents.slice(split).reduce(wallpaperBatchAgentProjection.apply, checkpoint), full)
      const before = requests.length
      assert.deepEqual(await service.ask(binding, input('0'), signal, save, undefined, budget), { group: '0', complete: true })
      assert.equal(requests.length, before, 'A committed task is replayed without another delegation or model request.')
      const replay = receipts.at(-1); assert.ok(replay)
      const original = settled.find(receipt => receipt.requestId === 'request-0'); assert.ok(original)
      assert.equal(replay.replayed, true)
      assert.equal(replay.commitCallId, original.commitCallId)
      assert.equal(replay.turn, original.turn)
      assert.equal(replay.childSessionId, original.childSessionId)
    })
    await t.test('release accounts for the native final summary and leaves the main conversation interactive under Session Controller ownership', async () => {
      const before = requests.length, budgetBefore = budgets.length
      await service.release(binding, signal)
      assert.ok(requests.length > before)
      assert.equal(requests.length - before, budgets.length - budgetBefore)
      assert.equal(owner.agents.get(root.id), root)
      assert.equal(removed.has(root.id), false)
      const resolved = await owner.sessionController.resolveAgent(root.id)
      assert.ok('agent' in resolved)
      assert.equal(resolved.agent, root)
      const mainEvents = root.session.snapshotEvents()
      const tasks = Object.values(mainEvents.reduce(wallpaperBatchAgentProjection.apply, wallpaperBatchAgentProjection.init(root.session.header)).tasks)
      const roles = new Map<string, string>([[root.id, 'main']])
      const taskRoles = new Map<string, string>()
      for (const task of tasks) {
        assert.ok(task.childSessionId)
        assert.ok(task.imageVersionId)
        roles.set(task.childSessionId, task.imageVersionId)
        taskRoles.set(task.taskId, task.imageVersionId)
      }
      const taskRole = (id: string) => { const role = taskRoles.get(id); assert.ok(role); return role }
      const mainCalls = mainEvents.filter(event => event.type === 'tool/call')
      const delegations = mainCalls.filter(event => event.data.name === 'subagent').map(event => {
        const args = z.object({ prompt: z.string(), provider: z.string().optional(), model: z.string().optional(), reasoning_effort: z.string() }).parse(JSON.parse(event.data.arguments))
        const taskId = /taskId=([\w:-]+)/.exec(args.prompt)?.[1]; assert.ok(taskId)
        const result = mainEvents.find(result => result.type === 'tool/result' && result.data.message.source.callId === event.data.callId)
        assert.ok(result?.type === 'tool/result')
        return { tool: event.data.name, task: taskRole(taskId), ...(args.provider === undefined ? {} : { provider: args.provider }), ...(args.model === undefined ? {} : { model: args.model }), reasoningEffort: args.reasoning_effort, isError: result.data.message.isError,
          ...(result.data.error ? { error: result.data.error } : {}), ...(result.data.message.isError ? { modelText: result.data.message.content.filter(part => part.type === 'text').map(part => part.text) } : {}) }
      }).sort((a, b) => a.task.localeCompare(b.task) || Number(b.isError) - Number(a.isError))
      assert.equal(delegations.filter(call => call.isError).length, 1)
      const finish = mainCalls.find(event => event.data.name === 'finish_wallpaper_batch'); assert.ok(finish)
      const finishResult = mainEvents.find(event => event.type === 'tool/result' && event.data.message.source.callId === finish.data.callId); assert.ok(finishResult?.type === 'tool/result')
      const finishReceipt = z.object({ kind: z.literal('wallpaper-batch-finished-v1'), releaseId: z.string() }).parse(finishResult.data.meta)
      assert.equal(finishReceipt.releaseId, z.object({ releaseId: z.string() }).parse(JSON.parse(finish.data.arguments)).releaseId)
      const finishTurn = mainEvents.find(event => event.type === 'turn/end' && event.data.turn === finish.data.turn); assert.ok(finishTurn?.type === 'turn/end')
      const children = await Promise.all(['source-0', 'source-1', 'source-6'].map(async role => {
        const task = tasks.find(task => task.imageVersionId === role); assert.ok(task?.childSessionId)
        return (async (sessionId: SessionId) => {
        using observation = await owner.sessionQuery.observeSession(sessionId, { signal: signal, projectionMode: 'none' })
          const events: unknown[] = [], calls = new Map<string, { alias: string; name: string }>()
          const raw = observation.events, header = raw.find(event => event.type === 'request/header'); assert.ok(header?.type === 'request/header')
          for (const event of raw) {
            if (event.type === 'tool/call') {
              const call = { alias: `call-${calls.size + 1}`, name: event.data.name }
              calls.set(event.data.callId, call)
              const args: unknown = JSON.parse(event.data.arguments)
              events.push({ type: event.type, call: call.alias, tool: call.name, arguments: call.name === 'claim_wallpaper_task'
                ? { task: taskRole(z.object({ taskId: z.string() }).parse(args).taskId) } : args })
            }
            if (event.type === 'tool/result') {
              const call = calls.get(event.data.message.source.callId); assert.ok(call)
              const images = event.data.message.content.flatMap(part => part.type === 'image' ? [{ name: part.attachment.name, mime: part.attachment.mediaType, width: part.attachment.width, height: part.attachment.height }] : [])
              const committed = z.object({ kind: z.literal('wallpaper-batch-commit-v1'), bindingVersion: z.string(), taskId: z.string(), claimId: z.string(), childSessionId: z.string(), requestId: z.string(), result: z.object({ group: z.string(), complete: z.boolean() }) }).safeParse(event.data.meta)
              if (committed.success) {
                assert.equal(committed.data.claimId, task.claimId)
                assert.equal(committed.data.childSessionId, observation.header.id)
                assert.equal(task.commitCallId, event.data.message.source.callId)
                assert.equal(task.turn, event.data.turn)
              }
              events.push({ type: event.type, call: call.alias, tool: call.name, isError: event.data.message.isError,
                ...(event.data.error ? { error: event.data.error } : {}),
                ...(event.data.message.isError ? { modelText: event.data.message.content.filter(part => part.type === 'text').map(part => part.text) } : {}),
                ...(images.length ? { images } : {}),
                ...(committed.success ? { receipt: { kind: committed.data.kind, bindingVersion: committed.data.bindingVersion, task: taskRole(committed.data.taskId), child: roles.get(committed.data.childSessionId), requestId: committed.data.requestId, result: committed.data.result } } : {}) })
            }
            if (event.type === 'turn/end') events.push({ type: event.type, reason: event.data.reason.kind })
          }
          return { role, parent: roles.get(observation.header.parentSession ?? ''), preset: observation.header.agentPreset, model: header.data.header.config, events }

      })(brandString<SessionId>(task.childSessionId))
      }))
      const policy = [...new Set(mainEvents.flatMap(event => event.type === 'system/message' ? event.data.message.content.flatMap(part => part.type === 'text' ? part.text.split('\n') : []) : [])
        .filter(line => ['你是本批次唯一', '按Host提供', '主代理负责', '任务板没有'].some(prefix => line.startsWith(prefix))))]
      assert.equal(policy.length, 4)
      const recorded = { main: { role: 'main', preset: root.session.header.agentPreset, policy, tools: [...new Set(mainCalls.map(event => event.data.name))].sort(), delegations,
        finish: { tool: finish.data.name, isError: finishResult.data.message.isError, receipt: finishReceipt.kind, turnResult: finishTurn.data.reason.kind } }, children }
      const expectedUrl = new URL('expected/native-wallpaper-batch-agent.json', import.meta.url)
      const expected: unknown = JSON.parse(await readFile(expectedUrl, 'utf8'))
      assert.deepEqual(recorded, expected)
      const budgetAfter = budgets.length
      await owner.sessionController.prompt({ sessionId: root.id, requestId: brandString<SessionRequestId>('fixture-new-user-requirements'), mode: 'queue', content: [{ type: 'text', text: 'Keep more bottom spacing for newly claimed tasks.' }] }, signal)
      const restored = owner.agents.get(root.id); assert.ok(restored)
      await restored.whenIdle()
      assert.equal(budgets.length, budgetAfter, 'Ordinary chat does not use the completed Run’s budget callback.')
      assert.ok(restored.session.snapshotEvents().some(event => event.type === 'user/message' && event.data.source.kind === 'user' && 'rpcId' in event.data.source && event.data.source.rpcId === 'fixture-new-user-requirements'))
      const child = receipts.find(receipt => receipt.requestId === 'request-0' && receipt.phase === 'settled'); assert.ok(child?.childSessionId)
      await assert.rejects(owner.sessionController.prompt({ sessionId: brandString<SessionId>(child.childSessionId), requestId: brandString<SessionRequestId>('fixture-child-is-not-an-ordinary-conversation'), mode: 'queue', content: [{ type: 'text', text: 'Do not send this through the ordinary composer.' }] }, signal), error => z.object({ code: z.literal('session/agent-busy') }).safeParse(error).success)
      assert.deepEqual(await service.ask(binding, input('8'), signal, save, undefined, budget), { group: '8', complete: true })
      await owner.subagents.waitForTreeWork(restored); await restored.whenIdle()
      const updated = requests.filter(request => request.sessionId !== root.id && JSON.stringify(request.messages).includes('group=8'))
      assert.ok(updated.some(request => JSON.stringify(request.messages).includes('Keep more bottom spacing')))
    })
    await t.test('a real operation tool runs the existing callback once and a failed child does not cancel another image', async () => {
      const failure = service.ask(binding, input('failure'), signal, save, undefined, budget)
      const unclaimed = service.ask(binding, input('unclaimed'), signal, save, undefined, budget)
      const operation = service.perform(binding, { requestId: 'operation-99', imageVersionId: 'source-99', stage: 'rendering', label: 'render operation', summary: 'group=99' }, signal,
        async () => { executions.push('operation-99'); return { actualOperation: true } }, save, budget)
      const results = await Promise.allSettled([failure, operation, unclaimed])
      assert.equal(results[0]?.status, 'rejected')
      assert.deepEqual(results[1], { status: 'fulfilled', value: { actualOperation: true } })
      assert.equal(results[2]?.status, 'rejected', 'A child that never claims its dispatched task cannot leave the producer waiting forever.')
      assert.equal(receipts.find(receipt => receipt.phase === 'failed' && receipt.requestId === 'request-failure')?.modelRequests, 2)
      assert.equal(receipts.find(receipt => receipt.phase === 'failed' && receipt.requestId === 'request-unclaimed')?.modelRequests, 1)
      assert.deepEqual(executions, ['operation-99'])
      const current = owner.agents.get(root.id); assert.ok(current)
      await owner.subagents.waitForTreeWork(current); await current.whenIdle()
      assert.deepEqual(await service.perform(binding, { requestId: 'operation-99', imageVersionId: 'source-99', stage: 'rendering', label: 'render operation', summary: 'group=99' }, signal,
        async () => { throw new Error('Committed generation must not be repeated.') }), { actualOperation: true })
      await service.release(binding, signal)
    })
    await t.test('a source operation preserves its actual failure instead of reporting missing model evidence', async () => {
      const bound = { ...await service.preflight({ backend: 'native', provider: 'fixture', model: 'vision' }, 2, signal), protocol: 'visual-search-v1' as const }
      await service.ensure(bound, 'Source failure', signal, async () => {})
      const failure = new MediaError('remote-timeout', 'source', true, 'Source transport timed out.', 'Retry the source within its saved budget.')
      const sourceReceipts: z.infer<typeof metadata>[] = []
      let sourceOperations = 0
      await assert.rejects(service.perform(bound, { requestId: 'typed-source-failure', target: { kind: 'direction', query: 'forest', cursor: null }, stage: 'retrieving', label: 'transport failure', summary: 'group=typed-source-failure' }, signal, async () => { sourceOperations++; throw failure }, async value => { sourceReceipts.push(metadata.parse(value)) }), error => error === failure)
      const main = owner.agents.get(brandString<SessionId>(bound.sessionId)); assert.ok(main)
      await owner.subagents.waitForTreeWork(main); await main.whenIdle()
      const state = main.session.snapshotEvents().reduce(wallpaperBatchAgentProjection.apply, wallpaperBatchAgentProjection.init(main.session.header))
      const task = Object.values(state.tasks)[0]; assert.ok(task)
      assert.equal(task.status, 'failed')
      assert.equal(task.errorCode, 'remote-timeout')
      assert.equal(task.error, 'Source transport timed out.')
      assert.ok(sourceReceipts.some(value => value.phase === 'failed'))
      assert.ok(task.childSessionId)
      await using childLog = await owner.sessionPersistence.open(brandString<SessionId>(task.childSessionId), 'read')
      const events = (await childLog.read()).events
      assert.deepEqual({
        childModelRequests: requests.filter(request => request.sessionId === task.childSessionId).length,
        tools: events.filter(event => event.type === 'tool/call').map(event => event.data.name),
        state: task.status, failureCode: task.errorCode, sourceOperations,
        activeChildren: owner.subagents.capacityOf(main).running,
      }, JSON.parse(await readFile(new URL('./expected/native-source-failure.json', import.meta.url), 'utf8')))
      await service.release(bound, signal)
    })
    await t.test('a child startup timeout fails its search once while another image continues', async t => {
      const failed = { ...await service.preflight({ backend: 'native', provider: 'fixture', model: 'vision' }, 2, signal), protocol: 'visual-search-v1' as const }
      const sibling = { ...await service.preflight({ backend: 'native', provider: 'fixture', model: 'vision' }, 2, signal), protocol: 'visual-search-v1' as const }
      await service.ensure(failed, 'Startup timeout', signal, async () => {})
      await service.ensure(sibling, 'Independent image', signal, async () => {})
      const startupTimeout = new AbortController(), creating = Promise.withResolvers<void>()
      const originalTimeout = AbortSignal.timeout, originalCreate = owner.sessionPersistence.create.bind(owner.sessionPersistence)
      const timerMock = t.mock.method(AbortSignal, 'timeout', (delay: number) => delay === 60_000 ? startupTimeout.signal : originalTimeout(delay))
      let creations = 0, sourceCalls = 0
      const createMock = t.mock.method(owner.sessionPersistence, 'create', async (header: Parameters<typeof originalCreate>[0], options: Parameters<typeof originalCreate>[1]) => {
        if (header.parentSession !== failed.sessionId) return originalCreate(header, options)
        creations++
        const control = options?.signal; assert.ok(control)
        creating.resolve()
        return new Promise<never>((_resolve, reject) => {
          control.addEventListener('abort', () => reject(control.reason), { once: true })
        })
      })
      const task = { requestId: 'startup-timeout', target: { kind: 'direction' as const, query: 'forest', cursor: null }, stage: 'retrieving' as const, label: 'startup timeout', summary: 'group=startup-timeout' }
      const failedReceipts: z.infer<typeof metadata>[] = []
      const stopped = assert.rejects(service.perform(failed, task, signal, async () => { sourceCalls++; return null }, async value => { failedReceipts.push(metadata.parse(value)) }),
        error => error instanceof MediaError && error.code === 'NATIVE_CHILD_STARTUP_TIMEOUT' && !error.retryable && error.cause instanceof Error)
      await creating.promise
      startupTimeout.abort(new DOMException('Fixture child creation deadline', 'TimeoutError'))
      await stopped
      createMock.mock.restore(); timerMock.mock.restore()
      const main = owner.agents.get(brandString<SessionId>(failed.sessionId)); assert.ok(main)
      await owner.subagents.waitForTreeWork(main); await main.whenIdle()
      await assert.rejects(service.release(failed, signal), error => error instanceof MediaError && error.code === 'NATIVE_CHILD_STARTUP_TIMEOUT')
      const siblingResult = await service.perform(sibling, { ...task, requestId: 'startup-independent', summary: 'group=startup-independent' }, signal, async () => ({ retrieved: true }))
      await service.release(sibling, signal)
      const state = main.session.snapshotEvents().reduce(wallpaperBatchAgentProjection.apply, wallpaperBatchAgentProjection.init(main.session.header))
      const recorded = {
        creations, sourceCalls,
        dispatchCalls: main.session.snapshotEvents().filter(event => event.type === 'tool/call' && event.data.name === 'dispatch_visual_task').length,
        tasks: Object.values(state.tasks).map(task => ({ status: task.status, errorCode: task.errorCode })),
        failureCodes: failedReceipts.filter(receipt => receipt.phase === 'failed').map(receipt => receipt.failure?.code),
        activeChildren: owner.subagents.capacityOf(main).running,
        siblingResult,
      }
      assert.deepEqual(recorded, JSON.parse(await readFile(new URL('./expected/native-search-startup-timeout.json', import.meta.url), 'utf8')))
    })
    await t.test('ensure owns first-request accounting and an empty execution does not request a model summary', async () => {
      const empty = await service.preflight({ backend: 'native', provider: 'fixture', model: 'vision' }, 6, signal)
      let originalBudget = 0, currentBudget = 0
      await service.ensure(empty, 'Empty batch', signal, async () => { originalBudget++ }, { runId: 'empty', resumePausedTasks: false, stopDisposition: () => 'cancelled' })
      const before = requests.length
      await service.release(empty, signal)
      assert.equal(requests.length, before)
      assert.equal(originalBudget, 0)
      const next = await service.preflight({ backend: 'native', provider: 'fixture', model: 'vision' }, 6, signal)
      await service.ensure(next, 'Budget owner', signal, async () => { originalBudget++ }, { runId: 'accounted', resumePausedTasks: false, stopDisposition: () => 'cancelled' })
      await service.ensure(next, 'Budget owner', signal, async () => { currentBudget++ }, { runId: 'accounted', resumePausedTasks: false, stopDisposition: () => 'cancelled' })
      await assert.rejects(service.ensure(next, 'Another Run', signal, budget, { runId: 'another-run', resumePausedTasks: false, stopDisposition: () => 'cancelled' }), /another active execution/)
      const accountedBefore = requests.length
      await service.ask(next, input('accounted'), signal, save, undefined, async () => { throw new Error('An ask fallback must not replace the ensure budget owner.') })
      await service.release(next, signal)
      assert.equal(currentBudget, requests.length - accountedBefore)
      assert.equal(originalBudget, 0)
    })
    await t.test('a terminal main-model failure rejects every queued image and release preserves its actual failure', async () => {
      const failed = await service.preflight({ backend: 'native', provider: 'fixture', model: 'vision' }, 6, signal)
      await service.ensure(failed, 'Failing main', signal, budget)
      mainBehavior.set(failed.sessionId, 'failure')
      const results = await Promise.allSettled(['main-a', 'main-b'].map(group => service.ask(failed, input(group), signal, save)))
      assert.ok(results.every(result => result.status === 'rejected' && result.reason instanceof MediaError && result.reason.diagnostics?.issues.includes('UNSUPPORTED_OPTION')))
      assert.ok(receipts.filter(receipt => receipt.requestId === 'request-main-a' || receipt.requestId === 'request-main-b').some(receipt => receipt.failure?.code === 'UNSUPPORTED_OPTION'))
      await assert.rejects(service.release(failed, signal), error => error instanceof MediaError && error.diagnostics?.issues.includes('UNSUPPORTED_OPTION') === true)
      assert.ok(owner.agents.get(brandString<SessionId>(failed.sessionId)))
    })
    await t.test('a rejected real-request budget admission settles queued asks without calling the provider', async () => {
      const failed = await service.preflight({ backend: 'native', provider: 'fixture', model: 'vision' }, 6, signal)
      const exhausted = new CuratorError('budget-exhausted', 'budget', 'Fixture budget exhausted.')
      await service.ensure(failed, 'Exhausted main', signal, async () => { throw exhausted })
      const before = requests.length
      const results = await Promise.allSettled(['budget-a', 'budget-b'].map(group => service.ask(failed, input(group), signal, save)))
      assert.ok(results.every(result => result.status === 'rejected' && result.reason === exhausted))
      assert.equal(requests.length, before)
      await assert.rejects(service.release(failed, signal), error => error === exhausted)
    })
    await t.test('a summary turn without its finish receipt fails explicitly and an abort stops an active summary', async () => {
      const missing = await service.preflight({ backend: 'native', provider: 'fixture', model: 'vision' }, 6, signal)
      await service.ensure(missing, 'Missing summary receipt', signal, budget)
      await service.ask(missing, input('missing-summary'), signal, save)
      const missingRoot = owner.agents.get(brandString<SessionId>(missing.sessionId)); assert.ok(missingRoot)
      await owner.subagents.waitForTreeWork(missingRoot); await missingRoot.whenIdle()
      mainBehavior.set(missing.sessionId, 'no-finish')
      await assert.rejects(service.release(missing, signal), /without a completed batch-summary receipt/)
      const abort = new AbortController(), abortSignal = AbortSignal.any([signal, abort.signal])
      const held = await service.preflight({ backend: 'native', provider: 'fixture', model: 'vision' }, 6, abortSignal)
      await service.ensure(held, 'Stopped summary', abortSignal, budget, { runId: 'held-summary', resumePausedTasks: false, stopDisposition: () => 'paused' })
      await service.ask(held, input('held-summary'), abortSignal, save)
      const heldRoot = owner.agents.get(brandString<SessionId>(held.sessionId)); assert.ok(heldRoot)
      await owner.subagents.waitForTreeWork(heldRoot); await heldRoot.whenIdle()
      mainBehavior.set(held.sessionId, 'hold-summary')
      const stopped = new CuratorError('cancelled', 'wallpaper-batch', 'The summary was paused.')
      const released = assert.rejects(service.release(held, abortSignal), error => error === stopped)
      await summaryEntered.promise
      abort.abort(stopped)
      await released
      assert.equal(owner.agents.get(heldRoot.id), heldRoot)
    })
    await t.test('explicit pause resumption reuses the same child and operation while permanent cancellation remains terminal', async () => {
      const abort = new AbortController(), pauseSignal = AbortSignal.any([signal, abort.signal])
      const paused = await service.preflight({ backend: 'native', provider: 'fixture', model: 'vision' }, 6, pauseSignal)
      await service.ensure(paused, 'Pause operation', pauseSignal, budget, { runId: 'pause-run', resumePausedTasks: false, stopDisposition: () => 'paused' })
      const operation = { requestId: 'resumable-operation', imageVersionId: 'resumable-source', stage: 'rendering', label: 'resumable generation', summary: 'group=resumable' }
      const entered = Promise.withResolvers<void>()
      let generationStarts = 0
      const actualProviderOperation = { id: 'unchanged-provider-operation', state: 'sent' }
      const stopped = new CuratorError('cancelled', 'wallpaper-batch', 'The operation was paused.')
      const performing = assert.rejects(service.perform(paused, operation, pauseSignal, async () => {
        generationStarts++
        entered.resolve()
        return await new Promise<never>((_resolve, reject) => { pauseSignal.addEventListener('abort', () => reject(pauseSignal.reason), { once: true }) })
      }, save), error => error === stopped)
      await entered.promise
      const first = receipts.findLast(receipt => receipt.requestId === operation.requestId && receipt.phase === 'running'); assert.ok(first?.childSessionId)
      abort.abort(stopped)
      await performing
      await assert.rejects(service.release(paused, pauseSignal), error => error === stopped)
      await service.ensure(paused, 'Resume operation', signal, budget, { runId: 'pause-run', resumePausedTasks: true, stopDisposition: () => 'cancelled' })
      const result = await service.perform(paused, operation, signal, async () => ({ ...actualProviderOperation, state: 'succeeded' }), save)
      assert.deepEqual(result, { id: 'unchanged-provider-operation', state: 'succeeded' })
      assert.equal(generationStarts, 1)
      const final = receipts.findLast(receipt => receipt.requestId === operation.requestId && receipt.phase === 'settled'); assert.equal(final?.childSessionId, first.childSessionId)
      assert.equal(final?.modelRequests, requests.filter(request => request.sessionId === first.childSessionId).length)
      await service.release(paused, signal)
      const cancel = new AbortController(), cancelSignal = AbortSignal.any([signal, cancel.signal])
      const cancelled = await service.preflight({ backend: 'native', provider: 'fixture', model: 'vision' }, 6, cancelSignal)
      await service.ensure(cancelled, 'Permanent cancellation', cancelSignal, budget, { runId: 'cancel-run', resumePausedTasks: false, stopDisposition: () => 'cancelled' })
      const started = Promise.withResolvers<void>()
      const cancelling = assert.rejects(service.perform(cancelled, { ...operation, requestId: 'permanently-cancelled' }, cancelSignal, async () => {
        started.resolve()
        return await new Promise<never>((_resolve, reject) => { cancelSignal.addEventListener('abort', () => reject(cancelSignal.reason), { once: true }) })
      }), /permanent stop/)
      await started.promise
      cancel.abort(new CuratorError('cancelled', 'wallpaper-batch', 'permanent stop'))
      await cancelling
      await assert.rejects(service.release(cancelled, cancelSignal), /permanent stop/)
      await service.ensure(cancelled, 'Do not resurrect cancelled work', signal, budget, { runId: 'cancel-run', resumePausedTasks: true, stopDisposition: () => 'cancelled' })
      const before = requests.length
      await assert.rejects(service.perform(cancelled, { ...operation, requestId: 'permanently-cancelled' }, signal, async () => { throw new Error('Permanent cancellation must not execute again.') }), /permanent stop/)
      assert.equal(requests.length, before)
      await service.release(cancelled, signal)
    })
    await t.test('native child requests after the main summary remain budgeted and a tail budget failure rejects release', async () => {
      for (const rejectTail of [false, true]) {
        const bound = await service.preflight({ backend: 'native', provider: 'fixture', model: 'vision' }, 6, signal)
        const exhausted = new CuratorError('budget-exhausted', 'budget', 'The native tail request exhausted its budget.')
        let tail = false, tailAdmissions = 0
        await service.ensure(bound, 'Native tail accounting', signal, async value => {
          if (tail && value.role === 'child') { tailAdmissions++; if (rejectTail) throw exhausted }
          await budget(value)
        })
        const group = `tail-${rejectTail}`
        await service.ask(bound, input(group), signal, save)
        const main = owner.agents.get(brandString<SessionId>(bound.sessionId)); assert.ok(main)
        await owner.subagents.waitForTreeWork(main); await main.whenIdle()
        const receipt = receipts.findLast(value => value.requestId === `request-${group}` && value.phase === 'settled'); assert.ok(receipt?.childSessionId)
        const joined = Promise.withResolvers<void>(), continueJoin = Promise.withResolvers<void>()
        const nativeWait = owner.subagents.waitForTreeWork.bind(owner.subagents)
        let pausedJoin = false
        owner.subagents.waitForTreeWork = async root => {
          if (root === main && !pausedJoin) { pausedJoin = true; joined.resolve(); await continueJoin.promise }
          return nativeWait(root)
        }
        try {
          const release = service.release(bound, signal)
          const result = rejectTail ? assert.rejects(release, error => error === exhausted) : release
          await joined.promise
          assert.ok(main.session.snapshotEvents().some(event => event.type === 'tool/result' && z.object({ kind: z.literal('wallpaper-batch-finished-v1') }).safeParse(event.data.meta).success))
          tail = true
          await owner.subagents.sendMessage(main, brandString<SessionId>(receipt.childSessionId), [{ type: 'text', text: 'tail-accounting-after-summary' }], { signal })
          continueJoin.resolve()
          await result
          assert.equal(tailAdmissions, 1)
        } finally {
          continueJoin.resolve()
          owner.subagents.waitForTreeWork = nativeWait
        }
      }
    })
    await t.test('a real ordinary controller conversation is adopted with its opaque identity and existing history intact', async () => {
      const created = await owner.sessionController.create({ workspaceId: brandString<import('@deepseek-ai/dsh-workspace/types').WorkspaceId>(binding.workspaceId), agentPreset: 'standard' })
      const search = owner.agents.get(created.sessionId); assert.ok(search)
      await owner.sessionController.prompt({ sessionId: search.id, requestId: brandString<SessionRequestId>('fixture-search-before-adoption'), mode: 'queue', content: [{ type: 'text', text: 'Keep this existing search conversation and its history.' }] }, signal)
      await search.whenIdle()
      const history = search.session.snapshotEvents()
      assert.ok(history.some(event => event.type === 'turn/end'))
      const adopted = await service.preflight({ backend: 'native', provider: 'fixture', model: 'vision' }, 6, signal, created.sessionId)
      assert.equal(adopted.sessionId, created.sessionId)
      await service.ensure(adopted, 'Adopted search conversation', signal, budget)
      assert.deepEqual(search.session.snapshotEvents().slice(0, history.length), history)
      assert.equal(owner.agentPresets.presetForSession(search.session), 'visual-curator-batch-main-v1')
      await service.ask(adopted, input('adopted'), signal, save)
      await service.release(adopted, signal)
      assert.equal(owner.agents.get(search.id), search)
      assert.equal(removed.has(search.id), false)
      const before = budgets.length
      await owner.sessionController.prompt({ sessionId: search.id, requestId: brandString<SessionRequestId>('fixture-adopted-main-composer'), mode: 'queue', content: [{ type: 'text', text: 'Continue this adopted main conversation.' }] }, signal)
      await search.whenIdle()
      assert.equal(budgets.length, before)
    })
    await t.test('an empty native task board ends a polling turn and later Host work still wakes the main', async () => {
      const idle = await service.preflight({ backend: 'native', provider: 'fixture', model: 'vision' }, 6, signal)
      await service.ensure(idle, 'No-ready native yield', signal, budget)
      const main = owner.agents.get(brandString<SessionId>(idle.sessionId)); assert.ok(main)
      mainBehavior.set(main.id, 'poll-empty')
      const before = requests.filter(request => request.sessionId === main.id).length
      main.followup(createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'The fixture model would keep polling an empty task board.' }] }))
      await main.whenIdle()
      assert.equal(requests.filter(request => request.sessionId === main.id).length - before, 1)
      assert.equal(main.session.snapshotEvents().filter(event => event.type === 'tool/call' && event.data.name === 'list_wallpaper_tasks').length, 1)
      mainBehavior.delete(main.id)
      assert.deepEqual(await service.ask(idle, input('after-native-yield'), signal, save), { group: 'after-native-yield', complete: true })
      assert.equal(main.session.snapshotEvents().filter(event => event.type === 'tool/call' && event.data.name === 'subagent').length, 1, 'One Host-ready task is not split into six children.')
      await service.release(idle, signal)
    })
    await t.test('coordination and operation controls are frozen separately and native model selection remains user-editable', async () => {
      const controls = { coordination: { maxTokens: 1920, temperature: 0.1, reasoningEffort: 'low' as const }, operation: { maxTokens: 768, temperature: 0.2, reasoningEffort: 'medium' as const } }
      const bound = await service.preflight({ backend: 'native', provider: 'fixture', model: 'vision', reasoningEffort: 'high' }, 6, signal, undefined, controls)
      await service.ensure(bound, 'Explicit native agent controls', signal, budget, { runId: 'native-agent-controls', resumePausedTasks: false, stopDisposition: () => 'cancelled' })
      await service.perform(bound, { requestId: 'controlled-operation', imageVersionId: 'original', stage: 'rendering', label: 'controlled operation', summary: 'group=controlled-operation' }, signal, async () => ({ complete: true }), save)
      await service.ask(bound, { ...input('controlled-evidence'), descriptor: { ...input('controlled-evidence').descriptor, requestControls: { maxTokens: 3072, temperature: 0.3 } } }, signal, save)
      await service.release(bound, signal)
      const operation = receipts.findLast(receipt => receipt.requestId === 'controlled-operation' && receipt.phase === 'settled'), evidence = receipts.findLast(receipt => receipt.requestId === 'request-controlled-evidence' && receipt.phase === 'settled')
      assert.ok(operation?.childSessionId && evidence?.childSessionId)
      const actual = requests.filter(request => [bound.sessionId, operation.childSessionId, evidence.childSessionId].includes(request.sessionId)).map(request => ({ role: request.sessionId === bound.sessionId ? 'main' : request.sessionId === operation.childSessionId ? 'operation' : 'evidence', maxTokens: request.maxTokens, temperature: request.temperature, reasoningEffort: request.reasoningEffort }))
      assert.ok(actual.length > 0)
      const evidenceRows = actual.filter(row => row.role === 'evidence')
      assert.deepEqual(evidenceRows[0], { role: 'evidence', maxTokens: 768, temperature: 0.2, reasoningEffort: 'low' })
      for (const row of evidenceRows.slice(1)) assert.deepEqual(row, { role: 'evidence', maxTokens: 3072, temperature: 0.3, reasoningEffort: 'low' })
      for (const row of actual.filter(row => row.role !== 'evidence')) assert.deepEqual(row, row.role === 'main' ? { role: 'main', ...controls.coordination } : { role: 'operation', ...controls.operation })
      const main = owner.agents.get(brandString<SessionId>(bound.sessionId)); assert.ok(main)
      assert.equal(main.model.current()?.reasoningEffort, 'low')
      main.model.select({ provider: 'fixture', model: 'vision', reasoningEffort: brandString<ReasoningEffortId>('high') })
      assert.equal(main.model.current()?.reasoningEffort, 'high')
      const beforeLateNotice = requests.length
      main.followup(createUserMessage({ source: { kind: 'visual-curator-batch', update: { kind: 'binding', binding: bound } }, content: [{ type: 'text', text: 'A late saved batch notice does not request new work.' }] }))
      await main.whenIdle()
      assert.equal(requests.length, beforeLateNotice)
      const events = main.session.snapshotEvents(), board = events.reduce(wallpaperBatchAgentProjection.apply, wallpaperBatchAgentProjection.init(main.session.header))
      assert.deepEqual(board.binding?.nativeAgentControls, controls)
      assert.deepEqual(board.mainControls?.baseline, {})
      const { nativeAgentControls: _controls, ...legacy } = bound
      const beforeLegacy = requests.length
      await service.ensure(legacy, 'Frozen legacy controls remain absent', signal, budget, { runId: 'legacy-agent-controls', resumePausedTasks: false, stopDisposition: () => 'cancelled' })
      await service.perform(legacy, { requestId: 'controlled-legacy-operation', imageVersionId: 'original', stage: 'rendering', label: 'legacy operation', summary: 'group=controlled-legacy-operation' }, signal, async () => ({ complete: true }), save)
      await service.release(legacy, signal)
      assert.ok(requests.slice(beforeLegacy).length > 0)
      assert.ok(requests.slice(beforeLegacy).every(request => request.maxTokens === undefined && request.temperature === undefined && request.reasoningEffort === 'high'), JSON.stringify(requests.slice(beforeLegacy).map(request => ({ role: request.sessionId === bound.sessionId ? 'main' : 'child', maxTokens: request.maxTokens, temperature: request.temperature, reasoningEffort: request.reasoningEffort }))))

    })
    await t.test('a later ready task resumes from a fresh capacity check when the coordinator waits on completed children', async () => {
      const bound = await service.preflight({ backend: 'native', provider: 'fixture', model: 'vision' }, 3, signal)
      await service.ensure(bound, 'Recover stale capacity', signal, budget, { runId: 'stale-capacity', resumePausedTasks: false, stopDisposition: () => 'cancelled' })
      await service.ask(bound, input('capacity-first'), signal, save)
      const main = owner.agents.get(brandString<SessionId>(bound.sessionId)); assert.ok(main)
      await owner.subagents.waitForTreeWork(main); await main.whenIdle()
      mainBehavior.set(main.id, 'stale-wait-once')
      assert.deepEqual(await service.ask(bound, input('capacity-next'), signal, save), { group: 'capacity-next', complete: true })
      await service.release(bound, signal)
      const correction = main.session.snapshotEvents().find(event => event.type === 'user/message' && event.data.source.kind === 'visual-curator-dispatch-check')
      assert.ok(correction?.type === 'user/message')
      const text = correction.data.content.findLast(part => part.type === 'text'); assert.ok(text?.type === 'text')
      const board = taskBoard.parse(JSON.parse(text.text))
      const first = receipts.findLast(receipt => receipt.requestId === 'request-capacity-first' && receipt.phase === 'settled')
      const second = receipts.findLast(receipt => receipt.requestId === 'request-capacity-next' && receipt.phase === 'settled')
      assert.ok(first?.childSessionId && second?.childSessionId)
      const recorded = { first: 'completed', second: 'completed', correctedActiveCount: board.capacity.running, readyTasks: board.tasks.filter(task => task.status === 'ready').length, reusedChild: first.childSessionId === second.childSessionId, source: correction.data.source.kind }
      assert.deepEqual(recorded, JSON.parse(await readFile(new URL('expected/native-dispatch-recovery.json', import.meta.url), 'utf8')))
    })
    await t.test('a coordinator that ignores the unchanged correction fails visibly instead of leaving a ready task idle', async () => {
      const bound = await service.preflight({ backend: 'native', provider: 'fixture', model: 'vision' }, 3, signal)
      await service.ensure(bound, 'Reject idle ready work', signal, budget, { runId: 'repeated-stale-capacity', resumePausedTasks: false, stopDisposition: () => 'cancelled' })
      const main = owner.agents.get(brandString<SessionId>(bound.sessionId)); assert.ok(main)
      mainBehavior.set(main.id, 'stale-wait-always')
      const before = requests.filter(request => request.sessionId === main.id).length
      await assert.rejects(service.ask(bound, input('capacity-unhandled'), signal, save), /coordinator stopped again/)
      await main.whenIdle()
      assert.equal(requests.filter(request => request.sessionId === main.id).length - before, 2)
      const board = main.session.snapshotEvents().reduce(wallpaperBatchAgentProjection.apply, wallpaperBatchAgentProjection.init(main.session.header))
      assert.ok(Object.values(board.tasks).every(task => task.status === 'failed'))
    })
    await t.test('batch closure rejects a two-minute native wait when every child has already settled', async () => {
      const bound = await service.preflight({ backend: 'native', provider: 'fixture', model: 'vision' }, 6, signal)
      await service.ensure(bound, 'No stale completion wait', signal, budget, { runId: 'wait-after-settlement', resumePausedTasks: false, stopDisposition: () => 'cancelled' })
      await service.ask(bound, input('wait-after-settlement'), signal, save)
      const main = owner.agents.get(brandString<SessionId>(bound.sessionId)); assert.ok(main)
      await owner.subagents.waitForTreeWork(main); await main.whenIdle()
      mainBehavior.set(main.id, 'wait-empty')
      await service.release(bound, signal)
      const events = main.session.snapshotEvents()
      const call = events.find(event => event.type === 'tool/call' && event.data.name === 'wait_agent'); assert.ok(call?.type === 'tool/call')
      const result = events.find(event => event.type === 'tool/result' && event.data.message.source.callId === call.data.callId); assert.ok(result?.type === 'tool/result')
      assert.equal(result.data.message.isError, true)
      assert.ok(result.data.message.content.some(part => part.type === 'text' && part.text.includes('no pending child update')), JSON.stringify(result.data))
      assert.ok(events.some(event => event.type === 'tool/result' && z.object({ kind: z.literal('wallpaper-batch-finished-v1') }).safeParse(event.data.meta).success))
    })
    await t.test('review diagnostics are logged and reach the corrective model request within one recovery attempt', async () => {
      const bound = await service.preflight({ backend: 'native', provider: 'fixture', model: 'vision' }, 6, signal)
      await service.ensure(bound, 'review-diagnostic', signal, budget)
      assert.deepEqual(await service.ask(bound, input('review-diagnostic', 1), signal, save), { group: 'review-diagnostic', complete: true })
      await service.release(bound, signal)
      const receipt = receipts.findLast(receipt => receipt.requestId === 'request-review-diagnostic' && receipt.phase !== 'reserved')
      assert.ok(receipt?.childSessionId)
      const failures = await (async (sessionId: SessionId) => {
        using observation = await owner.sessionQuery.observeSession(sessionId, { signal: signal, projectionMode: 'none' })
return observation.events.flatMap(event => event.type === 'tool/result' && event.data.message.isError
        ? [{ code: event.data.error?.code, text: event.data.message.content.flatMap(part => part.type === 'text' ? [part.text] : []) }] : [])

      })(brandString<SessionId>(receipt.childSessionId))
      const expected: unknown = JSON.parse(await readFile(new URL('expected/native-review-diagnostic.json', import.meta.url), 'utf8'))
      assert.deepEqual(failures, expected)
      assert.equal(receipt.recovery?.attempt, 1)
      assert.equal(receipt.recovery?.status, 'recovered')
    })
    for (const group of ['bound-reason', 'bound-obstacle']) await t.test('an invalid source endpoint reason is corrected on the same claim: ' + group, async () => {
      const task = input(group, 1), source = task.images[0]!
      const detail = { ...source, role: 'wallpaper-original-detail-only', imageVersionId: 'detail-top' }
      const rect = { x: 0.21, y: 0, width: 0.47, height: 0.565 }
      const images = [{ ...source, role: 'wallpaper-original' }, detail]
      const { boundSchema, freshSchema } = wallpaperSourceEdgeEvidence({ images, rules: [], requestId: group, taskBrief: 'Inspect the head top.', usage: { imageRepresentations: [{ imageVersionId: detail.imageVersionId, sourceImageVersionId: source.imageVersionId, sourceRect: rect }] } }, [{ entityId: 'child', name: 'Child', edge: 'top', rect }], [0])
      const submission = z.strictObject({ proposal: group === 'bound-reason' ? boundSchema.superRefine(validateFreshEndpointReasons) : freshSchema })
      const bound = await service.preflight({ backend: 'native', provider: 'fixture', model: 'vision' }, 6, signal)
      await service.ensure(bound, group, signal, budget)
      const result = await service.ask(bound, { ...task, images, outputSchema: wallpaperInspectionToolSchema(submission), validateOutput: value => { submission.parse(value) } }, signal, save)
      assert.equal(submission.parse(result).proposal.measurements.m1?.status, 'unknown')
      const receipt = receipts.findLast(row => row.requestId === task.descriptor.requestId && row.phase === 'settled')
      assert.equal(receipt?.recovery?.status, 'recovered')
      assert.equal(receipt.recovery.code, 'INVALID_ARGS')
      assert.equal(receipt.recovery.attempt, 1)
      assert.equal(receipt.timing?.requests.length, 3)
      await service.release(bound, signal)
    })
    await t.test('a draft submission in the same response is refused while its real measurement still commits', async () => {
      const task = input('bound-draft', 1), source = task.images[0]!
      const detail = { ...source, role: 'wallpaper-original-detail-only', imageVersionId: 'detail-top' }
      const rect = { x: 0.21, y: 0, width: 0.47, height: 0.565 }
      const images = [{ ...source, role: 'wallpaper-original' }, detail]
      const { freshSchema } = wallpaperSourceEdgeEvidence({ images, rules: [], requestId: 'bound-draft', taskBrief: 'Inspect the head top.', usage: { imageRepresentations: [{ imageVersionId: detail.imageVersionId, sourceImageVersionId: source.imageVersionId, sourceRect: rect }] } }, [{ entityId: 'child', name: 'Child', edge: 'top', rect }], [0])
      const submission = z.strictObject({ proposal: freshSchema })
      const bound = await service.preflight({ backend: 'native', provider: 'fixture', model: 'vision' }, 6, signal)
      await service.ensure(bound, 'bound-draft', signal, budget)
      const result = await service.ask(bound, { ...task, images, outputSchema: wallpaperInspectionToolSchema(submission), validateOutput: value => { submission.parse(value) } }, signal, save)
      // The placeholder draft never reaches the commit path, so its rejection cannot release the claim.
      assert.deepEqual(submission.parse(result).proposal.measurements.m1, { entityId: 'child', cropImageVersionId: 'detail-top', edge: 'top', status: 'measured', coordinate: 0.42, part: 'Head top' })
      const receipt = receipts.findLast(row => row.requestId === task.descriptor.requestId && row.phase === 'settled')
      assert.ok(receipt?.childSessionId)
      const child = owner.agents.get(brandString<SessionId>(receipt.childSessionId)); assert.ok(child)
      const results = child.session.snapshotEvents().flatMap(event => event.type === 'tool/result' ? [event.data] : [])
      const refused = results.filter(data => data.error?.code === 'INVALID_ARGS')
      assert.equal(refused.length, 1, 'Only the draft is refused; the sibling real measurement is not re-judged')
      assert.ok(refused[0]?.message.content.some(part => part.type === 'text' && part.text.includes('measurements.m1.reason')))
      assert.equal(results.some(data => data.error?.code === 'INVALID_ARGS' && JSON.stringify(data.message.content).includes('not claimed by the calling child')), false)
      assert.ok(results.some(data => z.object({ kind: z.literal('wallpaper-batch-commit-v1') }).safeParse(data.meta).success), 'The claim still commits its real result')
      assert.equal(receipt.recovery, undefined, 'A corrected sibling submission needs no format recovery round')
      await service.release(bound, signal)
    })
    await t.test('schema-rejected submissions share the durable format allowance and stop before another model request', async () => {
      for (const scenario of [
        { group: 'args-recovered', limit: 1, success: true, requests: 3, code: 'INVALID_ARGS' },
        { group: 'args-exhausted', limit: 1, success: false, requests: 3, code: 'INVALID_ARGS' },
        { group: 'args-disabled', limit: 0, success: false, requests: 2, code: 'INVALID_ARGS' },
        { group: 'args-mixed', limit: 1, success: false, requests: 3, code: 'INVALID_ARGS' },
      ]) {
        const bound = await service.preflight({ backend: 'native', provider: 'fixture', model: 'vision' }, 6, signal)
        await service.ensure(bound, scenario.group, signal, budget, { runId: scenario.group, resumePausedTasks: false, stopDisposition: () => 'cancelled' })
        const result = service.ask(bound, input(scenario.group, scenario.limit ?? null), signal, save)
        if (scenario.success) assert.deepEqual(await result, { group: scenario.group, complete: true })
        else await assert.rejects(result, error => error instanceof MediaError && error.code === 'vision-invalid-output')
        await service.release(bound, signal)
        const receipt = receipts.findLast(receipt => receipt.requestId === `request-${scenario.group}` && receipt.phase !== 'reserved'); assert.ok(receipt?.childSessionId)
        assert.equal(requests.filter(request => request.sessionId === receipt.childSessionId).length, scenario.requests)
        assert.equal(receipt.recovery?.status, scenario.success ? 'recovered' : 'exhausted')
        assert.equal(receipt.recovery?.attempt, scenario.limit)
        assert.equal(receipt.recovery?.code, scenario.code)
        const main = owner.agents.get(brandString<SessionId>(bound.sessionId)); assert.ok(main)
        const events = main.session.snapshotEvents(), split = Math.floor(events.length / 2)
        const full = events.reduce(wallpaperBatchAgentProjection.apply, wallpaperBatchAgentProjection.init(main.session.header))
        const saved = wallpaperBatchAgentProjection.stateSchema.parse(events.slice(0, split).reduce(wallpaperBatchAgentProjection.apply, wallpaperBatchAgentProjection.init(main.session.header)))
        assert.deepEqual(events.slice(split).reduce(wallpaperBatchAgentProjection.apply, saved), full)
        const task = Object.values(full.tasks).find(task => task.requestId === `request-${scenario.group}`); assert.ok(task)
        assert.equal(task.formatRecovery?.attempt, scenario.limit)
      }
    })
    await t.test('only claimed unsubmitted evidence receives bounded same-child malformed-response recovery', async () => {
      const recorded: unknown[] = []
      for (const scenario of [
        { group: 'format-recovered', limit: 1, result: 'completed', models: 3 },
        { group: 'format-exhausted', limit: 1, result: 'failed', models: 3 },
        { group: 'format-exhausted-two', limit: 2, result: 'failed', models: 4 },
        { group: 'format-disabled', limit: 0, result: 'failed', models: 2 },
        { group: 'format-legacy', limit: undefined, result: 'failed', models: 2 },
        { group: '0', limit: 1, result: 'completed', models: 3 },
        { group: 'format-unclaimed', limit: 1, result: 'failed', models: 1 },
        { group: 'format-other-error', limit: 1, result: 'failed', models: 2 },
        { group: 'format-operation', limit: 1, result: 'failed', models: 2 },
        { group: 'format-cancelled', limit: 1, result: 'cancelled', models: 2 },
        { group: 'format-budget', limit: 1, result: 'failed', models: 2 },
      ]) {
        const stop = new AbortController(), currentSignal = AbortSignal.any([signal, stop.signal])
        const bounded = await service.preflight({ backend: 'native', provider: 'fixture', model: 'vision' }, 6, currentSignal)
        const exhausted = new CuratorError('budget-exhausted', 'budget', 'The format recovery has no remaining vision budget.')
        const cancelled = new CuratorError('cancelled', 'wallpaper-batch', 'The format recovery was cancelled.')
        await service.ensure(bounded, `Bounded ${scenario.group}`, currentSignal, async value => {
          if (scenario.group === 'format-budget' && value.role === 'child' && childStep.get(value.sessionId) === 2) throw exhausted
          await budget(value)
        }, { runId: scenario.group, resumePausedTasks: false, stopDisposition: () => 'cancelled' })
        const saveRecovery = async (value: unknown) => {
          await save(value)
          const receipt = metadata.parse(value)
          if (scenario.group === 'format-cancelled' && receipt.recovery?.status === 'retrying') stop.abort(cancelled)
        }
        let operations = 0
        const attempt: Promise<unknown> = scenario.group === 'format-operation'
          ? service.perform(bounded, { requestId: 'request-format-operation', imageVersionId: 'source-format-operation', stage: 'rendering', label: 'format operation', summary: 'group=format-operation' }, currentSignal, async () => { operations++; return { unexpected: true } }, saveRecovery)
          : service.ask(bounded, input(scenario.group, scenario.limit ?? null), currentSignal, saveRecovery)
        const independent: Promise<unknown> | undefined = scenario.group === 'format-exhausted' ? service.ask(bounded, input('format-independent'), currentSignal, save) : undefined
        const results: PromiseSettledResult<unknown>[] = await Promise.allSettled(independent ? [attempt, independent] : [attempt])
        if (scenario.result === 'completed') assert.deepEqual(results[0], { status: 'fulfilled', value: { group: scenario.group, complete: true } })
        else assert.equal(results[0]?.status, 'rejected', scenario.group)
        if (results[0]?.status === 'rejected' && scenario.group !== 'format-budget' && scenario.group !== 'format-cancelled') {
          const error: unknown = results[0].reason
          assert.ok(error instanceof MediaError, `${scenario.group}: ${error instanceof Error ? error.message : String(error)}`)
          if (scenario.group === 'format-other-error') assert.equal(error.code, 'remote-timeout')
          else {
            assert.equal(error.code, 'vision-invalid-output')
            assert.deepEqual(error.diagnostics, { modelOutput: null, issues: ['MALFORMED_RESPONSE'] })
            assert.ok(error.cause instanceof LlmError && error.cause.code === 'MALFORMED_RESPONSE')
            assert.ok(error.safeMessage.includes('复审任务可仅续复审'))
          }
        }
        if (independent) assert.deepEqual(results[1], { status: 'fulfilled', value: { group: 'format-independent', complete: true } })
        assert.equal(operations, 0)
        if (scenario.group === 'format-budget') await assert.rejects(service.release(bounded, currentSignal), error => error === exhausted)
        else if (scenario.group === 'format-cancelled') await assert.rejects(service.release(bounded, currentSignal), error => error === cancelled)
        else await service.release(bounded, currentSignal)
        const receipt = receipts.findLast(receipt => receipt.requestId === `request-${scenario.group}` && receipt.phase !== 'reserved'); assert.ok(receipt?.childSessionId, scenario.group)
        const summary = await (async (sessionId: SessionId) => {
        using observation = await owner.sessionQuery.observeSession(sessionId, { signal: signal, projectionMode: 'none' })
          const events = observation.events, calls = events.filter(event => event.type === 'tool/call')
          const malformed = events.filter(event => event.type === 'assistant/attempt').filter(event => event.data.stream.some(frame => frame.type === 'chunk' && frame.chunk.type === 'finish' && frame.chunk.reason.kind === 'error' && frame.chunk.reason.failure.code === 'MALFORMED_RESPONSE'))
          const notices = events.flatMap(event => event.type === 'user/message' && event.data.source.kind === 'visual-curator-batch' && event.data.source.update.kind === 'evidence-format-recovery'
            ? [{ status: event.data.source.update.recovery.status, attempt: event.data.source.update.recovery.attempt, limit: event.data.source.update.recovery.limit, text: event.data.content.filter(part => part.type === 'text').map(part => part.text).join('\n') }] : [])
          const submissions = calls.filter(event => event.data.name === 'submit_wallpaper_evidence' || event.data.name === 'execute_wallpaper_operation')
          for (const event of malformed) {
            const argumentsText = event.data.stream.flatMap(frame => frame.type === 'chunk' && frame.chunk.type === 'tool-call-delta' ? [frame.chunk.argumentsDelta] : []).join('')
            if (argumentsText) assert.throws(() => JSON.parse(argumentsText))
          }
          if (scenario.result === 'completed') {
            assert.equal(submissions.length, 1)
            assert.ok(malformed.every(event => event.data.turn === submissions[0]?.data.turn && event.data.step === submissions[0]?.data.step))
            const retryRequest = requests.filter(request => request.sessionId === observation.header.id).at(-1); assert.ok(retryRequest)
            if (malformed.length) assert.ok(retryRequest.messages.flatMap(message => message.content).some(part => part.type === 'text' && part.text.includes('原子代理格式恢复 1/1')))
            else assert.equal(notices.length, 0)
          } else assert.equal(submissions.length, 0)
          return { group: scenario.group, limit: scenario.limit ?? null, result: scenario.result, physicalModels: requests.filter(request => request.sessionId === observation.header.id).length,
            claimed: calls.filter(event => event.data.name === 'claim_wallpaper_task').length, malformedAttempts: malformed.length, submissions: submissions.length,
            toolErrors: events.flatMap(event => event.type === 'tool/result' && event.data.message.isError ? [event.data.error?.code ?? 'tool-error'] : []),
            recovery: receipt.recovery ? { status: receipt.recovery.status, attempt: receipt.recovery.attempt, limit: receipt.recovery.limit } : null,
            failure: receipt.failure?.code ?? null, notices }

      })(brandString<SessionId>(receipt.childSessionId))
        assert.equal(summary.physicalModels, scenario.models, scenario.group)
        recorded.push(summary)
        if (scenario.group === 'format-recovered') {
          const before = requests.length
          assert.deepEqual(await service.ask(bounded, input(scenario.group, scenario.limit ?? null), signal, save), { group: scenario.group, complete: true })
          assert.equal(requests.length, before)
          assert.equal(receipts.at(-1)?.recovery?.status, 'recovered')
        }
        const root = owner.agents.get(brandString<SessionId>(bounded.sessionId)); assert.ok(root)
        const events = root.session.snapshotEvents(), split = Math.floor(events.length / 2)
        const full = events.reduce(wallpaperBatchAgentProjection.apply, wallpaperBatchAgentProjection.init(root.session.header))
        const saved = wallpaperBatchAgentProjection.stateSchema.parse(events.slice(0, split).reduce(wallpaperBatchAgentProjection.apply, wallpaperBatchAgentProjection.init(root.session.header)))
        assert.deepEqual(events.slice(split).reduce(wallpaperBatchAgentProjection.apply, saved), full)
      }
      const expectedUrl = new URL('expected/native-wallpaper-evidence-recovery.json', import.meta.url)
      const expected: unknown = JSON.parse(await readFile(expectedUrl, 'utf8'))
      assert.deepEqual(recorded, expected)
    })
    await t.test('native send_message reuses same-image workers with new claims, crops and schemas while isolating incompatible assignments', async () => {
      const bound = await service.preflight({ backend: 'native', provider: 'fixture', model: 'vision' }, 6, signal)
      await service.ensure(bound, 'Same original image worker reuse', signal, budget, { runId: 'worker-reuse', resumePausedTasks: false, stopDisposition: () => 'cancelled' })
      const main = owner.agents.get(brandString<SessionId>(bound.sessionId)); assert.ok(main)
      const sourceImageVersionId = 'immutable-reuse-original'
      const first = { ...input('reuse-first'), imageVersionId: sourceImageVersionId, inputVersion: 'source-plan-v1' }
      await service.ask(bound, first, signal, save)
      await owner.subagents.waitForTreeWork(main); await main.whenIdle()
      const firstReceipt = receipts.findLast(receipt => receipt.requestId === first.descriptor.requestId && receipt.phase === 'settled'); assert.ok(firstReceipt?.childSessionId)
      const crop = await sharp({ create: { width: 8, height: 16, channels: 3, background: '#33aa44' } }).png().toBuffer()
      const second: WallpaperBatchAgentRequest = { ...input('reuse-second'), imageVersionId: sourceImageVersionId, inputVersion: 'crop-plan-v2', stage: 'reviewing',
        descriptor: { ...input('reuse-second').descriptor, instructions: 'Inspect the new crop and current inputVersion only; an earlier crop is not current evidence.', images: [{ imageVersionId: 'new-crop', digest: 'fixture-new-crop', mime: 'image/png', role: 'detail' }] },
        images: [{ imageVersionId: 'new-crop', digest: 'fixture-new-crop', mime: 'image/png', role: 'detail', bytes: crop }],
        outputSchema: { type: 'object', additionalProperties: false, required: ['group', 'complete', 'cropId'], properties: { group: { type: 'string', const: 'reuse-second' }, complete: { type: 'boolean' }, cropId: { type: 'string', const: 'new-crop' } } },
        validateOutput(value) { z.strictObject({ group: z.literal('reuse-second'), complete: z.literal(true), cropId: z.literal('new-crop') }).parse(value) },
      }
      assert.deepEqual(await service.ask(bound, second, signal, save), { group: 'reuse-second', complete: true, cropId: 'new-crop' })
      await owner.subagents.waitForTreeWork(main); await main.whenIdle()
      const secondReceipt = receipts.findLast(receipt => receipt.requestId === second.descriptor.requestId && receipt.phase === 'settled'); assert.ok(secondReceipt?.childSessionId)
      assert.equal(secondReceipt.childSessionId, firstReceipt.childSessionId)
      assert.equal(secondReceipt.reusedFromTaskId, firstReceipt.taskId)
      const reusableDispatches = requests.filter(request => request.sessionId === main.id && request.messages.some(message => message.content.some(part => {
        if (part.type !== 'text' || !part.text.startsWith('{')) return false
        const snapshot = z.object({ dispatchSnapshot: z.object({ tasks: z.array(z.object({ taskId: z.string(), status: z.string(), spawnAllowed: z.boolean().optional() })) }) }).safeParse(JSON.parse(part.text))
        return snapshot.success && snapshot.data.dispatchSnapshot.tasks.some(task => task.taskId === secondReceipt.taskId && task.status === 'ready')
      })))
      assert.ok(reusableDispatches.length > 0)
      assert.ok(reusableDispatches.every(request => !request.tools?.some(tool => tool.name === 'subagent')), 'A ready task with an idle compatible worker hides new-child creation.')
      assert.equal(secondReceipt.modelRequests, 5, 'Each new task counts only its own native physical requests, including rejected stale submissions.')
      const sourceTasks = Object.values(main.session.snapshotEvents().reduce(wallpaperBatchAgentProjection.apply, wallpaperBatchAgentProjection.init(main.session.header)).tasks)
      const firstTask = sourceTasks.find(task => task.requestId === first.descriptor.requestId), secondTask = sourceTasks.find(task => task.requestId === second.descriptor.requestId)
      assert.ok(firstTask?.claimId && secondTask?.claimId)
      assert.notEqual(secondTask.claimId, firstTask.claimId)
      assert.notEqual(secondTask.commitCallId, firstTask.commitCallId)
      assert.notDeepEqual(secondTask.images, firstTask.images)
      assert.equal(secondTask.inputVersion, 'crop-plan-v2')
      assert.ok(secondTask.turn !== undefined && firstTask.turn !== undefined && secondTask.turn > firstTask.turn)
      const physicalBeforeReplay = requests.length
      assert.deepEqual(await service.ask(bound, second, signal, save), secondTask.result)
      assert.equal(requests.length, physicalBeforeReplay)
      assert.equal(receipts.at(-1)?.commitCallId, secondReceipt.commitCallId)
      assert.equal(receipts.at(-1)?.reusedFromTaskId, firstReceipt.taskId)

      incompatibleReuseTarget = firstReceipt.childSessionId
      await service.ask(bound, input('reuse-foreign'), signal, save)
      await owner.subagents.waitForTreeWork(main); await main.whenIdle()
      const foreign = receipts.findLast(receipt => receipt.requestId === 'request-reuse-foreign' && receipt.phase === 'settled'); assert.ok(foreign?.childSessionId)
      assert.equal(foreign.childSessionId, firstReceipt.childSessionId, 'An independent evidence context can fall back to a worker from another stage.')
      assert.equal(foreign.reusedFromTaskId, secondReceipt.taskId)
      const routeChange = { ...input('reuse-route'), imageVersionId: sourceImageVersionId, descriptor: { ...input('reuse-route').descriptor, model: 'other-vision' } }
      main.model.select({ provider: 'fixture', model: 'other-vision' })
      await service.ask(bound, routeChange, signal, save)
      await owner.subagents.waitForTreeWork(main); await main.whenIdle()
      const route = receipts.findLast(receipt => receipt.requestId === routeChange.descriptor.requestId && receipt.phase === 'settled'); assert.ok(route?.childSessionId)
      assert.notEqual(route.childSessionId, firstReceipt.childSessionId)
      assert.ok(incompatibleReuseAttempted)
      main.model.select({ provider: 'fixture', model: 'vision' })

      const operation = { requestId: 'reuse-operation-one', imageVersionId: sourceImageVersionId, stage: 'rendering', label: 'reuse operation', summary: 'group=reuse-operation' }
      let operationCalls = 0
      await service.perform(bound, operation, signal, async () => ({ operation: ++operationCalls }), save)
      await owner.subagents.waitForTreeWork(main); await main.whenIdle()
      const opFirst = receipts.findLast(receipt => receipt.requestId === operation.requestId && receipt.phase === 'settled'); assert.ok(opFirst?.childSessionId)
      assert.notEqual(opFirst.childSessionId, firstReceipt.childSessionId)
      assert.deepEqual(await service.perform(bound, { ...operation, requestId: 'reuse-operation-two' }, signal, async () => ({ operation: ++operationCalls }), save), { operation: 2 })
      await owner.subagents.waitForTreeWork(main); await main.whenIdle()
      const opSecond = receipts.findLast(receipt => receipt.requestId === 'reuse-operation-two' && receipt.phase === 'settled'); assert.ok(opSecond?.childSessionId)
      assert.equal(opSecond.childSessionId, opFirst.childSessionId)
      assert.equal(opSecond.reusedFromTaskId, opFirst.taskId)
      assert.equal(operationCalls, 2, 'Reusing a conversation invokes the new operation once and never replays the old operation.')

      main.followup(createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'New user requirements apply only to future assignments.' }] }))
      await main.whenIdle()
      await service.ask(bound, { ...input('reuse-revision'), imageVersionId: sourceImageVersionId }, signal, save)
      await owner.subagents.waitForTreeWork(main); await main.whenIdle()
      const revised = receipts.findLast(receipt => receipt.requestId === 'request-reuse-revision' && receipt.phase === 'settled'); assert.ok(revised?.childSessionId)
      assert.notEqual(revised.childSessionId, firstReceipt.childSessionId)
      assert.equal(revised.userRevision, 1)
      await service.release(bound, signal)

      const events = main.session.snapshotEvents(), board = events.reduce(wallpaperBatchAgentProjection.apply, wallpaperBatchAgentProjection.init(main.session.header)), split = Math.floor(events.length / 2)
      const checkpoint = wallpaperBatchAgentProjection.stateSchema.parse(events.slice(0, split).reduce(wallpaperBatchAgentProjection.apply, wallpaperBatchAgentProjection.init(main.session.header)))
      assert.deepEqual(events.slice(split).reduce(wallpaperBatchAgentProjection.apply, checkpoint), board)
      const taskNames = new Map(Object.values(board.tasks).map(task => [task.taskId, task.requestId]))
      const childEvents = await (async (sessionId: SessionId) => {
        using observation = await owner.sessionQuery.observeSession(sessionId, { signal: signal, projectionMode: 'none' })
        assert.equal(observation.header.parentSession, main.id)
        const calls = new Map<string, string>(), recorded: unknown[] = []
        for (const event of observation.events) {
          if (event.type === 'tool/call') {
            calls.set(event.data.callId, event.data.name)
            const args: unknown = JSON.parse(event.data.arguments)
            recorded.push({ type: event.type, tool: event.data.name, arguments: event.data.name === 'claim_wallpaper_task' ? { task: taskNames.get(z.object({ taskId: z.string() }).parse(args).taskId) } : args })
          }
          if (event.type === 'tool/result') {
            const committed = z.object({ kind: z.literal('wallpaper-batch-commit-v1'), taskId: z.string() }).safeParse(event.data.meta)
            recorded.push({ type: event.type, tool: calls.get(event.data.message.source.callId), isError: event.data.message.isError,
              ...(event.data.error ? { error: event.data.error } : {}), ...(committed.success ? { committedTask: taskNames.get(committed.data.taskId) } : {}),
              images: event.data.message.content.flatMap(part => part.type === 'image' ? [{ name: part.attachment.name, width: part.attachment.width, height: part.attachment.height }] : []) })
          }
          if (event.type === 'turn/end') recorded.push({ type: event.type, reason: event.data.reason.kind })
        }
        return recorded

      })(brandString<SessionId>(firstReceipt.childSessionId))
      const record = { policy: events.flatMap(event => event.type === 'system/message' ? event.data.message.content.flatMap(part => part.type === 'text' ? part.text.split('\n').filter(line => line.startsWith('ready任务列出')) : []) : []).at(-1),
        assignments: Object.values(board.tasks).map(task => ({ request: task.requestId, image: task.imageVersionId, kind: task.kind, stage: task.stage, userRevision: task.userRevision, model: task.modelRoute, status: task.status, reusedFrom: task.reusedFromTaskId ? taskNames.get(task.reusedFromTaskId) : null })), childEvents,
        rejectedIncompatibleDelivery: events.some(event => event.type === 'tool/result' && event.data.message.isError && event.data.message.content.some(part => part.type === 'text' && part.text.includes('not an idle compatible candidate'))) }
      assert.equal(record.rejectedIncompatibleDelivery, true)
      reusableCase = { binding: bound, sourceImageVersionId, finalChild: revised.childSessionId, record }
    })
    await t.test('cross-image continuation replaces the old model surface and gives every task its own pixels, claim and title', async () => {
      const bound = await service.preflight({ backend: 'native', provider: 'fixture', model: 'vision' }, 10, signal)
      await service.ensure(bound, 'Cross-image native workers', signal, budget, { runId: 'cross-image-workers', resumePausedTasks: false, stopDisposition: () => 'paused' })
      const main = owner.agents.get(brandString<SessionId>(bound.sessionId)); assert.ok(main)
      assert.equal(owner.subagents.capacityOf(main).limit, 8, 'The stricter actual global limit wins over a new batch limit of ten.')
      assert.equal(owner.subagents.capacityOf(root).limit, 6, 'Existing batches keep their frozen capacity.')
      const first = { ...input('cross-first'), imageIndex: 1, descriptor: { ...input('cross-first').descriptor, requestControls: { maxTokens: 1536, temperature: 0.1 } } }
      await service.ask(bound, first, signal, save)
      await owner.subagents.waitForTreeWork(main); await main.whenIdle()
      const firstReceipt = receipts.findLast(receipt => receipt.requestId === first.descriptor.requestId && receipt.phase === 'settled'); assert.ok(firstReceipt?.childSessionId)
      const crop = await sharp({ create: { width: 8, height: 16, channels: 3, background: '#2266bb' } }).png().toBuffer()
      const second: WallpaperBatchAgentRequest = { ...input('cross-second'), imageIndex: 2, inputVersion: 'second-source-crop-v2',
        descriptor: { ...input('cross-second').descriptor, requestControls: { maxTokens: 3072, temperature: 0.2 }, reasoningEffort: 'high', images: [{ imageVersionId: 'cross-second-crop', digest: 'fixture-second-crop', mime: 'image/png', role: 'detail' }] },
        images: [{ imageVersionId: 'cross-second-crop', digest: 'fixture-second-crop', mime: 'image/png', role: 'detail', bytes: crop }],
        outputSchema: { type: 'object', additionalProperties: false, required: ['group', 'complete', 'cropId'], properties: { group: { type: 'string', const: 'cross-second' }, complete: { type: 'boolean' }, cropId: { type: 'string', const: 'cross-second-crop' } } },
        validateOutput(value) { z.strictObject({ group: z.literal('cross-second'), complete: z.literal(true), cropId: z.literal('cross-second-crop') }).parse(value) },
      }
      assert.deepEqual(await service.ask(bound, second, signal, save), { group: 'cross-second', complete: true, cropId: 'cross-second-crop' })
      await owner.subagents.waitForTreeWork(main); await main.whenIdle()
      const secondReceipt = receipts.findLast(receipt => receipt.requestId === second.descriptor.requestId && receipt.phase === 'settled'); assert.ok(secondReceipt?.childSessionId)
      assert.equal(secondReceipt.childSessionId, firstReceipt.childSessionId)
      assert.equal(secondReceipt.reusedFromTaskId, firstReceipt.taskId)
      assert.equal(secondReceipt.modelRequests, 5)
      const third = { ...input('cross-third'), imageIndex: 3, descriptor: { ...input('cross-third').descriptor, requestControls: null } }
      await service.ask(bound, third, signal, save)
      await owner.subagents.waitForTreeWork(main); await main.whenIdle()
      const thirdReceipt = receipts.findLast(receipt => receipt.requestId === third.descriptor.requestId && receipt.phase === 'settled'); assert.ok(thirdReceipt?.childSessionId)
      assert.equal(thirdReceipt.childSessionId, firstReceipt.childSessionId)
      assert.deepEqual(thirdReceipt.worker, { displayName: '壁纸规划 · 图片 1、2、3', imageIndexes: [1, 2, 3], imageVersionIds: ['source-cross-first', 'source-cross-second', 'source-cross-third'] })
      const board = main.session.snapshotEvents().reduce(wallpaperBatchAgentProjection.apply, wallpaperBatchAgentProjection.init(main.session.header))
      const taskNames = new Map(Object.values(board.tasks).map(task => [task.taskId, task.requestId]))
      const oldTask = board.tasks[firstReceipt.taskId], newTask = board.tasks[secondReceipt.taskId]; assert.ok(oldTask?.claimId && newTask?.claimId)
      assert.notEqual(newTask.claimId, oldTask.claimId)
      const recording = await (async (sessionId: SessionId) => {
        using observation = await owner.sessionQuery.observeSession(sessionId, { signal: signal, projectionMode: 'none' })
        const surface = foldSurface(observation.events)
        const visibleMessages = surface.nodes.flatMap(seq => {
          const event = observation.events[seq]; assert.ok(event)
          const message = deriveEventMessage(event, surface.projectedMessages)
          return message === null ? [] : [message]
        })
        assert.equal(observation.header.parentSession, main.id)
        assert.equal(foldSessionTitle(observation.events)?.title, '壁纸规划 · 图片 1、2、3')
        const raw = observation.events, visible = visibleMessages
        const visibleText = visible.flatMap(message => message.content).filter(part => part.type === 'text').map(part => part.text).join('\n')
        assert.equal(visibleText.includes('group=cross-first'), false)
        assert.equal(visibleText.includes('group=cross-second'), false)
        assert.ok(raw.some(event => event.type === 'tool/result' && event.data.message.source.callId === firstReceipt.commitCallId))
        assert.ok(raw.some(event => event.type === 'tool/result' && event.data.message.source.callId === secondReceipt.commitCallId))
        const transitions = raw.flatMap(event => event.type === 'user/message' && event.data.source.kind === 'visual-curator-worker-task' ? [{ task: taskNames.get(event.data.source.taskId), previous: taskNames.get(event.data.source.previousTaskId), operation: event.surfaceOp === 'append' ? 'append' : event.surfaceOp.op,
          completeSources: event.surfaceOp !== 'append' && event.sourceEventSeqs?.includes(event.surfaceOp.startSeq) === true && event.sourceEventSeqs.includes(event.surfaceOp.endSeq), preservedHead: surface.nodes[0] !== event.seq }] : [])
        assert.equal(transitions.length, 4)
        assert.ok(transitions.every(transition => transition.operation === 'replace' && transition.completeSources && transition.preservedHead))
        return { originalParentPreserved: observation.header.parentSession === main.id, title: foldSessionTitle(observation.events)?.title,
          transitions, visibleImages: visible.flatMap(message => message.content).flatMap(part => part.type === 'image' ? [{ name: part.attachment.name, width: part.attachment.width, height: part.attachment.height }] : []),
          rawCommits: raw.filter(event => event.type === 'tool/result' && z.object({ kind: z.literal('wallpaper-batch-commit-v1') }).safeParse(event.data.meta).success).length,
          rejectedStaleCalls: raw.filter(event => event.type === 'tool/result' && event.data.message.isError).map(event => event.type === 'tool/result' ? event.data.error?.code : undefined) }

      })(brandString<SessionId>(thirdReceipt.childSessionId))
      const headers = requests.filter(request => request.sessionId === firstReceipt.childSessionId).map(request => {
        const text = request.messages.flatMap(message => message.content).filter(part => part.type === 'text').map(part => part.text).join('\n')
        const taskId = [...text.matchAll(/taskId=([\w:-]+)/g)].at(-1)?.[1]; assert.ok(taskId)
        const group = taskNames.get(taskId)
        if (group !== 'request-cross-first') assert.ok(text.includes('Keep source-specific evidence separate across assignments.'))
        if (group === 'request-cross-first') { assert.equal(request.maxTokens, 1536); assert.equal(request.temperature, 0.1) }
        if (group === 'request-cross-second') { assert.equal(request.maxTokens, 3072); assert.equal(request.temperature, 0.2) }
        if (group === 'request-cross-third') { assert.equal(request.maxTokens, undefined); assert.equal(request.temperature, undefined) }
        return { task: taskNames.get(taskId), reasoningEffort: request.reasoningEffort, tools: request.tools?.map(tool => tool.name).sort(), images: request.messages.flatMap(message => message.content).flatMap(part => part.type === 'image' ? [part.attachment.name] : []) }
      })
      await service.release(bound, signal)
      const expectedUrl = new URL('expected/native-wallpaper-worker-pool.json', import.meta.url)
      const recorded = { worker: thirdReceipt.worker, recording, headers }
      const expected: unknown = JSON.parse(await readFile(expectedUrl, 'utf8'))
      assert.deepEqual(recorded, expected)
    })
    await t.test('same-stage evidence workers take priority over idle cross-stage alternatives without retaining their old review schema', async () => {
      const bound = await service.preflight({ backend: 'native', provider: 'fixture', model: 'vision' }, 6, signal)
      await service.ensure(bound, 'Prefer the current evidence stage', signal, budget)
      const main = owner.agents.get(brandString<SessionId>(bound.sessionId)); assert.ok(main)
      const reviewInput = (group: string): WallpaperBatchAgentRequest => ({ ...input(group), stage: 'reviewing',
        outputSchema: { type: 'object', additionalProperties: false, required: ['group', 'complete', 'reviewOf'], properties: { group: { type: 'string' }, complete: { type: 'boolean' }, reviewOf: { type: 'string', const: `source-${group}` } } },
        validateOutput(value) { z.strictObject({ group: z.literal(group), complete: z.literal(true), reviewOf: z.literal(`source-${group}`) }).parse(value) },
      })
      try {
        const review = service.ask(bound, reviewInput('preference-review'), signal, save)
        await preferenceEntered.promise
        await service.ask(bound, input('preference-plan'), signal, save)
        preferenceContinue.resolve()
        await review
        await owner.subagents.waitForTreeWork(main); await main.whenIdle()
        const originalReview = receipts.findLast(receipt => receipt.requestId === 'request-preference-review' && receipt.phase === 'settled'), originalPlan = receipts.findLast(receipt => receipt.requestId === 'request-preference-plan' && receipt.phase === 'settled')
        assert.ok(originalReview?.childSessionId && originalPlan?.childSessionId)
        assert.notEqual(originalReview.childSessionId, originalPlan.childSessionId)
        await service.ask(bound, input('preference-next-plan'), signal, save)
        await owner.subagents.waitForTreeWork(main); await main.whenIdle()
        const nextPlan = receipts.findLast(receipt => receipt.requestId === 'request-preference-next-plan' && receipt.phase === 'settled')
        assert.equal(nextPlan?.childSessionId, originalPlan.childSessionId, 'The earlier-created review worker is an alternative, but the matching planning worker takes priority.')
        await service.ask(bound, reviewInput('preference-review-next'), signal, save)
        await owner.subagents.waitForTreeWork(main); await main.whenIdle()
        const nextReview = receipts.findLast(receipt => receipt.requestId === 'request-preference-review-next' && receipt.phase === 'settled')
        assert.equal(nextReview?.childSessionId, originalReview.childSessionId)
        assert.ok(nextReview?.reusedFromTaskId)
        assert.equal(new Set(Object.values(main.session.snapshotEvents().reduce(wallpaperBatchAgentProjection.apply, wallpaperBatchAgentProjection.init(main.session.header)).tasks).map(task => task.childSessionId)).size, 2)
        await service.release(bound, signal)
      } finally { preferenceContinue.resolve() }
    })
    await t.test('a committed worker awaiting native durable close queues new work without a model wake until its completion notification', async () => {
      const bound = await service.preflight({ backend: 'native', provider: 'fixture', model: 'vision' }, 6, signal)
      await service.ensure(bound, 'Wait for native completion before reuse', signal, budget)
      const main = owner.agents.get(brandString<SessionId>(bound.sessionId)); assert.ok(main)
      const waiting = Promise.withResolvers<void>()
      const closing = Promise.withResolvers<void>(), continueClose = Promise.withResolvers<void>(), nativeFlush = hostSessions(owner.sessions).flush.bind(hostSessions(owner.sessions))
      let closingChild: SessionId | undefined, resumedClose = false
      hostSessions(owner.sessions).flush = async session => {
        const saved = await nativeFlush(session)
        if (session.id === closingChild && !resumedClose) { closing.resolve(); await continueClose.promise }
        return saved
      }
      const stop = owner.on('session/event', (session, event) => {
        if (event.type !== 'tool/result') return
        const commit = z.object({ kind: z.literal('wallpaper-batch-commit-v1'), requestId: z.literal('request-closing-first') }).safeParse(event.data.meta)
        if (commit.success) closingChild = session.id
      })
      try {
        await service.ask(bound, input('closing-first'), signal, save)
        await closing.promise
        await main.whenIdle()
        const callsBefore = requests.filter(request => request.sessionId === main.id).length
        const next = service.ask(bound, input('closing-second'), signal, async value => {
          await save(value)
          if (metadata.parse(value).phase === 'reserved') waiting.resolve()
        })
        await waiting.promise
        await main.whenIdle()
        assert.equal(requests.filter(request => request.sessionId === main.id).length, callsBefore)
        assert.equal(owner.subagents.capacityOf(main).running, 1)
        assert.equal(main.session.snapshotEvents().filter(event => event.type === 'tool/call' && event.data.name === 'subagent').length, 1)
        resumedClose = true; continueClose.resolve()
        await next
        await owner.subagents.waitForTreeWork(main); await main.whenIdle()
        const first = receipts.findLast(receipt => receipt.requestId === 'request-closing-first' && receipt.phase === 'settled'), second = receipts.findLast(receipt => receipt.requestId === 'request-closing-second' && receipt.phase === 'settled')
        assert.ok(first?.childSessionId && second?.childSessionId)
        assert.equal(second.childSessionId, first.childSessionId)
        assert.equal(second.reusedFromTaskId, first.taskId)
        const snapshot = main.session.snapshotEvents().flatMap(event => event.type === 'user/message' && event.data.source.kind === 'visual-curator-dispatch-board'
          ? event.data.content.flatMap(part => part.type === 'text' ? [z.object({ dispatchSnapshot: taskBoard }).parse(JSON.parse(part.text)).dispatchSnapshot] : []) : [])
          .find(board => board.tasks.some(task => task.taskId === second.taskId && task.status === 'ready'))
        assert.ok(snapshot, 'The freed-slot request receives its current task without a status lookup.')
        assert.equal(snapshot.capacity.running, 0)
        assert.ok(snapshot.tasks.find(task => task.taskId === second.taskId)?.reusableChildren?.some(child => child.childSessionId === first.childSessionId))
        await service.release(bound, signal)
      } finally { resumedClose = true; continueClose.resolve(); hostSessions(owner.sessions).flush = nativeFlush; stop() }
    })
    await t.test('a paused cross-image claim resumes with its current pixels and original claim without a second context reset', async () => {
      const abort = new AbortController(), currentSignal = AbortSignal.any([signal, abort.signal])
      const bound = await service.preflight({ backend: 'native', provider: 'fixture', model: 'vision' }, 6, currentSignal)
      await service.ensure(bound, 'Pause cross-image evidence', currentSignal, budget, { runId: 'paused-cross-image', resumePausedTasks: false, stopDisposition: () => 'paused' })
      const main = owner.agents.get(brandString<SessionId>(bound.sessionId)); assert.ok(main)
      await service.ask(bound, { ...input('pause-cross-first'), imageIndex: 1 }, currentSignal, save)
      await owner.subagents.waitForTreeWork(main); await main.whenIdle()
      const first = receipts.findLast(receipt => receipt.requestId === 'request-pause-cross-first' && receipt.phase === 'settled'); assert.ok(first?.childSessionId)
      const paused = new CuratorError('cancelled', 'wallpaper-batch', 'Pause the accepted second-image evidence claim.')
      let targetTask: string | undefined
      const stop = owner.on('session/event', (_session, event) => {
        if (event.type !== 'tool/result' || event.data.message.isError) return
        const claim = z.object({ kind: z.literal('wallpaper-batch-claim-v1'), taskId: z.string() }).safeParse(event.data.meta)
        if (claim.success && claim.data.taskId === targetTask) abort.abort(paused)
      })
      const second = { ...input('pause-cross-second'), imageIndex: 2, inputVersion: 'paused-second-source-v2' }
      try {
        await assert.rejects(service.ask(bound, second, currentSignal, async value => { const accepted = metadata.parse(value); targetTask = accepted.taskId; await save(value) }), error => error === paused)
        await assert.rejects(service.release(bound, currentSignal), error => error === paused)
      } finally { stop() }
      assert.ok(targetTask)
      const before = main.session.snapshotEvents().reduce(wallpaperBatchAgentProjection.apply, wallpaperBatchAgentProjection.init(main.session.header)).tasks[targetTask]
      assert.ok(before?.claimId && before.childSessionId)
      assert.equal(before.childSessionId, first.childSessionId)
      assert.equal(before.stopDisposition, 'paused')
      await service.ensure(bound, 'Resume current second-image evidence', signal, budget, { runId: 'paused-cross-image', resumePausedTasks: true, stopDisposition: () => 'cancelled' })
      mainBehavior.set(main.id, 'stale-wait-once')
      assert.deepEqual(await service.ask(bound, second, signal, save), { group: 'pause-cross-second', complete: true })
      await owner.subagents.waitForTreeWork(main); await main.whenIdle()
      const after = main.session.snapshotEvents().reduce(wallpaperBatchAgentProjection.apply, wallpaperBatchAgentProjection.init(main.session.header)).tasks[targetTask]
      assert.equal(after?.claimId, before.claimId)
      assert.equal(after?.childSessionId, before.childSessionId)
      assert.equal(after?.inputVersion, 'paused-second-source-v2')
      assert.ok(main.session.snapshotEvents().some(event => event.type === 'user/message' && event.data.source.kind === 'visual-curator-dispatch-check'), 'An inactive saved claim must not be left waiting after pause resumption.')
      await (async (sessionId: SessionId) => {
        using observation = await owner.sessionQuery.observeSession(sessionId, { signal: signal, projectionMode: 'none' })
        const surface = foldSurface(observation.events)
        const visibleMessages = surface.nodes.flatMap(seq => {
          const event = observation.events[seq]; assert.ok(event)
          const message = deriveEventMessage(event, surface.projectedMessages)
          return message === null ? [] : [message]
        })
        const transitions = observation.events.filter(event => event.type === 'user/message' && event.data.source.kind === 'visual-curator-worker-task' && event.data.source.taskId === targetTask)
        assert.equal(transitions.length, 1, 'Resuming an existing claim keeps its already accepted current-image evidence surface.')
        assert.deepEqual(visibleMessages.flatMap(message => message.content).flatMap(part => part.type === 'image' ? [part.attachment.name] : []), ['source-pause-cross-second'])

      })(brandString<SessionId>(before.childSessionId))
      await service.release(bound, signal)
    })
    await t.test('ten actual native slots admit ten tasks and the eleventh waits then reuses a released worker', async () => {
      const context = new Context()
      try {
        await initialize(context, 10)
        const native = await createNativeWallpaperBatchAgent(context); assert.ok(native)
        const bound = await native.preflight({ backend: 'native', provider: 'fixture', model: 'vision' }, 10, signal)
        let peak = 0
        await native.ensure(bound, 'Ten native worker slots', signal, async value => {
          const caller = context.agents.get(brandString<SessionId>(value.sessionId)); assert.ok(caller)
          const active = context.subagents.capacityOf(caller).running
          peak = Math.max(peak, active); assert.ok(active <= 10)
        }, { runId: 'ten-slot-batch', resumePausedTasks: false, stopDisposition: () => 'cancelled' })
        const main = context.agents.get(brandString<SessionId>(bound.sessionId)); assert.ok(main)
        const results = Promise.all(Array.from({ length: 11 }, (_, index) => native.ask(bound, { ...input(`pool-${index}`), imageIndex: index + 1 }, signal, save)))
        await poolEntered.promise
        assert.equal(context.subagents.capacityOf(main).running, 10)
        const initial = main.session.snapshotEvents().reduce(wallpaperBatchAgentProjection.apply, wallpaperBatchAgentProjection.init(main.session.header))
        assert.equal(Object.values(initial.tasks).filter(task => task.status === 'dispatched').length, 10)
        assert.equal(Object.values(initial.tasks).filter(task => task.status === 'ready').length, 1)
        const firstAdmitted = Object.values(initial.tasks).find(task => task.status === 'dispatched'), deferred = Object.values(initial.tasks).find(task => task.status === 'ready')
        assert.ok(firstAdmitted && deferred)
        const firstIndex = /^request-pool-(\d+)$/.exec(firstAdmitted.requestId)?.[1]; assert.ok(firstIndex)
        const firstGate = poolGates[Number(firstIndex)]; assert.ok(firstGate); firstGate.resolve()
        await poolRefilled.promise
        assert.equal(poolAssignments.size, 11)
        assert.ok(context.subagents.capacityOf(main).running <= 10)
        for (const gate of poolGates) gate.resolve()
        assert.equal((await results).length, 11)
        await context.subagents.waitForTreeWork(main); await main.whenIdle()
        const final = main.session.snapshotEvents().reduce(wallpaperBatchAgentProjection.apply, wallpaperBatchAgentProjection.init(main.session.header))
        const first = final.tasks[firstAdmitted.taskId], last = final.tasks[deferred.taskId]
        assert.ok(first?.childSessionId && last?.childSessionId)
        assert.equal(last.childSessionId, first.childSessionId)
        assert.equal(last.reusedFromTaskId, first.taskId)
        assert.equal(new Set(Object.values(final.tasks).map(task => task.childSessionId)).size, 10)
        assert.equal(peak, 10)
        await native.release(bound, signal)
      } finally {
        for (const gate of poolGates) gate.resolve()
        await context.fiber.dispose()
      }
    })
    await t.test('precreated search conversations bind their protocol before parallel directions and receipt replay', async () => {
      const searchBinding = { ...await service.preflight({ backend: 'native', provider: 'fixture', model: 'vision' }, 3, signal), protocol: 'visual-search-v1' as const }
      searchCaseBinding = searchBinding
      await owner.sessionController.create({ workspaceId: workspace.id, sessionId: brandString<SessionId>(searchBinding.sessionId), agentPreset: 'visual-curator-batch-main-v1' })
      const unbound = owner.agents.get(brandString<SessionId>(searchBinding.sessionId)); assert.ok(unbound)
      assert.equal(unbound.ctx.tools.get('list_wallpaper_tasks', unbound), undefined, 'A precreated search conversation must wait for its protocol before installing batch tools.')
      const actualCalls: WallpaperBatchModelRequest[] = [], entered = Promise.withResolvers<void>()
      await service.ensure(searchBinding, 'Collaborative search', signal, async request => { actualCalls.push(request) }, { runId: 'search-directions', resumePausedTasks: false, stopDisposition: () => 'cancelled' })
      let running = 0, peak = 0, operations = 0
      const assignments = ['meadow portrait', 'natural clothing texture'].map((query, index) => ({ requestId: `direction-${index}`, target: { kind: 'direction' as const, query, cursor: null }, stage: 'retrieving', label: `direction ${index}`, summary: `group=direction-${index}; execute the frozen source page only` }))
      const results = await Promise.all(assignments.map(request => service.perform(searchBinding, request, signal, async () => {
        running++; peak = Math.max(peak, running); operations++
        if (running === 2) entered.resolve()
        await entered.promise; running--
        return { ids: ['same-source-id'], nextCursor: null }
      })))
      assert.equal(peak, 2)
      assert.equal(operations, 2)
      assert.deepEqual(results, [{ ids: ['same-source-id'], nextCursor: null }, { ids: ['same-source-id'], nextCursor: null }])
      const main = owner.agents.get(brandString<SessionId>(searchBinding.sessionId)); assert.ok(main)
      await owner.subagents.waitForTreeWork(main); await main.whenIdle()
      const replay = main.session.snapshotEvents().reduce(wallpaperBatchAgentProjection.apply, wallpaperBatchAgentProjection.init(main.session.header))
      assert.deepEqual(Object.values(replay.tasks).map(task => task.target), assignments.map(task => task.target))
      assert.ok(Object.values(replay.tasks).every(task => task.imageVersionId === undefined && task.status === 'completed'))
      assert.equal(new Set(Object.values(replay.tasks).map(task => task.childSessionId)).size, 2)
      assert.ok(actualCalls.some(call => call.role === 'main') && actualCalls.some(call => call.role === 'child'))
      const callsBeforeReplay = actualCalls.length
      await service.perform(searchBinding, assignments[0]!, signal, async () => { throw Error('A committed page must not execute twice') })
      assert.equal(actualCalls.length, callsBeforeReplay)
      await service.release(searchBinding, signal)
      const names = main.session.snapshotEvents().flatMap(event => event.type === 'tool/call' ? [event.data.name] : [])
      assert.ok(names.includes('list_visual_tasks') && names.includes('finish_visual_batch'))
      assert.ok(names.includes('dispatch_visual_task'))
      assert.equal(names.includes('subagent') || names.includes('send_message'), false)
      assert.ok(requests.filter(request => request.sessionId === main.id).every(request => !request.tools?.some(tool => tool.name === 'wait_agent')), 'Managed search keeps native waiting hidden through final summary.')
    })

    await t.test('search audit workers stay separate from initial reviewers and grouped tasks replay after an ungrouped checkpoint', async () => {
      const binding = { ...await service.preflight({ backend: 'native', provider: 'fixture', model: 'vision' }, 3, signal), protocol: 'visual-search-v1' as const }
      await service.ensure(binding, 'Independent search audit workers', signal, budget, { runId: 'isolated-reviewers', resumePausedTasks: false, stopDisposition: () => 'cancelled' })
      const main = owner.agents.get(brandString<SessionId>(binding.sessionId)); assert.ok(main)
      const legacy = input('isolation-legacy')
      await service.ask(binding, legacy, signal, save)
      await owner.subagents.waitForTreeWork(main); await main.whenIdle()
      const prefix = main.session.snapshotEvents()
      const checkpoint = wallpaperBatchAgentProjection.stateSchema.parse(JSON.parse(JSON.stringify(prefix.reduce(wallpaperBatchAgentProjection.apply, wallpaperBatchAgentProjection.init(main.session.header)))))
      assert.ok(Object.values(checkpoint.tasks).every(task => task.workerGroup === undefined))
      for (const { name, workerGroup } of [{ name: 'isolation-initial', workerGroup: 'search-review-initial' }, { name: 'isolation-audit', workerGroup: 'search-review-challenge' }, { name: 'isolation-audit-next', workerGroup: 'search-review-challenge' }]) {
        await service.ask(binding, { ...input(name), imageVersionId: 'same-reviewed-image', stage: 'reviewing', workerGroup }, signal, save)
        await owner.subagents.waitForTreeWork(main); await main.whenIdle()
      }
      await service.release(binding, signal)
      const events = main.session.snapshotEvents(), complete = events.reduce(wallpaperBatchAgentProjection.apply, wallpaperBatchAgentProjection.init(main.session.header))
      assert.deepEqual(events.slice(prefix.length).reduce(wallpaperBatchAgentProjection.apply, checkpoint), complete)
      const tasks = Object.values(complete.tasks)
      const old = tasks.find(task => task.requestId === 'request-isolation-legacy'), initial = tasks.find(task => task.requestId === 'request-isolation-initial')
      const audit = tasks.find(task => task.requestId === 'request-isolation-audit'), next = tasks.find(task => task.requestId === 'request-isolation-audit-next')
      assert.ok(old?.childSessionId && initial?.childSessionId && audit?.childSessionId && next?.childSessionId)
      const record = { isolatedReviewers: initial.childSessionId !== audit.childSessionId, legacyWorkerIsolated: old.childSessionId !== audit.childSessionId,
        reusedAuditWorker: audit.childSessionId === next.childSessionId, freshAuditClaims: audit.claimId !== next.claimId,
        groups: tasks.map(task => task.workerGroup ?? null), statuses: tasks.map(task => task.status) }
      assert.deepEqual(record, JSON.parse(await readFile(new URL('./expected/native-search-audit-isolation.json', import.meta.url), 'utf8')))
    })

    await t.test('a stored child evidence receipt replays after its Run metadata write fails without another model request', async () => {
      const binding = { ...await service.preflight({ backend: 'native', provider: 'fixture', model: 'vision' }, 3, signal), protocol: 'visual-search-v1' as const }
      const execution = { runId: 'storage-receipt-replay', resumePausedTasks: false, stopDisposition: () => 'cancelled' as const }
      await service.ensure(binding, 'Stored evidence recovery', signal, budget, execution)
      const source = input('storage-receipt-replay')
      const denied = new CuratorError('storage-commit-failed', 'storage-commit', 'The Run metadata write was not acknowledged.', { retryable: true })
      await assert.rejects(service.ask(binding, source, signal, async value => {
        if (metadata.parse(value).phase === 'settled') throw denied
      }), error => error === denied)
      await service.release(binding, signal, { summarize: false })
      await service.ensure(binding, 'Stored evidence recovery', signal, budget, { ...execution, resumePausedTasks: true })
      const before = requests.length
      assert.deepEqual(await service.ask(binding, source, signal, save), { group: 'storage-receipt-replay', complete: true })
      assert.equal(requests.length, before)
      assert.equal(receipts.at(-1)?.replayed, true)
      await service.release(binding, signal, { summarize: false })
    })

    await t.test('an explicit storage recovery resumes the same failed evidence task and replays from its saved checkpoint', async () => {
      const binding = { ...await service.preflight({ backend: 'native', provider: 'fixture', model: 'vision' }, 3, signal), protocol: 'visual-search-v1' as const }
      const execution = { runId: 'storage-task-recovery', resumePausedTasks: false, stopDisposition: () => 'cancelled' as const }
      const denied = new CuratorError('storage-commit-failed', 'storage-commit', 'The model admission checkpoint was not acknowledged.', { retryable: true })
      let interrupted = false
      await service.ensure(binding, 'Interrupted evidence recovery', signal, async request => {
        await budget(request)
        if (!interrupted && request.role === 'child') { interrupted = true; throw denied }
      }, execution)
      const source = input('storage-task-recovery')
      await assert.rejects(service.ask(binding, source, signal, save), error => error === denied)
      await assert.rejects(service.release(binding, signal, { summarize: false }), error => error === denied)
      const main = owner.agents.get(brandString<SessionId>(binding.sessionId)); assert.ok(main)
      const prefix = main.session.snapshotEvents()
      const checkpoint = wallpaperBatchAgentProjection.stateSchema.parse(prefix.reduce(wallpaperBatchAgentProjection.apply, wallpaperBatchAgentProjection.init(main.session.header)))
      const failed = Object.values(checkpoint.tasks).find(task => task.requestId === source.descriptor.requestId); assert.ok(failed)
      assert.equal(failed.status, 'failed')
      assert.equal(failed.errorCode, 'storage-commit-failed')
      await service.ensure(binding, 'Interrupted evidence recovery', signal, budget, { ...execution, resumePausedTasks: true })
      assert.deepEqual(await service.ask(binding, source, signal, save), { group: 'storage-task-recovery', complete: true })
      await service.release(binding, signal, { summarize: false })
      const events = main.session.snapshotEvents()
      const full = events.reduce(wallpaperBatchAgentProjection.apply, wallpaperBatchAgentProjection.init(main.session.header))
      assert.deepEqual(events.slice(prefix.length).reduce(wallpaperBatchAgentProjection.apply, checkpoint), full)
      const recovered = full.tasks[failed.taskId]; assert.ok(recovered)
      const recorded = { before: failed.status, errorCode: failed.errorCode, after: recovered.status, sameTask: recovered.taskId === failed.taskId, sameChild: recovered.childSessionId === failed.childSessionId,
        explicitRecovery: events.some(event => event.type === 'user/message' && event.data.source.kind === 'visual-curator-batch' && z.object({ kind: z.literal('resumed'), storageRecovery: z.literal(true) }).safeParse(event.data.source.update).success),
        result: recovered.result, checkpointSuffixMatches: true }
      assert.deepEqual(recorded, JSON.parse(await readFile(new URL('./expected/native-storage-recovery.json', import.meta.url), 'utf8')))
    })

    await t.test('search dispatch owns the frozen route and reuses a real child with a fresh claim for each image', async () => {
      const binding = { ...await service.preflight({ backend: 'native', provider: 'fixture', model: 'vision' }, 3, signal), protocol: 'visual-search-v1' as const }
      await service.ensure(binding, 'Host dispatch', signal, budget, { runId: 'managed-search-dispatch', resumePausedTasks: false, stopDisposition: () => 'cancelled' })
      const main = owner.agents.get(brandString<SessionId>(binding.sessionId)); assert.ok(main)
      for (const group of ['managed-first', 'managed-second']) {
        const request = input(group)
        assert.deepEqual(await service.ask(binding, { ...request, descriptor: { ...request.descriptor, model: 'other-vision' } }, signal, save), { group, complete: true })
        await owner.subagents.waitForTreeWork(main); await main.whenIdle()
      }
      await service.release(binding, signal)
      const events = main.session.snapshotEvents(), board = events.reduce(wallpaperBatchAgentProjection.apply, wallpaperBatchAgentProjection.init(main.session.header))
      const tasks = Object.values(board.tasks), first = tasks[0], second = tasks[1]
      assert.ok(first?.childSessionId && second?.childSessionId && first.claimId && second.claimId)
      const workerRequests = requests.filter(request => request.sessionId === first.childSessionId)
      assert.ok(workerRequests.length >= 4)
      assert.ok(workerRequests.every(request => request.provider === 'fixture' && request.model === 'other-vision'))
      const record = {
        tools: [...new Set(events.flatMap(event => event.type === 'tool/call' ? [event.data.name] : []))].sort(),
        route: { provider: workerRequests[0]!.provider, model: workerRequests[0]!.model },
        actions: events.flatMap(event => {
          if (event.type !== 'tool/result') return []
          const result = z.object({ action: z.string() }).safeParse(event.data.meta)
          return result.success ? [result.data.action] : []
        }),
        reusedSameChild: first.childSessionId === second.childSessionId,
        freshClaims: first.claimId !== second.claimId, tasks: tasks.length,
        errors: events.filter(event => event.type === 'tool/result' && event.data.message.isError).length,
      }
      assert.deepEqual(record, JSON.parse(await readFile(new URL('expected/native-search-dispatch.json', import.meta.url), 'utf8')))
    })

    await t.test('native analysis records observation children and a later organization task under one main', async () => {
      const binding = { ...await service.preflight({ backend: 'native', provider: 'fixture', model: 'vision' }, 3, signal), protocol: 'visual-analysis-v1' as const }
      await service.ensure(binding, 'Reference analysis', signal, budget)
      const observations = ['analysis-a', 'analysis-b'].map(group => ({ ...input(group), stage: 'observing' }))
      await Promise.all(observations.map(request => service.ask(binding, request, signal, save, undefined, budget)))
      const organized = await service.ask(binding, { ...input('analysis-summary'), stage: 'organizing' }, signal, save, undefined, budget)
      assert.deepEqual(organized, { group: 'analysis-summary', complete: true })
      await service.release(binding, signal)
      const main = owner.agents.get(brandString<SessionId>(binding.sessionId)); assert.ok(main)
      const events = main.session.snapshotEvents(), replay = events.reduce(wallpaperBatchAgentProjection.apply, wallpaperBatchAgentProjection.init(main.session.header))
      const tasks = Object.values(replay.tasks).sort((left, right) => left.requestId.localeCompare(right.requestId))
      const actual = { protocol: replay.binding?.protocol, tasks: tasks.map(task => ({ stage: task.stage, status: task.status, result: task.result })), delegated: tasks.every(task => !!task.childSessionId), finished: !!replay.finishedReleaseId,
        tools: [...new Set(events.flatMap(event => event.type === 'tool/call' ? [event.data.name] : []))].filter(name => name.endsWith('_visual_tasks') || name === 'finish_visual_batch').sort() }
      assert.deepEqual(actual, JSON.parse(await readFile(new URL('./expected/native-analysis-batch.json', import.meta.url), 'utf8')))
    })

    await t.test('a retained historical claim cannot block the current release or become a completed task', async () => {
      const bound = await service.preflight({ backend: 'native', provider: 'fixture', model: 'vision' }, 3, signal)
      await service.ensure(bound, 'Current execution with historical task evidence', signal, budget)
      const request = input('orphan-live')
      await service.ask(bound, request, signal, save, undefined, budget)
      const main = owner.agents.get(brandString<SessionId>(bound.sessionId)); assert.ok(main)
      await owner.subagents.waitForTreeWork(main); await main.whenIdle()
      const before = main.session.snapshotEvents().reduce(wallpaperBatchAgentProjection.apply, wallpaperBatchAgentProjection.init(main.session.header))
      const completed = Object.values(before.tasks).find(task => task.requestId === request.descriptor.requestId); assert.ok(completed)
      main.followup(createUserMessage({ source: { kind: 'visual-curator-batch', update: { kind: 'queued', task: {
        ...completed, taskId: 'unattached-historical-claim', requestId: 'previous-interrupted-run:measurement', label: 'Retained historical claim', status: 'claimed',
      } } }, content: [{ type: 'text', text: 'Retain this previous execution claim as history; no Host request is attached to it.' }] }))
      await main.whenIdle()
      await service.release(bound, signal)
      const events = main.session.snapshotEvents(), after = events.reduce(wallpaperBatchAgentProjection.apply, wallpaperBatchAgentProjection.init(main.session.header))
      assert.equal(after.tasks['unattached-historical-claim']?.status, 'claimed')
      assert.equal(after.tasks[completed.taskId]?.status, 'completed')
      assert.ok(after.finishedReleaseId)
      assert.ok(events.some(event => event.type === 'tool/result' && !event.data.message.isError && z.object({ kind: z.literal('wallpaper-batch-finished-v1') }).safeParse(event.data.meta).success))
      const boardResults = events.flatMap(event => event.type === 'tool/result' && !event.data.message.isError ? event.data.message.content.flatMap(part => part.type === 'text' && part.text.includes('"hostAttached"') ? [JSON.parse(part.text)] : []) : [])
      assert.ok(boardResults.some(value => z.object({ tasks: z.array(z.object({ taskId: z.string(), hostAttached: z.boolean() })) }).parse(value).tasks.some(task => task.taskId === 'unattached-historical-claim' && !task.hostAttached)))
    })

    await t.test('a cold main is restored by Session Controller and stays interactive after its batch execution releases', async () => {
      await owner.fiber.dispose()
      const restarted = new Context()
      try {
        await initialize(restarted)
        const native = await createNativeWallpaperBatchAgent(restarted); assert.ok(native)
        assert.ok(searchCaseBinding)
        const handoffBinding = await native.preflight({ backend: 'native', provider: 'fixture', model: 'vision' }, 3, signal, searchCaseBinding.sessionId)
        assert.equal(handoffBinding.protocol, 'visual-search-v1', 'Cold wallpaper handoff retains the saved search tool family and main route.')
        const removed = new Set<SessionId>()
        restarted.on('api-session/removed', id => { removed.add(id) })
        let calls = 0
        await native.ensure(binding, 'Cold main conversation', signal, async () => { calls++ }, { runId: 'cold-main', resumePausedTasks: true, stopDisposition: () => 'cancelled' })
        const main = restarted.agents.get(root.id); assert.ok(main)
        assert.notEqual(main, root)
        await native.release(binding, signal)
        assert.equal(calls, 0)
        assert.equal(removed.has(main.id), false)
        assert.equal((await restarted.sessionController.state({ sessionId: main.id }, signal)).active, true)
        const before = requests.length
        await restarted.sessionController.prompt({ sessionId: main.id, requestId: brandString<SessionRequestId>('fixture-cold-main-composer'), mode: 'queue', content: [{ type: 'text', text: 'Continue this same main conversation after restart.' }] }, signal)
        await main.whenIdle()
        assert.ok(requests.length > before)
        assert.equal(calls, 0, 'Post-run conversation requests do not use the released Run’s budget.')
        assert.ok(main.session.snapshotEvents().some(event => event.type === 'user/message' && event.data.source.kind === 'user' && 'rpcId' in event.data.source && event.data.source.rpcId === 'fixture-cold-main-composer'))
        const child = receipts.find(receipt => receipt.requestId === 'request-0' && receipt.phase === 'settled'); assert.ok(child?.childSessionId)
        await assert.rejects(restarted.sessionController.prompt({ sessionId: brandString<SessionId>(child.childSessionId), requestId: brandString<SessionRequestId>('fixture-cold-child-read-only'), mode: 'queue', content: [{ type: 'text', text: 'A child must still reject ordinary composer delivery.' }] }, signal), error => z.object({ code: z.literal('session/agent-busy') }).safeParse(error).success)
        assert.ok(reusableCase)
        const reuse = reusableCase
        const request = { ...input('reuse-cold'), inputVersion: 'after-process-restart' }
        const coldReceipts: z.infer<typeof metadata>[] = []
        await native.ensure(reuse.binding, 'Restore per-image worker', signal, async value => {
          const caller = restarted.agents.get(brandString<SessionId>(value.sessionId)); assert.ok(caller)
          assert.ok(restarted.subagents.capacityOf(caller).running <= 6)
        }, { runId: 'worker-reuse-restored', resumePausedTasks: true, stopDisposition: () => 'cancelled' })
        const beforeColdWorker = requests.length
        await native.ask(reuse.binding, request, signal, async value => { coldReceipts.push(metadata.parse(value)) })
        const restoredMain = restarted.agents.get(brandString<SessionId>(reuse.binding.sessionId)); assert.ok(restoredMain)
        await restarted.subagents.waitForTreeWork(restoredMain); await restoredMain.whenIdle()
        const receipt = coldReceipts.findLast(receipt => receipt.phase === 'settled'); assert.ok(receipt?.childSessionId)
        assert.equal(receipt.childSessionId, reuse.finalChild)
        const coldState = restoredMain.session.snapshotEvents().reduce(wallpaperBatchAgentProjection.apply, wallpaperBatchAgentProjection.init(restoredMain.session.header))
        const coldTask = coldState.tasks[receipt.taskId]; assert.ok(coldTask?.reusedFromTaskId)
        assert.equal(coldState.tasks[coldTask.reusedFromTaskId]?.requestId, 'request-reuse-revision')
        assert.equal(coldTask.inputVersion, 'after-process-restart')
        assert.notEqual(coldTask.imageVersionId, reuse.sourceImageVersionId)
        assert.equal(coldTask.userRevision, 1)
        const currentHeaders = requests.slice(beforeColdWorker).filter(header => header.sessionId === receipt.childSessionId)
        assert.ok(currentHeaders.every(header => !JSON.stringify(header.messages).includes('group=reuse-revision')))
        assert.deepEqual(currentHeaders.flatMap(header => header.messages.flatMap(message => message.content).flatMap(part => part.type === 'image' ? [part.attachment.name] : [])), ['source-reuse-cold'])
        await native.release(reuse.binding, signal)
        const recorded = { warm: reuse.record, cold: { reusedSameChild: receipt.childSessionId === reuse.finalChild, reusedFrom: coldState.tasks[coldTask.reusedFromTaskId]?.requestId, imageVersionId: coldTask.imageVersionId, currentImagesOnly: true, inputVersion: coldTask.inputVersion, userRevision: coldTask.userRevision, modelRequests: receipt.modelRequests, status: coldTask.status, result: coldTask.result } }
        const expectedUrl = new URL('expected/native-wallpaper-worker-reuse.json', import.meta.url)
        const expected: unknown = JSON.parse(await readFile(expectedUrl, 'utf8'))
        assert.deepEqual(recorded, expected)
      } finally { await restarted.fiber.dispose() }
    })
  } finally {
    await owner.fiber.dispose()
    await rm(directory, { recursive: true, force: true })
  }
})
