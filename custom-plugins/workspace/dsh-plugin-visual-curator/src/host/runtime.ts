/** Durable workflow lifecycle and budgets, independent of process-local job identities. */
import { randomUUID } from 'node:crypto'
import { setTimeout as waitForRetry } from 'node:timers/promises'
import { z } from 'zod'
import type { JobRegistry, JobHandle, JobOutcome } from '@deepseek-ai/dsh-jobs'
import { brandString } from '@deepseek-ai/dsh-brand'
import { LlmError } from '@deepseek-ai/dsh-llm'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { DomainRepository, contentDigest } from '../domain/repository.ts'
import { CuratorError, curatorFailureSchema } from '../shared/errors.ts'
import type { RunContinuation } from '../shared/run-continuation.ts'
import { MediaError } from '../media/errors.ts'
import { jsonSchema, runSchema, requestSchema, type Json, type RunRecord, type DomainActor, type CuratorRecord, type RecordOf } from '../shared/model.ts'
import { settingsSchema, type Limits } from './config.ts'
import { analysisProcessSchema, type AnalysisProcess, type ProcessUpdate, type AnalysisStreamFrame, type AnalysisContinuation } from '../shared/analysis-process.ts'
import { updateAnalysisProcess } from './analysis-process.ts'
import { wallpaperSettingsSchema } from '../shared/wallpaper.ts'
import { directCropMetadataSchema } from '../shared/direct-crop.ts'

declare module '@deepseek-ai/dsh-jobs' { interface JobKindMap { visualCurator: 'visual-curator' } }
const countersSchema = z.strictObject({ vision: z.number().int().nonnegative(), search: z.number().int().nonnegative(), downloadBytes: z.number().int().nonnegative(), deadlineAt: z.number().finite(), visionByRole: z.strictObject({ main: z.number().int().nonnegative(), child: z.number().int().nonnegative(), other: z.number().int().nonnegative() }).optional(), nativeAdmission: z.strictObject({ startedAt: z.number().finite(), stages: z.record(z.string(), z.number().finite()) }).optional() })
export type BudgetCounters = z.infer<typeof countersSchema>

/** Native model tasks delegate timing to their LLM adapter; compatible HTTP tasks retain plugin deadlines. */
export type TaskTiming = 'bounded' | 'native-model'
/** @param spec Frozen task kind and selected route. @returns The timing policy shared by execution, requests and continuation reads. */
export function taskTiming(spec: Pick<ExecutionSpec, 'kind' | 'config'>): TaskTiming {
  const vision = spec.config.vision
  return vision.backend === 'native' || vision.provider && vision.backend !== 'compatible' ? 'native-model' : 'bounded'
}

/** @param spec Frozen workflow and model route. @returns No call ceiling for native model tasks; compatible workflows retain their configured quota. */
export function modelCallLimit(spec: Pick<ExecutionSpec, 'kind' | 'config'>): number | null {
  return taskTiming(spec) === 'native-model' ? null : spec.config.limits.maxVisionCalls
}

/** Physical requests stay counted independently of the workflow's nullable model-call ceiling. */
export class BudgetLedger {
  private counters: BudgetCounters
  /** @param limits Frozen quotas. @param saved Existing counters, absent for a new task. @param now Current clock. @param timing Native model tasks ignore saved time limits without changing their counters. @param callLimit Resolved model-call ceiling; null counts calls without limiting them. */
  constructor(readonly limits: Limits, saved?: BudgetCounters, private readonly now: () => number = Date.now, readonly timing: TaskTiming = 'bounded', private readonly callLimit: number | null = limits.maxVisionCalls) {
    this.counters = saved ? structuredClone(saved) : { vision: 0, search: 0, downloadBytes: 0, deadlineAt: now() + limits.deadlineMs }
    if (timing === 'native-model' && limits.nativeAdmission) this.counters.nativeAdmission ??= { startedAt: this.counters.deadlineAt - limits.deadlineMs, stages: {} }
  }
  /** Check a new native workflow stage without cancelling already dispatched requests.
   * @param stage Owning workflow stage; absent limits preserve historical native timing.
   * @returns Whether the first admission timestamp for this stage needs persistence.
   */
  admitStage(stage: string): boolean {
    const limits = this.limits.nativeAdmission, admission = this.counters.nativeAdmission
    if (!limits || !admission) return false
    const now = this.now(), stageLimit = limits.stageMs?.[stage], startedAt = admission.stages[stage]
    if (now - admission.startedAt >= limits.totalMs || stageLimit !== undefined && startedAt !== undefined && now - startedAt >= stageLimit) {
      throw new CuratorError('budget-exhausted', 'stage-admission', `The native ${stage} admission window is exhausted. Dispatched requests and saved evidence are retained; no new stage request was started.`)
    }
    if (startedAt !== undefined) return false
    admission.stages[stage] = now
    return true
  }
  /** @returns Milliseconds until the saved deadline, or absence when the native adapter owns model timing. */
  remainingTimeMs(): number | undefined { return this.timing === 'native-model' ? undefined : this.counters.deadlineAt - this.now() }
  /** @returns Whether a task with bounded timing has reached its saved deadline. */
  deadlineExpired(): boolean { const remaining = this.remainingTimeMs(); return remaining !== undefined && remaining <= 0 }
  /** @param kind Attempt category. @param bytes Actual bytes admitted. @param role Physical native caller; absent includes compatible requests and historical unattributed calls. @returns Reserved counters. */
  async reserve(kind: 'vision' | 'search' | 'download', bytes = 0, role: 'main' | 'child' | 'other' = 'other'): Promise<BudgetCounters> {
    if (this.deadlineExpired() || (kind === 'vision' && this.remainingVision() <= 0)
      || (kind === 'search' && this.counters.search >= this.limits.maxSearchPages)
      || (kind === 'download' && this.counters.downloadBytes + bytes > this.limits.maxDownloadBytes)) {
      throw new CuratorError('budget-exhausted', 'budget', 'The saved task budget is exhausted.')
    }
    if (kind === 'vision') {
      this.counters.visionByRole ??= { main: 0, child: 0, other: this.counters.vision }
      this.counters.visionByRole[role]++
      this.counters.vision++
    }
    if (kind === 'search') this.counters.search++
    if (kind === 'download') this.counters.downloadBytes += bytes
    return this.snapshot()
  }
  /** @returns The resolved workflow call ceiling, or null when model calls are uncapped. */
  visionLimit(): number | null { return this.callLimit }
  /** @returns Remaining model requests; uncapped workflows use Infinity only for internal capacity arithmetic. */
  remainingVision(): number { const limit = this.visionLimit(); return limit === null ? Infinity : Math.max(0, limit - this.counters.vision) }
  snapshot(): BudgetCounters { return structuredClone(this.counters) }
  /** Return an unused wallpaper review slot only when no vision request was dispatched against it. */
  releaseUnusedVision(): void {
    if (this.counters.vision <= 0) throw new CuratorError('constraint-conflict', 'budget', 'There is no unused vision reservation to release.')
    this.counters.vision--
    if (this.counters.visionByRole) this.counters.visionByRole.other--
  }
  remainingBytes(): number { return this.limits.maxDownloadBytes - this.counters.downloadBytes }
  /** Known complete downloads release unused reserved bytes; unknown attempts keep their reservation. */
  settleDownload(reservedBytes: number, actualBytes: number): void {
    if (actualBytes < 0 || actualBytes > reservedBytes) throw new CuratorError('invalid-input', 'download-budget', 'Invalid completed byte count.')
    this.counters.downloadBytes -= reservedBytes - actualBytes
  }
}

/** @param results Required and preferred checks. @returns Required-first decision. */
export function decideAssessment(results: readonly { strength: string; result: string }[]): 'pass' | 'reject' | 'needs-review' {
  if (results.some(r => r.strength === 'required' && r.result === 'violated')) return 'reject'
  if (results.some(r => r.strength === 'required' && r.result === 'unknown')) return 'needs-review'
  return 'pass'
}
/** @param items Saved scores. @returns Descending score and stable ID order. */
export function rankedSelections<T extends { id: string; score: number }>(items: readonly T[]): T[] { return [...items].sort((a, b) => b.score - a.score || a.id.localeCompare(b.id, 'en')) }

export const executionSchema = z.strictObject({
  kind: z.enum(['search', 'crop', 'analyze', 'evaluate', 'export']), config: settingsSchema,
  input: z.record(z.string(), jsonSchema), fixed: z.record(z.string(), jsonSchema), specDigest: z.string(),
})
export type ExecutionSpec = z.infer<typeof executionSchema>

type QueueLane = 'analysis' | 'local-crop' | `local-crop:${string}`

function queueLane(spec: ExecutionSpec): QueueLane | undefined {
  if (spec.kind === 'analyze') return 'analysis'
  if (spec.input.workflow === 'wallpaper-direct-v1' && directCropMetadataSchema.safeParse(spec.fixed.directCrop).data?.origin === 'local') {
    const main = z.object({ sessionId: z.string().min(1) }).optional().parse(spec.fixed.wallpaperBatchAgent ?? spec.fixed.cropTest ?? spec.fixed.wallpaperPreparation ?? spec.fixed.expansionSession)
    return main ? `local-crop:${main.sessionId}` : 'local-crop'
  }
}

const runDataSchema = z.strictObject({
  jobId: z.string().optional(), attemptId: z.string(), attempts: z.number().int().positive(),
  budget: countersSchema, checkpoint: z.record(z.string(), jsonSchema), counts: z.record(z.string(), z.number()),
  warnings: z.array(z.string()), resultIds: z.array(z.string()), requestIds: z.array(z.string()),
  autoResume: z.boolean().optional(), process: analysisProcessSchema.optional(),
  error: curatorFailureSchema.optional(),
})
export type RunData = z.infer<typeof runDataSchema>

function unstartedLocalCrop(run: RunRecord, spec: ExecutionSpec, data: RunData): boolean {
  return data.jobId === undefined && spec.input.sourceRunId === run.id && queueLane(spec)?.startsWith('local-crop') === true
}

/** @param value JSON-compatible internal value. @returns Detached validated JSON. */
export function toJson(value: unknown): Json { return jsonSchema.parse(JSON.parse(JSON.stringify(value))) }
function sanitizeErrorDetail(raw: string): string {
  const collapsed = raw.replace(/\s+/gu, ' ').trim()
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{6,}/giu, 'Bearer [redacted]')
    .replace(/\bsk-[A-Za-z0-9_-]{12,}/gu, '[redacted]')
    .replace(/\b(api[_-]?key|access[_-]?token|refresh[_-]?token|authorization|cookie|password|secret)\s*([:=])\s*([^\s,;'"`]+)/giu, '$1$2[redacted]')
  return collapsed.length > 280 ? `${collapsed.slice(0, 279)}…` : collapsed
}

function errorCodeOf(error: Error): string | undefined {
  if (!('code' in error)) return undefined
  const value = (error as { code?: string | number }).code
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed ? trimmed.slice(0, 64) : undefined
}

/** Unknown errors never expose provider bodies or authentication fields, while preserving actionable redacted diagnostics.
 * @param error Thrown failure from workflow, provider, workspace or validation layers.
 * @returns Sanitized failure payload safe to store and present in client diagnostics.
 */
export function safeFailure(error: unknown) {
  if (error instanceof CuratorError || (error instanceof Error && 'code' in error && 'safeMessage' in error && 'stage' in error)) {
    const parsed = runDataSchema.shape.error.unwrap().safeParse(error)
    if (parsed.success) return parsed.data
    const e = error as CuratorError
    return { code: String(e.code), stage: String(e.stage), retryable: e.retryable === true, safeMessage: String(e.safeMessage), suggestedAction: String(e.suggestedAction), ...(e.storage ? { storage: e.storage } : {}) }
  }
  if (error instanceof z.ZodError) {
    const summary = error.issues.slice(0, 2).map(issue => `${issue.path.length ? `${issue.path.join('.')}: ` : ''}${issue.message}`).join('；')
    return { code: 'invalid-input', stage: 'validation', retryable: false, safeMessage: `数据校验失败：${sanitizeErrorDetail(summary || error.message)}`, suggestedAction: '检查异常字段并重试当前步骤；已保存结果已保留。' }
  }
  if (error instanceof LlmError) {
    const detail = sanitizeErrorDetail(error.message)
    const status = typeof error.failure.status === 'number' ? ` (HTTP ${error.failure.status})` : ''
    const retryable = ['RATE_LIMIT', 'TIMEOUT', 'NETWORK', 'SERVER_ERROR', 'OVERLOADED', 'LLM_STREAM_IDLE_TIMEOUT'].includes(error.code)
    return { code: error.code, stage: 'model', retryable, safeMessage: detail ? `模型请求失败${status}：${detail}` : `模型请求失败${status}（${error.code}）。已保存结果仍可用。`, suggestedAction: '检查当前模型配置、账号额度或网络连接后重试。' }
  }
  if (error instanceof Error) {
    const code = errorCodeOf(error)
    const message = error.message.trim()
    if (/working-directory:/iu.test(message)) {
      return { code: 'configuration-required', stage: 'workspace', retryable: false, safeMessage: `工作区目录不可用：${sanitizeErrorDetail(message)}`, suggestedAction: '请在桌面端切换到实际存在的工作区目录，或重新创建该目录后重试。' }
    }
    if (error.name === 'ImageServiceError' || (code && /^(?:image-|codex-image-|invalid-image-)/u.test(code))) {
      const resolvedCode = code ?? 'image-operation-failed'
      const retryable = resolvedCode === 'image-queue-full' || resolvedCode === 'image-deadline'
      const suggestedAction = resolvedCode === 'image-history-full'
        ? '清理已完成的生图历史记录或更新插件后重试。'
        : resolvedCode === 'image-queue-full'
          ? '等待当前生图队列中的任务完成后重试。'
          : '检查生图模型配置、账号额度与任务诊断信息后重试。'
      return { code: resolvedCode, stage: 'wallpaper-edit', retryable, safeMessage: sanitizeErrorDetail(message) || 'Image generation request failed. Saved results remain available.', suggestedAction }
    }
    if (code && /^(?:ENOENT|EACCES|EPERM|ENOSPC|ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENOTFOUND)$/u.test(code)) {
      return { code, stage: 'system', retryable: /^(?:ECONNREFUSED|ECONNRESET|ETIMEDOUT)$/u.test(code), safeMessage: sanitizeErrorDetail(message), suggestedAction: '检查本地路径权限、磁盘空间或网络连接后重试。' }
    }
    if (message && !/^(?:<!doctype|<html|[\[{])/iu.test(message)) {
      return { code: code ?? 'capability-unavailable', stage: 'workflow', retryable: false, safeMessage: `${sanitizeErrorDetail(message)} (Saved results remain available.)`, suggestedAction: 'Check configuration and the saved task diagnostics.' }
    }
  }
  return { code: 'capability-unavailable', stage: 'workflow', retryable: false, safeMessage: 'The operation failed. Saved results remain available.', suggestedAction: 'Check configuration and the saved task diagnostics.' }
}
export function dataOf(run: RunRecord): RunData { return runDataSchema.parse(run.data) }
export function specOf(run: RunRecord): ExecutionSpec { return executionSchema.parse(run.spec) }
/** @param run Saved task. @param data Already validated fields from the same read, when available. @returns Its execution failure, or the failure of its downstream handoff. */
export function runFailure(run: RunRecord, data = dataOf(run)): RunData['error'] {
  if (data.error) return data.error
  const downstream = runDataSchema.shape.error.safeParse(data.checkpoint.postProcessingFailure)
  return downstream.success ? downstream.data : undefined
}

const progressStages: Record<NonNullable<RunRecord['stage']>, string> = { planning: 'Planning', retrieving: 'Finding candidates', screening: 'Screening candidates', cropping: 'Cropping images', reviewing: 'Reviewing images', finalizing: 'Finalizing results' }
const progressCounts: Record<string, string> = { candidates: 'Candidates', distinct: 'Unique images', qualified: 'Matches', failedQueries: 'Failed queries', unavailable: 'Unavailable images', technicalFailed: 'Technical failures', retrievedUnique: 'Source images', sourceReviewed: 'Reviewed sources', rejected: 'Rejected images', needsReview: 'Needs review', pending: 'Pending images', cropGenerated: 'Generated crops', finalPassed: 'Passed final review', humanSelected: 'Human selections', observed: 'Observed images', suggestions: 'Suggested rules', summarized: 'Summarized images', compared: 'Compared images', unprocessed: 'Unprocessed images', files: 'Files', resources: 'Resources', excludedNegative: 'Skipped negative references', excludedReference: 'Skipped reference images', excludedPrevious: 'Skipped previous matches' }

function jobProgress(stage: RunRecord['stage'], counts: RunData['counts'], target: Json | undefined): string {
  const matchKey = counts.qualified === undefined ? 'finalPassed' : 'qualified'
  const parts = [stage === null ? 'Preparing' : progressStages[stage]]
  for (const [key, value] of Object.entries(counts)) {
    parts.push(`${key === matchKey ? 'Matches' : progressCounts[key] ?? key} ${value}${key === matchKey && typeof target === 'number' ? `/${target}` : ''}`)
  }
  if (typeof target === 'number' && counts[matchKey] === undefined) parts.push(`Target ${target}`)
  return parts.join(' · ')
}
/** @param run Authorized saved analysis. @param prepared Spec and data already validated from this record during the same read. @param now Evaluation time; live controls use the current clock. @returns Explicit continuation eligibility under its original budget and terminal state. */
export function analysisContinuation(run: RunRecord, prepared?: { spec: ExecutionSpec; data: RunData }, now = Date.now()): AnalysisContinuation {
  const spec = prepared?.spec ?? specOf(run), data = prepared?.data ?? dataOf(run)
  return analysisContinuationFromFacts({ kind: spec.kind, status: run.status, retryable: data.error?.retryable === true, errorCode: data.error?.code, errorStage: data.error?.stage, deadlineAt: taskTiming(spec) === 'native-model' ? null : data.budget.deadlineAt,
    observed: data.counts.observed ?? 0, total: Array.isArray(spec.fixed.references) ? spec.fixed.references.length : 0, buildDataset: spec.input.buildDataset === true,
    hasSummary: data.checkpoint.styleAnalysis !== undefined, vision: data.budget.vision, maxVisionCalls: modelCallLimit(spec) }, now)
}
/** Minimal continuation inputs; a null deadline delegates analysis timing to the native model adapter. */
export interface AnalysisContinuationFacts { kind: ExecutionSpec['kind']; status: RunRecord['status']; retryable: boolean; errorCode?: string | undefined; errorStage?: string | undefined; deadlineAt: number | null; observed: number; total: number; buildDataset: boolean; hasSummary: boolean; vision: number; maxVisionCalls: number | null }
/** @param facts Validated run facts. @param now Evaluation clock; live task controls evaluate eligibility afresh. @returns The same continuation decision used by task controls and read-only summaries. */
export function analysisContinuationFromFacts(facts: AnalysisContinuationFacts, now = Date.now()): AnalysisContinuation {
  const denied = (reason: AnalysisContinuation['reason']): AnalysisContinuation => ({ allowed: false, reason })
  if (facts.kind !== 'analyze') return denied('unavailable')
  if (['created', 'running', 'pausing', 'cancelling'].includes(facts.status)) return denied('active')
  if (facts.status === 'completed') return denied('completed')
  if (facts.status === 'cancelled') return denied('cancelled')
  // Older model-format failures were saved as non-retryable even though their observations remain usable.
  // Pausing older workers could misreport their saved summary as a dataset conflict; adoption still verifies current references.
  const savedDatasetConflict = facts.hasSummary && facts.errorCode === 'revision-conflict' && facts.errorStage === 'dataset-export'
  if (facts.status === 'failed' && !facts.retryable && !savedDatasetConflict && !['vision-invalid-output', 'vision-output-truncated'].includes(facts.errorCode ?? '')) return denied('not-retryable')
  if (!['paused', 'interrupted', 'failed'].includes(facts.status)) return denied('unavailable')
  if (facts.deadlineAt !== null && now >= facts.deadlineAt) return denied('deadline')
  const needsVision = facts.observed < facts.total || facts.buildDataset && !facts.hasSummary
  if (needsVision && facts.maxVisionCalls !== null && facts.vision >= facts.maxVisionCalls) return denied('vision-limit')
  return { allowed: true, reason: 'ready' }
}

/** @param run Saved authorized task. @param requests Its request receipts. @param now Evaluation time; display checkpoints use their saved time, live controls use the current clock. @returns Recovery under the original quota; native search evidence can reattach after storage failure, while other unresolved outcomes require attention. */
export function runContinuation(run: RunRecord, requests: readonly RecordOf<'request'>[], now = Date.now()): RunContinuation {
  return runContinuationWithRequests(run, () => requests, now)
}

const continuationRequestSchema = z.object({ bundle: z.object({ operation: z.string() }).passthrough().optional(), operation: z.string().optional(), error: z.object({ outcome: z.literal('unknown'), code: z.string().optional() }).passthrough().optional(), metadata: jsonSchema.optional() })
const nativeRecoveryReceiptSchema = z.object({ transport: z.literal('native-batch-agent'), parentSessionId: z.string(), taskId: z.string() })
type ContinuationRequest = Pick<RecordOf<'request'>, 'runId' | 'state' | 'data'>

/**
 * @param repository Owning profile’s committed records.
 * @param runId Run whose records are being read.
 * @returns The saved Run’s aggregate ID, or its canonical ID before its first commit.
 */
export function runAggregateId(repository: DomainRepository, runId: string): string {
  return repository.ownerOf('run', runId) ?? `run:${runId}`
}

/** Read continuation facts only when the saved lifecycle requires request-outcome inspection.
 * @param run Saved authorized task.
 * @param repository Owning profile's committed records.
 * @param now Evaluation clock, shared with {@link runContinuation}.
 * @returns The original continuation decision without copying model context or unrelated history.
 */
export function readRunContinuation(run: RunRecord, repository: DomainRepository, now = Date.now()): RunContinuation {
  return repository.readSnapshot(() => runContinuationWithRequests(run, data => data.requestIds.flatMap(id => {
    const fact = repository.project('request', id, request => {
      if (request.runId !== run.id) return undefined
      const saved = request.state === 'committed' ? undefined : continuationRequestSchema.safeParse(request.data)
      return { runId: request.runId, state: request.state, data: saved?.success ? {
        ...(saved.data.bundle ? { bundle: { operation: saved.data.bundle.operation } } : {}),
        ...(saved.data.operation !== undefined ? { operation: saved.data.operation } : {}),
        ...(saved.data.error ? { error: { outcome: saved.data.error.outcome, ...(saved.data.error.code !== undefined ? { code: saved.data.error.code } : {}) } } : {}),
        ...(saved.data.metadata === undefined ? {} : { metadata: saved.data.metadata }),
      } : null }
    })
    return fact ? [fact] : []
  }), now))
}

function runContinuationWithRequests(run: RunRecord, requests: (data: RunData) => readonly ContinuationRequest[], now: number): RunContinuation {
  const spec = specOf(run), data = dataOf(run)
  if (runFailure(run, data)?.storage?.disposition === 'restart-required') return { allowed: false, reason: 'storage-restart' }
  if (spec.kind === 'analyze') return analysisContinuation(run, undefined, now)
  if (['created', 'running', 'pausing', 'cancelling'].includes(run.status)) return { allowed: false, reason: 'active' }
  if (run.status === 'cancelled') return { allowed: false, reason: 'cancelled' }
  if (run.status === 'completed') return { allowed: spec.kind === 'search' && data.checkpoint.postProcessingFailure !== undefined, reason: spec.kind === 'search' && data.checkpoint.postProcessingFailure !== undefined ? 'ready' : 'completed' }
  if (!['paused', 'interrupted', 'failed'].includes(run.status)) return { allowed: false, reason: 'unavailable' }
  const downloadRetry = spec.kind === 'search' && data.error?.code === 'budget-exhausted' && ['preview-review', 'vision-images'].includes(data.error.stage) && data.budget.downloadBytes < spec.config.limits.maxDownloadBytes
  if (run.status === 'failed' && (spec.kind !== 'search' && spec.fixed.cropTest === undefined || !data.error?.retryable && !downloadRetry)) return { allowed: false, reason: 'not-retryable' }
  if (taskTiming(spec) === 'bounded' && now >= data.budget.deadlineAt && !unstartedLocalCrop(run, spec, data)) return { allowed: false, reason: 'deadline' }
  const unknown = requests(data).some(request => {
    if (request.runId !== run.id || !['reserved', 'outcome-unknown'].includes(request.state)) return false
    const saved = continuationRequestSchema.safeParse(request.data)
    // An explicitly paused read-only call may be retried within its original spent quota.
    if (saved.success && request.state === 'outcome-unknown' && saved.data.error?.code === 'cancelled' && ['paused', 'interrupted'].includes(run.status)) return false
    if (saved.success && run.status === 'failed' && spec.kind === 'search' && saved.data.error?.code === 'storage-commit-failed' && ['review', 'screen', 'plan-search', 'calibrate-search'].includes(saved.data.bundle?.operation ?? saved.data.operation ?? '')) {
      const receipt = nativeRecoveryReceiptSchema.safeParse(saved.data.metadata)
      if (receipt.success && run.owner.kind === 'session' && receipt.data.parentSessionId === run.owner.sessionId) return false
    }
    return saved.success && (request.state === 'reserved' || saved.data.error?.outcome === 'unknown') && ['analyze', 'review', 'screen', 'summarize', 'plan-search', 'propose-crop', 'calibrate-search'].includes(saved.data.bundle?.operation ?? saved.data.operation ?? '')
  })
  return unknown ? { allowed: false, reason: 'outcome-unknown' } : { allowed: true, reason: 'ready' }
}
interface LiveRun { run: RunRecord; controller: AbortController; pauseAdmissions: AbortController; completion: Promise<JobOutcome>; command: 'pause' | 'cancel' | 'interrupt' | undefined }

/** Parser feedback belongs to one failed attempt of the same saved request. */
export interface PreviousRequestFailure { requestId: string; code: string; issues: readonly string[] }

/** Workers expose committed checkpoints and bounded live provider output. */
export interface WorkContext {
  /** New search batches delegate actual model calls through their native task tree. */
  visionSession?: import('../media/vision.ts').VisionBounds['askSession']
  /** A claimed child invokes one Host-owned retrieval and atomic page commit. */
  visualOperation?: (request: import('./native-wallpaper-batch-agent.ts').WallpaperBatchOperation, work: (signal: AbortSignal) => Promise<void>) => Promise<void>
  /** Bounded feedback may add directions while preserving all original quotas and rules. */
  refineSearch?: (feedback: Json) => Promise<string[]>
  readonly runId: string
  readonly signal: AbortSignal
  readonly spec: ExecutionSpec
  readonly ledger: BudgetLedger
  /** Reject new phases after an accepted pause or cancellation; committed responses remain available. */
  checkAdmission(): void
  current(): RunRecord
  report(update: ProcessUpdate): void
  /** Function patches read committed data inside the Run's serial queue and must have no side effects. */
  save(stage: NonNullable<RunRecord['stage']>, patch: Partial<RunData> | ((current: RunData) => Partial<RunData>), records?: CuratorRecord[]): Promise<void>
  /** Submit a durable request. delegatedVision leaves execution capacity to the native Agent tree; omission uses the Host provider slots. reservedVision omits the first logical reservation when actual requests are charged separately. skipSearchPageQuota keeps single-item metadata lookups from consuming gallery page search quotas. */
  request<T>(kind: 'vision' | 'search' | 'download', bundle: Json, work: (signal: AbortSignal, recordMetadata: (metadata: Json) => Promise<void>, previous?: PreviousRequestFailure) => Promise<T>, summarize?: (result: T) => Json, options?: { reservedVision?: boolean; delegatedVision?: boolean; skipSearchPageQuota?: boolean }): Promise<T>
}
export type Worker = (context: WorkContext) => Promise<NonNullable<RunRecord['outcome']>>

/** One execution owner per task; restart restores checkpoints rather than pretending jobs survived. */
export class RunEngine {
  private readonly live = new Map<string, LiveRun>()
  private readonly chains = new Map<string, Promise<void>>()
  private readonly queued = new Map<string, { worker: Worker; lane: QueueLane }>()
  private readonly processes = new Map<string, AnalysisProcess>()
  private readonly processLimits = new Map<string, Limits>()
  private readonly processListeners = new Map<string, Set<(frame: AnalysisStreamFrame) => void>>()
  private readonly stopIntents = new Set<string>()
  private visionRequests = 0
  private readonly requestWaiters: { signal: AbortSignal; limit: number; resolve: () => void; reject: (error: unknown) => void; abort: () => void }[] = []
  private closed = false
  private admissions: Promise<void> = Promise.resolve()
  private drainTail: Promise<void> = Promise.resolve()
  private readonly completionReplays = new Map<string, Promise<RunRecord>>()
  /** Whether queued workers, live jobs or completion callbacks can still publish image files. */
  get busy(): boolean { return this.live.size > 0 || this.queued.size > 0 || this.completionReplays.size > 0 }
  /** @param repository Durable task owner. @param jobs Host job dispatch. @param audit Optional Session request logger. @param capacity Current Host admission limits; standalone engines without them use frozen task limits. @param onCompleted Idempotent downstream handoff after a completed checkpoint. @param onSettled Organization callback after terminal workers release their execution slot. @param onCommitted Schedules presentation from durable facts without dispatching work. */
  constructor(readonly repository: DomainRepository, private readonly jobs: Pick<JobRegistry, 'start'>, private readonly audit?: (run: RunRecord, request: RecordOf<'request'>) => void, private readonly capacity?: Pick<Limits, 'maxConcurrentAnalyses' | 'maxConcurrentRequests'>, private readonly onCompleted?: (run: RunRecord) => Promise<void>, private readonly onSettled?: (run: RunRecord) => Promise<void>, private readonly onCommitted?: (run: RunRecord) => void) {}
  authorize(run: RunRecord, actor: DomainActor): void {
    if (actor.profileId !== run.profileId || (run.owner.kind === 'profile' && actor.kind === 'agent') || (run.owner.kind === 'session' && actor.sessionId !== run.owner.sessionId)) throw new CuratorError('owner-denied', 'authorization', 'This task belongs to another owner.')
  }
  get(runId: string, actor: DomainActor): RunRecord {
    const run = this.repository.get('run', runId)
    if (!run) throw new CuratorError('reference-unavailable', 'run-read', 'The saved task is unavailable.')
    this.authorize(run, actor); return run
  }
  private async update(id: string, transform: (run: RunRecord) => { run: RunRecord; records?: CuratorRecord[] }): Promise<void> {
    const previous = this.chains.get(id) ?? Promise.resolve()
    const next = previous.then(async () => {
      const current = this.repository.get('run', id)
      if (!current) throw new CuratorError('reference-unavailable', 'run-update', 'The saved task is unavailable.')
      const updated = transform(current), revision = this.repository.manifestState(`run:${id}`)?.revision ?? 0
      const run = runSchema.parse({ ...updated.run, revision: revision + 1 })
      await this.repository.commit({ aggregateId: `run:${id}`, expectedRevision: revision, operationId: randomUUID(), request: run, records: [run, ...(updated.records ?? [])], state: { runId: id, presentationUpdatedAt: new Date().toISOString() }, pruneReceipts: true })
      const live = this.live.get(id)
      if (live) live.run = run
      this.broadcast(run, true)
      this.onCommitted?.(run)
    })
    this.chains.set(id, next.catch(() => {})); await next
  }
  async recover(): Promise<void> {
    for (const run of this.repository.list('run')) {
      if (['failed', 'completed'].includes(run.status) && runFailure(run)?.storage?.disposition === 'restart-required') await this.update(run.id, old => {
        const data = dataOf(old), error = runFailure(old, data)!
        // 重新打开存储后只恢复已确认的清单；未知的模型回执仍由继续判定拦截。
        const retryable = { ...error, retryable: true, storage: { ...error.storage!, disposition: 'retryable' as const }, suggestedAction: 'Storage has been reopened. Continue from the verified checkpoint after checking request outcomes.' }
        return { run: { ...old, data: toJson({ ...data, autoResume: false, ...(data.error ? { error: retryable } : { checkpoint: { ...data.checkpoint, postProcessingFailure: toJson(retryable) } }) }) } }
      })
      if (['created', 'running', 'pausing', 'cancelling'].includes(run.status)) await this.update(run.id, old => {
        const data = dataOf(old)
        const records = this.repository.listIn(runAggregateId(this.repository, old.id), 'request').filter(request => request.runId === old.id && request.state === 'reserved').map(request => ({ ...request, state: 'outcome-unknown' as const, data: toJson({ bundle: request.data, error: { code: 'cancelled', outcome: 'unknown' } }) }))
        const paused = old.status === 'pausing'
        const spec = specOf(old)
        return { run: { ...old, status: old.status === 'cancelling' ? 'cancelled' : paused ? 'paused' : 'interrupted', data: toJson({ ...data, ...(paused ? { autoResume: false } : {}), ...(paused && spec.kind === 'analyze' ? { process: updateAnalysisProcess(data.process, { phase: 'paused' }, spec.config.limits, new Date().toISOString()) } : {}), warnings: [...data.warnings, 'Interrupted requests may have incurred charges; reserved quota is retained.'] }) }, records }
      })
    }
  }
  /** Continue only analysis tasks carrying explicit automatic recovery intent, using their saved spec.
   * @param worker The analysis worker owned by the newly initialized service.
   * @param ready Whether this Run's native services have attached.
   */
  async resumeAnalyses(worker: Worker, ready: (run: RunRecord) => boolean = () => true): Promise<void> {
    const task = this.admissions.then(async () => {
      for (const run of this.repository.list('run')) {
        if (this.closed || run.status !== 'interrupted' || specOf(run).kind !== 'analyze' || dataOf(run).autoResume !== true || !ready(run)) continue
        let resumed = false
        await this.update(run.id, old => {
          if (this.stopIntents.has(old.id) || old.status !== 'interrupted' || dataOf(old).autoResume !== true) return { run: old }
          resumed = true
          return { run: { ...old, status: 'created', data: toJson({ ...dataOf(old), attempts: dataOf(old).attempts + 1, attemptId: randomUUID() }) } }
        })
        if (resumed && !this.stopIntents.has(run.id)) await this.enqueue(this.repository.get('run', run.id)!, worker)
      }
    })
    this.admissions = task.then(() => {}, () => {})
    await task
  }
  /** @param run Saved authorized task. @param saved Data already validated from this record during the same read. @returns Latest bounded output, including uncommitted stream chunks. */
  process(run: RunRecord, saved?: RunData): AnalysisProcess | undefined { return this.processes.get(run.id) ?? (saved ?? dataOf(run)).process }
  /** @param runId Authorized run identity. @returns Its current in-memory phase, without parsing or copying saved model output. */
  processPhase(runId: RunRecord['id']): AnalysisProcess['phase'] | undefined { return this.processes.get(runId)?.phase }
  /** @param id Task identity. @param actor Authenticated owner. @param listener Queues bounded frames without performing work in the model callback. @returns Idempotent subscription disposer. */
  subscribeProcess(id: string, actor: DomainActor, listener: (frame: AnalysisStreamFrame) => void): () => void {
    const run = this.get(id, actor)
    if (specOf(run).kind !== 'analyze') throw new CuratorError('invalid-input', 'analysis-follow', 'Choose an analysis task.')
    const listeners = this.processListeners.get(id) ?? new Set<(frame: AnalysisStreamFrame) => void>()
    this.processListeners.set(id, listeners); listeners.add(listener)
    return () => { listeners.delete(listener); if (!listeners.size) this.processListeners.delete(id) }
  }
  private broadcast(run: RunRecord, checkpoint: boolean): void {
    const listeners = this.processListeners.get(run.id)
    if (!listeners?.size) return
    const process = this.process(run), frame = { runId: run.id, status: run.status, ...(process ? { process } : {}), checkpoint }
    for (const listener of listeners) listener(frame)
  }
  private report(id: string, update: ProcessUpdate): void {
    // 执行者只在提交成功后更新此副本；逐 token 展示不重复读取和校验完整任务。
    const run = this.live.get(id)?.run ?? this.repository.get('run', id)!, limits = this.processLimits.get(id) ?? specOf(run).config.limits
    this.processLimits.set(id, limits)
    this.processes.set(id, updateAnalysisProcess(this.process(run), update, limits, new Date().toISOString()))
    this.broadcast(run, false)
  }
  private async enqueue(run: RunRecord, worker: Worker): Promise<void> {
    const lane = queueLane(specOf(run))
    if (!lane) { this.schedule(run, worker); return }
    if (lane === 'analysis') this.report(run.id, { phase: 'queued' })
    this.queued.set(run.id, { worker, lane })
    await this.drain()
  }
  private drain(): Promise<void> {
    const task = this.drainTail.then(() => this.drainNow())
    this.drainTail = task.then(() => {}, () => {})
    return task
  }
  private async drainNow(): Promise<void> {
    if (this.closed) return
    const active = new Map<QueueLane, number>()
    for (const task of this.live.values()) {
      const lane = queueLane(specOf(task.run))
      if (lane) active.set(lane, (active.get(lane) ?? 0) + 1)
    }
    const blocked = new Set<QueueLane>()
    for (const [id, { worker, lane }] of this.queued) {
      if (this.closed) break
      if (blocked.has(lane)) continue
      const run = this.repository.get('run', id)!
      const capacity = lane === 'analysis' ? this.capacity?.maxConcurrentAnalyses ?? specOf(run).config.limits.maxConcurrentAnalyses : 1
      const count = active.get(lane) ?? 0
      if (count >= capacity) { blocked.add(lane); continue }
      this.queued.delete(id)
      try { this.schedule(run, worker); active.set(lane, count + 1) }
      catch (error) {
        // 调度拒绝只终结对应任务；后续排队项及已完成任务不承担这个失败。
        if (lane === 'analysis') this.report(id, { phase: 'failed' })
        await this.update(id, old => ({ run: ['cancelled', 'completed', 'failed'].includes(old.status) ? old : { ...old, status: 'failed', data: toJson({ ...dataOf(old), autoResume: false, error: safeFailure(error), process: this.process(old) }) } }))
        this.processes.delete(id); this.processLimits.delete(id); this.stopIntents.delete(id)
      }
    }
  }
  private async acquireVision(limit: number, signal: AbortSignal): Promise<() => void> {
    signal.throwIfAborted()
    if (this.visionRequests < limit && this.requestWaiters.length === 0) this.visionRequests++
    else await new Promise<void>((resolve, reject) => {
      const waiter = { signal, limit, resolve, reject, abort: () => {
        const index = this.requestWaiters.indexOf(waiter)
        if (index >= 0) this.requestWaiters.splice(index, 1)
        reject(signal.reason)
      } }
      signal.addEventListener('abort', waiter.abort, { once: true })
      this.requestWaiters.push(waiter)
    })
    return () => {
      this.visionRequests--
      while (this.requestWaiters[0] && this.visionRequests < this.requestWaiters[0].limit) {
        const waiter = this.requestWaiters.shift()!
        waiter.signal.removeEventListener('abort', waiter.abort)
        if (waiter.signal.aborted) { waiter.reject(waiter.signal.reason); continue }
        this.visionRequests++
        waiter.resolve()
      }
    }
  }
  /** @param operationId Stable admission identity. @param actor Authenticated task owner. @returns The durable identity shared by admission and queued execution. */
  operationRunId(operationId: string, actor: DomainActor): string { return contentDigest({ profileId: actor.profileId, sessionId: actor.sessionId ?? null, operationId }).slice(10) }
  /** Accept a task with a new budget or a settled predecessor's unchanged counters.
   * @param spec Frozen task inputs and limits. @param actor Authenticated owner. @param worker Processing implementation.
   * @param operationId Stable admission identity. @param inheritedBudgetFrom Authorized predecessor whose limits and continuation identity must match.
   * @returns Accepted or previously accepted task.
   */
  create(spec: ExecutionSpec, actor: DomainActor, worker: Worker, operationId: string = randomUUID(), inheritedBudgetFrom?: string): Promise<RunRecord> {
    if (this.closed) return Promise.reject(new CuratorError('capability-unavailable', 'run-start', 'The plugin is stopping.'))
    const task = this.admissions.then(() => this.createNow(spec, actor, worker, operationId, inheritedBudgetFrom))
    this.admissions = task.then(() => {}, () => {})
    return task
  }
  private async createNow(spec: ExecutionSpec, actor: DomainActor, worker: Worker, operationId: string, inheritedBudgetFrom?: string): Promise<RunRecord> {
    if (this.closed) throw new CuratorError('capability-unavailable', 'run-start', 'The plugin is stopping.')
    if (actor.kind === 'agent' && !actor.sessionId) throw new CuratorError('owner-denied', 'run-start', 'Agent tasks require their Session.')
    const id = this.operationRunId(operationId, actor), now = new Date().toISOString()
    const existing = this.repository.get('run', id)
    if (existing) {
      this.authorize(existing, actor)
      if (specOf(existing).specDigest !== spec.specDigest) throw new CuratorError('operation-conflict', 'run-start', 'The operation ID was used for a different task.')
      return existing
    }
    if (spec.kind === 'analyze' && this.repository.some('run', run => specOf(run).kind === 'analyze' && specOf(run).input.styleId === spec.input.styleId && ['created', 'running', 'pausing', 'paused', 'cancelling', 'interrupted'].includes(run.status))) throw new CuratorError('constraint-conflict', 'analysis-start', 'This collection already has an unfinished analysis. Resume or cancel it before starting another.')
    const predecessor = inheritedBudgetFrom ? this.get(inheritedBudgetFrom, actor) : undefined
    if (predecessor && (spec.input.continuationOf !== predecessor.id || ['created', 'running', 'pausing', 'cancelling'].includes(predecessor.status) || contentDigest(specOf(predecessor).config.limits) !== contentDigest(spec.config.limits) || taskTiming(specOf(predecessor)) !== taskTiming(spec))) throw new CuratorError('constraint-conflict', 'run-start', 'The continuation must retain its settled predecessor and frozen budget policy.')
    const initialBudget = predecessor ? dataOf(predecessor).budget : undefined
    const run = runSchema.parse({ schemaVersion: 1, profileId: actor.profileId, id, createdAt: now, kind: 'run', owner: actor.sessionId ? { kind: 'session', sessionId: actor.sessionId } : { kind: 'profile' }, revision: 1, status: 'created', stage: null, spec: toJson(spec), data: toJson({ attemptId: randomUUID(), attempts: 1, budget: new BudgetLedger(spec.config.limits, initialBudget, Date.now, taskTiming(spec), modelCallLimit(spec)).snapshot(), checkpoint: {}, counts: {}, warnings: [], resultIds: [], requestIds: [], ...(spec.kind === 'analyze' || spec.kind === 'search' && (spec.fixed.workflowExecution === true || spec.fixed.searchAgentBatch !== undefined) || (spec.input.workflow === 'wallpaper-v1' || spec.input.workflow === 'wallpaper-direct-v1') || spec.fixed.wallpaperLearning === true ? { autoResume: true } : {}) }) })
    await this.repository.commit({ aggregateId: `run:${id}`, expectedRevision: 0, operationId: id, request: run, records: [run], state: { runId: id, presentationUpdatedAt: now } })
    this.onCommitted?.(run)
    if (this.closed) {
      await this.update(id, old => ({ run: { ...old, status: 'cancelled' } }))
      throw new CuratorError('capability-unavailable', 'run-start', 'The plugin stopped while accepting this task.')
    }
    try { await this.enqueue(run, worker) }
    catch (error) { await this.update(id, old => ({ run: { ...old, status: 'failed', data: toJson({ ...dataOf(old), error: safeFailure(error) }) } })); throw error }
    await this.chains.get(id)
    return this.repository.get('run', id)!
  }
  private schedule(saved: RunRecord, worker: Worker): void {
    const controller = new AbortController(), spec = specOf(saved)
    const live: LiveRun = { run: saved, controller, pauseAdmissions: new AbortController(), command: undefined, completion: Promise.resolve({ status: 'completed' }) }
    this.live.set(saved.id, live)
    try {
      this.jobs.start({ kind: 'visual-curator', label: `Visual curator: ${spec.kind}`, ...(saved.owner.kind === 'session' ? { owner: brandString<SessionId>(saved.owner.sessionId) } : {}), outputLimitBytes: 16_384,
        run: handle => {
          live.completion = this.execute(saved.id, worker, handle, live)
          return { cancel: () => { live.command = 'cancel'; controller.abort() }, done: live.completion }
        },
      })
    } catch (error) { this.live.delete(saved.id); throw error }
  }
  private async execute(id: string, worker: Worker, handle: JobHandle, live: LiveRun): Promise<JobOutcome> {
    let activeLedger: BudgetLedger | undefined
    try {
      await this.update(id, old => {
        const data = dataOf(old), spec = specOf(old)
        // 排队时间不消耗新批次的执行窗口，恢复已有执行时保留原预算。
        const budget = unstartedLocalCrop(old, spec, data) ? new BudgetLedger(spec.config.limits, undefined, Date.now, taskTiming(spec), modelCallLimit(spec)).snapshot() : data.budget
        return { run: { ...old, status: 'running', data: toJson({ ...data, budget, jobId: handle.id }) } }
      })
      const saved = this.repository.get('run', id)!, spec = specOf(saved), ledger = new BudgetLedger(spec.config.limits, dataOf(saved).budget, Date.now, taskTiming(spec), modelCallLimit(spec))
      activeLedger = ledger
      const remaining = ledger.remainingTimeMs()
      const executionSignal = remaining === undefined ? live.controller.signal : AbortSignal.any([live.controller.signal, AbortSignal.timeout(Math.max(1, remaining))])
      // 暂停只撤回尚未受理的请求；已持久化预留的请求及其检查点继续使用执行信号。
      const admissionSignal = AbortSignal.any([executionSignal, live.pauseAdmissions.signal])
      const checkAdmission = () => {
        if (spec.kind === 'analyze' && this.repository.get('run', id)!.status === 'pausing') live.pauseAdmissions.abort()
        admissionSignal.throwIfAborted()
      }
      const save = async (stage: NonNullable<RunRecord['stage']>, patch: Partial<RunData> | ((data: RunData) => Partial<RunData>), records: CuratorRecord[] = [], beforeSave?: () => void) => {
        executionSignal.throwIfAborted(); beforeSave?.()
        await this.update(id, old => {
          executionSignal.throwIfAborted(); beforeSave?.()
          const current = dataOf(old)
          const data = { ...current, ...typeof patch === 'function' ? patch(current) : patch, budget: ledger.snapshot(), ...(this.process(old) ? { process: this.process(old) } : {}) }
          return { run: { ...old, stage, data: toJson(data) }, records }
        })
        const committed = this.repository.get('run', id)!
        handle.updateProgress(jobProgress(committed.stage, dataOf(committed).counts, spec.input.targetCount))
      }
      const ctx: WorkContext = {
        runId: id, signal: executionSignal, spec, ledger,
        current: () => this.repository.get('run', id)!, report: update => this.report(id, update),
        save, checkAdmission,
        request: async <T>(kind: 'vision' | 'search' | 'download', bundle: Json, work: (signal: AbortSignal, recordMetadata: (metadata: Json) => Promise<void>, previous?: PreviousRequestFailure) => Promise<T>, summarize?: (result: T) => Json, options?: { reservedVision?: boolean; delegatedVision?: boolean; skipSearchPageQuota?: boolean }): Promise<T> => {
          checkAdmission()
          // 用持久化的失败回执计算余量，服务重启不能重新获得同一批的重试次数。
          const digest = contentDigest(bundle)
          const currentData = dataOf(ctx.current()), savedMarker = requestSchema.shape.id.optional().safeParse(currentData.checkpoint.requestRetryAfterRequestId ?? currentData.checkpoint.analysisRetryAfterRequestId)
          if (!savedMarker.success) throw new CuratorError('reference-unavailable', 'analysis-resume', 'The saved continuation request is invalid.')
          const marker = savedMarker.data
          const markerIndex = marker === undefined ? -1 : currentData.requestIds.indexOf(marker)
          if (marker !== undefined && markerIndex < 0) throw new CuratorError('reference-unavailable', 'analysis-resume', 'The saved continuation request is unavailable.')
          const retryIds = marker === undefined ? undefined : new Set(currentData.requestIds.slice(markerIndex + 1))
          let previousFailure: PreviousRequestFailure | undefined
          const previousFailures = currentData.requestIds.flatMap(requestId => {
            const request = this.repository.get('request', requestId)
            if (!request || request.runId !== id) throw new CuratorError('reference-unavailable', 'request-history', 'A saved task request receipt is unavailable or belongs to another task.')
            if ((retryIds && !retryIds.has(request.id)) || request.requestDigest !== digest || request.state !== 'outcome-unknown') return []
            const parsed = z.object({ error: runDataSchema.shape.error.unwrap() }).safeParse(request.data)
            const diagnostics = z.object({ diagnostics: z.object({ issues: z.array(z.string()) }) }).safeParse(request.data)
            if (parsed.success && parsed.data.error.code !== 'cancelled') previousFailure = { requestId: request.id, code: parsed.data.error.code, issues: diagnostics.success ? diagnostics.data.diagnostics.issues : [] }
            return parsed.success && parsed.data.error.code !== 'cancelled' ? [parsed.data.error] : []
          })
          const prior = previousFailures.at(-1)
          if (prior && (!prior.retryable || previousFailures.length > spec.config.limits.maxRetryAttempts)) throw new MediaError(prior.code, prior.stage, prior.retryable, prior.safeMessage, prior.suggestedAction)
          for (let retry = previousFailures.length; ; retry++) {
            checkAdmission()
            if (retry > 0) {
              try { await waitForRetry(spec.config.limits.retryDelayMs * retry, undefined, { signal: admissionSignal }) }
              catch (error) { admissionSignal.throwIfAborted(); throw error }
            }
            const wallpaper = spec.input.workflow === 'wallpaper-v1' || spec.input.workflow === 'wallpaper-direct-v1'
            const concurrency = wallpaper ? wallpaperSettingsSchema.parse(spec.fixed.wallpaper).concurrency : this.capacity?.maxConcurrentRequests ?? spec.config.limits.maxConcurrentRequests
            const release = kind === 'vision' && !options?.delegatedVision ? await this.acquireVision(concurrency, admissionSignal) : () => {}
            try {
              checkAdmission()
              if (kind === 'search' && options?.skipSearchPageQuota) {
                if (ledger.deadlineExpired()) throw new CuratorError('budget-exhausted', 'budget', 'The saved task budget is exhausted.')
              } else if (!(kind === 'vision' && options?.reservedVision && (retry === 0 || options.delegatedVision))) {
                await ledger.reserve(kind)
              }
              if (retry > 0 && kind === 'vision' && spec.kind === 'analyze') {
                const previous = this.process(ctx.current())?.messages?.at(-1)
                ctx.report({ phase: previous?.kind === 'summary' ? 'summarizing' : 'analyzing', resetOutput: true, ...(previous ? { imageIds: previous.imageIds, ...(previous.batch !== undefined ? { batch: previous.batch } : {}) } : {}) })
              }
              const requestId = randomUUID(), stamp = new Date().toISOString()
              const request = requestSchema.parse({ schemaVersion: 1, profileId: saved.profileId, id: requestId, createdAt: stamp, kind: 'request', runId: id, state: 'reserved', requestDigest: contentDigest(bundle), data: bundle })
              await save(ctx.current().stage ?? 'planning', data => ({ requestIds: [...data.requestIds, requestId] }), [request], checkAdmission)
              // 使用实际预留记录关联响应，重试和恢复不能按批次数或返回顺序猜测归属。
              if (kind === 'vision' && spec.kind === 'analyze') ctx.report({ phase: this.process(ctx.current())?.phase ?? 'preparing', requestId: request.id })
              let metadata: Json | undefined
              const recordMetadata = async (value: Json) => {
                metadata = value
                await ctx.save(ctx.current().stage ?? 'planning', {}, [{ ...request, data: toJson({ ...typeof bundle === 'object' && bundle !== null && !Array.isArray(bundle) ? bundle : { bundle }, metadata }) }])
              }
              let completed: RecordOf<'request'> | undefined
              try {
                if (kind === 'vision') this.audit?.(saved, request)
                const result = await work(executionSignal, recordMetadata, previousFailure)
                executionSignal.throwIfAborted()
                const committed = { ...request, state: 'committed' as const, data: toJson({ bundle, output: summarize ? summarize(result) : result, ...(metadata === undefined ? {} : { metadata }) }) }
                completed = committed
                await ctx.save(ctx.current().stage ?? 'planning', {}, [committed])
                if (kind === 'vision') this.audit?.(saved, committed)
                return result
              } catch (error) {
                if (error instanceof CuratorError && error.code === 'storage-commit-failed') {
                  // 保存失败不能触发同一次外部调用重发；已返回的响应优先补存，未知结果保留原请求身份。
                  await this.update(id, old => ({ run: old, records: [completed ?? { ...request, state: 'outcome-unknown', data: toJson({ bundle, error: { code: 'storage-commit-failed', outcome: 'unknown' }, ...(metadata === undefined ? {} : { metadata }) }) }] }))
                  throw error
                }
                if (executionSignal.aborted) {
                  await this.update(id, old => ({ run: old, records: [{ ...request, state: 'outcome-unknown', data: toJson({ bundle, error: { code: 'cancelled', outcome: 'unknown' }, ...(metadata === undefined ? {} : { metadata }) }) }] }))
                  throw error
                }
                const failure = safeFailure(error)
                const diagnostics = error instanceof MediaError && error.diagnostics ? jsonSchema.safeParse(error.diagnostics) : undefined
                previousFailure = { requestId: request.id, code: failure.code, issues: error instanceof MediaError ? error.diagnostics?.issues ?? [] : [] }
                if (kind === 'vision' && spec.kind === 'analyze' && failure.retryable && retry < spec.config.limits.maxRetryAttempts) ctx.report({ phase: 'retrying' })
                await ctx.save(ctx.current().stage ?? 'planning', {}, [{ ...request, state: 'outcome-unknown', data: toJson({ bundle, error: failure, ...(metadata === undefined ? {} : { metadata }), ...(diagnostics?.success ? { diagnostics: diagnostics.data } : {}) }) }])
                if (!failure.retryable || retry >= spec.config.limits.maxRetryAttempts) throw error
              }
            } finally { release() }
          }
        },
      }
      const outcome = await worker(ctx)
      executionSignal.throwIfAborted()
      if (spec.kind === 'analyze') { checkAdmission(); this.report(id, { phase: 'completed' }) }
      await this.update(id, old => ({ run: { ...old, status: 'completed', stage: 'finalizing', outcome, data: toJson({ ...dataOf(old), ...(this.process(old) ? { process: this.process(old) } : {}) }) } }))
      await this.completeDownstream(id)
      return { status: 'completed', result: JSON.stringify({ runId: id, outcome }) }
    } catch (error) {
      const cancelled = live.controller.signal.aborted || live.pauseAdmissions.signal.aborted && error === live.pauseAdmissions.signal.reason
      if (!cancelled && (error instanceof CuratorError && error.code === 'budget-exhausted' || activeLedger?.deadlineExpired())) {
        if (specOf(this.repository.get('run', id)!).kind === 'analyze') this.report(id, { phase: 'failed' })
        await this.update(id, old => ({ run: { ...old, status: 'completed', outcome: 'budget-exhausted', data: toJson({ ...dataOf(old), ...(this.process(old) ? { process: this.process(old) } : {}), warnings: [...dataOf(old).warnings, 'Task budget exhausted; committed results remain available.'] }) } }))
        await this.completeDownstream(id)
        return { status: 'completed', result: JSON.stringify({ runId: id, outcome: 'budget-exhausted' }) }
      }
      this.report(id, { phase: cancelled ? live.command === 'pause' ? 'paused' : live.command === 'interrupt' ? 'interrupted' : 'cancelled' : 'failed' })
      await this.update(id, old => ({ run: { ...old, status: cancelled ? live.command === 'pause' ? 'paused' : live.command === 'interrupt' ? 'interrupted' : 'cancelled' : 'failed', data: toJson({ ...dataOf(old), ...(live.command === 'cancel' ? { autoResume: false } : {}), process: this.process(old), ...(cancelled ? {} : { error: safeFailure(error) }) }) } }))
      return { status: cancelled ? 'killed' : 'failed', detail: cancelled ? live.command ?? 'cancelled' : safeFailure(error).code }
    } finally {
      this.live.delete(id); this.processes.delete(id); this.processLimits.delete(id); this.stopIntents.delete(id)
      const settled = this.repository.get('run', id)
      if (!this.closed && settled && ['completed', 'failed', 'cancelled'].includes(settled.status)) await this.onSettled?.(settled)
      await this.drain()
    }
  }
  private async completeDownstream(id: string): Promise<void> {
    if (!this.onCompleted) return
    try { await this.onCompleted(this.repository.get('run', id)!) }
    catch (error) { const failure = safeFailure(error); await this.update(id, old => ({ run: { ...old, data: toJson({ ...dataOf(old), checkpoint: { ...dataOf(old).checkpoint, postProcessingFailure: toJson(failure) }, warnings: [...dataOf(old).warnings, `Post-processing requires attention: ${failure.code}.`] }) } })) }
  }
  /** Control execution; settled cancellation requires an explicit owning-workflow policy.
   * @param id Authorized task. @param command Requested lifecycle action. @param actor Current owner.
   * @param worker Existing worker used only for resume. @param wait Whether to await active cancellation.
   * @param cancelSettled Optional permission rechecked against committed state under the serialized writer.
   * @returns The committed task, preserving all previous checkpoints and result records.
   */
  async control(id: string, command: 'pause' | 'resume' | 'cancel', actor: DomainActor, worker?: Worker, wait = true, cancelSettled?: (run: RunRecord) => boolean): Promise<RunRecord> {
    const run = this.get(id, actor)
    if (command === 'resume' && run.status === 'completed') {
      const pending = this.completionReplays.get(id)
      if (pending) return pending
      // 完成回调可创建下游 Run，不能持有全局 Run 受理锁等待它。
      const work = this.controlNow(id, command, actor, worker, wait, cancelSettled).finally(() => this.completionReplays.delete(id))
      this.completionReplays.set(id, work)
      return work
    }
    if (command === 'cancel') {
      this.stopIntents.add(id)
      const replay = this.completionReplays.get(id)
      if (wait && replay) await Promise.allSettled([replay])
    }
    if (command !== 'resume') return this.controlNow(id, command, actor, worker, wait, cancelSettled)
    const task = this.admissions.then(() => this.controlNow(id, command, actor, worker, wait, cancelSettled))
    this.admissions = task.then(() => {}, () => {})
    return task
  }
  /** Extend an exhausted search's download allowance after an explicit owner action; all matching inputs and receipts remain.
   * @param id Completed search with saved partial results.
   * @param maxDownloadBytes Owner-selected higher limit from validated configuration.
   * @param actor Authorized profile owner, including the source Session when required.
   * @param worker Existing search worker.
   * @returns The same Run after its preserved checkpoint is queued again.
   */
  extendSearchDownloads(id: string, maxDownloadBytes: number, actor: DomainActor, worker: Worker): Promise<RunRecord> {
    const work = this.admissions.then(async () => {
      const run = this.get(id, actor), spec = specOf(run)
      if (actor.kind !== 'human' || spec.kind !== 'search' || run.status !== 'completed' || run.outcome !== 'budget-exhausted') throw new CuratorError('constraint-conflict', 'search-download-continuation', 'Choose an exhausted search owned by this profile.')
      if (dataOf(run).budget.downloadBytes < spec.config.limits.maxDownloadBytes) throw new CuratorError('constraint-conflict', 'search-download-continuation', 'This search stopped at another resource limit; its download allowance was not exhausted.')
      if (maxDownloadBytes <= spec.config.limits.maxDownloadBytes) throw new CuratorError('configuration-required', 'search-download-continuation', 'Increase the download allowance in image settings before continuing. Saved matches and matching requirements remain unchanged.')
      if (this.closed || this.stopIntents.has(id)) throw new CuratorError('cancelled', 'search-download-continuation', 'The search is stopping.')
      const config = { ...spec.config, limits: { ...spec.config.limits, maxDownloadBytes } }
      const next = { ...spec, config, specDigest: contentDigest({ kind: spec.kind, config, input: spec.input, fixed: spec.fixed }) }
      await this.update(id, old => {
        if (old.status !== 'completed' || old.outcome !== 'budget-exhausted' || this.stopIntents.has(id)) throw new CuratorError('revision-conflict', 'search-download-continuation', 'Refresh the search before extending its download allowance.')
        const data = dataOf(old)
        const retryAfterRequestId = data.requestIds.at(-1)
        return { run: { ...old, status: 'created', outcome: undefined, spec: toJson(next), data: toJson({ ...data, attempts: data.attempts + 1, attemptId: randomUUID(), autoResume: true,
          checkpoint: { ...data.checkpoint, ...(retryAfterRequestId ? { requestRetryAfterRequestId: retryAfterRequestId } : {}) },
          warnings: [...data.warnings, `Owner extended download allowance from ${spec.config.limits.maxDownloadBytes} to ${maxDownloadBytes} bytes; prior usage and matching inputs are retained.`] }) } }
      })
      await this.enqueue(this.get(id, actor), worker)
      return this.get(id, actor)
    })
    this.admissions = work.then(() => {}, () => {})
    return work
  }
  /** Append a safe post-processing warning through the owning serialized Run writer.
   * @param id Authorized task.
   * @param actor Authenticated caller.
   * @param warning Safe diagnostic code or description.
   * @returns Completion after the warning is durable.
   */
  async addWarning(id: string, actor: DomainActor, warning: string): Promise<void> {
    this.get(id, actor)
    await this.update(id, old => ({ run: { ...old, data: toJson({ ...dataOf(old), warnings: [...new Set([...dataOf(old).warnings, warning])] }) } }))
  }
  private async controlNow(id: string, command: 'pause' | 'resume' | 'cancel', actor: DomainActor, worker?: Worker, wait = true, cancelSettled?: (run: RunRecord) => boolean): Promise<RunRecord> {
    const run = this.get(id, actor), live = this.live.get(id)
    if (command === 'resume') {
      const spec = specOf(run)
      if (['created', 'running', 'pausing', 'cancelling'].includes(run.status)) return run
      if (run.status === 'completed') {
        if (spec.kind !== 'search') throw new CuratorError('invalid-input', 'run-resume', 'Only a completed search can retry its downstream handoff.')
        if (runContinuation(run, this.repository.listIn(runAggregateId(this.repository, run.id), 'request')).reason === 'storage-restart') throw new CuratorError('storage-commit-failed', 'run-resume', 'Reopen the Host to verify storage before retrying the downstream handoff.')
        try { await this.onCompleted?.(run) }
        catch (error) {
          await this.update(id, old => ({ run: { ...old, data: toJson({ ...dataOf(old), checkpoint: { ...dataOf(old).checkpoint, postProcessingFailure: toJson(safeFailure(error)) } }) } }))
          throw error
        }
        if (dataOf(run).checkpoint.postProcessingFailure === undefined) return run
        await this.update(id, old => {
          const data = dataOf(old), { postProcessingFailure: _failure, ...checkpoint } = data.checkpoint
          return { run: { ...old, data: toJson({ ...data, checkpoint, warnings: data.warnings.filter(value => !value.startsWith('Post-processing requires attention:')) }) } }
        })
        return this.get(id, actor)
      }
      if (spec.kind === 'analyze' && this.repository.some('run', other => other.id !== id && specOf(other).kind === 'analyze' && specOf(other).input.styleId === spec.input.styleId && ['created', 'running', 'pausing', 'cancelling'].includes(other.status))) throw new CuratorError('constraint-conflict', 'resume', 'This collection already has an active analysis.')
      const continuation = runContinuation(run, this.repository.listIn(runAggregateId(this.repository, run.id), 'request'))
      if (!continuation.allowed) throw new CuratorError(['deadline', 'vision-limit'].includes(continuation.reason) ? 'budget-exhausted' : 'invalid-input', 'run-resume', `This task cannot continue (${continuation.reason}). Saved inputs and results remain available.`)
      if (!worker || this.closed || this.stopIntents.has(id)) throw new CuratorError('invalid-input', 'resume', 'Only an unfinished recoverable task can resume.')
      let resumed = false
      await this.update(id, old => {
        if (!runContinuation(old, this.repository.listIn(runAggregateId(this.repository, old.id), 'request')).allowed || this.stopIntents.has(id)) return { run: old }
        resumed = true
        const { error: previousError, ...data } = dataOf(old)
        // 显式重试失败分析可获得新的单批重试窗口；原总额度、期限与回执均保留。
        const retryAfterRequestId = old.status === 'failed' ? data.requestIds.at(-1) : undefined
        return { run: { ...old, status: 'created', data: toJson({ ...data, ...(spec.kind === 'analyze' || spec.kind === 'search' || (spec.input.workflow === 'wallpaper-v1' || spec.input.workflow === 'wallpaper-direct-v1') || spec.fixed.wallpaperLearning === true ? { autoResume: true, ...(retryAfterRequestId ? { checkpoint: { ...data.checkpoint, ...(spec.kind === 'analyze' ? { analysisRetryAfterRequestId: retryAfterRequestId } : { requestRetryAfterRequestId: retryAfterRequestId }) } } : {}) } : previousError ? { error: previousError } : {}), attempts: data.attempts + 1, attemptId: randomUUID() }) } }
      })
      if (!resumed || this.stopIntents.has(id)) return this.get(id, actor)
      await this.enqueue(this.repository.get('run', id)!, worker)
    } else if (command === 'cancel' && cancelSettled && ['completed', 'failed'].includes(run.status)) {
      try {
        await this.update(id, old => ({ run: ['completed', 'failed'].includes(old.status) && cancelSettled(old)
          ? { ...old, status: 'cancelled', data: toJson({ ...dataOf(old), autoResume: false }) } : old }))
        const controlled = this.get(id, actor)
        if (controlled.status === 'cancelled' && live) {
          live.command = 'cancel'; live.controller.abort()
          if (wait) await live.completion
        }
        return this.get(id, actor)
      } finally { this.stopIntents.delete(id) }
    } else if (live) {
      // 取消是终止意图；迟到的暂停不能把它降为可恢复的任务。
      if (command === 'pause' && (this.stopIntents.has(id) || live.command === 'cancel' || run.status === 'cancelling')) return run
      const previousCommand = live.command
      live.command = command
      try { await this.update(id, old => ({ run: ['completed', 'failed', 'cancelled'].includes(old.status) ? old : { ...old, status: command === 'pause' ? 'pausing' : 'cancelling', data: toJson({ ...dataOf(old), autoResume: false }) } })) }
      catch (error) { if (live.command === command) live.command = previousCommand; throw error }
      if (command === 'pause' && specOf(run).kind === 'analyze') live.pauseAdmissions.abort()
      else live.controller.abort()
      if (wait) await live.completion
    } else if (command === 'pause' && run.status === 'created' && this.queued.has(id)) {
      const queuedWorker = this.queued.get(id)!
      // 排队任务还没有 AbortController；先移出调度，暂停写入失败时恢复等待项。
      this.queued.delete(id)
      try { await this.update(id, old => ({ run: old.status !== 'created' || this.stopIntents.has(id) ? old : { ...old, status: 'paused', data: toJson({ ...dataOf(old), autoResume: false }) } })) }
      catch (error) {
        if (!this.closed && !this.stopIntents.has(id) && this.repository.get('run', id)?.status === 'created') { this.queued.set(id, queuedWorker); await this.drain() }
        throw error
      }
    } else if (command === 'cancel' && ['paused', 'interrupted', 'created'].includes(run.status)) {
      this.queued.delete(id)
      this.report(id, { phase: 'cancelled' })
      await this.update(id, old => ({ run: { ...old, status: 'cancelled', data: toJson({ ...dataOf(old), autoResume: false, process: this.process(old) }) } }))
      this.processes.delete(id)
      this.processLimits.delete(id)
      this.stopIntents.delete(id)
      if (!this.closed) await this.onSettled?.(this.get(id, actor))
    }
    else if (command === 'cancel' && ['cancelled', 'completed', 'failed'].includes(run.status)) { this.stopIntents.delete(id); return run }
    else throw new CuratorError('invalid-input', 'run-control', 'This task is not active.')
    return this.get(id, actor)
  }
  async dispose(): Promise<void> {
    this.closed = true
    await this.admissions
    await this.drainTail
    for (const id of this.queued.keys()) await this.update(id, old => ({ run: { ...old, status: 'interrupted', data: toJson({ ...dataOf(old), process: this.process(old) }) } }))
    this.queued.clear()
    const live = [...this.live.entries()]
    for (const [id, task] of live) {
      const spec = specOf(this.repository.get('run', id)!)
      if (task.command !== 'cancel' && task.command !== 'pause') task.command = ['analyze', 'search'].includes(spec.kind) || spec.input.workflow === 'wallpaper-v1' || spec.input.workflow === 'wallpaper-direct-v1' ? 'interrupt' : 'cancel'
      task.controller.abort()
    }
    const settled = await Promise.allSettled(live.map(([, task]) => task.completion))
    const rejected = settled.filter((item): item is PromiseRejectedResult => item.status === 'rejected')
    if (rejected.length) throw new AggregateError(rejected.map(item => item.reason), 'Task shutdown could not persist every terminal state.')
  }
}
