/** One conversational native batch Agent delegates independent wallpaper tasks through the standard subagent tools. */
import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { access, realpath } from 'node:fs/promises'
import { resolve } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { type AttachmentId } from '@deepseek-ai/dsh-attachment'
import { brandString } from '@deepseek-ai/dsh-brand'
import sharp from 'sharp'
import { createUserMessage, LlmError, type ReasoningEffortId, type ContentBlock, type LlmFailure } from '@deepseek-ai/dsh-llm'
import { appendPluginRecord, pluginRecordOf } from '@deepseek-ai/dsh-session-store'
import type { SessionId, UserMessage } from '@deepseek-ai/dsh-session'
import type { ProjectionDefinition } from '@deepseek-ai/dsh-session-projection'
import { nativeExecutionTaskSchema, type NativeExecutionTask } from '../shared/native-execution.ts'
import { AgentToolRegistry } from '@deepseek-ai/dsh-tools/pipeline'
import { assertObjectJsonSchema, ToolArgsError, validateJsonSchemaValue, type ObjectJsonSchema } from '@deepseek-ai/dsh-tools'
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace/types'
import type {} from '@deepseek-ai/dsh-agent-preset-registry'
import type {} from '@deepseek-ai/dsh-api-session-controller'
import type {} from '@deepseek-ai/dsh-session-persistence'
import type {} from '@deepseek-ai/dsh-session-title'
import type { SubagentActivation } from '@deepseek-ai/dsh-subagent'
import * as z from 'zod'
import type { VisionImage, VisionRequestDescriptor } from '../media/vision.ts'
import type { VisionDelta } from '../media/vision-stream.ts'
import { MediaError } from '../media/errors.ts'
import { withSharpRenderSlot } from '../media/sharp-limits.ts'
import { CuratorError } from '../shared/errors.ts'
import { jsonSchema, type Json } from '../shared/model.ts'
import type { CuratorConfig } from './config.ts'
import { toJson } from './runtime.ts'
import { requireVisionModel } from './vision-models.ts'
import { nativeWallpaperAgentControlsSchema } from '../shared/segmentation.ts'
import { formatEvidenceZodIssues } from '../shared/wallpaper-validation-diagnostics.ts'
import { contentDigest } from '../domain/repository.ts'
import type { SubagentPriority, SubagentScheduler } from './subagent-scheduler.ts'

const MAIN_PRESET = 'visual-curator-batch-main-v1'
const CHILD_PRESET = 'visual-curator-batch-worker-v1'
const LIST = 'list_wallpaper_tasks'
const CLAIM = 'claim_wallpaper_task'
const SUBMIT = 'submit_wallpaper_evidence'
const EXECUTE = 'execute_wallpaper_operation'
const FINISH = 'finish_wallpaper_batch'
const DISPATCH = 'dispatch_visual_task'
const mime = z.enum(['image/png', 'image/jpeg', 'image/webp', 'image/gif'])
const imageSchema = z.strictObject({ attachmentId: z.string(), mediaType: mime, bytes: z.number(), width: z.number(), height: z.number(), name: z.string().optional(), originalDimensions: z.object({ width: z.number(), height: z.number() }).optional(), role: z.string().optional() })
const modelRouteSchema = z.strictObject({ provider: z.string(), model: z.string() })
/** Search work has an actual subject even before any image exists. */
export const visualTaskTargetSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('batch'), runId: z.string() }),
  z.strictObject({ kind: z.literal('direction'), query: z.string(), cursor: z.string().nullable() }),
  z.strictObject({ kind: z.literal('candidates'), imageVersionIds: z.array(z.string()) }),
  z.strictObject({ kind: z.literal('image'), imageVersionId: z.string() }),
])
/** Host-owned task subject, never a fabricated source-image identity. */
export type VisualTaskTarget = z.infer<typeof visualTaskTargetSchema>
const visualTools = { LIST: 'list_visual_tasks', CLAIM: 'claim_visual_task', SUBMIT: 'submit_visual_evidence', EXECUTE: 'execute_visual_operation', FINISH: 'finish_visual_batch' }
function taskTools(binding: WallpaperBatchAgentBinding) {
  return binding.protocol ? visualTools : { LIST, CLAIM, SUBMIT, EXECUTE, FINISH }
}
function taskText(binding: WallpaperBatchAgentBinding, text: string) {
  const names = taskTools(binding)
  return Object.entries({ list_wallpaper_tasks: names.LIST, claim_wallpaper_task: names.CLAIM, submit_wallpaper_evidence: names.SUBMIT, execute_wallpaper_operation: names.EXECUTE, finish_wallpaper_batch: names.FINISH }).reduce((value, [from, to]) => value.replaceAll(from, to), text)
}

/** Frozen identity of the one native main conversation and its tree capacity. */
export const wallpaperBatchAgentBindingSchema = z.strictObject({
  version: z.literal('native-batch-agent-v1'), sessionId: z.string().min(1), workspaceId: z.string().min(1), workspacePath: z.string().min(1),
  protocol: z.enum(['visual-search-v1', 'visual-analysis-v1']).optional(),
  dispatchMode: z.enum(['coordinator-v1', 'host-direct-v1', 'preclaimed-coordinator-v1']).optional(),
  nativeAgentControls: nativeWallpaperAgentControlsSchema.optional(),
  skills: z.array(z.strictObject({ name: z.string(), content: z.string() })).optional(),
  provider: z.string().min(1), model: z.string().min(1), reasoningEffort: z.string().optional(), maxActiveSubagents: z.number().int().positive(),
})
/** Persisted native batch identity. */
export type WallpaperBatchAgentBinding = z.infer<typeof wallpaperBatchAgentBindingSchema>

const evidenceFormatRecoverySchema = z.strictObject({
  code: z.enum(['MALFORMED_RESPONSE', 'INVALID_TOOL_ARGUMENTS', 'INVALID_ARGS', 'NO_TOOL_CALL']), status: z.enum(['retrying', 'recovered', 'exhausted', 'failed']),
  attempt: z.number().int().nonnegative(), limit: z.number().int().min(0).max(2),
  childSessionId: z.string(), claimId: z.string(), turn: z.number().int(), step: z.number().int(),
})
const taskSchema = z.strictObject({
  taskId: z.string(), requestId: z.string(), requestDigest: z.string(), imageVersionId: z.string().optional(), target: visualTaskTargetSchema.optional(), stage: z.string(), label: z.string(), inputVersion: z.string(),
  kind: z.enum(['evidence', 'operation']), instructions: z.string(), inputText: z.string(), outputSchema: jsonSchema, images: z.array(imageSchema),
  status: z.enum(['ready', 'dispatched', 'claimed', 'completed', 'failed', 'cancelled']), childSessionId: z.string().optional(), claimId: z.string().optional(),
  userRevision: z.number().int(), userInstructions: z.array(z.string()), result: jsonSchema.optional(), error: z.string().optional(),
  commitCallId: z.string().optional(), turn: z.number().int().optional(),
  modelRequests: z.number().int().optional(), reasoningEffort: z.string().optional(), errorCode: z.string().optional(),
  requestControls: z.strictObject({ maxTokens: z.number().int().positive(), temperature: z.number().min(0).max(2) }).nullable().optional(),
  riskSummary: z.string().optional(),
  workerGroup: z.string().min(1).optional(),
  modelRoute: modelRouteSchema.optional(), reusedFromTaskId: z.string().optional(), imageIndex: z.number().int().positive().optional(),
  nativeEvidenceFormatRetries: z.number().int().min(0).max(2).optional(), formatRecovery: evidenceFormatRecoverySchema.optional(),
  stopDisposition: z.enum(['paused', 'cancelled', 'interrupted']).optional(),
})
type Task = z.infer<typeof taskSchema>
const mainControlStateSchema = z.strictObject({ baseline: z.strictObject({ maxTokens: z.number().positive().optional(), temperature: z.number().optional() }), applied: z.strictObject({ maxTokens: z.number().positive(), temperature: z.number() }) })
const boardSchema = z.strictObject({ workerControls: z.record(z.string(), mainControlStateSchema).optional(), mainControls: mainControlStateSchema.optional(), enabled: z.boolean(), binding: wallpaperBatchAgentBindingSchema.optional(), userRevision: z.number().int(), userMessageIds: z.array(z.string()), userInstructions: z.array(z.string()), tasks: z.record(z.string(), taskSchema), releaseId: z.string().optional(), finishedReleaseId: z.string().optional() })
type Board = z.infer<typeof boardSchema>
const executionViews = new WeakMap<Board['tasks'], NativeExecutionTask[]>()
const updateSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('binding'), binding: wallpaperBatchAgentBindingSchema }),
  z.strictObject({ kind: z.literal('main-controls'), controls: mainControlStateSchema }),
  z.strictObject({ kind: z.literal('worker-controls'), childSessionId: z.string(), controls: mainControlStateSchema }),
  z.strictObject({ kind: z.literal('execution-started') }),
  z.strictObject({ kind: z.literal('producer-finished'), releaseId: z.string() }),
  z.strictObject({ kind: z.literal('batch-finished'), releaseId: z.string() }),
  z.strictObject({ kind: z.literal('queued'), task: taskSchema }),
  z.strictObject({ kind: z.literal('dispatched'), taskId: z.string(), childSessionId: z.string(), userRevision: z.number().int(), userInstructions: z.array(z.string()), reusedFromTaskId: z.string().optional() }),
  z.strictObject({ kind: z.literal('resumed'), taskId: z.string(), storageRecovery: z.literal(true).optional() }),
  z.strictObject({ kind: z.literal('claimed'), taskId: z.string(), childSessionId: z.string(), claimId: z.string(), userRevision: z.number().int(), userInstructions: z.array(z.string()) }),
  z.strictObject({ kind: z.literal('evidence-format-recovery'), taskId: z.string(), recovery: evidenceFormatRecoverySchema }),
  z.strictObject({ kind: z.literal('completed'), taskId: z.string(), childSessionId: z.string(), claimId: z.string(), result: jsonSchema, commitCallId: z.string(), turn: z.number().int(), modelRequests: z.number().int() }),
  z.strictObject({ kind: z.literal('failed'), taskId: z.string(), error: z.string(), errorCode: z.string().optional(), cancelled: z.boolean(), modelRequests: z.number().int().optional(), stopDisposition: z.enum(['paused', 'cancelled', 'interrupted']).optional() }),
])
type Update = z.infer<typeof updateSchema>

declare module '@deepseek-ai/dsh-session/types' {
  interface PluginRecordMap {
    /** Non-surface durable batch state transition for host-direct-v1 sessions. */
    'plugin:visual-curator/batch-update': Update
  }
}

import type {} from '@deepseek-ai/dsh-llm/types'

declare module '@deepseek-ai/dsh-llm/types' {
  interface MessageSourceMap {
    /** Plugin-authored task-board updates; ordinary Agent messaging cannot mint this attribution. @persistenceAttribution */
    'visual-curator-batch': { kind: 'visual-curator-batch'; update: Update }
    /** Fresh task-board correction when a coordinator stops with dispatchable work. */
    'visual-curator-dispatch-check': { kind: 'visual-curator-dispatch-check' }
    /** Current dispatch capacity and compatible workers admitted with a coordination step. */
    'visual-curator-dispatch-board': { kind: 'visual-curator-dispatch-board' }
    /** Compact surface placeholder replacing a superseded dispatch snapshot while retaining the original event. */
    'visual-curator-dispatch-compacted': { kind: 'visual-curator-dispatch-compacted' }
    /** An append-only task transition replacing prior worker model input while retaining raw events. @persistenceAttribution */
    'visual-curator-worker-task': { kind: 'visual-curator-worker-task'; taskId: string; previousTaskId: string }
  }
}

function applyUpdate(state: Board, update: Update): Board {
  if (update.kind === 'worker-controls') return { ...state, workerControls: { ...state.workerControls, [update.childSessionId]: update.controls } }
  if (update.kind === 'main-controls') return { ...state, mainControls: update.controls }
  if (update.kind === 'binding') return { ...state, binding: update.binding }
  if (update.kind === 'execution-started') {
    const { releaseId: _release, finishedReleaseId: _finished, ...current } = state
    return current
  }
  if (update.kind === 'producer-finished') return { ...state, releaseId: update.releaseId }
  if (update.kind === 'batch-finished') return { ...state, finishedReleaseId: update.releaseId }
  if (update.kind === 'queued') return state.tasks[update.task.taskId] ? state : { ...state, tasks: { ...state.tasks, [update.task.taskId]: update.task } }
  const task = state.tasks[update.taskId]
  if (task && update.kind === 'resumed') {
    const storageRecovery = update.storageRecovery === true && task.kind === 'evidence' && task.status === 'failed' && task.errorCode === 'storage-commit-failed'
    if (!storageRecovery && (task.status !== 'cancelled' || (task.stopDisposition !== 'paused' && task.stopDisposition !== 'interrupted'))) return state
    const { stopDisposition: _stop, error: _error, errorCode: _code, ...saved } = task
    return { ...state, tasks: { ...state.tasks, [task.taskId]: { ...saved, status: task.claimId ? 'claimed' : task.childSessionId ? 'dispatched' : 'ready' } } }
  }
  if (!task || task.status === 'completed' || task.status === 'failed' || task.status === 'cancelled') return state
  if (update.kind === 'resumed') return state
  if (update.kind === 'dispatched') return task.status === 'ready' ? { ...state, tasks: { ...state.tasks, [task.taskId]: { ...task, status: 'dispatched', childSessionId: update.childSessionId, userRevision: update.userRevision, userInstructions: update.userInstructions, ...(update.reusedFromTaskId === undefined ? {} : { reusedFromTaskId: update.reusedFromTaskId }) } } } : state
  if (update.kind === 'claimed') {
    if (task.status !== 'ready' && (task.status !== 'dispatched' || task.childSessionId !== update.childSessionId)) return state
    return { ...state, tasks: { ...state.tasks, [task.taskId]: { ...task, status: 'claimed', childSessionId: update.childSessionId, claimId: update.claimId, userRevision: update.userRevision, userInstructions: update.userInstructions } } }
  }
  if (update.kind === 'evidence-format-recovery') {
    if (task.kind !== 'evidence' || task.status !== 'claimed' || task.childSessionId !== update.recovery.childSessionId || task.claimId !== update.recovery.claimId) return state
    return { ...state, tasks: { ...state.tasks, [task.taskId]: { ...task, formatRecovery: update.recovery } } }
  }
  if (update.kind === 'completed') {
    if (task.childSessionId !== update.childSessionId || task.claimId !== update.claimId) return state
    return { ...state, tasks: { ...state.tasks, [task.taskId]: { ...task, ...update, kind: task.kind, status: 'completed', instructions: '', inputText: '', outputSchema: {}, ...(task.formatRecovery ? { formatRecovery: { ...task.formatRecovery, status: 'recovered' } } : {}) } } }
  }
  const retainInput = update.cancelled || update.errorCode === 'storage-commit-failed'
  return { ...state, tasks: { ...state.tasks, [task.taskId]: { ...task, status: update.cancelled ? 'cancelled' : 'failed', error: update.error, ...(retainInput ? {} : { instructions: '', inputText: '', outputSchema: {} }), ...(task.formatRecovery?.status === 'retrying' ? { formatRecovery: { ...task.formatRecovery, status: 'failed' } } : {}), ...(update.errorCode === undefined ? {} : { errorCode: update.errorCode }), ...(update.stopDisposition === undefined ? {} : { stopDisposition: update.stopDisposition }), ...(update.modelRequests === undefined ? {} : { modelRequests: update.modelRequests }) } } }
}

function foldMessage(state: Board, message: UserMessage): Board {
  if (state.userMessageIds.includes(message.id)) return state
  if (message.source.kind === 'visual-curator-batch') return { ...applyUpdate(state, updateSchema.parse(message.source.update)), userMessageIds: [...state.userMessageIds, message.id] }
  if (message.source.kind !== 'user') return state
  const text = message.content.filter(part => part.type === 'text').map(part => part.text).join('\n')
  return text ? { ...state, userRevision: state.userRevision + 1, userMessageIds: [...state.userMessageIds, message.id], userInstructions: [...state.userInstructions, text] } : state
}

/** Recover task ownership and accepted receipts from ordinary native inbox and message records; replay has no effects. */
export const wallpaperBatchAgentProjection = {
  key: 'visualCuratorBatchAgent', stateVersion: 2, stateSchema: boardSchema,
  init: header => ({ enabled: header.agentPreset === MAIN_PRESET, userRevision: 0, userMessageIds: [], userInstructions: [], tasks: {} }),
  apply(state, event) {
    if (event.type === 'agent-preset/selected') return event.data.agentPreset === MAIN_PRESET ? { ...state, enabled: true } : state
    if (!state.enabled) return state
    const pluginRecord = pluginRecordOf(event)
    if (pluginRecord?.type === 'plugin:visual-curator/batch-update') {
      const parsed = updateSchema.safeParse(pluginRecord.data)
      return parsed.success ? applyUpdate(state, parsed.data) : state
    }
    if (event.type === 'tool/result' && !event.data.message.isError) {
      const finished = z.object({ kind: z.literal('wallpaper-batch-finished-v1'), releaseId: z.string() }).safeParse(event.data.meta)
      if (finished.success && finished.data.releaseId === state.releaseId) return { ...state, finishedReleaseId: finished.data.releaseId }
    }
    if (event.type === 'agent/inbox/spliced') return event.data.inserted.reduce(foldMessage, state)
    if (event.type !== 'user/message') return state
    return foldMessage(state, event.data)
  },
  wire: {
    summary: false,
    viewSchema: z.array(nativeExecutionTaskSchema).nullable(),
    view(state) {
      if (state.binding?.dispatchMode !== 'host-direct-v1') return null
      const cached = executionViews.get(state.tasks)
      if (cached) return cached
      const tasks = Object.values(state.tasks).map(task => ({
        taskId: task.taskId, label: task.label, stage: task.stage, status: task.status,
        ...(task.imageVersionId === undefined ? {} : { imageVersionId: task.imageVersionId }),
        ...(task.imageIndex === undefined ? {} : { imageIndex: task.imageIndex }),
        ...(task.childSessionId === undefined ? {} : { childSessionId: task.childSessionId }),
        ...(task.turn === undefined ? {} : { turn: task.turn }),
      }))
      executionViews.set(state.tasks, tasks)
      return tasks
    },
  },
} satisfies ProjectionDefinition<'visualCuratorBatchAgent', Board>

const workerContextSchema = z.strictObject({ taskId: z.string().optional() })
const workerContextProjection = {
  key: 'visualCuratorWorkerContext', stateVersion: 1, stateSchema: workerContextSchema,
  init: () => ({}),
  apply(state, event) {
    if (event.type === 'user/message' && event.data.source.kind === 'visual-curator-worker-task') return { taskId: event.data.source.taskId }
    if (event.type === 'tool/result' && !event.data.message.isError) {
      const claimed = z.object({ kind: z.literal('wallpaper-batch-claim-v1'), taskId: z.string() }).safeParse(event.data.meta)
      if (claimed.success) return { taskId: claimed.data.taskId }
    }
    return state
  },
} satisfies ProjectionDefinition<'visualCuratorWorkerContext', z.infer<typeof workerContextSchema>>

/** One frozen pixel-evidence assignment; native children choose their own supported reasoning effort. */
export interface WallpaperBatchAgentRequest {
  descriptor: VisionRequestDescriptor
  images: readonly VisionImage[]
  outputSchema: ObjectJsonSchema
  label: string
  /** Reuse evidence workers only within this group; omission retains historical shared reuse. */
  workerGroup?: string
  /** Immutable original-image identity shared by this image's stages; candidate and crop identities stay in descriptor/images. */
  imageVersionId?: string
  target?: VisualTaskTarget
  /** One-based source-image position supplied by its owning batch; absence leaves this task unnumbered. */
  imageIndex?: number
  stage: string
  inputVersion?: string
  /** Host-owned difficulty and evidence risk; the main Agent must not infer a new inspection from crop coordinates. */
  riskSummary?: string
  /** Frozen format-only retry quota for this evidence task; absence preserves the historical zero-retry policy. */
  nativeEvidenceFormatRetries?: number
  /** Owning source/geometry parser; semantic failures remain correctable native tool errors. */
  validateOutput?: (value: unknown) => void
}
/** A deterministic or provider-backed operation which still requires a real child tool invocation. */
export interface WallpaperBatchOperation {
  taskId?: string
  requestId: string
  imageVersionId?: string
  target?: VisualTaskTarget
  /** One-based source-image position supplied by its owning batch; absence leaves this task unnumbered. */
  imageIndex?: number
  stage: string
  label: string
  summary: string
  inputVersion?: string
}
/** One actual native model request, including retries and requests before a child claims work. */
export interface WallpaperBatchModelRequest {
  role: 'main' | 'child'
  sessionId: string
  taskId?: string
  requestId?: string
  /** Whether a child model call is claiming its assignment or executing after claim. */
  phase?: 'claim' | 'execution'
  provider: string
  model: string
  reasoningEffort?: string
}
type OnRequest = (request: WallpaperBatchModelRequest) => Promise<void>
type OnTaskRequest = (request: WallpaperBatchModelRequest) => void
type OnMetadata = (metadata: Json) => Promise<void>
/** Run-owned stop intent and explicit authorization for resuming saved paused work. */
export interface WallpaperBatchExecution {
  runId: string
  resumePausedTasks: boolean
  /** @returns The owning Run's actual stop intent; generic AbortError does not distinguish these cases. */
  stopDisposition(): 'paused' | 'cancelled' | 'interrupted'
  /** @returns Current shared physical-call quota; absent leaves budgeting with the caller's admission hook. */
  modelBudget?(): { used: number; limit: number | null; main: number; child: number; other: number }
}
/** Native batch lifecycle and submission; the main model alone starts child activations. */
export interface WallpaperBatchAgents {
  /** @param vision Native vision route. @param maxActiveSubagents Frozen tree maximum. @param signal Admission lifetime. @param existingSessionId Existing search conversation to adopt with its actual workspace. @param controls Native batch limits. @param workspaceId Selected workspace for a new batch; omitted uses the registered default. @param dispatchMode Optional Host-direct dispatch mode eliminating coordinator and child claim round-trips. @returns Main identity and resolved model configuration. */
  preflight(vision: Pick<CuratorConfig['vision'], 'backend' | 'provider' | 'model' | 'reasoningEffort'>, maxActiveSubagents: number, signal: AbortSignal, existingSessionId?: string, controls?: z.infer<typeof nativeWallpaperAgentControlsSchema>, workspaceId?: string, dispatchMode?: 'coordinator-v1' | 'host-direct-v1' | 'preclaimed-coordinator-v1'): Promise<WallpaperBatchAgentBinding>
  /** @param binding Persisted identity. @param title Native conversation title. @param signal Creation lifetime. @param onRequest Every physical request's Run budget admission, including the main's first and final requests. @param execution Run identity, stop intent and explicit resume authorization. @param options Optional accounting overrides for multi-run shared coordinators. @returns After selecting the real batch preset and installing its root limit. */
  ensure(binding: WallpaperBatchAgentBinding, title: string, signal: AbortSignal, onRequest?: OnRequest, execution?: WallpaperBatchExecution, options?: { sharedAccounting?: boolean }): Promise<void>
  /** @param binding Main conversation whose Run bindings end. @param signal The owning Run's actual termination signal. @returns After the real summary or explicit failure settles; the ordinary main conversation remains owned by Session Controller. */
  release(binding: WallpaperBatchAgentBinding, signal: AbortSignal, options?: { summarize: boolean }): Promise<void>
  /** @param binding Main identity. @param request Frozen pixel task. @param signal This task's cancellation only. @param onMetadata Durable receipt sink. @param onDelta Actual child deltas. @param onRequest Actual physical request budget admission. @param onTaskRequest Per-task child request observer. @returns The successfully committed native tool result. */
  ask(binding: WallpaperBatchAgentBinding, request: WallpaperBatchAgentRequest, signal: AbortSignal, onMetadata?: OnMetadata, onDelta?: (delta: VisionDelta) => void, onRequest?: OnRequest, onTaskRequest?: OnTaskRequest): Promise<unknown>
  /** @param binding Main identity. @param request Frozen operation. @param signal This task's cancellation only. @param execute Existing idempotent business operation, retaining its request identity. @param onMetadata Durable native receipt sink. @param onRequest Actual physical request budget admission. @returns The real operation result after its child tool succeeds. */
  perform(binding: WallpaperBatchAgentBinding, request: WallpaperBatchOperation, signal: AbortSignal, execute: (signal: AbortSignal) => Promise<Json>, onMetadata?: OnMetadata, onRequest?: OnRequest): Promise<Json>
}

type RequestTiming = { startedAt: number; endedAt?: number; firstOutputAt?: number; firstReasoningAt?: number; firstTextAt?: number; firstToolAt?: number; finish?: string; provider: string; model: string; reasoningEffort?: string; maxTokens?: number; temperature?: number }
type Pending = { resolve(value: Json): void; reject(error: unknown): void; onMetadata?: OnMetadata; onDelta?: (delta: VisionDelta) => void; onRequest?: OnRequest; onTaskRequest?: OnTaskRequest; validateOutput?: (value: unknown) => void; execute?: (signal: AbortSignal) => Promise<Json>; startedAt: number; dispatchedAt?: number; claimedAt?: number; requests: RequestTiming[]; resumeAssigned: boolean }
type Runtime = { binding: WallpaperBatchAgentBinding; agent: Agent; stopCapacity: () => void; stopSearchTools?: () => void; stopSpawnTools?: () => void; onRequest?: OnRequest; sharedAccounting?: boolean; execution?: WallpaperBatchExecution; signal?: AbortSignal; produced?: boolean; dispatchCheck?: string; hostOps?: Set<AbortController>; failed?: { error: unknown; settled: Promise<void> }; release?: { id: string; consumed: boolean; turn?: number; settling: boolean; summaryComplete: boolean; stopAbort(): void; resolve(): void; reject(error: unknown): void } }
const MAIN_INSTRUCTIONS = [
  '你是本批次唯一的主代理，直接与用户对话，统筹所有图片。每次协调请求附带的最新dispatchSnapshot包含模型路由、实际并发和可复用候选，直接据此派发，不先调用list_agents再派发；只有快照缺失或工具回执明确冲突时才调用list_wallpaper_tasks刷新。已派发的工作不要再次读取任务板确认。多个独立ready任务应在同一轮回复中并行派发：优先按reusableChildren用send_message复用，没有兼容空闲子代理才用subagent新建；每条调用只分派一个taskId，新任务先claim_wallpaper_task，恢复原claim的任务直接继续；调用数不得超过剩余并发slot，不要逐个等待完成才派下一个。依赖与新任务只由Host提供；只有一个ready复审时只派一个，不得按并发上限硬拆单项任务或让一个子代理包办多个任务。没有可执行任务时结束当前回合，等Host新任务或原生完成通知，不为每张图另建主代理。',
  '按Host提供的riskSummary、stage、label和reasoningEffort建议选择思考强度；明确局部核对用low，只有Host明确指出复杂关系或证据风险时才提高。若设置reasoning_effort，必须同时提供当前task.modelRoute（历史任务缺省取LIST.model）中的provider和model；也可将provider、model、reasoning_effort三项一起省略以继承配置，禁止只提交reasoning_effort。不要限制上下文或输出容量。',
  '主代理负责调度和对照真实工具回执，不重新裁定像素或几何。不同裁片宽度、局部坐标或换算结果不能被自行当作测量矛盾；不得新增证据任务、重识别主体或改写Host布局。待处理和阻断只依据Host任务状态、error与实际回执；通用完成摘要中的geometry或independent不代表新增复核要求。工具成功不代表成品合格，Host尚未确认的质量结论保持未确认。',
  '用户新要求只影响尚未派发的ready任务，不修改已派发、领取或完成的冻结输入。已dispatched/claimed的保存任务若resumeRequired=true，子代理当前并未运行，必须用原生send_message向既有childSessionId继续该taskId，不能等待领取回执；不新建子代理、不重新claim或重复已完成操作。',
  'ready任务列出reusableChildren时，优先选同stage的空闲候选，其次选其他兼容evidence候选，用原生send_message向该childSessionId发送“旧任务已完成；请先claim_wallpaper_task领取新taskId=<当前任务>，只按本次新claim的实际附件、inputVersion和严格提交工具完成任务”。证据任务可跨图片、规划和复审阶段复用；Host会从新请求上下文移除旧图、旧答案与旧工具链，原始日志保留，operation另用操作子代理。同一子代理同时只派一项任务，没有兼容候选才新建subagent。候选已由Host按任务类别、用户要求和模型路由核对；不得自行选择失败、在途或结果未知的子代理。',
  '任务板没有ready且producer尚未结束时，结束当前回合等待新任务或原生通知，不反复LIST、不FINISH、不等待空集合。只有Host通知producer完成且原生子代理已收束时才简短汇总并调用finish_wallpaper_batch；进度只说明新变化，不重复长状态表。',
  '不能从历史说明或旧的子代理数量推断当前并发。准备以“并发已满”结束回合前读取list_wallpaper_tasks；最新capacity和任务回执覆盖旧快照与此前自己的文字。Host提供dispatch-check时，按本次任务板继续分派，不能在waiting=false且仍有ready任务时停止等待。',
].join('\n')
const CHILD_INSTRUCTIONS = '你是主代理原生分派的壁纸子代理。若消息已由Host预先领取并附带真实原图/裁片与冻结要求，直接核对实际像素并调用submit_wallpaper_evidence提交结果，无需调用claim_wallpaper_task。若尚未领取，则先调用claim_wallpaper_task取得附件和提交工具。每个任务的上下文独立，旧任务、旧claim、旧裁片和旧回执均不能充当当前结果。以实际像素为准，unknown须说明具体部位和证据缺口。你没有终端或脚本工具，只能依据随消息提供的原图与裁片核对像素；不得提交占位、“待分析”或“随后替换”草稿，一次提交即须是最终完整结果。完成证据任务必须调用submit_wallpaper_evidence工具提交结构化结果（禁止仅在普通文本回复中输出JSON）；操作任务调用execute_wallpaper_operation。确认像素后尽快一次提交完整结构化结果，避免冗长重复验算。'
const HOST_DIRECT_SUMMARY_INSTRUCTIONS = '本批次的所有图片规划、生成与质量复审均已由 Host 直接调度子智能体完成，完整结果摘要随消息提供。不要再调用 subagent、send_message、wait_agent 或 list_wallpaper_tasks。请直接用简洁清晰的中文 Markdown 汇总本批次的执行结果（说明图片总数、各阶段完成情况、通过与未通过/失败原因及后续建议），随后立即调用 finish_wallpaper_batch(releaseId) 结束本批次。'
const SEARCH_HOST_DIRECT_SUMMARY_INSTRUCTIONS = '本批次的所有找图、去重与视觉复核任务均已由 Host 直接调度子智能体完成，完整结果摘要随消息提供。不要再调用 subagent、send_message、wait_agent、dispatch_visual_task 或 list_visual_tasks。请直接用简洁清晰的中文 Markdown 汇总本批次找图与复核结果，随后立即调用 finish_visual_batch(releaseId) 结束本批次。'
const PRECLAIMED_MAIN_INSTRUCTIONS = [
  '你是本批次的原生统筹主代理，直接与用户对话，统筹所有图片。每次协调请求附带的最新dispatchSnapshot包含模型路由、实际并发和可复用空闲子代理，直接据此派发，不要先调用list_wallpaper_tasks；只有快照缺失或工具回执冲突时才读取任务板。',
  '每轮派发或收到子智能体阶段结果时，先用1到2句简洁自然的中文向用户同步当前各图进展与本轮安排（例如哪几张图正在规划/复审、哪些已完成或出现异常），然后在同一轮回复中并行调用可用工具（send_message 或当 subagentToolAvailable 为 true 时用 subagent）分派所有可并行的ready任务（调用数不超过剩余slot），不要逐个等待。',
  '每个evidence任务会在你调用subagent或send_message后由Host自动预领并注入真实原图/裁片、冻结要求与submit_wallpaper_evidence提交工具；你在prompt或message里只需准确包含taskId=<任务ID>与简短中文任务说明，无需指示子代理先调claim_wallpaper_task。',
  '优先按reusableChildren用send_message复用空闲子代理；当dispatchSnapshot.subagentToolAvailable为false时，本轮只允许send_message复用，请直接按reusableChildren复用，不要尝试调用subagent；仅当subagentToolAvailable为true且无兼容候选时才用subagent新建（若显式提供reasoning_effort，须与task.modelRoute的provider和model一同提供，或将三项全部省略由Host按冻结配置注入）。扩图与生图等本地操作由Host直接完成，无需主代理派发。',
  '没有可执行ready任务且producer尚未结束时，直接结束本轮等待子智能体完成通知或Host新任务，不调用wait_agent空等。只有收到producer-finished且所有子智能体收束后，才用简洁清晰的中文总结本批次全部结果，并立即调用finish_wallpaper_batch(releaseId)。',
].join('\n')
const SEARCH_MAIN_INSTRUCTIONS = '你是找图批次的唯一主代理。按最新dispatchSnapshot或list_visual_tasks选择Host已受理的taskId，只调用dispatch_visual_task派发或继续该任务；Host负责容量、兼容代理复用和冻结模型路由。独立任务可在同一回复内逐项派发，完成一项即可补位。只使用本步公布的工具；历史Skill中的手工代理创建和消息派发由当前派发工具执行。无可派发任务时结束回合等待原生通知。Host拥有游标、去重、候选池、独立像素复核、资格和数量裁决，不得改变规则或自行宣布图片合格。只有producer完成且子代理收束后，才简短汇总并调用finish_visual_batch。'

function nativeToolInstructions(instructions: string, submitTool: string): string {
  return instructions
    .replace(
      'Return one JSON object matching the supplied schema, without Markdown fences or surrounding prose.',
      `Call ${submitTool} once with your complete structured JSON parameters; never output raw JSON as plain assistant text.`,
    )
    .replaceAll(
      '只调用一次structured_output提交完整对象',
      `只调用一次 ${submitTool} 工具提交完整对象`,
    )
}

/** Bounded transport/payload configuration read from the active profile limits. */
export type NativeBatchAgentLimits = Pick<CuratorConfig['limits'], 'nativeVisionMaxTotalImageBytes' | 'nativeTransientRequestRetries' | 'retryDelayMs'>

function isTransientNativeFailure(failure: LlmFailure): boolean {
  if (failure.status === 429 || (failure.status !== undefined && failure.status >= 500)) return true
  if (['RATE_LIMIT', 'TIMEOUT', 'LLM_STREAM_IDLE_TIMEOUT', 'TRANSPORT', 'SERVER', 'EMPTY_RESPONSE'].includes(failure.code)) return true
  return failure.code === 'PI_AI_ERROR'
    && /(?:stream|reply|response) ended (?:before|without)|terminated|premature close|other side closed|socket|connection|time(?:d)?\s*out/i.test(failure.message)
}

async function prepareNativeAttachmentImages(
  images: readonly VisionImage[],
  maxTotalBytes: number,
  signal: AbortSignal,
): Promise<Array<{ name: string; mediaType: z.infer<typeof mime>; data: Uint8Array }>> {
  const prepared = images.map(image => {
    if (image.remoteSource) throw new CuratorError('invalid-input', 'wallpaper-batch-agent', 'A batch task requires its prepared local image pixels.')
    return { name: image.imageVersionId, mediaType: mime.parse(image.mime), data: image.bytes, role: image.role }
  })
  const totalBytes = () => prepared.reduce((sum, item) => sum + item.data.byteLength, 0)
  if (totalBytes() <= maxTotalBytes) return prepared.map(({ role: _role, ...item }) => item)
  const passes: readonly { quality: number; maxEdge?: number }[] = [
    { quality: 84 },
    { quality: 74 },
    { quality: 72, maxEdge: 1024 },
    { quality: 65, maxEdge: 896 },
  ]
  for (const pass of passes) {
    if (totalBytes() <= maxTotalBytes) break
    const perImageTarget = Math.max(64 * 1024, Math.floor(maxTotalBytes / Math.max(1, prepared.length)))
    for (const item of prepared) {
      signal.throwIfAborted()
      if (totalBytes() <= maxTotalBytes) break
      if (item.data.byteLength <= perImageTarget && pass.maxEdge === undefined) continue
      const isClarityCrop = item.role.startsWith('clarity-crop-')
      if (isClarityCrop && pass.maxEdge !== undefined) continue
      const encoded = await withSharpRenderSlot(async () => {
        let pipeline = sharp(item.data, { limitInputPixels: false })
        if (pass.maxEdge !== undefined) {
          pipeline = pipeline.resize({ width: pass.maxEdge, height: pass.maxEdge, fit: 'inside', withoutEnlargement: true })
        }
        return new Uint8Array(await pipeline.webp({ quality: pass.quality, effort: 4 }).toBuffer())
      })
      if (encoded.byteLength < item.data.byteLength) {
        item.data = encoded
        item.mediaType = 'image/webp'
      }
    }
  }
  return prepared.map(({ role: _role, ...item }) => item)
}

/** @param ctx Plugin lifetime owning native presets, task tools and projection. @param scheduler Optional global subagent concurrency & 429 scheduler. @param readLimits Optional dynamic payload and transient retry limits from profile config. @returns The shared batch service when all native capabilities are mounted. */
export async function createNativeWallpaperBatchAgent(ctx: Context, scheduler?: SubagentScheduler, readLimits?: () => NativeBatchAgentLimits): Promise<WallpaperBatchAgents | undefined> {
  const controller = ctx.get('sessionController'), workspaces = ctx.get('workspaceRegistry'), agents = ctx.get('agents'), presets = ctx.get('agentPresets')
  const persistence = ctx.get('sessionPersistence'), sessions = ctx.get('sessions'), llm = ctx.get('llm'), subagents = ctx.get('subagents'), attachments = ctx.get('attachments'), projections = ctx.get('sessionProjections'), query = ctx.get('sessionQuery'), titles = ctx.get('sessionTitle')
  if (!controller || !workspaces || !agents || !presets || !persistence || !sessions || !llm || !subagents || !attachments || !projections || !query || !titles) return undefined
  const native = { controller, workspaces, agents, presets, persistence, sessions, llm, subagents, attachments, projections, query, titles }
  const projection = await projections.register(wallpaperBatchAgentProjection)
  const workerContext = await projections.register(workerContextProjection)
  const roots = new Map<SessionId, Runtime>(), pending = new Map<string, Pending>(), bound = new WeakSet<Agent>(), claims = new Map<SessionId, { root: Runtime; agent: Agent; taskId: string; claimId: string }>()
  const physicalRequests = new WeakMap<Agent, number>()
  const reservations = new Set<string>(), dispatchReservations = new Set<string>(), dispatchCalls = new Map<string, { taskId: string; childSessionId?: SessionId }>(), reuseReservations = new Map<SessionId, { taskId: string; previousTaskId: string }>(), dispatches = new Map<SessionId, { root: Runtime; agent: Agent; taskId: string }>(), jobs = new Set<Promise<void>>()
  const preClaimed = new Map<string, { claimId: string; reusedFromTaskId?: string }>()
  const pendingPreClaimPrompt = new Map<SessionId, { root: Runtime; task: Task; claimId: string }>()
  const spawningHostTask = new Map<SessionId, { root: Runtime; task: Task; claimId: string }>()
  const pendingCoordinatorSpawns = new Map<SessionId, Array<{ callId: string; root: Runtime; task: Task; claimId: string; description: string }>>()
  const dispatchPumps = new WeakMap<Runtime, { running: boolean; rerun: boolean }>()
  const preclaimedWakeTimers = new Map<SessionId, ReturnType<typeof setTimeout>>()
  const clearPreclaimedWake = (root: Runtime) => {
    const timer = preclaimedWakeTimers.get(root.agent.id)
    if (timer !== undefined) { clearTimeout(timer); preclaimedWakeTimers.delete(root.agent.id) }
  }
  const schedulePreclaimedWake = (root: Runtime) => {
    if (!isPreclaimedCoordinator(root) || root.failed || root.release || root.signal?.aborted || lifetime.signal.aborted) return
    if (preclaimedWakeTimers.has(root.agent.id)) return
    const timer = setTimeout(() => {
      preclaimedWakeTimers.delete(root.agent.id)
      if (!isPreclaimedCoordinator(root) || root.failed || root.release || root.signal?.aborted || lifetime.signal.aborted) return
      track((async () => {
        const signal = root.signal ? AbortSignal.any([root.signal, lifetime.signal]) : lifetime.signal
        const capacity = native.subagents.capacityOf(root.agent)
        const slots = Math.max(0, capacity.limit - capacity.running)
        if (slots === 0) return
        const ready = Object.values(stateOf(root).tasks).filter(row => row.status === 'ready' && pending.has(row.taskId) && !dispatchReservations.has(row.taskId) && !awaitingReusableEnd(root, row)).slice(0, slots)
        if (!ready.length) return
        const probed = new Map<SessionId, Promise<ReusableChildObservation>>()
        const tasks = await Promise.all(ready.map(async row => {
          const reusable = await reusableChildren(root, row, signal, probed)
          return { taskId: row.taskId, requestId: row.requestId, imageVersionId: row.imageVersionId, target: row.target, imageIndex: row.imageIndex,
            stage: row.stage, label: row.label, kind: row.kind, status: row.status, reasoningEffort: row.reasoningEffort, modelRoute: row.modelRoute, riskSummary: row.riskSummary,
            reusableChildren: reusable, spawnAllowed: reusable.length === 0 }
        }))
        if (signal.aborted || root.failed || root.release) return
        const currentCapacity = native.subagents.capacityOf(root.agent)
        const stillReady = tasks.filter(row => stateOf(root).tasks[row.taskId]?.status === 'ready' && pending.has(row.taskId) && !dispatchReservations.has(row.taskId))
        if (!stillReady.length || currentCapacity.running >= currentCapacity.limit) return
        const subagentToolAvailable = stillReady.some(row => row.spawnAllowed)
        const snapshot = toJson({ dispatchSnapshot: { model: { provider: root.binding.provider, model: root.binding.model, reasoningEffort: root.binding.reasoningEffort }, capacity: currentCapacity, producerComplete: false, waiting: false, subagentToolAvailable, tasks: stillReady } })
        const labels = stillReady.map(row => row.label).join('、')
        const steerText = subagentToolAvailable
          ? `有 ${stillReady.length} 项任务已就绪（${labels}），请按下方 dispatchSnapshot 并行派发。`
          : `有 ${stillReady.length} 项任务已就绪（${labels}），均有可复用空闲子代理（本轮不允许创建新子代理），请直接按 dispatchSnapshot 中的 reusableChildren 调用 send_message 并行派发。`
        root.agent.steer(createUserMessage({
          source: { kind: 'visual-curator-dispatch-board' },
          content: [
            { type: 'text', text: steerText },
            { type: 'text', text: JSON.stringify(snapshot) },
          ],
        }))
        await flush(root.agent)
      })())
    }, 35)
    preclaimedWakeTimers.set(root.agent.id, timer)
  }
  const isHostDirect = (root: Runtime) => root.binding.dispatchMode === 'host-direct-v1'
  const isPreclaimedCoordinator = (root: Runtime) => root.binding.dispatchMode === 'preclaimed-coordinator-v1'
  const usesPreClaim = (root: Runtime) => isHostDirect(root) || isPreclaimedCoordinator(root)
  function preClaimedPromptBlocks(root: Runtime, task: Task, claimId: string): ContentBlock[] {
    const names = taskTools(root.binding)
    const userNotes = task.userInstructions.length ? `\nAdditional user instructions for this task:\n${task.userInstructions.join('\n')}` : ''
    return [
      { type: 'text', text: `Current taskId=${task.taskId}; claimId=${claimId}; inputVersion=${task.inputVersion}. This task is already claimed by the Host; do not call ${names.CLAIM}. Inspect the attached images directly and call ${names.SUBMIT} once with your complete structured result (never output raw JSON as plain text).\n${nativeToolInstructions(task.instructions, names.SUBMIT)}\n${task.inputText}${userNotes}` },
      ...task.images.flatMap((image, index) => [
        { type: 'text' as const, text: `Image ${index + 1}: ${JSON.stringify({ imageVersionId: image.name ?? '', ...(image.role ? { role: image.role } : {}) })}` },
        { type: 'image' as const, attachment: { attachmentId: brandString<AttachmentId>(image.attachmentId), mediaType: image.mediaType, bytes: image.bytes, width: image.width, height: image.height, ...(image.name === undefined ? {} : { name: image.name }), ...(image.originalDimensions === undefined ? {} : { originalDimensions: image.originalDimensions }) } },
      ]),
    ]
  }
  function pumpHostDispatch(root: Runtime) {
    if (!isHostDirect(root) || root.failed || root.release || root.signal?.aborted || lifetime.signal.aborted) return
    let pump = dispatchPumps.get(root)
    if (!pump) { pump = { running: false, rerun: false }; dispatchPumps.set(root, pump) }
    if (pump.running) { pump.rerun = true; return }
    pump.running = true
    track((async () => {
      try {
        do {
          pump.rerun = false
          const signal = root.signal ? AbortSignal.any([root.signal, lifetime.signal]) : lifetime.signal
          while (!signal.aborted && !root.failed && !root.release) {
            const capacity = native.subagents.capacityOf(root.agent)
            if (capacity.running >= capacity.limit) break
            const board = stateOf(root)
            const resumable = Object.values(board.tasks).find(task => {
              if (!pending.get(task.taskId)?.resumeAssigned || (task.status !== 'claimed' && task.status !== 'dispatched') || !task.childSessionId || dispatchReservations.has(task.taskId)) return false
              const child = native.agents.get(brandString<SessionId>(task.childSessionId))
              return !child || child.status === 'idle' && child.inbox.nextTurn.length === 0 && child.inbox.nextStep.length === 0
            })
            if (resumable && resumable.childSessionId) {
              dispatchReservations.add(resumable.taskId)
              const waiter = pending.get(resumable.taskId)
              if (waiter) waiter.resumeAssigned = false
              try {
                await native.subagents.sendMessage(root.agent, brandString<SessionId>(resumable.childSessionId), [{ type: 'text', text: `Continue frozen taskId=${resumable.taskId}; call ${taskTools(root.binding).SUBMIT} with your complete result.` }], { signal })
              } catch (error) {
                if (!signal.aborted) await fail(root, resumable.taskId, error)
              } finally { dispatchReservations.delete(resumable.taskId) }
              continue
            }
            const ready = Object.values(board.tasks).find(task => task.status === 'ready' && task.kind === 'evidence' && pending.has(task.taskId) && !dispatchReservations.has(task.taskId))
            if (!ready) break
            const reusable = (await reusableChildren(root, ready, signal))[0]
            if (!reusable && awaitingReusableEnd(root, ready)) break
            const claimId = randomUUID()
            dispatchReservations.add(ready.taskId)
            const childId = reusable === undefined ? undefined : brandString<SessionId>(reusable.childSessionId)
            try {
              if (childId !== undefined && reusable) {
                reuseReservations.set(childId, { taskId: ready.taskId, previousTaskId: reusable.previousTaskId })
                reusableChildCache.delete(childId)
                const currentBoard = stateOf(root)
                update(root, { kind: 'dispatched', taskId: ready.taskId, childSessionId: childId, userRevision: currentBoard.userRevision, userInstructions: currentBoard.userInstructions, reusedFromTaskId: reusable.previousTaskId })
                update(root, { kind: 'claimed', taskId: ready.taskId, childSessionId: childId, claimId, userRevision: currentBoard.userRevision, userInstructions: currentBoard.userInstructions })
                await flush(root.agent)
                const claimedTask = stateOf(root).tasks[ready.taskId] ?? ready
                const child = native.agents.get(childId)
                if (child) {
                  physicalRequests.set(child, 0)
                  dispatches.set(childId, { root, agent: child, taskId: ready.taskId })
                  claims.set(childId, { root, agent: child, taskId: ready.taskId, claimId })
                  selectWorkerEffort(child, claimedTask)
                  installSubmit(child, root, claimedTask, claimId)
                  native.titles.rename(child.session, workerInfo(root, claimedTask).displayName)
                  await flush(child)
                }
                await metadata(root, claimedTask, 'running')
                await native.subagents.sendMessage(root.agent, childId, preClaimedPromptBlocks(root, claimedTask, claimId), { signal })
              } else {
                spawningHostTask.set(root.agent.id, { root, task: ready, claimId })
                const activationTimeout = AbortSignal.timeout(60_000)
                try {
                  const started = await native.subagents.startActivation({
                    provider: 'spawn', parent: root.agent, agentPreset: CHILD_PRESET, label: ready.label,
                    prompt: preClaimedPromptBlocks(root, ready, claimId),
                    agentOptions: { ...(ready.modelRoute ?? { provider: root.binding.provider, model: root.binding.model }), reasoningEffort: ready.reasoningEffort === undefined ? undefined : brandString<ReasoningEffortId>(ready.reasoningEffort) },
                    maxDepth: 1, signal: AbortSignal.any([signal, activationTimeout]), delivery: 'caller',
                  }).catch(async (error: unknown) => {
                    if (signal.aborted || !activationTimeout.aborted) throw error
                    const failure = new MediaError('NATIVE_CHILD_STARTUP_TIMEOUT', 'native-batch-dispatch', false,
                      '视觉任务子代理创建超时，当前任务执行已停止，已保存结果保留。',
                      '检查桌面端运行状态后，手动重试当前任务；不会自动重复创建子代理。')
                    failure.cause = error
                    await failRoot(root, failure)
                    throw failure
                  })
                  trackOwnedActivation(started, root)
                } finally {
                  spawningHostTask.delete(root.agent.id)
                }
              }
            } catch (error) {
              preClaimed.delete(ready.taskId)
              if (!signal.aborted) await fail(root, ready.taskId, error)
            } finally {
              dispatchReservations.delete(ready.taskId)
              if (childId !== undefined) reuseReservations.delete(childId)
            }
          }
        } while (pump.rerun && !root.failed && !root.release && !root.signal?.aborted && !lifetime.signal.aborted)
      } finally {
        pump.running = false
      }
    })())
  }
  type ReusableChildObservation = { taskId: string; commitCallId: string; eligible: boolean; route?: { provider: string; model: string; reasoningEffort?: string } }
  const reusableChildCache = new Map<SessionId, ReusableChildObservation>()
  const submissions = new Map<Agent, { taskId: string; dispose: () => void }>()
  const agentTools = new WeakMap<Agent, AgentToolRegistry>()
  const ownedActivations = new Map<SessionId, SubagentActivation>()
  const trackedChildren = new Map<SessionId, Runtime>()
  const agentCleanups = new Map<Agent, (() => void)[]>()
  const transientRetryCounts = new Map<string, number>()
  const lifetime = new AbortController()
  const initializing = new Map<SessionId, { binding: WallpaperBatchAgentBinding; signal: AbortSignal; onRequest?: OnRequest; execution?: WallpaperBatchExecution }>()

  function trackAgentCleanup(agent: Agent, dispose: () => void): void {
    const disposers = agentCleanups.get(agent)
    if (disposers) disposers.push(dispose)
    else agentCleanups.set(agent, [dispose])
  }
  function trackOwnedActivation(activation: SubagentActivation, root: Runtime): SubagentActivation {
    if (lifetime.signal.aborted) {
      void activation.dispose().catch(() => undefined)
      throw lifetime.signal.reason
    }
    ownedActivations.set(activation.childId, activation)
    trackedChildren.set(activation.childId, root)
    return activation
  }

  await ctx.effect(async () => presets.register({ id: CHILD_PRESET, name: 'Visual Curator task worker', inCatalog: false, plugins: [{ name: '@deepseek-ai/dsh-tool-registry-native' }] }), 'Wallpaper batch worker preset')
  await ctx.effect(async () => presets.register({ id: MAIN_PRESET, name: 'Visual Curator batch', inCatalog: false, plugins: [
    { name: '@deepseek-ai/dsh-tool-registry-native' },
    { name: '@deepseek-ai/dsh-tool-subagent', config: { provider: 'spawn', toolName: 'subagent', modelSelection: true, agentPreset: CHILD_PRESET, allowedAgentPresets: [CHILD_PRESET], maxDepth: 1 } },
    { name: '@deepseek-ai/dsh-tool-subagent-control' },
  ] }), 'Wallpaper conversational batch preset')

  function toolsFor(agent: Agent): AgentToolRegistry {
    const current = agentTools.get(agent)
    if (current !== undefined) return current
    const registry = new AgentToolRegistry()
    agentTools.set(agent, registry)
    trackAgentCleanup(agent, agent.ctx.effect(() => agent.ctx.tools.include(registry), 'Visual task tool registry'))
    return registry
  }
  function refreshAgentTools(agent: Agent): void {
    const registry = agentTools.get(agent)
    if (registry === undefined) return
    const root = roots.get(agent.id)
    const binding = root?.binding ?? claims.get(agent.id)?.root.binding ?? dispatches.get(agent.id)?.root.binding
    const names = binding === undefined ? { LIST, CLAIM } : taskTools(binding)
    registry.set(agent, registry.getAll().filter(tool => {
      if (tool.name === names.LIST) return root === undefined || !isHostDirect(root)
      if (tool.name === DISPATCH) return root?.onRequest !== undefined && root.release === undefined && !isHostDirect(root)
      if (tool.name === names.CLAIM) return !claims.has(agent.id)
      return true
    }).map(tool => tool.name))
  }
  async function flush(agent: Agent) {
    if (!await native.sessions.flush(agent.session)) throw new CuratorError('storage-commit-failed', 'wallpaper-batch-agent', 'The native batch conversation could not be saved.')
  }
  const stateOf = (root: Runtime) => projection.stateOf(root.agent.session)
  function setSpawnAvailable(root: Runtime, available: boolean): void {
    if (available) {
      root.stopSpawnTools?.()
      delete root.stopSpawnTools
      return
    }
    root.stopSpawnTools ??= root.agent.ctx.tools.restrict({ deny: ['subagent'] })
  }
  function restrictSearchDispatch(root: Runtime) {
    if (root.binding.protocol !== 'visual-search-v1' || root.stopSearchTools) return
    root.stopSearchTools = root.agent.ctx.tools.restrict({ deny: ['subagent', 'send_message', 'wait_agent', 'interrupt_agent'] })
  }
  function stageDisplay(stage: string, kind: Task['kind'], protocol?: WallpaperBatchAgentBinding['protocol']): string {
    if (protocol === 'visual-search-v1') {
      if (stage === 'planning') return '搜索规划'
      if (stage === 'screening') return '候选初筛'
      if (stage === 'reviewing') return '视觉复核'
      return kind === 'operation' ? '图源检索' : '视觉核验'
    }
    if (stage === 'planning') return '主体规划'
    if (stage === 'rendering') return '壁纸生成'
    if (stage === 'reviewing') return '质量复审'
    return kind === 'operation' ? '图像操作' : '视觉核验'
  }
  function batchSummarySnapshot(root: Runtime): Json {
    const tasks = Object.values(stateOf(root).tasks)
    const completed = tasks.filter(task => task.status === 'completed')
    const failed = tasks.filter(task => task.status === 'failed')
    const cancelled = tasks.filter(task => task.status === 'cancelled')
    const images = new Map<string, { imageIndex?: number; imageVersionId?: string; completedStages: string[]; failedStages: { stage: string; label: string; errorCode?: string; error?: string }[] }>()
    for (const task of tasks) {
      const key = task.imageVersionId ?? (task.imageIndex === undefined ? task.taskId : `image-${task.imageIndex}`)
      const entry = images.get(key) ?? { ...(task.imageIndex === undefined ? {} : { imageIndex: task.imageIndex }), ...(task.imageVersionId === undefined ? {} : { imageVersionId: task.imageVersionId }), completedStages: [], failedStages: [] }
      if (task.status === 'completed') entry.completedStages.push(`${stageDisplay(task.stage, task.kind, root.binding.protocol)}(${task.label})`)
      else if (task.status === 'failed') entry.failedStages.push({ stage: stageDisplay(task.stage, task.kind, root.binding.protocol), label: task.label, ...(task.errorCode === undefined ? {} : { errorCode: task.errorCode }), ...(task.error === undefined ? {} : { error: task.error.slice(0, 200) }) })
      images.set(key, entry)
    }
    return toJson({
      batchSummary: {
        model: root.binding.model,
        reasoningEffort: root.binding.reasoningEffort ?? null,
        maxActiveSubagents: root.binding.maxActiveSubagents,
        totalTasks: tasks.length,
        completedTasks: completed.length,
        failedTasks: failed.length,
        cancelledTasks: cancelled.length,
        images: [...images.values()],
      },
    })
  }
  function update(root: Runtime, value: Update, wake = false, dispatchSnapshot?: Json) {
    refreshAgentTools(root.agent)
    if (value.kind === 'dispatched' || value.kind === 'claimed') {
      const waiter = pending.get(value.taskId)
      if (waiter) {
        if (value.kind === 'dispatched') waiter.dispatchedAt = Date.now()
        else waiter.claimedAt = Date.now()
      }
    }
    if (usesPreClaim(root) && !wake) {
      appendPluginRecord(root.agent.session, 'plugin:visual-curator/batch-update', value)
      return
    }
    const message = createUserMessage({ source: { kind: 'visual-curator-batch', update: value }, content: [{ type: 'text', text: taskText(root.binding, value.kind === 'producer-finished'
      ? (native.subagents.capacityOf(root.agent).running === 0
        ? `All Host task producers and native children have already settled (running=0). Do not call wait_agent or ${LIST}. Immediately summarize the batch briefly and call ${FINISH} with releaseId=${value.releaseId}.`
        : `All Host task producers finished. After native children settle, summarize the batch and call ${FINISH} with releaseId=${value.releaseId}.`)
      : value.kind === 'batch-finished' ? 'The native batch execution is settled; the conversation remains available for user input.' : value.kind === 'execution-started' ? 'The current Run execution is attached; wait for its actual tasks before delegating.' : value.kind === 'worker-controls' ? 'The worker request records its inherited output controls before applying the current claim or evidence limits.' : value.kind === 'main-controls' ? 'The coordination request records its inherited output controls before applying the frozen batch override.' : value.kind === 'binding' ? 'The native wallpaper batch configuration is ready.' : value.kind === 'queued'
      ? `Wallpaper task ready: ${value.task.taskId}; image=${value.task.imageVersionId}; stage=${value.task.stage}; ${value.task.label}. ${dispatchSnapshot ? 'Use the attached dispatchSnapshot to delegate; refresh list_wallpaper_tasks only when it is stale or more work remains after completion.' : 'Read list_wallpaper_tasks and delegate it.'}`
      : value.kind === 'evidence-format-recovery' ? `图片任务 ${value.taskId}：${value.recovery.code === 'NO_TOOL_CALL' ? '模型仅输出了纯文本而未调用提交工具，尚未接受结果。' : value.recovery.code === 'INVALID_ARGS' ? '模型证据参数未通过校验，尚未接受提交。' : '模型工具参数不是合法JSON，尚未执行提交。'}${value.recovery.status === 'retrying' ? `原子代理格式恢复 ${value.recovery.attempt}/${value.recovery.limit}，沿用冻结证据和校验。` : `格式恢复已达上限 ${value.recovery.attempt}/${value.recovery.limit}，此任务停止，原始回执和图片保留。`}`
      : `Wallpaper task ${value.taskId}: ${value.kind}. The authoritative receipt is retained in the task board.`) }, ...(dispatchSnapshot ? [{ type: 'text' as const, text: JSON.stringify(dispatchSnapshot) }] : [])] })
    if (wake) root.agent.steer(message)
    else root.agent.inject(message)
  }
  function savedTaskRoot(agent: Agent) {
    return [...roots.values()].find(root => Object.values(stateOf(root).tasks).some(task => task.childSessionId === agent.id))
  }
  function rootFor(agent: Agent) {
    // A cold child can consume its durable inbox before the native manager publishes its new residency.
    return savedTaskRoot(agent) ?? roots.get(native.subagents.rootOf(agent).id)
  }
  function track(job: Promise<void>) {
    jobs.add(job)
    void job.then(() => { jobs.delete(job) }, (error: unknown) => { jobs.delete(job); ctx.logger.warn('Wallpaper task settlement failed: %s', error) })
  }
  function stopDisposition(root: Runtime): ReturnType<WallpaperBatchExecution['stopDisposition']> {
    return root.signal?.aborted ? root.execution?.stopDisposition() ?? 'cancelled' : lifetime.signal.aborted ? 'interrupted' : 'cancelled'
  }
  function compatibleWorker(prior: Task, task: Task) {
    return prior.workerGroup === task.workerGroup && prior.kind === task.kind && (task.kind === 'evidence' || prior.stage === task.stage || prior.imageVersionId === task.imageVersionId)
  }
  async function reusableChildren(root: Runtime, task: Task, signal: AbortSignal, probed?: Map<SessionId, Promise<ReusableChildObservation>>) {
    if (task.status !== 'ready' || !task.modelRoute || !pending.has(task.taskId)) return []
    const board = stateOf(root), latest = new Map<string, Task>()
    for (const prior of Object.values(board.tasks)) if (prior.childSessionId) latest.set(prior.childSessionId, prior)
    const candidates: { childSessionId: string; previousTaskId: string; stage: string; reasoningEffort?: string }[] = []
    for (const [childSessionId, prior] of latest) {
      if (prior.status !== 'completed' || !prior.commitCallId || !compatibleWorker(prior, task) || prior.userRevision !== board.userRevision) continue
      if (prior.modelRoute && (prior.modelRoute.provider !== task.modelRoute.provider || prior.modelRoute.model !== task.modelRoute.model)) continue
      const id = brandString<SessionId>(childSessionId), child = native.agents.get(id)
      if (claims.has(id) || dispatches.has(id) || reuseReservations.has(id) || child && (child.status !== 'idle' || child.inbox.nextStep.length || child.inbox.nextTurn.length)) continue
      const cached = reusableChildCache.get(id)
      let observed: ReusableChildObservation
      if (cached && cached.taskId === prior.taskId && cached.commitCallId === prior.commitCallId) {
        observed = cached
      } else {
        const inspect = async (): Promise<ReusableChildObservation> => {
          using saved = await native.query.observeSession(id, { signal })
          const projected = saved.projections?.values
          const eligible = saved.header.parentSession === root.agent.id && !!projected && projected.subagent?.mode === 'continuable' && !!projected.subagentTiming && !!projected.inbox && !!projected.modelSelection && (projected.agentPreset ?? saved.header.agentPreset) === CHILD_PRESET
            && projected.subagentTiming.lastTurnCompleted === true && !projected.subagentTiming.active && !projected.inbox['next-step'].length && !projected.inbox['next-turn'].length
          const route = projected?.modelSelection?.next ?? projected?.modelSelection?.lastUsed
          const entry: ReusableChildObservation = {
            taskId: prior.taskId, commitCallId: prior.commitCallId!, eligible: eligible && !!route,
            ...(route ? { route: { provider: route.provider, model: route.model, ...(route.reasoningEffort === undefined ? {} : { reasoningEffort: route.reasoningEffort }) } } : {}),
          }
          if (!claims.has(id) && !dispatches.has(id) && !reuseReservations.has(id)) reusableChildCache.set(id, entry)
          return entry
        }
        let promise = probed?.get(id)
        if (!promise) {
          promise = inspect()
          probed?.set(id, promise)
        }
        observed = await promise
      }
      if (!observed.eligible || !observed.route || observed.route.provider !== task.modelRoute.provider || observed.route.model !== task.modelRoute.model) continue
      candidates.push({ childSessionId, previousTaskId: prior.taskId, stage: prior.stage, ...(observed.route.reasoningEffort === undefined ? {} : { reasoningEffort: observed.route.reasoningEffort }) })
    }
    return candidates.sort((left, right) => Number(right.stage === task.stage) - Number(left.stage === task.stage))
  }
  function awaitingReusableEnd(root: Runtime, task: Task) {
    return Object.values(stateOf(root).tasks).some(prior => prior.status === 'completed' && prior.childSessionId && compatibleWorker(prior, task)
      && prior.userRevision === stateOf(root).userRevision
      && prior.modelRoute?.provider === task.modelRoute?.provider && prior.modelRoute?.model === task.modelRoute?.model
      && (claims.get(brandString<SessionId>(prior.childSessionId))?.taskId === prior.taskId || dispatches.get(brandString<SessionId>(prior.childSessionId))?.taskId === prior.taskId))
  }
  function selectWorkerEffort(agent: Agent, task: Task) {
    if (task.modelRoute) agent.model.select({ ...task.modelRoute, ...(task.reasoningEffort === undefined ? {} : { reasoningEffort: brandString<ReasoningEffortId>(task.reasoningEffort) }) })
  }
  function workerInfo(root: Runtime, task: Task) {
    const assigned = Object.values(stateOf(root).tasks).filter(prior => prior.childSessionId === task.childSessionId)
    const imageIndexes = [...new Set(assigned.flatMap(prior => prior.imageIndex === undefined ? [] : [prior.imageIndex]))]
    const role = task.stage === 'planning' ? '壁纸规划' : task.stage === 'reviewing' ? '质量复审' : task.kind === 'operation' ? '图像操作' : '图像核验'
    return { displayName: imageIndexes.length ? `${role} · 图片 ${imageIndexes.join('、')}` : task.label, imageIndexes, imageVersionIds: [...new Set(assigned.flatMap(prior => prior.imageVersionId ? [prior.imageVersionId] : []))] }
  }
  async function metadata(root: Runtime, task: Task, phase: 'reserved' | 'running' | 'settled' | 'failed') {
    const waiter = pending.get(task.taskId)
    const childId = task.childSessionId === undefined ? undefined : brandString<SessionId>(task.childSessionId)
    const child = childId === undefined ? undefined : claims.get(childId)?.agent ?? dispatches.get(childId)?.agent
    await waiter?.onMetadata?.(toJson({ transport: 'native-batch-agent', parentSessionId: root.binding.sessionId, childSessionId: task.childSessionId,
      taskId: task.taskId, requestId: task.requestId, imageVersionId: task.imageVersionId, target: task.target, stage: task.stage, inputVersion: task.inputVersion, userRevision: task.userRevision,
      ...(task.reusedFromTaskId === undefined ? {} : { reusedFromTaskId: task.reusedFromTaskId }),
      ...(task.childSessionId === undefined ? {} : { worker: workerInfo(root, task) }),
      ...(waiter ? { timing: { queuedAt: waiter.startedAt, dispatchedAt: waiter.dispatchedAt, claimedAt: waiter.claimedAt, requests: waiter.requests } } : {}),
      phase, modelRequests: (task.modelRequests ?? 0) + (task.status === 'claimed' || task.status === 'dispatched' ? child ? physicalRequests.get(child) ?? 0 : 0 : 0), elapsedMs: Date.now() - (waiter?.startedAt ?? Date.now()), ...(task.commitCallId === undefined ? {} : { commitCallId: task.commitCallId }),
      ...(task.turn === undefined ? {} : { turn: task.turn }), ...(task.errorCode === undefined ? {} : { failure: { code: task.errorCode } }), ...(task.formatRecovery ? { recovery: task.formatRecovery } : {}), capacity: native.subagents.capacityOf(root.agent) }))
  }
  function failure(error: unknown): unknown {
    if (!(error instanceof LlmError)) return error
    if (error.code === 'MALFORMED_RESPONSE') {
      const invalid = new MediaError('vision-invalid-output', 'wallpaper-batch-agent', false,
        '模型提交的工具参数不是合法 JSON，本次提交未执行。原图和已生成图片均已保留；复审任务可仅续复审，无需重新裁剪或生图。',
        '查看保留的原生失败尝试，仅重试失败的证据步骤；未知生图结果须先核对已有操作回执，不要自动重发。', { modelOutput: null, issues: ['MALFORMED_RESPONSE'] })
      invalid.cause = error
      return invalid
    }
    if (error.code === 'UNSUPPORTED_OPTION' || error.code === 'IMAGE_MODEL_CATALOG_FAILED') {
      const unavailable = new MediaError('configuration-required', 'wallpaper-batch-agent', false, error.message,
        'Choose an available image source and model, then explicitly continue the failed step. Saved images and results are retained.', { modelOutput: null, issues: [error.code] })
      unavailable.cause = error
      return unavailable
    }
    if (error.code === 'INVALID_REQUEST') {
      const rejected = new MediaError('invalid-request', 'wallpaper-batch-agent', false,
        `原生模型拒绝了本次请求（${error.message.slice(0, 220)}）。原图和已保存进度均已保留。`,
        '检查模型网关的请求体积、图片数量限制或请求参数配置后，再手动重试此步骤。', { modelOutput: null, issues: [error.code] })
      rejected.cause = error
      return rejected
    }
    const timeout = error.code === 'TIMEOUT' || error.code === 'LLM_STREAM_IDLE_TIMEOUT'
    return new MediaError(timeout ? 'remote-timeout' : 'remote-request-failed', 'wallpaper-batch-agent', false,
      timeout ? 'The native batch model response timed out. The original images and saved progress are retained.' : 'The native batch model request failed. The original images and saved progress are retained.',
      'Inspect the saved native request and explicitly continue after the model route is available.', { modelOutput: null, issues: [error.code] })
  }
  async function fail(root: Runtime, taskId: string, error: unknown, cancelled = false, modelRequests?: number, stopDisposition?: ReturnType<WallpaperBatchExecution['stopDisposition']>) {
    const task = stateOf(root).tasks[taskId]
    if (!task || task.status === 'completed' || task.status === 'failed' || task.status === 'cancelled') return
    const childId = task.childSessionId === undefined ? undefined : brandString<SessionId>(task.childSessionId)
    const child = childId === undefined ? undefined : claims.get(childId)?.agent ?? dispatches.get(childId)?.agent
    const totalRequests = (task.modelRequests ?? 0) + (modelRequests ?? (child ? physicalRequests.get(child) ?? 0 : 0))
    const errorCode = error instanceof CuratorError || error instanceof LlmError || error instanceof MediaError ? error.code : cancelled ? 'cancelled' : undefined
    try {
      update(root, { kind: 'failed', taskId, error: error instanceof Error ? error.message : String(error), cancelled, ...(errorCode === undefined ? {} : { errorCode }), ...(stopDisposition === undefined ? {} : { stopDisposition }), modelRequests: totalRequests })
      await flush(root.agent)
      const failed = stateOf(root).tasks[taskId]
      if (failed) await metadata(root, failed, 'failed')
    } finally { pending.get(taskId)?.reject(failure(error)) }
  }
  function failRoot(root: Runtime, error: unknown, stopDisposition?: ReturnType<WallpaperBatchExecution['stopDisposition']>): Promise<void> {
    if (root.failed) return root.failed.settled
    clearPreclaimedWake(root)
    const stopped = Promise.withResolvers<void>()
    void stopped.promise.catch(() => {})
    root.failed = { error, settled: stopped.promise }
    const tasks = Object.values(stateOf(root).tasks)
    const job = (async () => {
      const settlements = tasks.filter(task => pending.has(task.taskId)).map(task => fail(root, task.taskId, error, stopDisposition !== undefined, undefined, stopDisposition))
      try {
        root.agent.cancel({ kind: 'hook', reason: 'wallpaper-batch-execution-stopped' }, { keepInbox: true })
        for (const opAbort of root.hostOps ?? []) opAbort.abort(error)
        for (const task of tasks) if (task.childSessionId && task.childSessionId !== root.agent.id) native.subagents.interrupt(brandString<SessionId>(task.childSessionId), { kind: 'ancestor', agent: root.agent })
      } finally {
        const results = await Promise.allSettled(settlements)
        const errors = results.filter(result => result.status === 'rejected').map(result => result.reason)
        if (errors.length) throw new AggregateError(errors, 'The native batch failure receipts could not all be saved.')
      }
    })()
    void job.then(stopped.resolve, stopped.reject)
    return stopped.promise
  }
  function settleRelease(root: Runtime, outcome: { success: true } | { success: false; error: unknown }) {
    const release = root.release
    if (!release || release.settling) return
    clearPreclaimedWake(root)
    release.settling = true
    release.summaryComplete = outcome.success
    track((async () => {
      let failed = outcome.success ? undefined : { error: outcome.error }
      try {
        if (!outcome.success) await failRoot(root, outcome.error, root.signal?.aborted || lifetime.signal.aborted ? stopDisposition(root) : undefined)
        await root.agent.whenIdle()
        while (await native.subagents.waitForTreeWork(root.agent)) await root.agent.whenIdle()
        if (root.failed) {
          await root.failed.settled
          failed ??= { error: root.failed.error }
        }
        await flush(root.agent)
      } catch (error) { failed = { error: failed ? new AggregateError([failed.error, error], 'The batch stopped and its cleanup failed.') : error } }
      release.stopAbort()
      root.stopSearchTools?.(); delete root.stopSearchTools
      setSpawnAvailable(root, true); delete root.onRequest; delete root.execution; delete root.signal; delete root.release
      delete root.failed
      refreshAgentTools(root.agent)
      if (isPreclaimedCoordinator(root) && root.binding.reasoningEffort) {
        root.agent.model.select({ provider: root.binding.provider, model: root.binding.model, reasoningEffort: brandString<ReasoningEffortId>(root.binding.reasoningEffort) })
      }
      if (failed) release.reject(failure(failed.error))
      else release.resolve()
    })())
  }
  function installSubmit(agent: Agent, root: Runtime, task: Task, claimId: string) {
    const { SUBMIT, EXECUTE } = taskTools(root.binding)
    const previous = submissions.get(agent)
    if (previous?.taskId === task.taskId) return
    if (previous) previous.dispose()
    const parameters: unknown = task.kind === 'evidence' ? task.outputSchema : { type: 'object', properties: {}, additionalProperties: false }
    assertObjectJsonSchema(parameters)
    const dispose = agent.ctx.effect(() => toolsFor(agent).register({
      name: task.kind === 'evidence' ? SUBMIT : EXECUTE, description: task.kind === 'evidence' ? 'Submit complete pixel evidence for the current claim using only this tool’s declared parameters. Task identity is already bound to the claim.' : 'Execute the current claimed wallpaper operation once through the existing business provider.',
      parameters: { ...parameters }, output: { schema: { type: 'object', additionalProperties: true }, render: () => [{ type: 'text', text: 'Wallpaper task receipt recorded.' }], presentationMeta: (_args, value) => value },
      async execute(rawArgs, exec) {
        let args = rawArgs
        if (task.kind === 'evidence' && typeof args === 'object' && args !== null && 'proposal' in args && typeof (args as Record<string, unknown>).proposal === 'string') {
          try {
            const parsed: unknown = JSON.parse((args as Record<string, unknown>).proposal as string)
            if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) args = { ...args, proposal: parsed }
          } catch (_error) { /* Invalid JSON string falls through to standard ToolArgsError validation and format recovery. */ }
        }
        const violations = validateJsonSchemaValue(parameters, args)
        const active = stateOf(root).tasks[task.taskId]
        const validator = task.kind === 'evidence' ? pending.get(task.taskId)?.validateOutput : undefined
        if (violations.length) {
          if (validator) {
            try { validator(args) }
            catch (error) {
              if (error instanceof z.ZodError) {
                const detailed = formatEvidenceZodIssues(error, args)
                const extraWire = violations.filter(violation => !/must match exactly one oneOf branch \(matched 0\)$/.test(violation))
                const combined = [...detailed, ...extraWire.filter(violation => !detailed.includes(violation))]
                if (combined.length) throw new ToolArgsError(combined)
              }
              if (error instanceof MediaError && error.code === 'vision-invalid-output') throw new ToolArgsError([error.safeMessage, ...(error.diagnostics?.issues ?? []), ...violations])
            }
          }
          throw new ToolArgsError(violations)
        }
        if (active?.status !== 'claimed' || active.childSessionId !== agent.id || active.claimId !== claimId) throw new ToolArgsError(['This task is not claimed by the calling child.'])
        if (!pending.has(task.taskId)) throw new ToolArgsError(['Reattach the frozen task and its owner validation before submitting evidence.'])
        if (task.kind === 'evidence') {
          try { validator?.(args) }
          catch (error) {
            if (error instanceof z.ZodError) throw new ToolArgsError(formatEvidenceZodIssues(error, args))
            if (error instanceof CuratorError && (error.code === 'invalid-input' || error.code === 'vision-invalid-output')) throw new ToolArgsError([error.safeMessage])
            if (error instanceof MediaError && error.code === 'vision-invalid-output') throw new ToolArgsError([error.safeMessage, ...(error.diagnostics?.issues ?? [])])
            throw error
          }
        }
        const result = task.kind === 'evidence' ? toJson(args) : await operation(root, task.taskId, exec.signal)
        exec.concludeTurn()
        return { kind: 'wallpaper-batch-commit-v1', bindingVersion: root.binding.version, taskId: task.taskId, claimId, childSessionId: agent.id, requestId: task.requestId, result }
      },
    }), 'Wallpaper claimed task submission')
    submissions.set(agent, { taskId: task.taskId, dispose })
    refreshAgentTools(agent)
  }
  async function operation(root: Runtime, taskId: string, signal: AbortSignal) {
    const execute = pending.get(taskId)?.execute
    if (!execute) throw new CuratorError('operation-conflict', 'wallpaper-batch-agent', 'Reattach the saved operation before continuing this native task.')
    try { return await execute(signal) }
    catch (error) {
      if (!signal.aborted) await fail(root, taskId, error)
      throw error
    }
  }
  async function recoverEvidenceFormat(agent: Agent, code: z.infer<typeof evidenceFormatRecoverySchema>['code'], turn: number, step: number, signal: AbortSignal): Promise<boolean> {
    const claim = claims.get(agent.id)
    if (!claim) return false
    const { root, taskId, claimId } = claim, task = stateOf(root).tasks[taskId]
    if (!task || task.kind !== 'evidence' || task.status !== 'claimed' || task.childSessionId !== agent.id || task.claimId !== claimId || !pending.has(taskId)) return false
    const stopped = () => signal.aborted || root.signal?.aborted || lifetime.signal.aborted || root.failed !== undefined || stateOf(root).tasks[taskId]?.status !== 'claimed' || !pending.has(taskId)
    if (stopped()) return false
    await flush(agent)
    if (stopped()) return false
    const limit = task.nativeEvidenceFormatRetries ?? 0, used = task.formatRecovery?.claimId === claimId ? task.formatRecovery.attempt : 0
    if (limit === 0 && (code === 'MALFORMED_RESPONSE' || code === 'INVALID_TOOL_ARGUMENTS' || code === 'NO_TOOL_CALL')) return false
    const recovery: z.infer<typeof evidenceFormatRecoverySchema> = { code, status: used < limit ? 'retrying' : 'exhausted', attempt: used < limit ? used + 1 : used, limit, childSessionId: agent.id, claimId, turn, step }
    const recorded: Update = { kind: 'evidence-format-recovery', taskId, recovery }
    update(root, recorded)
    await flush(root.agent)
    if (stopped()) return false
    const submitTool = taskTools(root.binding).SUBMIT
    const text = code === 'NO_TOOL_CALL'
      ? recovery.status === 'retrying'
        ? `你刚才以纯文本输出了回复，但未调用 ${submitTool} 工具，本次结果尚未被系统接收。原子代理格式恢复 ${recovery.attempt}/${limit}：请立即直接调用 ${submitTool} 工具，把你刚得出的完整结构化结果作为参数提交，禁止再以纯文本输出 JSON。`
        : `模型再次未调用 ${submitTool} 工具，格式恢复已达 ${recovery.attempt}/${limit} 上限，停止此任务并保留原始回复与图片。`
      : code === 'INVALID_ARGS'
      ? `模型证据提交未通过严格schema或业务参数校验，本次提交未接受。${recovery.status === 'retrying' ? `原子代理格式恢复 ${recovery.attempt}/${limit}：按真实工具错误纠正字段，沿用同一claim、原图和冻结要求，不重领、不生图、不补造证据。` : `格式恢复已达 ${recovery.attempt}/${limit} 上限，停止此任务并保留原始工具回执。`}`
      : recovery.status === 'retrying'
        ? `模型返回的工具参数不是合法JSON；该响应未执行${submitTool}。原子代理格式恢复 ${recovery.attempt}/${limit}：沿用同一taskId、claim、原图/裁片和冻结要求，只重新生成完整且合法的提交工具参数，遵守已公布的严格schema。不要修补旧JSON、补造证据、重领任务或调用生图；看不清的像素仍按原协议返回unknown并说明实际缺口。`
        : `模型工具参数再次不是合法JSON，格式恢复已达 ${recovery.attempt}/${limit} 上限；未执行本次提交，停止此任务并保留原始失败尝试、图片与回执。`
    const recoveryMessage = createUserMessage({ source: { kind: 'visual-curator-batch', update: recorded }, content: [{ type: 'text', text }] })
    if (code === 'NO_TOOL_CALL' && recovery.status === 'retrying') agent.steer(recoveryMessage)
    else agent.session.append('user/message', recoveryMessage, { surfaceOp: 'append' })
    await flush(agent)
    if (stopped()) return false
    const current = stateOf(root).tasks[taskId]
    if (current) await metadata(root, current, 'running')
    return !stopped() && recovery.status === 'retrying'
  }
  async function readTaskBoard(root: Runtime, signal: AbortSignal) {
    const board = stateOf(root)
    const probed = new Map<SessionId, Promise<ReusableChildObservation>>()
    const reuse = new Map<string, Awaited<ReturnType<typeof reusableChildren>>>()
    for (const task of Object.values(board.tasks)) if (task.status === 'ready') reuse.set(task.taskId, await reusableChildren(root, task, signal, probed))
    // An idle child may still be settling an error; only reattached saved work needs a continuation.
    const resumable = new Set(Object.values(board.tasks).filter(task => {
      if (!pending.get(task.taskId)?.resumeAssigned || (task.status !== 'claimed' && task.status !== 'dispatched') || !task.childSessionId) return false
      const child = native.agents.get(brandString<SessionId>(task.childSessionId))
      return !child || child.status === 'idle' && child.inbox.nextTurn.length === 0 && child.inbox.nextStep.length === 0
    }).map(task => task.taskId))
    const capacity = native.subagents.capacityOf(root.agent), producerComplete = board.releaseId !== undefined && board.releaseId !== board.finishedReleaseId
    const actionable = capacity.running < capacity.limit && Object.values(board.tasks).some(task => {
      if (!pending.has(task.taskId)) return false
      if (task.status === 'ready') return !!reuse.get(task.taskId)?.length || !awaitingReusableEnd(root, task)
      return resumable.has(task.taskId)
    })
    return { model: { provider: root.binding.provider, model: root.binding.model, reasoningEffort: root.binding.reasoningEffort }, capacity, ...(root.execution?.modelBudget ? { budget: root.execution.modelBudget() } : {}), userRevision: board.userRevision, userInstructions: board.userInstructions, producerComplete, releaseId: board.releaseId,
      waiting: !!root.onRequest && !root.release?.summaryComplete && !producerComplete && !actionable,
      tasks: Object.values(board.tasks).map(task => ({ taskId: task.taskId, requestId: task.requestId, imageVersionId: task.imageVersionId, target: task.target, imageIndex: task.imageIndex, stage: task.stage, label: task.label, reasoningEffort: task.reasoningEffort, modelRoute: task.modelRoute, riskSummary: task.riskSummary, kind: task.kind, status: task.status, hostAttached: pending.has(task.taskId), childSessionId: task.childSessionId, resumeRequired: resumable.has(task.taskId), inputVersion: task.inputVersion, error: task.error,
        ...(task.childSessionId === undefined ? {} : { worker: workerInfo(root, task) }),
        ...(task.status === 'ready' ? { reusableChildren: reuse.get(task.taskId), spawnAllowed: pending.has(task.taskId) && capacity.running < capacity.limit && !reuse.get(task.taskId)?.length && !awaitingReusableEnd(root, task) } : {}), ...(task.reusedFromTaskId === undefined ? {} : { reusedFromTaskId: task.reusedFromTaskId }),
        ...(task.formatRecovery ? { recovery: task.formatRecovery } : {}),
        summary: task.status === 'completed' ? task.kind === 'evidence' ? 'Host请求的像素证据已提交，真实工具回执已保存。' : '现有业务操作的真实回执已保存。' : undefined,
        receipt: task.commitCallId === undefined ? undefined : { childSessionId: task.childSessionId, commitCallId: task.commitCallId, turn: task.turn } })) }
  }
  async function bindAgent(agent: Agent) {
    if (bound.has(agent)) return
    const preset = native.presets.presetForSession(agent.session)
    if (preset !== MAIN_PRESET && preset !== CHILD_PRESET) return
    const initial = initializing.get(agent.id), restored = initial?.binding ?? projection.stateOf(agent.session).binding
    // Search launch creates the preset before ensure supplies its protocol and tool family.
    if (preset === MAIN_PRESET && !restored && !roots.has(agent.id)) return
    if (preset === MAIN_PRESET && restored && !roots.has(agent.id)) roots.set(agent.id, { binding: restored, agent, stopCapacity: native.subagents.registerRootCapacity(agent, restored.maxActiveSubagents), ...(initial ? { signal: initial.signal, ...(initial.onRequest ? { onRequest: initial.onRequest } : {}), ...(initial.execution ? { execution: initial.execution } : {}) } : {}) })
    if (preset === CHILD_PRESET) {
      const parentId = agent.session.header.parentSession
      let spawning = parentId === undefined ? undefined : spawningHostTask.get(parentId)
      if (!spawning && parentId !== undefined) {
        const queue = pendingCoordinatorSpawns.get(parentId)
        if (queue?.length) {
          const descEvent = agent.session.snapshotEvents().find(event => event.type === 'subagent/descriptor')
          const childLabel = descEvent?.type === 'subagent/descriptor' ? descEvent.data.label : undefined
          const matchIndex = childLabel === undefined ? 0 : queue.findIndex(entry => entry.description === childLabel)
          const popped = queue.splice(matchIndex >= 0 ? matchIndex : 0, 1)[0]
          if (!queue.length) pendingCoordinatorSpawns.delete(parentId)
          if (popped) spawning = popped
        }
      }
      if (spawning) {
        const { root: spawnRoot, task: spawnTask, claimId } = spawning
        const currentBoard = stateOf(spawnRoot)
        selectWorkerEffort(agent, spawnTask)
        physicalRequests.set(agent, 0)
        dispatches.set(agent.id, { root: spawnRoot, agent, taskId: spawnTask.taskId })
        claims.set(agent.id, { root: spawnRoot, agent, taskId: spawnTask.taskId, claimId })
        update(spawnRoot, { kind: 'dispatched', taskId: spawnTask.taskId, childSessionId: agent.id, userRevision: currentBoard.userRevision, userInstructions: currentBoard.userInstructions })
        update(spawnRoot, { kind: 'claimed', taskId: spawnTask.taskId, childSessionId: agent.id, claimId, userRevision: currentBoard.userRevision, userInstructions: currentBoard.userInstructions })
        await flush(spawnRoot.agent)
        const claimedTask = stateOf(spawnRoot).tasks[spawnTask.taskId] ?? spawnTask
        if (isPreclaimedCoordinator(spawnRoot)) pendingPreClaimPrompt.set(agent.id, { root: spawnRoot, task: claimedTask, claimId })
        installSubmit(agent, spawnRoot, claimedTask, claimId)
        native.titles.rename(agent.session, workerInfo(spawnRoot, claimedTask).displayName)
        await flush(agent)
        await metadata(spawnRoot, claimedTask, 'running')
      } else {
        const root = savedTaskRoot(agent), task = root && Object.values(stateOf(root).tasks).find(task => task.childSessionId === agent.id && (task.status === 'claimed' || task.status === 'dispatched'))
        const reservation = reuseReservations.get(agent.id), prepared = root && reservation && stateOf(root).tasks[reservation.taskId]
        if (prepared) selectWorkerEffort(agent, prepared)
        if (root && task) {
          dispatches.set(agent.id, { root, agent, taskId: task.taskId })
          if (task.status === 'claimed' && task.claimId) {
            claims.set(agent.id, { root, agent, taskId: task.taskId, claimId: task.claimId })
            if (usesPreClaim(root)) selectWorkerEffort(agent, task)
            installSubmit(agent, root, task, task.claimId)
          }
        }
      }
    }
    bound.add(agent)
    // Child tools are installed before the native manager publishes runtime ownership.
    const parentId = agent.session.header.parentSession
    const binding = roots.get(agent.id)?.binding ?? (parentId === undefined ? undefined : roots.get(parentId)?.binding)
    const names = binding ? taskTools(binding) : { LIST, CLAIM, SUBMIT, EXECUTE, FINISH }
    const { LIST: listTool, CLAIM: claimTool, FINISH: finishTool } = names
    const managedSearch = binding?.protocol === 'visual-search-v1'
    const includeSkill = preset === MAIN_PRESET && binding?.dispatchMode !== 'host-direct-v1'
    const instructions = preset === MAIN_PRESET
      ? binding?.dispatchMode === 'host-direct-v1'
        ? (managedSearch ? SEARCH_HOST_DIRECT_SUMMARY_INSTRUCTIONS : HOST_DIRECT_SUMMARY_INSTRUCTIONS)
        : binding?.dispatchMode === 'preclaimed-coordinator-v1'
          ? PRECLAIMED_MAIN_INSTRUCTIONS
          : managedSearch ? SEARCH_MAIN_INSTRUCTIONS : MAIN_INSTRUCTIONS
      : CHILD_INSTRUCTIONS
    const roleInstructions = binding?.protocol
      ? Object.entries({ list_wallpaper_tasks: names.LIST, claim_wallpaper_task: names.CLAIM, submit_wallpaper_evidence: names.SUBMIT, execute_wallpaper_operation: names.EXECUTE, finish_wallpaper_batch: names.FINISH }).reduce((text, [from, to]) => text.replaceAll(from, to), instructions).replaceAll('壁纸', '视觉任务')
      : instructions
    trackAgentCleanup(agent, agent.ctx.effect(() => agent.ctx.tools.restrict({ allow: preset === MAIN_PRESET && binding?.dispatchMode !== 'host-direct-v1' ? ['subagent', 'send_message', 'wait_agent', 'interrupt_agent'] : [] }), 'Wallpaper batch tool isolation'))
    const coordinationSkill = includeSkill ? binding?.skills?.find(skill => skill.name === (binding.protocol === 'visual-analysis-v1' ? 'visual-analysis-coordination' : 'visual-search-coordination'))?.content : undefined
    trackAgentCleanup(agent, agent.ctx.systemPrompt.section({ name: 'visual-curator-batch-role', order: 100, text: managedSearch ? [coordinationSkill, roleInstructions].filter(text => text !== undefined).join('\n') : roleInstructions + (includeSkill ? `\n${coordinationSkill ?? ''}` : '') }))
    if (preset === MAIN_PRESET) {
      trackAgentCleanup(agent, agent.ctx.on('agent/pre-step', async (payload, next) => {
        const root = roots.get(agent.id)
        if (!root) return next()
        const tasks = Object.values(stateOf(root).tasks)
        const notificationsOnly = payload.messages.every(message => {
          const source = message.source
          return source.kind === 'visual-curator-batch' || source.kind === 'visual-curator-dispatch-check' || source.kind === 'visual-curator-dispatch-board' || source.kind === 'visual-curator-dispatch-compacted' || source.kind === 'subagent-settled' && (lifetime.signal.aborted || trackedChildren.get(source.senderSessionId) === root || tasks.some(task => task.childSessionId === source.senderSessionId))
        })
        const hasProducerFinished = payload.messages.some(message => message.source.kind === 'visual-curator-batch' && message.source.update.kind === 'producer-finished')
        if (payload.messages.length > 0 && notificationsOnly && (!root.onRequest || root.release?.settling || lifetime.signal.aborted || isHostDirect(root) && (!root.release || !hasProducerFinished))) return { kind: 'enter', messages: [] }
        if (isHostDirect(root) && root.release && !root.release.settling) {
          const decision = await next()
          if (decision.kind !== 'enter') return decision
          // Replace earlier Host-authored assistant progress micro-turns on the LLM surface so strict alternating-role providers see a clean [system, user] summary request while ui-chat retains all visible progress cards.
          const surfaceNodes = agent.session.surface.nodes
          if (surfaceNodes.length > 0) {
            const eventsBySeq = new Map(agent.session.snapshotEvents().map(event => [event.seq, event]))
            type SurfaceSeq = (typeof surfaceNodes)[number]
            const runs: SurfaceSeq[][] = []
            let runStart: number | undefined
            for (let i = 0; i < surfaceNodes.length; i++) {
              const seq = surfaceNodes[i]!
              if (eventsBySeq.get(seq)?.type === 'assistant/message') {
                if (runStart === undefined) runStart = i
              } else if (runStart !== undefined) {
                runs.push(surfaceNodes.slice(runStart, i))
                runStart = undefined
              }
            }
            if (runStart !== undefined) runs.push(surfaceNodes.slice(runStart))
            for (const run of runs) {
              const startSeq = run[0], endSeq = run.at(-1)
              if (startSeq === undefined || endSeq === undefined) continue
              agent.session.append('user/message', createUserMessage({ source: { kind: 'visual-curator-dispatch-compacted' }, content: [{ type: 'text', text: 'Host live progress updates were delivered to the user; summarize the final batch results below.' }] }), { surfaceOp: { op: 'replace', startSeq, endSeq }, sourceEventSeqs: run })
            }
          }
          return decision
        }
        if (!root.onRequest || root.release || root.failed || !notificationsOnly) return next()
        const board = await readTaskBoard(root, payload.signal)
        const subagentToolAvailable = managedSearch || board.tasks.some(task => task.spawnAllowed)
        setSpawnAvailable(root, subagentToolAvailable)
        // Receipts stay logged; only dispatchable work warrants another physical model request.
        if (board.waiting) return { kind: 'enter', messages: [] }
        const decision = await next()
        if (decision.kind !== 'enter') return decision
        const surfaceNodes = agent.session.surface.nodes
        type SurfaceSeq = (typeof surfaceNodes)[number]
        const eventsBySeq = new Map(agent.session.snapshotEvents().map(event => [event.seq, event]))
        const isCompactable = (seq: SurfaceSeq) => {
          const event = eventsBySeq.get(seq)
          if (!event || event.type !== 'user/message') return false
          const source = event.data.source
          if (source.kind === 'visual-curator-dispatch-board') return true
          if (source.kind === 'visual-curator-batch') {
            const kind = source.update.kind
            return kind === 'worker-controls' || kind === 'main-controls' || kind === 'dispatched' || kind === 'claimed'
          }
          return false
        }
        let runStart: number | undefined
        const runs: SurfaceSeq[][] = []
        for (let i = 0; i < surfaceNodes.length; i++) {
          const seq = surfaceNodes[i]!
          if (isCompactable(seq)) {
            if (runStart === undefined) runStart = i
          } else if (runStart !== undefined) {
            runs.push(surfaceNodes.slice(runStart, i))
            runStart = undefined
          }
        }
        if (runStart !== undefined) runs.push(surfaceNodes.slice(runStart))
        for (const run of runs) {
          const startSeq = run[0], endSeq = run.at(-1)
          if (startSeq === undefined || endSeq === undefined) continue
          agent.session.append('user/message', createUserMessage({ source: { kind: 'visual-curator-dispatch-compacted' }, content: [{ type: 'text', text: 'Earlier batch state updates and dispatch snapshots omitted; rely on the latest snapshot below.' }] }), { surfaceOp: { op: 'replace', startSeq, endSeq }, sourceEventSeqs: run })
        }
        return { ...decision, messages: [...decision.messages, createUserMessage({ source: { kind: 'visual-curator-dispatch-board' }, content: [{ type: 'text', text: JSON.stringify(toJson({ dispatchSnapshot: { model: board.model, capacity: board.capacity, budget: board.budget, producerComplete: board.producerComplete, waiting: board.waiting, ...(managedSearch ? {} : { subagentToolAvailable }), tasks: board.tasks.filter(task => pending.has(task.taskId) && ['ready', 'dispatched', 'claimed'].includes(task.status)) } })) }] })] }
      }))
      trackAgentCleanup(agent, agent.ctx.on('agent/turn-stopping', async ({ signal }) => {
        const root = roots.get(agent.id)
        if (!root?.onRequest || root.release || root.failed || signal.aborted) return
        const board = await readTaskBoard(root, signal)
        const actionable = board.tasks.filter(task => pending.has(task.taskId) && (task.status === 'ready' || task.resumeRequired))
        if (board.waiting || !actionable.length) return
        const revision = contentDigest({ capacity: board.capacity, userRevision: board.userRevision, tasks: actionable.map(task => ({ taskId: task.taskId, status: task.status, childSessionId: task.childSessionId })) })
        if (root.dispatchCheck === revision) {
          await failRoot(root, new CuratorError('operation-conflict', 'native-batch-dispatch', 'The coordinator stopped again with dispatchable saved tasks and available capacity after receiving the current task board. Saved progress is retained.'))
          return
        }
        root.dispatchCheck = revision
        agent.steer(createUserMessage({ source: { kind: 'visual-curator-dispatch-check' }, content: [
          { type: 'text', text: managedSearch ? `Dispatchable tasks and native capacity remain. Call ${DISPATCH} with a current ready or resumeRequired taskId. The Host resolves the native worker and model route. Do not wait for inactive children.` : `Dispatchable tasks and native capacity remain. This current task board supersedes earlier capacity claims. For resumeRequired=true, use send_message to continue that taskId in its existing childSessionId; a saved claim is not an active worker. Otherwise delegate ready work with subagent or send_message. Call ${listTool} only if needed. Do not wait for inactive children.` },
          { type: 'text', text: JSON.stringify(toJson(board)) },
        ] }))
      }))
      trackAgentCleanup(agent, agent.ctx.on('tools/pre-execute', async (exec, next) => {
        if (exec.name === 'wait_agent') {
          const root = roots.get(agent.id)
          if (root?.onRequest && native.subagents.capacityOf(agent).running === 0) return { kind: 'deny', reason: root.release
            ? `All native children are inactive and the Host producer has finished. There is no pending child update to await. Use the saved task results and ${finishTool} for the current releaseId.`
            : 'No native child is active. End this turn and await a new Host task instead of waiting for a nonexistent child update.' }
          return next()
        }
        return next()
      }))
      trackAgentCleanup(agent, agent.ctx.on('tools/execute', async (exec, next) => {
        if (exec.name !== 'subagent' && exec.name !== 'send_message') return next()
        const root = roots.get(agent.id)
        if (!root?.onRequest || root.release) return next()
        const capacity = native.subagents.capacityOf(agent)
        const ready = Object.values(stateOf(root).tasks).some(task => task.status === 'ready' && pending.has(task.taskId) && !dispatchReservations.has(task.taskId))
        // The registry captures this marker while creating the successful result; wrapper-authored flags are discarded.
        if (!ready || capacity.running + dispatchReservations.size >= capacity.limit) {
          // Independent Host versions expose the dispatch view separately from the leaf context.
          if (!('concludeTurn' in exec) || typeof exec.concludeTurn !== 'function') throw new CuratorError('capability-unavailable', 'native-batch-turn', 'This Host cannot conclude a native dispatch turn.')
          exec.concludeTurn()
        }
        return next()
      }))
      trackAgentCleanup(agent, agent.ctx.effect(() => toolsFor(agent).register({ name: listTool, description: 'Read frozen task subjects, model routes, receipts and actual native tree capacity. Tasks with hostAttached=false are retained history: do not dispatch or wait for them. An empty board concludes this turn; wait for native notifications.', parameters: { type: 'object', properties: {}, additionalProperties: false },
        output: { schema: { type: 'object', additionalProperties: true }, render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }] },
        async execute(_args, exec) {
          const root = roots.get(agent.id)
          if (!root) throw new ToolArgsError(['The batch owner is unavailable.'])
          const board = await readTaskBoard(root, exec.signal)
          if (board.waiting) exec.concludeTurn()
          return toJson(board)
        },
      }), 'Wallpaper batch task board'))
      if (managedSearch) trackAgentCleanup(agent, agent.ctx.effect(() => toolsFor(agent).register({
        name: DISPATCH, description: 'Dispatch one current Host-attached taskId from the task board. The Host reuses a compatible idle native child, resumes a saved claim, or creates a child with the frozen model route and capacity. No worker id, prompt or model fields are needed. A deferred receipt means end this turn and await a native notification.',
        parameters: { type: 'object', required: ['taskId'], properties: { taskId: { type: 'string' } }, additionalProperties: false },
        output: { schema: { type: 'object', additionalProperties: true }, render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }], presentationMeta: (_args, value) => value },
        async execute(args, exec) {
          const { taskId } = z.object({ taskId: z.string() }).parse(args), root = roots.get(agent.id)
          if (!root?.onRequest || root.release) throw new ToolArgsError(['The search execution is not accepting dispatches.'])
          const task = stateOf(root).tasks[taskId]
          if (!task || !pending.has(taskId)) throw new ToolArgsError(['Select one Host-attached taskId from the current task board.'])
          const board = await readTaskBoard(root, exec.signal)
          if (native.subagents.capacityOf(agent).running >= board.capacity.limit || dispatchReservations.has(taskId)) {
            exec.concludeTurn()
            return { taskId, action: 'deferred' }
          }
          if (task.status !== 'ready') {
            if (!board.tasks.find(item => item.taskId === taskId)?.resumeRequired || !task.childSessionId) return { taskId, action: 'running', childSessionId: task.childSessionId }
            const messageId = await native.subagents.sendMessage(agent, brandString<SessionId>(task.childSessionId), [{ type: 'text', text: `Continue frozen taskId=${taskId}; do not claim again or repeat a completed operation.` }], { signal: exec.signal })
            return { taskId, action: 'resumed', childSessionId: task.childSessionId, messageId }
          }
          const reusable = (await reusableChildren(root, task, exec.signal))[0]
          if (!reusable && awaitingReusableEnd(root, task)) {
            exec.concludeTurn()
            return { taskId, action: 'deferred' }
          }
          dispatchReservations.add(taskId)
          const childId = reusable === undefined ? undefined : brandString<SessionId>(reusable.childSessionId)
          try {
            const prompt = `Claim taskId=${taskId} and finish only this assigned task; label=${task.label}. Only the current claim's images, inputVersion and submission fields apply.`
            if (childId !== undefined && reusable) {
              reuseReservations.set(childId, { taskId, previousTaskId: reusable.previousTaskId })
              reusableChildCache.delete(childId)
              const child = native.agents.get(childId)
              if (child) selectWorkerEffort(child, task)
              const messageId = await native.subagents.sendMessage(agent, childId, [{ type: 'text', text: prompt }], { signal: exec.signal })
              return { taskId, action: 'reused', childSessionId: childId, messageId }
            }
            const activationTimeout = AbortSignal.timeout(60_000)
            const started = await native.subagents.startActivation({ provider: 'spawn', parent: agent, agentPreset: CHILD_PRESET, label: task.label, prompt: [{ type: 'text', text: prompt }],
              agentOptions: { ...(task.modelRoute ?? { provider: root.binding.provider, model: root.binding.model }), reasoningEffort: task.reasoningEffort === undefined ? undefined : brandString<ReasoningEffortId>(task.reasoningEffort) },
              maxDepth: 1, signal: AbortSignal.any([exec.signal, lifetime.signal, activationTimeout]), delivery: 'parent' }).catch(async (error: unknown) => {
              if (exec.signal.aborted || lifetime.signal.aborted || !activationTimeout.aborted) throw error
              const failure = new MediaError('NATIVE_CHILD_STARTUP_TIMEOUT', 'native-batch-dispatch', false,
                '找图子代理创建超时，当前图片的找图执行已停止，已保存结果保留。',
                '检查桌面端运行状态后，手动重试当前图片；不会自动重复创建子代理。')
              failure.cause = error
              await failRoot(root, failure)
              throw failure
            })
            trackOwnedActivation(started, root)
            return { taskId, action: 'spawned', childSessionId: started.childId, messageId: started.messageId }
          } finally {
            dispatchReservations.delete(taskId)
            if (childId !== undefined) reuseReservations.delete(childId)
          }
        },
      }), 'Search native task dispatch'))
      trackAgentCleanup(agent, agent.ctx.effect(() => toolsFor(agent).register({ name: finishTool, description: 'Conclude the current batch execution after all native children settle; the conversation remains available.',
        parameters: { type: 'object', required: ['releaseId'], properties: { releaseId: { type: 'string' } }, additionalProperties: false },
        output: { schema: { type: 'object', additionalProperties: true }, render: () => [{ type: 'text', text: 'Batch execution settled.' }], presentationMeta: (_args, value) => value },
        async execute(args, exec) {
          const { releaseId } = z.object({ releaseId: z.string() }).parse(args), root = roots.get(agent.id)
          if (!root || stateOf(root).releaseId !== releaseId || native.subagents.capacityOf(agent).running !== 0
            || Object.values(stateOf(root).tasks).some(task => pending.has(task.taskId) && (task.status === 'ready' || task.status === 'dispatched' || task.status === 'claimed'))) throw new ToolArgsError(['Wait for all batch tasks and native children before finishing this release.'])
          exec.concludeTurn()
          return { kind: 'wallpaper-batch-finished-v1', releaseId }
        },
      }), 'Wallpaper batch execution settlement'))
      trackAgentCleanup(agent, agent.ctx.on('tools/pre-execute', async (exec, next) => {
        if (exec.name !== 'subagent' && exec.name !== 'send_message') return next()
        const root = roots.get(agent.id)
        if (!root) return { kind: 'deny', reason: 'The batch owner is unavailable.' }
        const prompt = exec.name === 'subagent' ? z.object({ prompt: z.string() }).parse(exec.arguments).prompt : z.object({ message: z.string() }).parse(exec.arguments).message
        const tasks = Object.values(stateOf(root).tasks).filter(task => task.status === 'ready' && prompt.includes(task.taskId))
        const task = tasks[0]
        const childSessionId = exec.name === 'send_message' ? await native.subagents.resolveName(agent, z.object({ agent: z.string() }).parse(exec.arguments).agent, exec.signal) : undefined
        if (childSessionId !== undefined && tasks.length === 0) {
          const active = Object.values(stateOf(root).tasks).find(task => (task.status === 'claimed' || task.status === 'dispatched') && task.childSessionId === childSessionId && prompt.includes(task.taskId) && pending.has(task.taskId))
          return active ? next() : { kind: 'deny', reason: 'Continue exactly one Host-attached saved task, or select a reusableChildren candidate for one ready task.' }
        }
        if (tasks.length !== 1 || !task || !pending.has(task.taskId) || dispatchReservations.has(task.taskId)) return { kind: 'deny', reason: 'Delegate exactly one Host-attached ready taskId from the board; it must not already have a pending delegation.' }
        if (childSessionId === undefined) {
          const selected = z.object({ provider: z.string().optional(), model: z.string().optional() }).parse(exec.arguments), inherited = agent.model.current()
          if (task.modelRoute && ((selected.provider ?? inherited?.provider) !== task.modelRoute.provider || (selected.model ?? inherited?.model) !== task.modelRoute.model)) return { kind: 'deny', reason: `Use this task's frozen model route: provider=${task.modelRoute.provider}; model=${task.modelRoute.model}.` }
          const reusable = await reusableChildren(root, task, exec.signal)
          if (reusable.length) return { kind: 'deny', reason: `Reuse an idle compatible child with send_message and this new taskId instead of creating another conversation: ${reusable.map(candidate => candidate.childSessionId).join(', ')}.` }
          if (awaitingReusableEnd(root, task)) return { kind: 'deny', reason: 'A compatible worker has committed its task but its native activation is still settling. End this turn and await its native completion notification instead of creating another conversation.' }
          if (isPreclaimedCoordinator(root)) {
            const description = z.object({ description: z.string().optional() }).parse(exec.arguments).description ?? task.label
            const queue = pendingCoordinatorSpawns.get(root.agent.id) ?? []
            queue.push({ callId: exec.callId, root, task, claimId: randomUUID(), description })
            pendingCoordinatorSpawns.set(root.agent.id, queue)
          }
        }
        if (childSessionId !== undefined) {
          const reusable = (await reusableChildren(root, task, exec.signal)).find(candidate => candidate.childSessionId === childSessionId)
          if (!reusable) return { kind: 'deny', reason: 'This child is not an idle compatible candidate for this task kind, user requirements and model route. Refresh the task board.' }
          reuseReservations.set(childSessionId, { taskId: task.taskId, previousTaskId: reusable.previousTaskId })
          reusableChildCache.delete(childSessionId)
          const child = native.agents.get(childSessionId)
          if (child) selectWorkerEffort(child, task)
          if (isPreclaimedCoordinator(root)) {
            const claimId = randomUUID()
            const currentBoard = stateOf(root)
            update(root, { kind: 'dispatched', taskId: task.taskId, childSessionId, userRevision: currentBoard.userRevision, userInstructions: currentBoard.userInstructions, reusedFromTaskId: reusable.previousTaskId })
            update(root, { kind: 'claimed', taskId: task.taskId, childSessionId, claimId, userRevision: currentBoard.userRevision, userInstructions: currentBoard.userInstructions })
            await flush(root.agent)
            const claimedTask = stateOf(root).tasks[task.taskId] ?? task
            pendingPreClaimPrompt.set(childSessionId, { root, task: claimedTask, claimId })
            if (child) {
              physicalRequests.set(child, 0)
              dispatches.set(childSessionId, { root, agent: child, taskId: task.taskId })
              claims.set(childSessionId, { root, agent: child, taskId: task.taskId, claimId })
              installSubmit(child, root, claimedTask, claimId)
              native.titles.rename(child.session, workerInfo(root, claimedTask).displayName)
              await flush(child)
            }
            await metadata(root, claimedTask, 'running')
          }
        }
        dispatchReservations.add(task.taskId); dispatchCalls.set(exec.callId, { taskId: task.taskId, ...(childSessionId === undefined ? {} : { childSessionId }) })
        return next()
      }))
    } else {
      trackAgentCleanup(agent, agent.ctx.on('agent/request-finish', async ({ reason, signal, turn, step }, next) => {
        if (reason.kind !== 'error' || signal.aborted) return await next()
        const rejected = reason.failure
        if (rejected.code === 'MALFORMED_RESPONSE' || rejected.code === 'INVALID_TOOL_ARGUMENTS') {
          return await recoverEvidenceFormat(agent, rejected.code, turn, step, signal) ? { kind: 'retry' } : undefined
        }
        const downstream = await next()
        if (downstream?.kind === 'retry') return downstream
        const limits = readLimits?.()
        const maxRetries = limits?.nativeTransientRequestRetries ?? 0
        if (maxRetries <= 0 || !isTransientNativeFailure(rejected)) return downstream
        const retryKey = `${agent.id}:${turn}:${step}`
        const used = transientRetryCounts.get(retryKey) ?? 0
        if (used >= maxRetries) return downstream
        transientRetryCounts.set(retryKey, used + 1)
        const baseDelay = limits?.retryDelayMs ?? 1000
        const delayMs = Math.min(30_000, baseDelay * 2 ** used)
        const fused = AbortSignal.any([signal, lifetime.signal])
        if (fused.aborted) return undefined
        if (delayMs > 0) {
          const completed = await new Promise<boolean>(resolve => {
            const timer = setTimeout(() => { fused.removeEventListener('abort', onAbort); resolve(true) }, delayMs)
            const onAbort = () => { clearTimeout(timer); resolve(false) }
            fused.addEventListener('abort', onAbort, { once: true })
          })
          if (!completed) return undefined
        }
        return fused.aborted ? undefined : { kind: 'retry' }
      }, { prepend: true }))
      trackAgentCleanup(agent, agent.ctx.on('agent/turn-stopping', async ({ signal, turn }) => {
        const claim = claims.get(agent.id)
        if (!claim || signal.aborted) return
        const task = stateOf(claim.root).tasks[claim.taskId]
        if (!task || task.kind !== 'evidence' || task.status !== 'claimed' || task.childSessionId !== agent.id || task.claimId !== claim.claimId || !pending.has(task.taskId)) return
        const lastAssistant = agent.session.snapshotEvents().findLast(event => event.type === 'assistant/message' && event.data.turn === turn)
        const text = lastAssistant?.type === 'assistant/message'
          ? lastAssistant.data.message.content.filter(block => block.type === 'text').map(block => block.text).join('\n')
          : ''
        // Recover only when the model emitted a structured JSON-like payload in plain text instead of invoking the submit tool; genuine prose refusals stop immediately.
        if (!/\{[\s\S]*"[\w-]+"[\s]*:[\s\S]*\}/.test(text)) return
        await recoverEvidenceFormat(agent, 'NO_TOOL_CALL', turn, 0, signal)
      }))
      trackAgentCleanup(agent, agent.ctx.on('agent/pre-step', async (payload, next) => {
        let replaced = false, dropIncomingStub = false
        let currentRoot = claims.get(agent.id)?.root ?? dispatches.get(agent.id)?.root ?? rootFor(agent)
        if (currentRoot && isHostDirect(currentRoot) && !claims.has(agent.id)) {
          const incomingText = payload.messages.flatMap(message => message.content).filter(part => part.type === 'text').map(part => part.text).join('\n')
          const readyMatches = Object.values(stateOf(currentRoot).tasks).filter(task => task.status === 'ready' && incomingText.includes(task.taskId))
          const readyTask = readyMatches.length === 1 ? readyMatches[0] : undefined
          const preClaim = readyTask ? preClaimed.get(readyTask.taskId) : undefined
          if (readyTask && preClaim) {
            preClaimed.delete(readyTask.taskId)
            const reuse = reuseReservations.get(agent.id)
            const reusedFromTaskId = reuse?.previousTaskId ?? preClaim.reusedFromTaskId
            const board = stateOf(currentRoot)
            physicalRequests.set(agent, 0)
            dispatches.set(agent.id, { root: currentRoot, agent, taskId: readyTask.taskId })
            claims.set(agent.id, { root: currentRoot, agent, taskId: readyTask.taskId, claimId: preClaim.claimId })
            update(currentRoot, { kind: 'dispatched', taskId: readyTask.taskId, childSessionId: agent.id, userRevision: board.userRevision, userInstructions: board.userInstructions, ...(reusedFromTaskId === undefined ? {} : { reusedFromTaskId }) })
            update(currentRoot, { kind: 'claimed', taskId: readyTask.taskId, childSessionId: agent.id, claimId: preClaim.claimId, userRevision: board.userRevision, userInstructions: board.userInstructions })
            selectWorkerEffort(agent, readyTask)
            if (reusedFromTaskId !== undefined) dropIncomingStub = true
          }
        }
        const currentTask = currentRoot && Object.values(stateOf(currentRoot).tasks).find(task => task.childSessionId === agent.id && (task.status === 'claimed' || task.status === 'dispatched'))
        if (currentRoot && currentTask) {
          if (currentTask.reusedFromTaskId && workerContext.stateOf(agent.session).taskId !== currentTask.taskId) {
            const nodes = agent.session.surface.nodes
            const promptNodes = new Set(agent.session.surface.systemNodes.map(node => node.seq))
            const runs: Array<typeof nodes> = []
            let start: number | undefined
            for (const [index, seq] of nodes.entries()) {
              if (promptNodes.has(seq)) {
                if (start !== undefined) runs.push(nodes.slice(start, index))
                start = undefined
                continue
              }
              if (start === undefined) start = index
            }
            if (start !== undefined) runs.push(nodes.slice(start))
            const content: ContentBlock[] = usesPreClaim(currentRoot) && currentTask.status === 'claimed' && currentTask.claimId
              ? [{ type: 'text', text: `Previous task context cleared for taskId=${currentTask.taskId}; rely only on the following assignment and attachments.` }]
              : [{ type: 'text', text: `New independent wallpaper assignment: taskId=${currentTask.taskId}; imageVersionId=${currentTask.imageVersionId}; stage=${currentTask.stage}; inputVersion=${currentTask.inputVersion}. Call ${claimTool} for this task before inspecting or submitting. Only its current attachments and strict submission fields apply.` }]
            // Prompt sections can be interleaved with prior task history; retire each complete non-prompt run.
            for (const [index, retired] of runs.entries()) {
              const startSeq = retired[0], endSeq = retired.at(-1)
              if (startSeq === undefined || endSeq === undefined) continue
              agent.session.append('user/message', createUserMessage({ source: { kind: 'visual-curator-worker-task', taskId: currentTask.taskId, previousTaskId: currentTask.reusedFromTaskId },
                content: index === runs.length - 1 ? content : [{ type: 'text', text: 'Previous task context retired.' }] }),
              { surfaceOp: { op: 'replace', startSeq, endSeq }, sourceEventSeqs: [...retired] })
            }
            if (runs.length === 0) agent.session.append('user/message', createUserMessage({ source: { kind: 'visual-curator-worker-task', taskId: currentTask.taskId, previousTaskId: currentTask.reusedFromTaskId }, content }), { surfaceOp: 'append' })
            await flush(agent)
            replaced = true
          }
          if (!dispatches.has(agent.id)) dispatches.set(agent.id, { root: currentRoot, agent, taskId: currentTask.taskId })

        }
        const claim = claims.get(agent.id), task = claim && stateOf(claim.root).tasks[claim.taskId]
        // A failed operation is terminal; a new active assignment may still reuse this child.
        if (!currentTask && task?.kind === 'operation' && task.status === 'failed') return { kind: 'reject' }
        if (claim && task?.kind === 'evidence' && task.status === 'claimed') {
          const events = agent.session.snapshotEvents()
          const claimed = events.findLast(event =>
            event.type === 'tool/result' && z.object({ kind: z.literal('wallpaper-batch-claim-v1'), taskId: z.literal(task.taskId) }).safeParse(event.data.meta).success
            || event.type === 'user/message' && event.data.source.kind === 'visual-curator-worker-task' && event.data.source.taskId === task.taskId)
          const rejected = events.findLast(event => event.type === 'tool/result' && event.seq > (claimed?.seq ?? -1) && event.data.error?.code === 'INVALID_ARGS'
            && events.some(call => call.type === 'tool/call' && call.data.callId === event.data.message.source.callId && call.data.name === taskTools(claim.root.binding).SUBMIT))
          if (rejected?.type === 'tool/result') {
            const recovery = task.formatRecovery
            // One response may contain several rejected submissions; repair admission belongs to its step.
            const recorded = recovery?.claimId === claim.claimId && recovery.turn === rejected.data.turn && recovery.step === rejected.data.step && recovery.code === 'INVALID_ARGS'
            const admitted = recorded ? recovery.status === 'retrying' : await recoverEvidenceFormat(agent, 'INVALID_ARGS', rejected.data.turn, rejected.data.step, payload.signal)
            if (!admitted) throw new MediaError('vision-invalid-output', 'wallpaper-batch-agent', false,
              '模型证据提交未通过参数校验，修复次数已用尽。原图、已生成图片和工具错误回执均已保留。',
              '检查失败字段后，仅显式继续失败的证据步骤。', { modelOutput: null, issues: ['INVALID_ARGS'] })
          }
        }
        const decision = await next()
        if (decision.kind !== 'enter') return decision
        const preClaimPrompt = pendingPreClaimPrompt.get(agent.id)
        if (preClaimPrompt) {
          pendingPreClaimPrompt.delete(agent.id)
          const source = decision.messages[0]?.source ?? { kind: 'user' as const }
          return {
            ...decision,
            ...(replaced ? { startsRequestSeries: true } : {}),
            messages: [createUserMessage({ source, content: preClaimedPromptBlocks(preClaimPrompt.root, preClaimPrompt.task, preClaimPrompt.claimId) })],
          }
        }
        return replaced
          ? { ...decision, ...(dropIncomingStub ? { messages: [] } : {}), startsRequestSeries: true }
          : decision
      }))
      trackAgentCleanup(agent, agent.ctx.effect(() => toolsFor(agent).register({ name: claimTool, description: 'Claim only the assigned taskId. Replace old task context with its frozen subject, instructions, actual images and exact submission tool.',
        parameters: { type: 'object', required: ['taskId'], properties: { taskId: { type: 'string' } }, additionalProperties: false },
        output: { schema: { type: 'object', additionalProperties: true }, render: (_args, value) => {
          const loaded = z.object({ taskId: z.string(), claimId: z.string(), inputVersion: z.string(), instructions: z.string(), inputText: z.string(), userInstructions: z.array(z.string()), images: z.array(imageSchema) }).parse(value)
          return [{ type: 'text', text: `Task context (not submission parameters): taskId=${loaded.taskId}; claimId=${loaded.claimId}; inputVersion=${loaded.inputVersion}. Submit evidence using only the current submission tool's declared fields (never output raw JSON as plain text).\n` + nativeToolInstructions(loaded.instructions, names.SUBMIT) + '\n' + loaded.inputText + '\nAdditional user instructions for this claim:\n' + loaded.userInstructions.join('\n') },
            ...loaded.images.map(image => ({ type: 'image' as const, attachment: { attachmentId: brandString<AttachmentId>(image.attachmentId), mediaType: image.mediaType, bytes: image.bytes, width: image.width, height: image.height, ...(image.name === undefined ? {} : { name: image.name }), ...(image.originalDimensions === undefined ? {} : { originalDimensions: image.originalDimensions }) } }))]
        }, presentationMeta: (_args, value) => toJson({ kind: 'wallpaper-batch-claim-v1', taskId: z.object({ taskId: z.string() }).parse(value).taskId }) },
        async execute(args) {
          const { taskId } = z.object({ taskId: z.string() }).parse(args), root = rootFor(agent)
          if (!root) throw new ToolArgsError(['This child does not belong to an active wallpaper batch.'])
          if (claims.has(agent.id) || reservations.has(taskId)) throw new ToolArgsError(['The child or task is already claimed.'])
          const board = stateOf(root), task = board.tasks[taskId]
          if (!task || task.status !== 'dispatched' || task.childSessionId !== agent.id || dispatches.get(agent.id)?.taskId !== taskId) throw new ToolArgsError(['Claim exactly the task assigned to this native child.'])
          reservations.add(taskId)
          try {
            const claimId = randomUUID()
            update(root, { kind: 'claimed', taskId, childSessionId: agent.id, claimId, userRevision: task.userRevision, userInstructions: task.userInstructions })
            await flush(root.agent)
            claims.set(agent.id, { root, agent, taskId, claimId })
            installSubmit(agent, root, task, claimId)
            const claimed = stateOf(root).tasks[taskId]
            if (!claimed) throw new Error('The accepted native claim is unavailable.')
            native.titles.rename(agent.session, workerInfo(root, claimed).displayName)
            await flush(agent)
            await metadata(root, claimed, 'running')
            return toJson({ taskId, claimId, instructions: task.instructions, inputText: task.inputText, images: task.images, userInstructions: task.userInstructions, inputVersion: task.inputVersion, userRevision: task.userRevision })
          } finally { reservations.delete(taskId) }
        },
      }), 'Wallpaper batch source claim'))
    }
    refreshAgentTools(agent)
  }
  ctx.on('agent/created', async ({ agent }) => { await bindAgent(agent); return undefined })
  ctx.on('tools/result', exec => {
    const dispatched = dispatchCalls.get(exec.callId)
    if (dispatched) {
      dispatchReservations.delete(dispatched.taskId); dispatchCalls.delete(exec.callId)
      if (dispatched.childSessionId !== undefined) reuseReservations.delete(dispatched.childSessionId)
      for (const [parentId, queue] of pendingCoordinatorSpawns) {
        const index = queue.findIndex(entry => entry.callId === exec.callId)
        if (index >= 0) {
          queue.splice(index, 1)
          if (!queue.length) pendingCoordinatorSpawns.delete(parentId)
          break
        }
      }
    }
    return undefined
  })
  ctx.on('agent/request', async ({ agent }, next) => {
    const options = await next()
    const assignment = dispatches.get(agent.id) ?? claims.get(agent.id)
    const root = roots.get(agent.id)
    const main = root?.onRequest ? root.binding.nativeAgentControls?.coordination : undefined
    const previous = root && stateOf(root).mainControls
    const ownedMax = previous && options.maxTokens === previous.applied.maxTokens
    const ownedTemperature = previous && options.temperature === previous.applied.temperature
    if (main && root) {
      const maxTokens = ownedMax ? previous.baseline.maxTokens : options.maxTokens, temperature = ownedTemperature ? previous.baseline.temperature : options.temperature
      const baseline = { ...(maxTokens === undefined ? {} : { maxTokens }), ...(temperature === undefined ? {} : { temperature }) }
      const applied = { maxTokens: main.maxTokens, temperature: main.temperature }
      if (!previous || JSON.stringify(previous) !== JSON.stringify({ baseline, applied })) { update(root, { kind: 'main-controls', controls: { baseline, applied } }); await flush(root.agent) }
      return { ...options, ...applied }
    }
    if (ownedMax || ownedTemperature) {
      const { maxTokens: _max, temperature: _temperature, ...inherited } = options
      const maxTokens = ownedMax ? previous.baseline.maxTokens : options.maxTokens, temperature = ownedTemperature ? previous.baseline.temperature : options.temperature
      return { ...inherited, ...(maxTokens === undefined ? {} : { maxTokens }), ...(temperature === undefined ? {} : { temperature }) }
    }
    const task = assignment && stateOf(assignment.root).tasks[assignment.taskId]
    const parentId = agent.session.header.parentSession
    const workerRoot = assignment?.root ?? (parentId === undefined ? undefined : roots.get(parentId))
    if (!workerRoot) return options
    const inherited = stateOf(workerRoot).workerControls?.[agent.id]
    const ownsMax = inherited && options.maxTokens === inherited.applied.maxTokens
    const ownsTemperature = inherited && options.temperature === inherited.applied.temperature
    const maxTokens = ownsMax ? inherited.baseline.maxTokens : options.maxTokens
    const temperature = ownsTemperature ? inherited.baseline.temperature : options.temperature
    const active = workerRoot.onRequest !== undefined || task !== undefined && pending.has(task.taskId)
    const controls = active ? task?.status === 'claimed' || !workerRoot.binding.nativeAgentControls ? task?.requestControls : workerRoot.binding.nativeAgentControls.operation : undefined
    if (controls) {
      const baseline = { ...(maxTokens === undefined ? {} : { maxTokens }), ...(temperature === undefined ? {} : { temperature }) }
      const applied = { maxTokens: controls.maxTokens, temperature: controls.temperature }
      if (!inherited || JSON.stringify(inherited) !== JSON.stringify({ baseline, applied })) { update(workerRoot, { kind: 'worker-controls', childSessionId: agent.id, controls: { baseline, applied } }); await flush(workerRoot.agent) }
      return { ...options, ...applied }
    }
    if (!ownsMax && !ownsTemperature) return options
    const { maxTokens: _maxTokens, temperature: _temperature, ...base } = options
    return { ...base, ...(maxTokens === undefined ? {} : { maxTokens }), ...(temperature === undefined ? {} : { temperature }) }
  })
  function isRateLimitFailure(failure: unknown): boolean {
    if (!failure || typeof failure !== 'object') return false
    const record = failure as { status?: unknown; code?: unknown; message?: unknown }
    if (record.status === 429) return true
    const text = `${typeof record.code === 'string' ? record.code : ''} ${typeof record.message === 'string' ? record.message : ''}`
    return /429|rate[_ -]?limit/i.test(text)
  }

  ctx.on('llm/stream', async function* (options, next) {
    let timing: RequestTiming | undefined
    const agent = options.sessionId === undefined ? undefined : agents.get(options.sessionId)
    let matchedRoot: Runtime | undefined
    let schedulerPriority: SubagentPriority | undefined
    if (agent) {
      const root = roots.get(agent.id) ?? (presets.presetForSession(agent.session) === CHILD_PRESET ? rootFor(agent) : undefined)
      if (root) {
        matchedRoot = root
        if (root.failed) throw root.failed.error
        const assignment = dispatches.get(agent.id) ?? claims.get(agent.id), task = assignment ? stateOf(root).tasks[assignment.taskId] : undefined
        schedulerPriority = !root.binding.protocol ? 'crop'
          : root.binding.protocol === 'visual-analysis-v1' ? 'analysis'
          : task?.stage === 'planning' ? 'planning' : 'screening'
        const waiter = task && pending.get(task.taskId)
        const charge = root.sharedAccounting && agent !== root.agent ? (waiter?.onRequest ?? root.onRequest) : root.onRequest
        const modelRequest: WallpaperBatchModelRequest = {
          role: agent === root.agent ? 'main' : 'child', sessionId: agent.id,
          ...(task ? { taskId: task.taskId, requestId: task.requestId } : {}),
          ...(agent === root.agent ? {} : { phase: task?.status === 'claimed' ? 'execution' : 'claim' }),
          provider: options.provider, model: options.model,
          ...(options.reasoningEffort === undefined ? {} : { reasoningEffort: options.reasoningEffort }),
        }
        try {
          if (agent !== root.agent || !root.release?.summaryComplete) await charge?.(modelRequest)
        } catch (error) {
          track(failRoot(root, error, root.signal?.aborted || lifetime.signal.aborted ? stopDisposition(root) : undefined))
          throw error
        }
        physicalRequests.set(agent, (physicalRequests.get(agent) ?? 0) + 1)
        if (waiter) {
          if (agent !== root.agent) waiter.onTaskRequest?.(modelRequest)
          waiter.resumeAssigned = false
          timing = { startedAt: Date.now(), provider: options.provider, model: options.model,
            ...(options.reasoningEffort === undefined ? {} : { reasoningEffort: options.reasoningEffort }),
            ...(options.maxTokens === undefined ? {} : { maxTokens: options.maxTokens }), ...(options.temperature === undefined ? {} : { temperature: options.temperature }) }
          waiter.requests.push(timing)
        }
      }
    }
    const callSignal = 'signal' in options && options.signal instanceof AbortSignal ? options.signal : lifetime.signal
    const releaseSlot = scheduler && schedulerPriority
      ? await scheduler.acquire({ priority: schedulerPriority, scopeId: matchedRoot?.binding.sessionId, signal: callSignal })
      : undefined
    let rateLimited = false
    let succeeded = false
    try {
      for await (const chunk of next()) {
        if (timing) {
          if (chunk.type === 'reasoning-delta' || chunk.type === 'text-delta' || chunk.type === 'tool-call-delta') timing.firstOutputAt ??= Date.now()
          if (chunk.type === 'reasoning-delta') timing.firstReasoningAt ??= Date.now()
          if (chunk.type === 'text-delta') timing.firstTextAt ??= Date.now()
          if (chunk.type === 'tool-call-delta') timing.firstToolAt ??= Date.now()
          if (chunk.type === 'finish') timing.finish = chunk.reason.kind
        }
        if (chunk.type === 'usage' && scheduler && matchedRoot) {
          const usageObj: Record<string, unknown> = { ...chunk.usage }
          scheduler.recordUsage(matchedRoot.binding.sessionId, {
            inputTokens: typeof usageObj.inputTokens === 'number' ? usageObj.inputTokens : 0,
            outputTokens: typeof usageObj.outputTokens === 'number' ? usageObj.outputTokens : 0,
            cacheHitTokens: typeof usageObj.cacheReadTokens === 'number' ? usageObj.cacheReadTokens : typeof usageObj.cacheHitTokens === 'number' ? usageObj.cacheHitTokens : 0,
            ...(typeof usageObj.totalTokens === 'number' ? { totalTokens: usageObj.totalTokens } : {}),
          })
        }
        if (chunk.type === 'finish') {
          if (chunk.reason.kind === 'error') {
            if (isRateLimitFailure(chunk.reason.failure)) rateLimited = true
          } else if (chunk.reason.kind === 'stop' || chunk.reason.kind === 'tool-calls') {
            succeeded = true
          }
        }
        yield chunk
      }
    } catch (error) {
      if (isRateLimitFailure(error)) rateLimited = true
      throw error
    } finally {
      if (timing) timing.endedAt = Date.now()
      if (scheduler) {
        if (rateLimited) scheduler.reportRateLimit()
        else if (succeeded) scheduler.reportSuccess()
      }
      releaseSlot?.()
    }
  })
  const receiptSchema = z.object({ kind: z.literal('wallpaper-batch-commit-v1'), taskId: z.string(), claimId: z.string(), childSessionId: z.string(), requestId: z.string(), result: jsonSchema })
  const childErrors = new WeakMap<Agent, unknown>()
  ctx.on('agent/error', ({ agent, error }) => {
    childErrors.set(agent, error)
    const main = roots.get(agent.id), closing = main ? undefined : savedTaskRoot(agent)
    const root = main && !main.release?.summaryComplete ? main : closing?.release?.summaryComplete ? closing : undefined
    if (root && (root.onRequest || root.release)) track(failRoot(root, error, root.signal?.aborted || lifetime.signal.aborted ? stopDisposition(root) : undefined))
  })
  ctx.on('session/event', (session, event) => {
    reusableChildCache.delete(session.id)
    const root = roots.get(session.id)
    if (root) {
      if (event.type === 'user/message' && event.data.source.kind === 'visual-curator-batch' && event.data.source.update.kind === 'producer-finished' && event.data.source.update.releaseId === root.release?.id) root.release.consumed = true
      if (event.type === 'tool/result' && !event.data.message.isError && root.release) {
        const finished = z.object({ kind: z.literal('wallpaper-batch-finished-v1'), releaseId: z.string() }).safeParse(event.data.meta)
        if (finished.success && finished.data.releaseId === root.release.id) root.release.turn = event.data.turn
      }
      if (event.type === 'turn/end') {
        if ((event.data.reason.kind === 'error' || event.data.reason.kind === 'aborted') && !root.release?.summaryComplete) {
          const error = root.failed?.error ?? (event.data.reason.kind === 'error' ? LlmError.fromFailure(event.data.reason.error) : new CuratorError('cancelled', 'wallpaper-batch-agent', 'The native main conversation was stopped; saved progress is retained.'))
          if (root.onRequest || root.release) track(failRoot(root, error, event.data.reason.kind === 'aborted' ? stopDisposition(root) : undefined))
          if (root.release) settleRelease(root, { success: false, error })
        } else if (root.release?.consumed && native.subagents.capacityOf(root.agent).running === 0) {
          settleRelease(root, root.release.turn === event.data.turn && event.data.reason.kind === 'completed'
            ? { success: true }
            : { success: false, error: new CuratorError('operation-conflict', 'wallpaper-batch-agent', 'The native main turn ended without a completed batch-summary receipt. Saved progress is retained.') })
        }
      }
      return
    }
    const child = agents.get(session.id)
    if (child && native.presets.presetForSession(session) === CHILD_PRESET && event.type === 'agent/inbox/spliced' && !dispatches.has(session.id)) {
      const parent = rootFor(child)
      if (parent) {
        const text = event.data.inserted.flatMap(message => message.content).filter(part => part.type === 'text').map(part => part.text).join('\n')
        const tasks = Object.values(stateOf(parent).tasks).filter(task => task.status === 'ready' && text.includes(task.taskId))
        const task = tasks[0]
        if (tasks.length === 1 && task) {
          const reuse = reuseReservations.get(child.id)
          if (reuse && reuse.taskId !== task.taskId) return
          physicalRequests.set(child, 0)
          dispatches.set(child.id, { root: parent, agent: child, taskId: task.taskId })
          const board = stateOf(parent)
          const preClaim = isHostDirect(parent) ? preClaimed.get(task.taskId) : undefined
          const preClaimId = isPreclaimedCoordinator(parent) ? randomUUID() : preClaim?.claimId
          const reusedFromTaskId = reuse?.previousTaskId ?? preClaim?.reusedFromTaskId
          update(parent, { kind: 'dispatched', taskId: task.taskId, childSessionId: child.id, userRevision: board.userRevision, userInstructions: board.userInstructions, ...(reusedFromTaskId === undefined ? {} : { reusedFromTaskId }) })
          if (preClaimId !== undefined) {
            if (preClaim) preClaimed.delete(task.taskId)
            update(parent, { kind: 'claimed', taskId: task.taskId, childSessionId: child.id, claimId: preClaimId, userRevision: board.userRevision, userInstructions: board.userInstructions })
            claims.set(child.id, { root: parent, agent: child, taskId: task.taskId, claimId: preClaimId })
            const claimedTask = stateOf(parent).tasks[task.taskId] ?? task
            installSubmit(child, parent, claimedTask, preClaimId)
            if (isPreclaimedCoordinator(parent)) {
              selectWorkerEffort(child, task)
              const claimedTask = stateOf(parent).tasks[task.taskId] ?? task
              pendingPreClaimPrompt.set(child.id, { root: parent, task: claimedTask, claimId: preClaimId })
            }
          }
          if (reuse) selectWorkerEffort(child, task)
        }
      }
    }
    const claim = claims.get(session.id)
    if (!claim) return
    if (event.type === 'tool/result' && !event.data.message.isError) {
      const receipt = receiptSchema.safeParse(event.data.meta)
      if (!receipt.success || receipt.data.childSessionId !== session.id || receipt.data.taskId !== claim.taskId || receipt.data.claimId !== claim.claimId) return
      const { root } = claim
      update(root, { kind: 'completed', taskId: claim.taskId, childSessionId: session.id, claimId: claim.claimId, result: receipt.data.result, commitCallId: event.data.message.source.callId, turn: event.data.turn, modelRequests: (stateOf(root).tasks[claim.taskId]?.modelRequests ?? 0) + (child ? physicalRequests.get(child) ?? 0 : 0) })
      track((async () => {
        await flush(root.agent)
        const task = stateOf(root).tasks[claim.taskId]
        if (task) await metadata(root, task, 'settled')
        pending.get(claim.taskId)?.resolve(receipt.data.result)
      })().catch(error => { pending.get(claim.taskId)?.reject(error) }))
    }
    if (event.type === 'assistant/attempt' || event.type === 'assistant/message') return
  })
  ctx.on('agent/assistant-stream', ({ agent, frame }) => {
    const claim = claims.get(agent.id)
    if (!claim || frame.type !== 'chunk') return
    if (frame.chunk.type === 'reasoning-delta') pending.get(claim.taskId)?.onDelta?.({ reasoning: frame.chunk.text })
    if (frame.chunk.type === 'text-delta') pending.get(claim.taskId)?.onDelta?.({ content: frame.chunk.text })
  })
  ctx.on('subagent/start', info => {
    const root = roots.get(info.parentSessionId)
    if (!root) return
    trackedChildren.set(info.id, root)
    if (lifetime.signal.aborted && !ownedActivations.has(info.id) && native.agents.get(root.agent.id) === root.agent) {
      try { native.subagents.interrupt(info.id, { kind: 'ancestor', agent: root.agent }) } catch (_error) { /* Child already settled or root left registry. */ }
    }
  })
  ctx.on('subagent/end', info => {
    ownedActivations.delete(info.id)
    trackedChildren.delete(info.id)
    reusableChildCache.delete(info.id)
    const claim = claims.get(info.id) ?? dispatches.get(info.id)
    if (!claim) return
    claims.delete(info.id); dispatches.delete(info.id)
    const task = stateOf(claim.root).tasks[claim.taskId]
    if (task?.status === 'claimed' || task?.status === 'dispatched') {
      const interrupted = lifetime.signal.aborted
      const stopError = interrupted ? lifetime.signal.reason : childErrors.get(claim.agent) ?? (info.stopReason === 'max-tokens'
        ? new MediaError('vision-invalid-output', 'wallpaper-batch-agent', true, '模型思考与输出达到 token 上限被截断，未能完成提交工具调用。', '放宽输出上限或降低思考强度后重试此步骤。', { modelOutput: null, issues: ['MAX_TOKENS'] })
        : new CuratorError('vision-invalid-output', 'wallpaper-batch-agent', `The native task ended ${info.stopReason} without a successful evidence or operation receipt.`))
      track(fail(claim.root, claim.taskId, stopError, interrupted, physicalRequests.get(claim.agent) ?? 0, interrupted ? stopDisposition(claim.root) : undefined))
    }
    if (isHostDirect(claim.root)) pumpHostDispatch(claim.root)
  })
  ctx.on('agent/disposed', ({ agent }) => {
    ownedActivations.delete(agent.id)
    trackedChildren.delete(agent.id)
    for (const key of transientRetryCounts.keys()) if (key.startsWith(`${agent.id}:`)) transientRetryCounts.delete(key)
    submissions.delete(agent)
    agentCleanups.delete(agent)
    reusableChildCache.delete(agent.id)
    const root = roots.get(agent.id)
    if (root?.agent === agent) { root.stopSearchTools?.(); root.stopSpawnTools?.(); root.stopCapacity(); roots.delete(agent.id) }
  })
  ctx.effect(() => async () => {
    for (const timer of preclaimedWakeTimers.values()) clearTimeout(timer)
    preclaimedWakeTimers.clear()
    lifetime.abort(new Error('The native wallpaper batch service stopped.'))
    const activeRoots = [...roots.values()]
    for (const waiter of pending.values()) waiter.reject(lifetime.signal.reason)
    for (const root of activeRoots) {
      root.release?.stopAbort()
      root.release?.reject(lifetime.signal.reason)
      for (const opAbort of root.hostOps ?? []) opAbort.abort(lifetime.signal.reason)
      root.agent.cancel({ kind: 'hook', reason: 'wallpaper-batch-service-stopped' }, { keepInbox: true })
    }
    // Dispose owned child activations and interrupt remaining tracked children without
    // calling drainDescendants([root]), which permanently closes admission on host-owned
    // root agents until agent/disposed.
    const childDisposals = [...ownedActivations.values()].map(activation => activation.dispose().catch(() => undefined))
    for (const root of activeRoots) {
      const liveRoot = native.agents.get(root.agent.id) === root.agent ? root.agent : undefined
      if (!liveRoot) continue
      const childIds = new Set<SessionId>()
      for (const [childId, owner] of trackedChildren) if (owner === root) childIds.add(childId)
      for (const [childId, entry] of claims) if (entry.root === root) childIds.add(childId)
      for (const [childId, entry] of dispatches) if (entry.root === root) childIds.add(childId)
      for (const task of Object.values(stateOf(root).tasks)) {
        if (task.childSessionId && task.childSessionId !== root.agent.id) childIds.add(brandString<SessionId>(task.childSessionId))
      }
      for (const childId of childIds) {
        if (ownedActivations.has(childId)) continue
        try { native.subagents.interrupt(childId, { kind: 'ancestor', agent: liveRoot }) } catch (_error) { /* Child already settled or root left registry. */ }
      }
    }
    await Promise.allSettled(childDisposals)
    await Promise.allSettled([...jobs])
    await Promise.allSettled(activeRoots.map(async root => {
      await root.agent.whenIdle()
      while (await native.subagents.waitForTreeWork(root.agent)) await root.agent.whenIdle()
    }))
    for (const root of activeRoots) {
      root.stopSearchTools?.()
      root.stopSpawnTools?.()
      root.stopCapacity()
    }
    for (const submission of submissions.values()) submission.dispose()
    submissions.clear()
    for (const [agent, disposers] of agentCleanups) {
      for (let i = disposers.length - 1; i >= 0; i--) disposers[i]!()
      if (native.agents.get(agent.id) === agent) refreshAgentTools(agent)
    }
    agentCleanups.clear()
    ownedActivations.clear()
    trackedChildren.clear()
    transientRetryCounts.clear()
    roots.clear()
  }, 'Wallpaper batch Agent lifetime')

  async function submit(binding: WallpaperBatchAgentBinding, task: Task, signal: AbortSignal, hooks: Omit<Pending, 'resolve' | 'reject' | 'startedAt' | 'requests' | 'dispatchedAt' | 'claimedAt' | 'resumeAssigned'>, onRequest?: OnRequest) {
    const root = roots.get(brandString<SessionId>(binding.sessionId))
    if (!root) throw new CuratorError('operation-conflict', 'wallpaper-batch-agent', 'Open the native batch conversation before submitting work.')
    if (onRequest) root.onRequest ??= onRequest
    let prior = stateOf(root).tasks[task.taskId]
    if (prior && prior.requestDigest !== task.requestDigest) throw new CuratorError('operation-conflict', 'wallpaper-batch-agent', 'The task identity already belongs to different frozen input.')
    if (prior?.status === 'completed') {
      hooks.validateOutput?.(prior.result)
      await hooks.onMetadata?.(toJson({ transport: 'native-batch-agent', parentSessionId: root.binding.sessionId, childSessionId: prior.childSessionId,
        taskId: prior.taskId, requestId: prior.requestId, imageVersionId: prior.imageVersionId, stage: prior.stage, inputVersion: prior.inputVersion,
        phase: 'settled', modelRequests: prior.modelRequests ?? 0, elapsedMs: 0, userRevision: prior.userRevision, commitCallId: prior.commitCallId, turn: prior.turn,
        ...(prior.reusedFromTaskId === undefined ? {} : { reusedFromTaskId: prior.reusedFromTaskId }),
        ...(prior.childSessionId === undefined ? {} : { worker: workerInfo(root, prior) }),
        ...(prior.formatRecovery ? { recovery: prior.formatRecovery } : {}),
        replayed: true, capacity: native.subagents.capacityOf(root.agent) }))
      return prior.result ?? null
    }
    const storageRecovery = prior?.status === 'failed' && prior.kind === 'evidence' && prior.errorCode === 'storage-commit-failed'
    if (prior !== undefined && root.execution?.resumePausedTasks && (storageRecovery || prior.status === 'cancelled' && (prior.stopDisposition === 'paused' || prior.stopDisposition === 'interrupted'))) {
      update(root, { kind: 'resumed', taskId: prior.taskId, ...(storageRecovery ? { storageRecovery: true } : {}) })
      await flush(root.agent)
      prior = stateOf(root).tasks[task.taskId]
    }
    if (prior?.status === 'failed' || prior?.status === 'cancelled') throw new CuratorError('operation-conflict', 'wallpaper-batch-agent', prior.error ?? 'The saved task requires an explicit new request before retrying.')
    if (root.failed) throw failure(root.failed.error)
    if (pending.has(task.taskId)) throw new CuratorError('operation-conflict', 'wallpaper-batch-agent', 'This task already has an active waiter.')
    root.produced = true
    const deferred = Promise.withResolvers<Json>()
    void deferred.promise.catch(() => {})
    pending.set(task.taskId, { ...hooks, ...(onRequest ? { onRequest } : {}), resolve: deferred.resolve, reject: deferred.reject, startedAt: Date.now(), requests: [], resumeAssigned: prior?.status === 'claimed' || prior?.status === 'dispatched' })
    const cancel = () => {
      const active = stateOf(root).tasks[task.taskId]
      if (active?.childSessionId) native.subagents.interrupt(brandString<SessionId>(active.childSessionId), { kind: 'ancestor', agent: root.agent })
      track(fail(root, task.taskId, signal.reason, true, undefined, stopDisposition(root)))
    }
    signal.addEventListener('abort', cancel, { once: true })
    try {
      if (isHostDirect(root)) {
        if (!prior) update(root, { kind: 'queued', task }, false)
        await flush(root.agent)
        await metadata(root, prior ?? task, 'reserved')
        if (signal.aborted) cancel()
        else pumpHostDispatch(root)
        return await deferred.promise
      }
      if (!prior) {
        if (isPreclaimedCoordinator(root)) {
          update(root, { kind: 'queued', task }, false)
          schedulePreclaimedWake(root)
        } else {
          const capacity = native.subagents.capacityOf(root.agent)
          const slots = Math.max(0, capacity.limit - capacity.running)
          if (slots === 0 || awaitingReusableEnd(root, task)) {
            update(root, { kind: 'queued', task }, false)
          } else {
            const probed = new Map<SessionId, Promise<ReusableChildObservation>>()
            const ready = [...Object.values(stateOf(root).tasks).filter(row => row.status === 'ready' && pending.has(row.taskId) && !dispatchReservations.has(row.taskId)), task].slice(0, slots)
            const tasks = await Promise.all(ready.map(async row => ({ taskId: row.taskId, requestId: row.requestId, imageVersionId: row.imageVersionId, target: row.target, imageIndex: row.imageIndex,
              stage: row.stage, label: row.label, kind: row.kind, status: row.status, reasoningEffort: row.reasoningEffort, modelRoute: row.modelRoute, riskSummary: row.riskSummary,
              reusableChildren: await reusableChildren(root, row, signal, probed) })))
            signal.throwIfAborted()
            const currentCapacity = native.subagents.capacityOf(root.agent)
            const waiting = currentCapacity.running >= currentCapacity.limit || awaitingReusableEnd(root, task)
            if (!waiting) setSpawnAvailable(root, tasks.some(row => row.reusableChildren.length === 0))
            update(root, { kind: 'queued', task }, !waiting, waiting ? undefined : toJson({ dispatchSnapshot: { model: { provider: root.binding.provider, model: root.binding.model, reasoningEffort: root.binding.reasoningEffort }, capacity: currentCapacity, producerComplete: false, waiting, tasks } }))
          }
        }
      }
      else root.agent.steer(createUserMessage({ source: { kind: 'visual-curator-batch', update: { kind: 'queued', task: prior } }, content: [{ type: 'text', text: prior.status === 'ready' ? `Continue saved wallpaper task ${prior.taskId}.` : `The executor and owner validation have reattached to saved task ${prior.taskId}; childSessionId=${prior.childSessionId}. Continue that existing child through native send_message if it is not active. Preserve the frozen request and operation identity.` }] }))
      await flush(root.agent)
      await metadata(root, prior ?? task, 'reserved')
      if (signal.aborted) cancel()
      return await deferred.promise
    } finally { signal.removeEventListener('abort', cancel); pending.delete(task.taskId) }
  }
  return {
    async preflight(vision, maxActiveSubagents, signal, existingSessionId, controls, workspaceId, dispatchMode) {
      if (vision.backend === 'compatible' || !vision.provider || !vision.model) throw new CuratorError('configuration-required', 'wallpaper-batch-agent', 'Select a registered native model for the conversational wallpaper batch.')
      const provider = native.subagents.getProvider('spawn')
      if (!provider?.continuable || provider.inheritsParentContext || !provider.capabilities.agentPreset) throw new CuratorError('capability-unavailable', 'wallpaper-batch-agent', 'The native isolated spawn provider is unavailable.')
      const existingId = existingSessionId === undefined ? undefined : brandString<SessionId>(existingSessionId)
      const existingHeader = existingId === undefined ? undefined : sessions.get(existingId)?.header ?? (await persistence.stat(existingId, { signal }))?.header
      if (existingId && !existingHeader) throw new CuratorError('reference-unavailable', 'wallpaper-batch-agent', 'The search conversation no longer exists.')
      const available = workspaces.list(), workspace = existingId === undefined
        ? workspaceId === undefined ? workspaces.defaultWorkspace ?? available[0] : workspaces.get(brandString<WorkspaceId>(workspaceId))
        : available.find(row => row.sessionIds.includes(existingId))
      if (!workspace) throw new CuratorError('configuration-required', 'wallpaper-batch-workspace', 'Add a registered workspace before starting the batch.')
      const workspacePath = await realpath(workspaces.environments.mainDirectory(workspace.defaultEnvironmentId))
      if (existingHeader && (!existingHeader.cwd || resolve(await realpath(existingHeader.cwd)) !== resolve(workspacePath))) throw new CuratorError('owner-denied', 'wallpaper-batch-agent', 'The search conversation does not belong to the selected workspace directory.')
      await access(workspacePath, constants.W_OK)
      await requireVisionModel(llm, vision.provider, vision.model, signal)
      const route = await llm.resolveCallConfig({ provider: vision.provider, model: vision.model, ...(vision.reasoningEffort ? { reasoningEffort: brandString<ReasoningEffortId>(vision.reasoningEffort) } : {}) }, signal)
      if (controls) for (const control of [controls.coordination, controls.operation]) await llm.resolveCallConfig({ provider: route.provider, model: route.model, reasoningEffort: brandString<ReasoningEffortId>(control.reasoningEffort) }, signal)
      let existingBinding = existingId ? roots.get(existingId)?.binding : undefined
      if (existingId && !existingBinding) {
        using observed = await native.query.observeSession(existingId, { signal, projectionMode: 'none' })
        const board = observed.events.reduce<Board>((state, event) => wallpaperBatchAgentProjection.apply(state, event), wallpaperBatchAgentProjection.init(observed.header))
        existingBinding = structuredClone(board.binding)
      }
      return wallpaperBatchAgentBindingSchema.parse({ version: 'native-batch-agent-v1', sessionId: existingId ?? randomUUID(), workspaceId: workspace.id, workspacePath, provider: route.provider, model: route.model, ...(route.reasoningEffort ? { reasoningEffort: route.reasoningEffort } : {}), maxActiveSubagents, ...(controls ? { nativeAgentControls: controls } : {}), ...(dispatchMode ? { dispatchMode } : {}), ...(existingBinding?.protocol ? { ...existingBinding, maxActiveSubagents } : {}) })
    },
    async ensure(binding, title, signal, onRequest, execution, options) {
      const id = brandString<SessionId>(binding.sessionId), workspace = workspaces.get(brandString<WorkspaceId>(binding.workspaceId))
      if (!workspace || resolve(await realpath(workspaces.environments.mainDirectory(workspace.defaultEnvironmentId))) !== resolve(binding.workspacePath)) throw new CuratorError('owner-denied', 'wallpaper-batch-agent', 'The saved batch workspace was removed or changed.')
      if (workspaces.archivedSessionIds.includes(id)) throw new CuratorError('operation-conflict', 'wallpaper-batch-agent', 'Restore the archived native conversation before continuing.')
      const existing = roots.get(id)
      if (existing?.release || existing?.execution && execution && existing.execution.runId !== execution.runId) throw new CuratorError('operation-conflict', 'wallpaper-batch-agent', 'This native main conversation still belongs to another active execution.')
      if (existing) {
        if (!existing.execution) {
          existing.produced = false
          existing.binding = binding
          const effort = binding.dispatchMode === 'host-direct-v1'
            ? binding.reasoningEffort ?? binding.nativeAgentControls?.coordination.reasoningEffort
            : binding.nativeAgentControls?.coordination.reasoningEffort ?? binding.reasoningEffort
          existing.agent.model.select({ provider: binding.provider, model: binding.model, ...(effort ? { reasoningEffort: brandString<ReasoningEffortId>(effort) } : {}) })
          update(existing, { kind: 'binding', binding })
        }
        if (onRequest) existing.onRequest = onRequest
        if (options?.sharedAccounting !== undefined) existing.sharedAccounting = options.sharedAccounting
        if (execution) existing.execution = execution
        existing.signal = signal
        restrictSearchDispatch(existing)
        update(existing, { kind: 'execution-started' })
        await flush(existing.agent)
        return
      }
      let agent = agents.get(id)
      if (!agent) {
        initializing.set(id, { binding, signal, ...(onRequest ? { onRequest } : {}), ...(execution ? { execution } : {}) })
        try {
          if (!await persistence.stat(id, { signal })) {
            const created = await controller.create({ workspaceId: workspace.id, sessionId: id, agentPreset: MAIN_PRESET })
            if (created.sessionId !== id) throw new CuratorError('operation-conflict', 'wallpaper-batch-agent', 'The reserved native main conversation could not be created.')
          }
          const resolved = await controller.resolveAgent(id)
          if ('error' in resolved) throw resolved.error
          agent = resolved.agent
        }
        finally { initializing.delete(id) }
      }
      if (presets.presetForSession(agent.session) !== MAIN_PRESET) await presets.select(agent, MAIN_PRESET)
      const effort = binding.dispatchMode === 'host-direct-v1'
        ? binding.reasoningEffort ?? binding.nativeAgentControls?.coordination.reasoningEffort
        : binding.nativeAgentControls?.coordination.reasoningEffort ?? binding.reasoningEffort
      agent.model.select({ provider: binding.provider, model: binding.model, ...(effort ? { reasoningEffort: brandString<ReasoningEffortId>(effort) } : {}) })
      const root: Runtime = roots.get(id) ?? { binding, agent, stopCapacity: native.subagents.registerRootCapacity(agent, binding.maxActiveSubagents) }
      root.binding = binding
      if (onRequest) root.onRequest = onRequest
      if (options?.sharedAccounting !== undefined) root.sharedAccounting = options.sharedAccounting
      if (execution) root.execution = execution
      root.signal = signal; root.produced = false
      roots.set(id, root)
      restrictSearchDispatch(root)
      await bindAgent(agent)
      update(root, { kind: 'binding', binding })
      update(root, { kind: 'execution-started' })
      await workspace.attachSession(id)
      await controller.rename({ sessionId: id, title })
      await flush(agent)
    },
    async release(binding, signal, options) {
      const id = brandString<SessionId>(binding.sessionId), root = roots.get(id)
      if (!root) return
      if (Object.values(stateOf(root).tasks).some(task => pending.has(task.taskId))) throw new CuratorError('operation-conflict', 'wallpaper-batch-agent', 'Wait for this batch’s active tasks before releasing its main Agent.')
      if (root.release) throw new CuratorError('operation-conflict', 'wallpaper-batch-agent', 'The batch execution is already awaiting its native summary.')
      const deferred = Promise.withResolvers<void>(), releaseId = randomUUID()
      void deferred.promise.catch(() => {})
      const abort = () => {
        if (root.release?.settling) track(failRoot(root, signal.reason, stopDisposition(root)))
        else settleRelease(root, { success: false, error: signal.reason })
      }
      root.release = { id: releaseId, consumed: false, settling: false, summaryComplete: false, stopAbort: () => signal.removeEventListener('abort', abort), resolve: deferred.resolve, reject: deferred.reject }
      signal.addEventListener('abort', abort, { once: true })
      if (signal.aborted) abort()
      else if (root.failed) settleRelease(root, { success: false, error: root.failed.error })
      else if (!root.produced || options?.summarize === false) settleRelease(root, { success: true })
      else {
        if (isHostDirect(root)) {
          while (!signal.aborted && !roots.get(id)?.failed && await native.subagents.waitForTreeWork(root.agent)) {}
          await root.agent.whenIdle()
        }
        const delayedFailure = roots.get(id)?.failed
        if (signal.aborted) {
          settleRelease(root, { success: false, error: signal.reason })
        } else if (delayedFailure) {
          settleRelease(root, { success: false, error: delayedFailure.error })
        } else {
          update(root, { kind: 'producer-finished', releaseId }, true, usesPreClaim(root) ? batchSummarySnapshot(root) : undefined)
          try { await flush(root.agent) }
          catch (error) { settleRelease(root, { success: false, error }) }
        }
      }
      await deferred.promise
    },
    async ask(binding, request, signal, onMetadata, onDelta, onRequest, onTaskRequest) {
      signal = AbortSignal.any([signal, lifetime.signal]); signal.throwIfAborted()
      assertObjectJsonSchema(request.outputSchema)
      const maxTotalImageBytes = readLimits?.().nativeVisionMaxTotalImageBytes ?? 4 * 1024 * 1024
      const preparedImages = await prepareNativeAttachmentImages(request.images, maxTotalImageBytes, signal)
      const images = await attachments.saveImages(preparedImages)
      const requestId = request.descriptor.requestId
      const task: Task = { taskId: contentDigest({ batch: binding.sessionId, requestId }), requestId,
        requestDigest: contentDigest({ descriptor: request.descriptor, schema: request.outputSchema, imageVersionId: request.imageVersionId, ...(request.target ? { target: request.target } : {}), ...(request.workerGroup ? { workerGroup: request.workerGroup } : {}), stage: request.stage, inputVersion: request.inputVersion, ...(request.nativeEvidenceFormatRetries ? { nativeEvidenceFormatRetries: request.nativeEvidenceFormatRetries } : {}) }),
        ...(request.imageVersionId === undefined ? {} : { imageVersionId: request.imageVersionId }), stage: request.stage, label: request.label, inputVersion: request.inputVersion ?? requestId,
        ...(request.target ? { target: request.target } : {}),
        ...(request.workerGroup ? { workerGroup: request.workerGroup } : {}),
        ...(request.imageIndex === undefined ? {} : { imageIndex: request.imageIndex }),
        modelRoute: { provider: request.descriptor.provider ?? binding.provider, model: request.descriptor.model },
        kind: 'evidence', ...(request.descriptor.requestControls === undefined ? {} : { requestControls: request.descriptor.requestControls }), ...(request.descriptor.reasoningEffort === undefined ? {} : { reasoningEffort: request.descriptor.reasoningEffort }), ...(request.riskSummary === undefined ? {} : { riskSummary: request.riskSummary }), ...(request.nativeEvidenceFormatRetries === undefined ? {} : { nativeEvidenceFormatRetries: request.nativeEvidenceFormatRetries }), instructions: request.descriptor.instructions, inputText: request.descriptor.inputText, outputSchema: toJson(request.outputSchema), images: images.map((attachment, index) => ({ ...attachment, ...(request.images[index]?.role ? { role: request.images[index].role } : {}) })),
        status: 'ready', userRevision: 0, userInstructions: [] }
      return submit(binding, task, signal, { ...(onMetadata ? { onMetadata } : {}), ...(onDelta ? { onDelta } : {}), ...(onTaskRequest ? { onTaskRequest } : {}), ...(request.validateOutput ? { validateOutput: request.validateOutput } : {}) }, onRequest)
    },
    async perform(binding, request, signal, execute, onMetadata, onRequest) {
      signal = AbortSignal.any([signal, lifetime.signal]); signal.throwIfAborted()
      const { imageIndex, ...operationRequest } = request
      const task: Task = { taskId: request.taskId ?? contentDigest({ batch: binding.sessionId, requestId: request.requestId }), requestId: request.requestId,
        requestDigest: contentDigest(operationRequest), ...(request.imageVersionId === undefined ? {} : { imageVersionId: request.imageVersionId }), stage: request.stage, label: request.label, inputVersion: request.inputVersion ?? request.requestId,
        ...(request.target ? { target: request.target } : {}),
        ...(imageIndex === undefined ? {} : { imageIndex }),
        modelRoute: { provider: binding.provider, model: binding.model },
        ...(binding.nativeAgentControls ? { requestControls: { maxTokens: binding.nativeAgentControls.operation.maxTokens, temperature: binding.nativeAgentControls.operation.temperature }, reasoningEffort: binding.nativeAgentControls.operation.reasoningEffort } : binding.reasoningEffort ? { reasoningEffort: binding.reasoningEffort } : {}),
        kind: 'operation', instructions: request.summary, inputText: `Execute the claimed operation through ${taskTools(binding).EXECUTE}; preserve its original operation identity and receipt.`,
        outputSchema: {}, images: [], status: 'ready', userRevision: 0, userInstructions: [] }
      const root = roots.get(brandString<SessionId>(binding.sessionId))
      if (root && usesPreClaim(root)) {
        if (onRequest) root.onRequest ??= onRequest
        let prior = stateOf(root).tasks[task.taskId]
        if (prior && prior.requestDigest !== task.requestDigest) throw new CuratorError('operation-conflict', 'wallpaper-batch-agent', 'The task identity already belongs to different frozen input.')
        if (prior?.status === 'completed') return prior.result ?? null
        if (prior?.status === 'cancelled' && root.execution?.resumePausedTasks && (prior.stopDisposition === 'paused' || prior.stopDisposition === 'interrupted')) {
          update(root, { kind: 'resumed', taskId: prior.taskId })
          prior = stateOf(root).tasks[task.taskId]
        }
        if (prior?.status === 'failed' || prior?.status === 'cancelled') throw new CuratorError('operation-conflict', 'wallpaper-batch-agent', prior.error ?? 'The saved task requires an explicit new request before retrying.')
        root.produced = true
        const claimId = prior?.claimId ?? randomUUID()
        if (!prior) {
          const board = stateOf(root)
          update(root, { kind: 'queued', task }, false)
          update(root, { kind: 'dispatched', taskId: task.taskId, childSessionId: binding.sessionId, userRevision: board.userRevision, userInstructions: board.userInstructions }, false)
          update(root, { kind: 'claimed', taskId: task.taskId, childSessionId: binding.sessionId, claimId, userRevision: board.userRevision, userInstructions: board.userInstructions }, false)
          await flush(root.agent)
        }
        const opAbort = new AbortController()
        root.hostOps ??= new Set()
        root.hostOps.add(opAbort)
        const opSignal = AbortSignal.any([signal, opAbort.signal])
        try {
          await onMetadata?.(toJson({ transport: 'native-batch-agent', parentSessionId: root.binding.sessionId, taskId: task.taskId, requestId: task.requestId, stage: task.stage, phase: 'running', modelRequests: 0 }))
          const result = await execute(opSignal)
          update(root, { kind: 'completed', taskId: task.taskId, childSessionId: binding.sessionId, claimId, result, commitCallId: 'host-direct-operation', turn: 0, modelRequests: 0 }, false)
          await flush(root.agent)
          const saved = stateOf(root).tasks[task.taskId]
          if (saved) await onMetadata?.(toJson({ transport: 'native-batch-agent', parentSessionId: root.binding.sessionId, taskId: saved.taskId, requestId: saved.requestId, stage: saved.stage, phase: 'settled', modelRequests: 0 }))
          return result
        } catch (error) {
          await fail(root, task.taskId, error, opSignal.aborted, 0, opSignal.aborted ? stopDisposition(root) : undefined)
          throw failure(error)
        } finally {
          root.hostOps.delete(opAbort)
        }
      }
      return submit(binding, task, signal, { execute, ...(onMetadata ? { onMetadata } : {}) }, onRequest)
    },
  }
}
