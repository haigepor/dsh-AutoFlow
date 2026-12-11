/** Public LLM route backed by per-account native Codex adapters and the shared account pool. */
import { LlmAdapter, LlmError, resolveRetryPolicy, type GenerateOptions, type LlmModelInfo, type LlmResolvedModelInfo, type PreparedAdapterCall, type StreamChunk, type ProviderRequestId, type ServiceTierId, type NativeWebSearchRequest, type NativeWebSearchResult } from '@deepseek-ai/dsh-llm'
import { brandString } from '@deepseek-ai/dsh-brand'
import { PiAiAdapter, type ResolvedPiAiProviderProfile } from '@deepseek-ai/dsh-llm-pi-ai'
import type { CodexAccounts } from '../accounts/index.ts'
import type { AccountLease, PoolAdapterOptions } from '../accounts/types.ts'
import { nativeRequest, wrapReplay } from './replay.ts'
import { AccountError } from '../accounts/index.ts'
import { AccountRejected } from '../accounts/record.ts'
import { selectableServiceTiers, type CodexSelectableServiceTier, type CodexModelSnapshot } from '../models.ts'
import type { StreamOptions } from '@earendil-works/pi-ai'
import { requestImageDimensions, type ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'

function deferred<T>() {
  let resolve: (value: T) => void = () => {}, reject: (error: unknown) => void = () => {}
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}

class UnstartedRefusal extends Error {
  constructor(readonly accountKey: string, readonly finish: Extract<StreamChunk, { type: 'finish' }>) { super('The account refused before model output.') }
}

class NativeRefusal extends Error {
  constructor(readonly refusal: AccountRejected, readonly finish: Extract<StreamChunk, { type: 'finish' }>) { super(refusal.message) }
}

/** Describe only capabilities available on every account captured for this request. */
export function commonCapabilities(models: readonly LlmResolvedModelInfo[], provider: string): LlmResolvedModelInfo {
  const reference = models[0]
  if (!reference) throw new LlmError('订阅账号没有可用的模型快照。', 'UNKNOWN_MODEL')
  const modalities = models.every(model => model.inputModalities !== undefined)
    ? reference.inputModalities?.filter(modality => models.every(model => model.inputModalities?.includes(modality))) : undefined
  const context = models.every(model => model.context !== undefined) ? { contextWindow: Math.min(...models.map(model => model.context!.contextWindow)) } : undefined
  const maxTokens = models.every(model => model.defaultMaxTokens !== undefined) ? Math.min(...models.map(model => model.defaultMaxTokens!)) : undefined
  const efforts = reference.reasoning?.efforts.filter(effort => models.every(model => model.reasoning?.efforts.some(other => other.id === effort.id)))
  const defaultEffort = reference.reasoning?.defaultEffort
  const reasoning = efforts?.length ? { efforts, ...(defaultEffort !== undefined && efforts.some(effort => effort.id === defaultEffort)
    && models.every(model => model.reasoning?.defaultEffort === defaultEffort) ? { defaultEffort } : {}) } : undefined
  return { provider, id: reference.id, name: reference.name, nativeWebSearch: models.every(model => model.nativeWebSearch === true),
    ...(modalities === undefined ? {} : { inputModalities: modalities }), ...(context === undefined ? {} : { context }),
    ...(maxTokens === undefined ? {} : { defaultMaxTokens: maxTokens }), ...(reasoning === undefined ? {} : { reasoning }),
    ...(models.every(model => model.systemPromptUpdate === 'in-history') ? { systemPromptUpdate: 'in-history' } : {}),
    ...(models.every(model => model.toolUpdate !== undefined) ? { toolUpdate: models.every(model => model.toolUpdate === 'in-history') ? 'in-history' : 'addition-only' } : {}) }
}

/** Common native capabilities freeze at prepare; stream selects a sticky account from that generation. */
export class CodexPoolAdapter extends LlmAdapter {
  private readonly retryPolicy = resolveRetryPolicy({ mode: 'normal', maxRetries: 0 }, 'codex-subscription')
  private readonly config: PoolAdapterOptions

  constructor(private readonly accounts: CodexAccounts, options: PoolAdapterOptions) { super(); this.config = { ...options } }

  override providerInfo(provider: string) { this.check(provider); return { id: provider, name: this.config.displayName } }
  override providerRetryPolicy(provider: string) { this.check(provider); return this.retryPolicy }
  override imageRequestTarget(provider: string, _model: string, image: ImageAttachmentRef) {
    this.check(provider)
    const maxImageBytes = Math.min(this.config.requestImageMaxBytes, Math.floor(this.config.maxRequestImageBytes / this.config.requestImageBudgetCount / 4) * 3)
    return { ...requestImageDimensions(image.width, image.height, this.config.requestImagePixelBudget), maxImageBytes, imageTargetBytes: maxImageBytes }
  }

  private check(provider: string): void {
    if (provider !== this.config.provider) throw new LlmError('订阅适配器不拥有该 provider。', 'NO_ADAPTER')
  }

  private inner(accountKey: string, snapshot: CodexModelSnapshot, baseModelId: string, onRefusal?: (failure: AccountRejected) => void, nativeSearch = false, tiers?: readonly CodexSelectableServiceTier[]): PiAiAdapter {
    const native = this.accounts.nativeFor(accountKey)
    const upstream = onRefusal === undefined ? native.provider : native.providerWithRefusal(onRefusal)
    const models = snapshot.models.map(model => Object.freeze({ ...model, baseUrl: this.config.baseUrl }))
    const configuredServiceTiers = tiers === undefined ? undefined : new Map(snapshot.views.map(view => [view.id, { tiers }] as const))
    const profile: ResolvedPiAiProviderProfile = { provider: 'openai-codex', displayName: this.config.displayName,
      baseURL: this.config.baseUrl, piProvider: { ...upstream, baseUrl: this.config.baseUrl,
        getModels: () => models, getAllModels: () => models,
        stream: (model, context, options) => {
          const common: StreamOptions | undefined = options
          return upstream.stream({ ...model, api: 'openai-codex-responses', id: baseModelId }, context, common)
        },
        streamSimple: (model, context, options) => upstream.streamSimple({ ...model, api: 'openai-codex-responses', id: baseModelId }, context, options) },
      transport: 'sse', timeoutMs: this.config.timeoutMs, streamIdleTimeoutMs: this.config.streamIdleTimeoutMs,
      headers: { originator: 'codex_cli_rs', 'User-Agent': `codex_cli_rs/${this.accounts.options.clientVersion}` },
      maxRequestImageBytes: this.config.maxRequestImageBytes, requestImagePixelBudget: this.config.requestImagePixelBudget,
      maxRequestImages: this.config.maxRequestImages, imageOffloadCountQuantum: this.config.imageOffloadCountQuantum,
      requestImageBudgetCount: this.config.requestImageBudgetCount, maxImageBytes: this.config.requestImageMaxBytes, retryPolicy: this.retryPolicy,
      modelErrors: new Map(), configuredMaxTokens: new Map(), configuredReasoningEfforts: snapshot.defaults,
      ...(configuredServiceTiers === undefined ? {} : { configuredServiceTiers }),
      configuredNativeWebSearch: new Map(snapshot.views.flatMap(view => nativeSearch || view.nativeWebSearch !== undefined
        ? [[view.id, nativeSearch || view.nativeWebSearch === true] as const] : [])) }
    const profiles = new Map([['openai-codex', profile]])
    const adapter = new PiAiAdapter({ profiles: () => profiles, resolveApiKey: async () => undefined,
      auth: { credentials: native.credentials, authContext: native.authContext },
      ...(this.config.resolveAttachments === undefined ? {} : { resolveAttachments: this.config.resolveAttachments }),
      ...(this.config.resolveImageAccess === undefined ? {} : { resolveImageAccess: this.config.resolveImageAccess }) })
    return adapter
  }

  /** The configured directory advertises only selected, currently routable text models. */
  override async listModels(provider: string): Promise<readonly LlmModelInfo[]> {
    this.check(provider)
    return (await (this.config.listModels?.() ?? this.accounts.models())).map(model => ({ provider, id: model.id, name: model.name, inputModalities: [...model.input] }))
  }

  override async resolveModel(provider: string, model: string, signal?: AbortSignal): Promise<LlmResolvedModelInfo> {
    return (await this.prepareCall(provider, model, signal)).model
  }

  /** Capture model capabilities and eligible account keys; credential freshness is checked at dispatch. */
  override async prepareCall(provider: string, model: string, signal?: AbortSignal): Promise<PreparedAdapterCall> {
    this.check(provider); signal?.throwIfAborted()
    const pool = await this.accounts.captureModelTierPool(model)
    if (pool === undefined || pool.accounts.size === 0) throw new LlmError('账号模型目录未提供该模型，请检查登录和目录状态。', 'UNKNOWN_MODEL')
    const tiers = selectableServiceTiers(pool.serviceTiers)
    const calls = new Map(await Promise.all([...pool.accounts.entries()].map(async ([accountKey, entry]) => {
      const prepared = await this.inner(accountKey, entry.snapshot, entry.baseModelId, undefined, false, tiers).prepareCall('openai-codex', model, signal)
      return [accountKey, {
        model: prepared.model,
        ...(entry.serviceTiers === undefined ? {} : { serviceTiers: entry.serviceTiers }),
        stream: (options: GenerateOptions) => this.nativeStream(accountKey, entry.snapshot, entry.baseModelId, model, options, tiers),
      }] as const
    })))
    const configuredEntry = (await this.config.listModels?.())?.find(item => item.id === model)
    const configuredSearch = configuredEntry?.nativeWebSearch
    const configuredTier = configuredEntry?.defaultServiceTier
    const serviceTiers = tiers === undefined ? undefined : {
      tiers: tiers.map(id => ({ id: brandString<ServiceTierId>(id), name: id })),
      ...(configuredTier !== undefined && tiers.includes(configuredTier) ? { defaultTier: brandString<ServiceTierId>(configuredTier) } : {}),
    }
    return { model: { ...commonCapabilities([...calls.values()].map(call => call.model), provider),
      ...configuredSearch === undefined ? {} : { nativeWebSearch: configuredSearch },
      ...serviceTiers === undefined ? {} : { serviceTiers } }, stream: options => this.streamPrepared(options, calls, serviceTiers?.defaultTier) }
  }

  /**
   * Use the selected subscription account for one isolated, native search request.
   * @param request Exact public model route and the parent search tool's ownership.
   * @returns Structured sources through the same account scheduler and proxy transport.
   */
  override async searchNative(request: NativeWebSearchRequest): Promise<NativeWebSearchResult> {
    if ((await this.prepareCall(request.provider, request.model, request.signal)).model.nativeWebSearch !== true) {
      throw new LlmError('Native web search is disabled for this model', 'UNSUPPORTED_OPTION')
    }
    const route = await this.accounts.captureModelRoute(request.model)
    if (route === undefined) throw new LlmError('The subscription model is unavailable', 'UNKNOWN_MODEL')
    return this.accounts.withCandidates({ kind: 'text', model: request.model, signal: request.signal }, new Set(route.view.accountKeys), lease =>
      this.inner(lease.accountKey, route.snapshot, route.view.baseModelId, undefined, true).searchNative({ ...request, provider: 'openai-codex', signal: lease.signal }))
  }

  override async *stream(options: GenerateOptions): AsyncGenerator<StreamChunk> {
    const prepared = await this.prepareCall(options.provider, options.model, options.signal)
    yield* prepared.stream(options)
  }

  private async *nativeStream(accountKey: string, snapshot: CodexModelSnapshot, baseModelId: string, model: string, options: GenerateOptions, tiers?: readonly CodexSelectableServiceTier[]): AsyncGenerator<StreamChunk> {
    let refusal: AccountRejected | undefined
    // 每次消费独立持有拒绝信息，避免 SDK 的字符串错误投影丢掉 402，也避免并发请求互串状态。
    const prepared = await this.inner(accountKey, snapshot, baseModelId, failure => { refusal = failure }, false, tiers).prepareCall('openai-codex', model, options.signal)
    for await (const chunk of prepared.stream(options)) {
      if (chunk.type === 'finish' && chunk.reason.kind === 'error' && refusal !== undefined) {
        throw new NativeRefusal(refusal, { ...chunk, reason: { kind: 'error', failure: { message: refusal.message, code: 'ACCOUNT_REJECTED', status: refusal.status!,
          ...(refusal.details.retryAt === undefined ? {} : { providerRetryAfterMs: Math.max(0, refusal.details.retryAt - Date.now()) }),
          ...(refusal.details.requestId === undefined ? {} : { requestId: brandString<ProviderRequestId>(refusal.details.requestId) }) } } })
      }
      yield chunk
    }
  }

  private async *streamPrepared(
    options: GenerateOptions,
    calls: ReadonlyMap<string, PreparedAdapterCall & { readonly serviceTiers?: readonly string[] }>,
    defaultTier?: ServiceTierId,
  ): AsyncGenerator<StreamChunk> {
    const effectiveTier = options.serviceTier ?? defaultTier
    const requestedTier = effectiveTier === 'priority' || effectiveTier === 'ultrafast' ? effectiveTier : undefined
    const phases: { candidates: Map<string, PreparedAdapterCall>; tier: 'priority' | 'ultrafast' | undefined }[] = []
    if (requestedTier === 'ultrafast') {
      const ultra = new Map([...calls.entries()].filter(([, call]) => call.serviceTiers?.includes('ultrafast') === true))
      const fallback = new Map([...calls.entries()].filter(([key, call]) => !ultra.has(key) && (call.serviceTiers === undefined || call.serviceTiers.includes('priority'))))
      if (ultra.size > 0) phases.push({ candidates: ultra, tier: 'ultrafast' })
      if (fallback.size > 0) phases.push({ candidates: fallback, tier: 'priority' })
      if (phases.length === 0) phases.push({ candidates: new Map(calls), tier: 'priority' })
    } else if (requestedTier === 'priority') {
      const fast = new Map([...calls.entries()].filter(([, call]) => call.serviceTiers === undefined || call.serviceTiers.includes('priority') || call.serviceTiers.includes('ultrafast')))
      phases.push({ candidates: fast.size > 0 ? fast : new Map(calls), tier: 'priority' })
    } else {
      phases.push({ candidates: new Map(calls), tier: undefined })
    }
    let lastFinish: Extract<StreamChunk, { type: 'finish' }> | undefined
    let lastError: unknown
    for (let index = 0; index < phases.length; index++) {
      const phase = phases[index]!, hasNext = index < phases.length - 1
      const remaining = new Map(phase.candidates)
      while (remaining.size > 0) {
        try { yield* this.streamAccount(options, remaining, phase.tier); return }
        catch (error) {
          if (error instanceof UnstartedRefusal) {
            remaining.delete(error.accountKey)
            lastFinish = error.finish
            if (remaining.size === 0 && !hasNext) { yield error.finish; return }
            continue
          }
          if (hasNext && error instanceof AccountError && ['NO_AVAILABLE_ACCOUNT', 'ACCOUNT_COOLDOWN', 'ACCOUNT_QUOTA'].includes(error.code)) {
            lastError = error
            break
          }
          throw error
        }
      }
    }
    if (lastFinish !== undefined) { yield lastFinish; return }
    if (lastError !== undefined) throw lastError
  }

  private async *streamAccount(options: GenerateOptions, calls: ReadonlyMap<string, PreparedAdapterCall>, effectiveTier?: 'priority' | 'ultrafast'): AsyncGenerator<StreamChunk> {
    this.check(options.provider)
    const ready = deferred<AccountLease>(), completed = deferred<void>()
    let acquired = false
    // 持有账号直到消费者完成或 return；仅拿到 HTTP headers 不代表请求已结束。
    const holding = this.accounts.withCandidates({ kind: 'text', model: options.model,
      ...(options.reasoningEffort === undefined ? {} : { reasoningEffort: options.reasoningEffort }),
      ...(effectiveTier === undefined ? {} : { serviceTier: effectiveTier }),
      ...(options.sessionId === undefined ? {} : { sessionId: String(options.sessionId) }),
      ...(options.signal === undefined ? {} : { signal: options.signal }) }, new Set(calls.keys()), async lease => {
      acquired = true; ready.resolve(lease); await completed.promise
    })
    const observed = holding.then(() => undefined, error => { ready.reject(error); return error })
    try {
      const lease = await ready.promise
      const prepared = calls.get(lease.accountKey)
      if (!prepared) throw new LlmError('选中账号不属于本次已准备请求。', 'NO_ADAPTER')
      let emitted = false, pendingUsage: Extract<StreamChunk, { type: 'usage' }> | undefined
      const { serviceTier: _requestedTier, ...restOptions } = options
      const dispatchedOptions: GenerateOptions = {
        ...restOptions,
        ...(effectiveTier === undefined ? {} : { serviceTier: brandString<ServiceTierId>(effectiveTier) }),
        signal: lease.signal,
      }
      try { for await (const chunk of prepared.stream(nativeRequest(dispatchedOptions, lease.accountKey, this.config.provider))) {
        if (chunk.type === 'usage' && !emitted && Object.values(chunk.usage).every(value => value === undefined || value === 0)) { pendingUsage = chunk; continue }
        if (chunk.type === 'finish' && chunk.reason.kind === 'error') {
          const failure = chunk.reason.failure
          const status = failure.status ?? (failure.code === 'AUTH' ? 401 : failure.code === 'RATE_LIMIT' || failure.code === 'QUOTA_EXCEEDED' ? 429 : undefined)
          if (status !== undefined) {
            completed.reject(new AccountError(failure.message, failure.code, status))
          }
        }
        if (pendingUsage !== undefined) { yield pendingUsage; pendingUsage = undefined }
        emitted = true
        yield chunk.type === 'finish' && chunk.replayState !== undefined
          ? { ...chunk, replayState: wrapReplay(chunk.replayState, lease.accountKey, this.config.provider) } : chunk
      } } catch (error) {
        if (!(error instanceof NativeRefusal)) throw error
        // 原始拒绝保留模型范围；调度器记录冷却，外层只在尚无输出时切换已捕获账号。
        completed.reject(new AccountError(error.refusal.message, error.refusal.code, error.refusal.status, error.refusal.details))
        if (!emitted) throw new UnstartedRefusal(lease.accountKey, error.finish)
        yield error.finish; return
      }
      completed.resolve()
    } catch (error) { if (acquired) completed.reject(error); else completed.resolve(); throw error }
    finally { completed.resolve(); await observed }
  }
}
