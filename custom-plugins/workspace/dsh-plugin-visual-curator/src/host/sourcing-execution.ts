/** Request-owned sourcing output capture and owner-scoped durable projections. */
import * as z from 'zod'
import { randomUUID } from 'node:crypto'
import type { DomainRepository } from '../domain/repository.ts'
import { MediaError } from '../media/errors.ts'
import type { VisionRequestDescriptor } from '../media/vision.ts'
import type { VisionDelta } from '../media/vision-stream.ts'
import { CuratorError } from '../shared/errors.ts'
import type { Json } from '../shared/model.ts'
import { sourcingExecutionRequestIdSchema, sourcingExecutionSummarySchema, type SourcingExecutionDetail, type SourcingExecutionSummary } from '../shared/sourcing-execution.ts'
import type { SourcingRun, SourcingStage, SourcingExecutionOperation } from '../shared/sourcing.ts'
import type { CuratorConfig } from './config.ts'
import { safeFailure, toJson } from './runtime.ts'

const requestPrefix = 'sourcing:request:'
const currentSummaryFields = sourcingExecutionSummarySchema.omit({ hasReasoning: true, hasResponse: true, historical: true }).strip()
const legacyFields = z.object({ createdAt: z.iso.datetime(), attempt: z.number().int().nonnegative().default(0), issue: z.string().optional() })
const legacyDescriptor = z.object({ operation: z.literal('sourcing-review'), images: z.array(z.object({ imageVersionId: z.string().min(1), role: z.enum(['preview', 'original', 'final']) })).min(1) })

type ExecutionRun = Omit<SourcingRun, 'candidates'> & { candidates: Array<SourcingRun['candidates'][number] & { imageId?: string | undefined }> }
type Owner = { runId: SourcingRun['id']; candidateId: SourcingRun['candidates'][number]['id']; imageVersionId: string; label: string; stage: SourcingStage }
type Execution = {
  schemaVersion: 2; requestId: string; descriptor: Json; attempt: number; createdAt: string
  status: SourcingExecutionSummary['status']; completedAt?: string; elapsedMs?: number; issue?: string
  runId?: Owner['runId']; candidateId?: Owner['candidateId']; imageVersionId?: string; label?: string; stage?: SourcingExecutionSummary['stage']
  kind?: SourcingExecutionSummary['kind']; operation?: SourcingExecutionOperation
  predecessorRequestId?: string; metadata?: Json; reasoning: string; response: string; result?: Json
  outputRecorded: boolean; truncated: boolean; diagnostics?: { issues: readonly string[]; rawTextPreview: string }
}
type Save = (key: string, state: unknown) => Promise<void>

function object(value: unknown): value is Record<string, unknown> { return value !== null && typeof value === 'object' && !Array.isArray(value) }
function text(value: unknown): string { return typeof value === 'string' ? value : '' }

function safeRequest(value: Json): Json {
  if (typeof value === 'string') return value.replace(/data:[^\s"']*;base64,[A-Za-z0-9+/=]+/giu, '[image bytes omitted]')
  if (Array.isArray(value)) return value.map(safeRequest)
  if (value === null || typeof value !== 'object') return value
  return Object.fromEntries(Object.entries(value).filter(([key, item]) => {
    const field = key.replace(/[-_]/gu, '')
    return !/^(?:authorization|proxyauthorization|cookies?|setcookie|apikey|accesstoken|refreshtoken|password|secret|credentials?|credentialref|base64|data)$/iu.test(field) && !(field.toLowerCase() === 'bytes' && typeof item !== 'number')
  }).map(([key, item]) => [key, safeRequest(item)]))
}

/** Per-request live text is checkpointed only at awaited provider metadata and settlement. */
export class SourcingExecutions {
  private readonly live = new Map<string, Execution>()
  private readonly latest = new Map<string, NonNullable<SourcingRun['activity']>>()
  private readonly followers = new Map<string, Set<() => void>>()

  private publish(requestId: string): void {
    for (const receive of this.followers.get(requestId) ?? []) receive()
  }

  /** @param repository Profile-owned request and image manifests. @param save Ordered durable snapshot writer. @param config Current read limits and polling interval. */
  constructor(private readonly repository: DomainRepository, private readonly save: Save, private readonly config: () => CuratorConfig) {}

  /** @param descriptor Exact safe model descriptor. @param attempt Zero-based parser repair attempt. @param config Frozen capture limits. @param owner Candidate association, absent for non-run operations. @param predecessorRequestId Previous failed request, absent for the first attempt. @returns Request-local callbacks and awaited terminal checkpoints. */
  async start(descriptor: VisionRequestDescriptor, attempt: number, config: CuratorConfig, owner?: Owner, predecessorRequestId?: string) {
    const entry: Execution = {
      schemaVersion: 2, requestId: descriptor.requestId, descriptor: safeRequest(toJson(descriptor)), attempt,
      createdAt: new Date().toISOString(), status: 'running', kind: 'model', ...(owner ?? {}),
      ...(predecessorRequestId ? { predecessorRequestId } : {}), reasoning: '', response: '', outputRecorded: false, truncated: false,
    }
    const key = requestPrefix + entry.requestId
    let preview = '', contentKind: 'reasoning' | 'response' | undefined
    const touch = (phase: NonNullable<SourcingRun['activity']>['phase'], delta = '') => {
      if (!owner) return
      if (delta) {
        const nextKind = phase === 'reasoning' ? 'reasoning' : 'response'
        if (contentKind !== nextKind) preview = ''
        contentKind = nextKind
        preview = `${preview}${delta}`.replace(/\s+/gu, ' ').slice(-config.limits.sourcingActivityPreviewChars)
      }
      this.latest.set(owner.runId, { phase, text: preview.trim(), updatedAt: new Date().toISOString(), requestId: sourcingExecutionRequestIdSchema.parse(entry.requestId), activeRequests: 0, ...(contentKind ? { contentKind } : {}) })
    }
    const checkpoint = async () => { await this.save(key, entry) }
    this.live.set(entry.requestId, entry)
    touch('waiting')
    try { await checkpoint() } catch (error) { this.live.delete(entry.requestId); throw error }
    const append = (field: 'reasoning' | 'response', value: string) => {
      const available = Math.max(0, config.limits.sourcingExecutionMaxTextChars - entry.reasoning.length - entry.response.length)
      entry[field] += value.slice(0, available)
      if (value.length > available) entry.truncated = true
    }
    const settle = async (status: Execution['status']) => {
      entry.status = status
      entry.completedAt = new Date().toISOString()
      entry.elapsedMs = Math.max(0, Date.parse(entry.completedAt) - Date.parse(entry.createdAt))
      touch('saving')
      try { await checkpoint() } finally { this.live.delete(entry.requestId); this.publish(entry.requestId) }
    }
    return {
      onOutput: (delta: VisionDelta) => {
        if (entry.status !== 'running') return
        entry.outputRecorded = true
        if (delta.reasoning !== undefined) { append('reasoning', delta.reasoning); touch('reasoning', delta.reasoning) }
        if (delta.content !== undefined) { append('response', delta.content); touch('responding', delta.content) }
        this.publish(entry.requestId)
      },
      onMetadata: async (metadata: Json) => { entry.metadata = safeRequest(metadata); await checkpoint(); this.publish(entry.requestId) },
      complete: async (result: unknown) => { entry.result = toJson(result); await settle('complete') },
      fail: async (error: unknown, cancelled: boolean) => {
        entry.issue = cancelled ? 'cancelled' : safeFailure(error).code
        const diagnostics = error instanceof MediaError ? error.diagnostics : undefined
        const raw = diagnostics?.modelOutput
        if (object(raw) && typeof raw.rawText === 'string' && !entry.response.length) {
          entry.outputRecorded = true
          append('response', raw.rawText)
        }
        if (diagnostics) entry.diagnostics = {
          issues: diagnostics.issues,
          rawTextPreview: (object(raw) && typeof raw.rawText === 'string' ? raw.rawText : JSON.stringify(raw) ?? '').slice(0, config.limits.maxExportPreviewChars),
        }
        await settle(cancelled ? 'cancelled' : 'error')
      },
    }
  }

  /** @param run Task performing the operation. @param operation Stable action identity. @param input Safe input fields without image bytes or credentials. @param signal Action lifetime. @param work Actual action whose outcome is recorded. @param summarize Result projection without binary content. @param candidate Image association when the action belongs to one candidate. @returns The actual action result after its terminal record is saved. */
  async trackOperation<T>(run: Pick<SourcingRun, 'id'>, operation: SourcingExecutionOperation, input: Json, signal: AbortSignal, work: () => Promise<T>, summarize: (result: T) => Json, candidate?: SourcingRun['candidates'][number]): Promise<T> {
    const requestId = randomUUID(), createdAt = new Date().toISOString()
    const stage = operation.startsWith('search-') ? 'retrieval' : operation === 'load-references' ? 'references' : 'download'
    const entry: Execution = {
      schemaVersion: 2, requestId, runId: run.id, kind: 'operation', operation, stage, label: candidate?.name ?? '',
      ...(candidate ? { candidateId: candidate.id } : {}), descriptor: { operation }, metadata: { request: safeRequest(input) },
      attempt: 0, createdAt, status: 'running', reasoning: '', response: '', outputRecorded: false, truncated: false,
    }
    const key = requestPrefix + requestId
    const touch = () => this.latest.set(run.id, { phase: 'operating', text: '', updatedAt: new Date().toISOString(), requestId: sourcingExecutionRequestIdSchema.parse(requestId), activeRequests: 0, contentKind: 'operation', operation, operationStatus: entry.status === 'interrupted' ? 'error' : entry.status })
    this.live.set(requestId, entry)
    touch()
    try {
      await this.save(key, entry)
      signal.throwIfAborted()
      const result = await work()
      signal.throwIfAborted()
      entry.result = safeRequest(summarize(result))
      entry.status = 'complete'
      return result
    } catch (error) {
      entry.status = signal.aborted ? 'cancelled' : 'error'
      entry.issue = signal.aborted ? 'cancelled' : safeFailure(error).code
      throw error
    } finally {
      entry.completedAt = new Date().toISOString()
      entry.elapsedMs = Math.max(0, Date.parse(entry.completedAt) - Date.parse(createdAt))
      touch()
      try { await this.save(key, entry) } finally { this.live.delete(requestId); this.publish(requestId) }
    }
  }

  /** @param run Task whose terminal status owns the displayed execution phase. @returns Compact latest real output and the task's current request count. */
  activity(run: Pick<SourcingRun, 'id' | 'status' | 'createdAt' | 'activity'>): NonNullable<SourcingRun['activity']> {
    const latest = this.latest.get(run.id) ?? run.activity ?? { phase: 'searching', text: '', updatedAt: run.createdAt, activeRequests: 0 }
    const activeRequests = run.status === 'running' ? [...this.live.values()].filter(entry => entry.runId === run.id && entry.status === 'running' && entry.kind !== 'operation').length : 0
    return { ...latest, phase: run.status === 'running' ? latest.phase : run.status, activeRequests }
  }

  /** @param runId Settled task whose compact final activity is now persisted on the run. */
  releaseRun(runId: string): void { this.latest.delete(runId) }

  /** Mark saved in-flight requests interrupted when no live owner survived the restart. */
  async reconcile(): Promise<void> {
    const interrupted = this.repository.projectManifestStates(requestPrefix, ({ aggregateId, state }) => object(state) && state.schemaVersion === 2 && state.status === 'running' && !this.live.has(text(state.requestId)) ? aggregateId : undefined)
    for (const key of interrupted) {
      if (!key) continue
      const saved = this.repository.manifestState(key)
      if (saved && object(saved.state)) await this.save(key, { ...saved.state, status: 'interrupted', issue: 'review-interrupted' })
    }
  }

  /** @param run Authorized task and exact current candidate image identities. @param args Owner list request. @returns Summary page without copying model input or output bodies. */
  list(run: ExecutionRun, args: Record<string, Json>) {
    const limits = this.config().limits
    const input = z.strictObject({ id: z.literal(run.id), kind: z.enum(['model', 'operation']).optional(), cursor: z.string().min(1).max(limits.maxClientRequestBytes).optional(), limit: z.number().int().positive().max(limits.maxCandidates).optional() }).parse(args)
    const summaries = this.repository.projectManifestStates(requestPrefix, ({ aggregateId, state }) => this.summary(this.live.get(aggregateId.slice(requestPrefix.length)) ?? state, aggregateId.slice(requestPrefix.length), run))
      .filter((entry): entry is SourcingExecutionSummary => entry !== undefined && (input.kind === undefined || entry.kind === input.kind))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.requestId.localeCompare(a.requestId))
    const previous = input.cursor === undefined ? -1 : summaries.findIndex(entry => entry.requestId === input.cursor)
    if (input.cursor !== undefined && previous < 0) throw new CuratorError('invalid-input', 'sourcing-execution', 'This request cursor is unavailable for the sourcing task.')
    const limit = input.limit ?? Math.min(limits.pageSize, limits.maxCandidates), start = previous + 1
    const requests = summaries.slice(start, start + limit)
    return { requests, nextCursor: start + requests.length < summaries.length ? requests.at(-1)!.requestId : null, pollIntervalMs: limits.processPollIntervalMs }
  }

  /** @param run Authorized task and exact current candidate image identities. @param requestId Request to read; another task's identity is unavailable. @returns Actual captured native request and separate raw output and parsed result. */
  read(run: ExecutionRun, requestId: string): SourcingExecutionDetail {
    const key = requestPrefix + requestId
    const found = this.repository.projectManifestStates(key, ({ aggregateId, state }) => {
      if (aggregateId !== key) return undefined
      const entry = this.live.get(requestId) ?? state, summary = this.summary(entry, requestId, run)
      if (!summary || !object(entry)) return undefined
      const metadata = entry.metadata === undefined ? undefined : safeRequest(toJson(entry.metadata))
      const request = object(metadata) ? metadata.request : undefined
      const current = entry.schemaVersion === 2
      return {
        ...summary, descriptor: safeRequest(toJson(entry.descriptor)), ...(metadata === undefined ? {} : { metadata }),
        ...(request === undefined ? {} : { request: toJson(request) }),
        reasoning: current ? text(entry.reasoning) : '', response: current ? text(entry.response) : '',
        ...(entry.result === undefined ? {} : { result: toJson(entry.result) }), outputRecorded: current && entry.outputRecorded === true, truncated: current && entry.truncated === true,
      }
    }).find(entry => entry !== undefined)
    if (!found) throw new CuratorError('reference-unavailable', 'sourcing-execution', 'This model request is unavailable for the sourcing task.')
    return found
  }

  /** @param run Authorized task. @param requestId Exact model or operation request. @param signal Request and profile lifetime. @returns SSE with at most one queued snapshot and one coalesced update; a terminal snapshot precedes EOF. */
  follow(run: ExecutionRun, requestId: string, signal: AbortSignal): Response {
    signal.throwIfAborted()
    this.read(run, requestId)
    const encoder = new TextEncoder()
    let pending = true, closed = false, scheduled = false
    let controller: ReadableStreamDefaultController<Uint8Array>
    const cleanup = () => {
      closed = true
      const listeners = this.followers.get(requestId)
      listeners?.delete(receive)
      if (!listeners?.size) this.followers.delete(requestId)
      signal.removeEventListener('abort', abort)
    }
    const abort = () => { if (!closed) { cleanup(); controller.close() } }
    const flush = () => {
      scheduled = false
      if (closed || !pending || (controller.desiredSize ?? 0) <= 0) return
      pending = false
      try {
        const detail = this.read(run, requestId)
        controller.enqueue(encoder.encode(`data: ${JSON.stringify({ detail })}\n\n`))
        if (detail.status !== 'running') { cleanup(); controller.close() }
      } catch (error) {
        cleanup()
        controller.error(error)
      }
    }
    const receive = () => {
      if (closed) return
      pending = true
      if (!scheduled) { scheduled = true; queueMicrotask(flush) }
    }
    const body = new ReadableStream<Uint8Array>({
      start: stream => {
        controller = stream
        if (signal.aborted) { abort(); return }
        const listeners = this.followers.get(requestId) ?? new Set<() => void>()
        listeners.add(receive)
        this.followers.set(requestId, listeners)
        signal.addEventListener('abort', abort, { once: true })
        flush()
      },
      pull: flush,
      cancel: cleanup,
    })
    return new Response(body, { headers: { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'private, no-store', 'x-accel-buffering': 'no' } })
  }

  private summary(value: unknown, requestId: string, run: ExecutionRun): SourcingExecutionSummary | undefined {
    if (!object(value)) return undefined
    if (value.schemaVersion === 2) {
      if (value.runId !== run.id || value.requestId !== requestId) return undefined
      const stored = currentSummaryFields.parse(value)
      return {
        ...stored, status: stored.status === 'running' && !this.live.has(requestId) ? 'interrupted' : stored.status,
        ...(stored.status === 'running' && this.live.has(requestId) ? { elapsedMs: Math.max(0, Date.now() - Date.parse(stored.createdAt)) } : {}),
        hasReasoning: text(value.reasoning).length > 0, hasResponse: text(value.response).length > 0, historical: false,
      }
    }
    if (value.schemaVersion !== 1) return undefined
    const descriptor = legacyDescriptor.safeParse(value.descriptor)
    if (!descriptor.success) return undefined
    const image = descriptor.data.images[0]!
    if (image.role === 'final') return undefined
    const ownership = this.repository.manifestState(`sourcing:image:${image.imageVersionId}`)?.state
    if (!object(ownership) || ownership.runId !== run.id) return undefined
    const candidate = run.candidates.find(item => item.imageId === image.imageVersionId), saved = legacyFields.parse(value)
    return sourcingExecutionSummarySchema.parse({
      requestId, runId: run.id, ...(candidate ? { candidateId: candidate.id } : {}), imageVersionId: image.imageVersionId,
      label: candidate?.name ?? image.imageVersionId, stage: image.role, createdAt: saved.createdAt, attempt: saved.attempt,
      status: saved.issue === 'cancelled' ? 'cancelled' : saved.issue ? 'error' : value.result === undefined ? 'interrupted' : 'complete',
      ...(saved.issue ? { issue: saved.issue } : {}), hasReasoning: false, hasResponse: false, historical: true,
    })
  }
}
