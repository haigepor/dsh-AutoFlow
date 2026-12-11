/** Account pool, authorization flow and shared native OAuth resolver. */
import { createHash, randomUUID } from 'node:crypto'
import { createModels, type CredentialStore, type Provider, type AuthContext, type StreamOptions, type Model, type Api } from '@earendil-works/pi-ai'
import { openaiCodexProvider } from '@earendil-works/pi-ai/providers/openai-codex'
import { credentialKey } from '@deepseek-ai/dsh-credentials'
import type { AuthorizationSession } from '@deepseek-ai/dsh-authorization'
import { AccountError, AccountRejected, accountErrorCause, credentialTag, readCredential, readGrant, type StoredAccount, type AccountsGrant } from './record.ts'
import { accountRefusal, failureDetails } from './failures.ts'
import { preflightResponse } from './preflight.ts'
import { parseAccountUsage, quotaBlocks, resetCreditExpiry, imageProbeQuotaAllowed } from './quota.ts'
import {
  appendResetHistory,
  consumeResetCredit,
  expiringResetDue,
  parseAvailableResetCredits,
  RESET_HISTORY_VIEW_LIMIT,
  waitsForWeekRenewal,
  weekUsedUpAt,
  type AutoResetPolicy,
  type AvailableResetCredit,
} from './resets.ts'
import { parseChatUsage } from './chat-usage.ts'
import type { AccountChatUsage, ResetOutcome, ResetUseRecord } from '../../shared/accounts.ts'
import { createOAuthAttempt, exchangeTokens, tokenMetadata, type OAuthAttempt } from './oauth.ts'
import type { AccountsFacade, AccountsOptions, AccountView, LoginView, AccountLease, AccountRequest, AccountOperation, CodexModelView, CodexModelRouteView, AccountUsage, AccountReadOptions } from './types.ts'
import { buildModelRoutes, selectModelRoute, type CodexModelRoute } from './routes.ts'
import { readBoundedJson } from './json.ts'
import { adaptCodexBody, codexSessionHeaders, codexUserAgent } from '../codex-request.ts'
import { observeCodexQuota } from '../codex-quota.ts'
import { ZodError } from 'zod'
import { resolveCodexModels, resolveModelSettings, type CodexModelSnapshot, type ModelSettings } from '../models.ts'
export { AccountError } from './record.ts'
export type * from './types.ts'

/** Stable owner record shared by authorization and all credential mutations. */
export const ACCOUNTS_KEY = credentialKey('codex-subscription', 'accounts')
const NATIVE_PROVIDER = 'openai-codex'
const operations: readonly AccountOperation[] = ['text', 'image', 'models', 'usage']

interface LoginState { view: LoginView; attempt?: OAuthAttempt; abort: AbortController; settled: Promise<void> }
interface NativeAccount { provider: Provider<'openai-codex-responses'>; credentials: CredentialStore; authContext: AuthContext; models: ReturnType<typeof createModels>
  providerWithRefusal(onRefusal: (failure: AccountRejected) => void): Provider<'openai-codex-responses'> }
interface ModelCache { at: number; lastGoodAt?: number; status: 'ready' | 'error'; models: readonly CodexModelView[]; snapshot: CodexModelSnapshot; version: string; settingsRevision: number; etag?: string }

function raceAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  let cancel: () => void = () => {}
  const raced = new Promise<T>((resolve, reject) => {
    cancel = () => reject(signal.reason)
    signal.addEventListener('abort', cancel, { once: true })
    if (signal.aborted) cancel()
    promise.then(resolve, reject)
  })
  return raced.finally(() => signal.removeEventListener('abort', cancel))
}

/** Owns accounts and tokens; Remote callers receive only detached safe projections. */
export class CodexAccounts implements AccountsFacade {
  private readonly clock: () => number
  private readonly native = new Map<string, NativeAccount>()
  private readonly inflight = new Map<string, number>()
  private readonly affinity = new Map<string, string>()
  private readonly cooldowns = new Map<string, Partial<Record<AccountOperation, number>>>()
  private readonly cooldownStatuses = new Map<string, Partial<Record<AccountOperation, number>>>()
  private readonly modelCooldowns = new Map<string, { until: number; status: number }>()
  private readonly modelEtags = new Map<string, string>()
  private readonly refreshing = new Set<string>()
  private readonly modelCache = new Map<string, ModelCache>()
  private readonly modelPending = new Map<string, Promise<void>>()
  private readonly usageCache = new Map<string, AccountUsage>()
  private readonly usagePending = new Map<string, Promise<void>>()
  private readonly chatUsageCache = new Map<string, AccountChatUsage>()
  private readonly chatUsagePending = new Map<string, Promise<void>>()
  private readonly accountRefreshes = new Map<string, Promise<AccountView>>()
  private readonly resetLocks = new Map<string, Promise<unknown>>()
  private readonly pendingResets = new Map<string, { record: ResetUseRecord; weekUntil?: number }>()
  private readonly autoResetNext = new Map<string, number>()
  private readonly liveUsageRevision = new Map<string, number>()
  private readonly logins = new Map<string, LoginState>()
  private active: LoginState | undefined
  private starting = false
  private unmount: (() => void) | undefined
  private disposed = false
  private readonly lifetime = new AbortController()
  private readonly writes = new Set<Promise<unknown>>()
  private readonly leases = new Set<Promise<unknown>>()
  private disposal: Promise<void> | undefined
  private modelSettings: ModelSettings
  private modelSettingsRevision = 0
  private autoResetPolicy: AutoResetPolicy

  constructor(readonly options: AccountsOptions) {
    this.clock = options.now ?? Date.now
    this.modelSettings = resolveModelSettings(options.modelSettings)
    this.autoResetPolicy = {
      leadMs: options.autoResetLeadMs ?? 30 * 60 * 1000,
      waitMs: options.autoResetWaitMs ?? 0,
    }
  }

  /** Update automatic reset timing thresholds from volatile profile configuration.
   * @param policy Validated lead and wait windows in milliseconds.
   */
  updateAutoResetPolicy(policy: AutoResetPolicy): void {
    this.autoResetPolicy = { ...policy }
  }

  /** Change defaults for future directory generations; already prepared calls keep their snapshots.
   * @param input Model deployment settings, before or after parsing.
   */
  updateModelSettings(input: unknown): void {
    const next = resolveModelSettings(input)
    if (JSON.stringify(next) !== JSON.stringify(this.modelSettings)) { this.modelSettings = next; this.modelSettingsRevision++ }
  }

  /** Return a detached, already discovered generation for one account.
   * @param accountKey Selected Host account identifier.
   * @returns Its capability generation; absence fails instead of inventing a static directory.
   */
  modelSnapshot(accountKey: string): CodexModelSnapshot {
    const snapshot = this.modelCache.get(accountKey)?.snapshot
    if (snapshot === undefined) throw new AccountError('账号模型目录尚未就绪。', 'MODEL_DISCOVERY_FAILED')
    return structuredClone(snapshot)
  }

  /** Register the one authorization flow. The caller registers this disposer with ctx.effect. */
  mount(): () => Promise<void> {
    if (this.unmount) throw new AccountError('账号授权已挂载。', 'ALREADY_MOUNTED')
    this.unmount = this.options.authorization.registerFlow({ key: ACCOUNTS_KEY, label: 'ChatGPT / Codex',
      methods: [{ id: 'browser', label: '浏览器登录' }], run: session => this.runLogin(session) })
    return () => this.dispose()
  }

  /** Close callback listeners and withdraw active authorization on plugin disposal. */
  dispose(): Promise<void> {
    if (this.disposal) return this.disposal
    this.disposed = true; this.active?.abort.abort(new AccountError('登录已取消。', 'CANCELLED'))
    this.lifetime.abort(new AccountError('订阅服务已停止。', 'CANCELLED'))
    this.active?.attempt?.close(); this.options.authorization.cancel(ACCOUNTS_KEY)
    this.unmount?.(); this.unmount = undefined
    const login = this.active?.settled
    this.disposal = (async () => {
      await Promise.allSettled([...this.modelPending.values(), ...this.usagePending.values(), ...this.chatUsagePending.values(), ...this.accountRefreshes.values(), ...this.resetLocks.values(), ...this.leases, ...(login ? [login] : [])])
      // 已启动的 refresh 可能已轮换上游 token，必须等待持久化，不能随消费者取消丢弃。
      while (this.writes.size) await Promise.allSettled([...this.writes])
      const resetWrites = await Promise.allSettled([...this.pendingResets.keys()].map(key => this.persistSpentReset(key)))
      this.affinity.clear(); this.native.clear(); this.modelCache.clear(); this.usageCache.clear(); this.chatUsageCache.clear(); this.liveUsageRevision.clear(); this.logins.clear()
      this.cooldowns.clear(); this.cooldownStatuses.clear(); this.modelCooldowns.clear(); this.modelEtags.clear(); this.refreshing.clear(); this.inflight.clear(); this.autoResetNext.clear()
      const failed = resetWrites.filter((result): result is PromiseRejectedResult => result.status === 'rejected')
      if (failed.length > 0) throw new AggregateError(failed.map(result => result.reason), 'Quota resets succeeded but their usage history could not be saved.')
    })()
    return this.disposal
  }

  private async grant(): Promise<AccountsGrant> {
    const grant = readGrant(await this.options.credentials.readRecord(ACCOUNTS_KEY))
    for (const account of Object.values(grant.accounts)) if (!this.usageCache.has(account.accountKey) && account.lastUsage !== undefined) this.usageCache.set(account.accountKey, structuredClone(account.lastUsage))
    return grant
  }

  private async mutate(change: (grant: AccountsGrant) => Promise<boolean>): Promise<AccountsGrant> {
    const writing = this.options.credentials.modifyRecord(ACCOUNTS_KEY, async current => {
      const grant = readGrant(current)
      if (!await change(grant)) return undefined
      return { kind: 'grant', payload: { ...grant, revision: grant.revision + 1 } }
    })
    this.writes.add(writing)
    try { return readGrant(await writing) } finally { this.writes.delete(writing) }
  }

  private view(account: StoredAccount): AccountView {
    const catalog = this.modelCache.get(account.accountKey), usage = this.usageCache.get(account.accountKey), chatUsage = this.chatUsageCache.get(account.accountKey)
    let metadata: Partial<ReturnType<typeof tokenMetadata>> = {}
    try { metadata = tokenMetadata(account.credential.access, account.credential.idToken, this.clock()) }
    catch (_error) { /* 旧凭据损坏仍须可查询、删除或重新授权；不伪造身份。 */ }
    account = { ...metadata, ...account }
    const failure = this.authFailure(account), livePlan = usage?.plan
    return { accountKey: account.accountKey, accountId: account.accountId, label: account.label,
      ...(account.email === undefined ? {} : { email: account.email }), ...(account.userId === undefined ? {} : { userId: account.userId }),
      identityStatus: account.userId !== undefined || account.email !== undefined ? 'identified' : 'legacy',
      ...(account.plan === undefined ? {} : { claimPlan: account.plan }), ...((livePlan ?? account.plan) === undefined ? {} : { plan: livePlan ?? account.plan }),
      planSource: livePlan !== undefined ? 'usage' : account.plan !== undefined ? 'token' : 'unknown',
      ...(livePlan !== undefined ? { planUpdatedAt: usage!.lastSuccessfulAt ?? usage!.fetchedAt } : account.plan === undefined ? {} : { planUpdatedAt: account.metadataAt ?? account.createdAt }),
      ...(account.workspace === undefined ? {} : { workspace: account.workspace }), enabled: account.enabled, allowCredits: account.allowCredits,
      autoResetWeek: account.autoResetWeek ?? false, autoResetExpiring: account.autoResetExpiring ?? false,
      ...(account.resetsUsed !== undefined && account.resetsUsed.length > 0
        ? { resetsUsed: account.resetsUsed.slice(-RESET_HISTORY_VIEW_LIMIT).reverse() } : {}),
      priority: account.priority,
      revision: account.revision, createdAt: account.createdAt, updatedAt: account.updatedAt, metadataAt: account.metadataAt ?? account.createdAt,
      expiresAt: account.credential.expires, tokenExpiresAt: account.credential.expires, cooldowns: { ...this.cooldowns.get(account.accountKey) },
      ...(account.subscriptionUntil !== undefined && account.subscriptionUntil > this.clock() ? { subscriptionUntil: account.subscriptionUntil } : {}),
      ...(account.lastRefreshAt === undefined ? {} : { lastRefreshAt: account.lastRefreshAt }),
      auth: this.refreshing.has(account.accountKey) ? { state: 'refreshing' } : failure !== undefined ? { state: 'needs-login', errorCode: failure.code, changedAt: failure.at }
        : { state: account.credential.expires <= this.clock() ? 'refresh-required' : 'ready' },
      modelsStatus: catalog?.status ?? 'unfetched', ...(catalog?.lastGoodAt === undefined ? {} : { modelsFetchedAt: catalog.lastGoodAt }),
      ...(chatUsage === undefined ? {} : { chatUsage: structuredClone({ ...chatUsage, freshness: chatUsage.lastSuccessfulAt === undefined ? 'unknown'
        : chatUsage.status === 'error' || this.clock() - chatUsage.lastSuccessfulAt >= this.options.discoveryTtlMs ? 'stale' : 'fresh' }) }),
      ...(usage === undefined ? {} : { usage: structuredClone({ ...usage, freshness: usage.lastSuccessfulAt === undefined ? 'unknown'
        : usage.status === 'error' || this.clock() - usage.lastSuccessfulAt >= this.options.discoveryTtlMs ? 'stale' : 'fresh' }) }) }
  }

  private authFailure(account: StoredAccount): StoredAccount['authFailure'] {
    return account.authFailure?.credentialTag === credentialTag(account.credential) ? account.authFailure : undefined
  }

  /** List safe metadata with optional Chat feature observations.
   * @param options Account-page Chat opt-in; refreshUsage=false reads local metadata without polling Work quota.
   * @returns Detached metadata, retaining last-good observations after failed reads.
   */
  async list(options: { includeChatUsage?: boolean; refreshUsage?: boolean } = {}): Promise<readonly AccountView[]> {
    this.lifetime.signal.throwIfAborted()
    const before = await this.grant()
    await Promise.all(Object.values(before.accounts).filter(account => account.enabled).flatMap(account => [...(options.refreshUsage === false ? [] : [this.refreshUsage(account.accountKey)]),
      ...(options.includeChatUsage ? [this.refreshChatUsage(account.accountKey)] : [])]))
    this.lifetime.signal.throwIfAborted()
    return Object.values((await this.grant()).accounts).map(account => this.view(account))
  }

  /** Read one credential-free account projection; fresh explicitly bypasses discovery TTL.
   * @param accountKey Stable account identifier, including legacy keys.
   * @param options Local read or caller-cancellable refresh.
   * @returns Account identity, auth state, controls, cooldowns and last-good quota.
   */
  async getAccountStatus(accountKey: string, options: AccountReadOptions = {}): Promise<AccountView> {
    this.lifetime.signal.throwIfAborted(); options.signal?.throwIfAborted()
    if (options.fresh === true) return this.refreshAccount(accountKey, options.signal)
    const account = (await this.grant()).accounts[accountKey]
    if (account === undefined) throw new AccountError('账号不存在。', 'ACCOUNT_NOT_FOUND')
    return this.view(account)
  }

  /** Read the same quota projection as account-status and snapshot.
   * @param accountKey Stable account identifier.
   * @param options Local read or explicit refresh.
   * @returns Detached quota, or undefined before the first observation.
   */
  async getAccountQuota(accountKey: string, options: AccountReadOptions = {}): Promise<AccountUsage | undefined> {
    return (await this.getAccountStatus(accountKey, options)).usage
  }

  /** Refresh usage and models once for concurrent callers; known invalid authorization remains queryable.
   * @param accountKey Stable account identifier.
   * @param signal Cancels this waiter without discarding an already rotated refresh token.
   * @returns Latest safe account state, with failure/freshness markers when polling fails.
   */
  async refreshAccount(accountKey: string, signal?: AbortSignal): Promise<AccountView> {
    const combined = AbortSignal.any([this.lifetime.signal, ...(signal === undefined ? [] : [signal])]); combined.throwIfAborted()
    let pending = this.accountRefreshes.get(accountKey)
    if (pending === undefined) {
      pending = (async () => {
        const account = (await this.grant()).accounts[accountKey]
        if (account === undefined) throw new AccountError('账号不存在。', 'ACCOUNT_NOT_FOUND')
        if (account.enabled && this.authFailure(account) === undefined) await Promise.all([this.refreshUsage(accountKey, true), this.refreshModels(accountKey, true)])
        return this.getAccountStatus(accountKey)
      })().finally(() => { this.accountRefreshes.delete(accountKey) })
      this.accountRefreshes.set(accountKey, pending)
    }
    return raceAbort(pending, combined)
  }

  /** Start browser OAuth; returns before the user finishes authentication. */
  async beginLogin(): Promise<LoginView> {
    if (this.disposed || !this.unmount) throw new AccountError('账号授权服务未运行。', 'NOT_MOUNTED')
    if (this.starting || this.active) throw new AccountError('已有登录正在进行。', 'LOGIN_BUSY')
    this.starting = true
    try {
      const attempt = await createOAuthAttempt(this.options)
      if (this.disposed) { attempt.close(); throw new AccountError('账号服务已停止。', 'CANCELLED') }
      const loginId = randomUUID(), abort = new AbortController()
      const view: LoginView = { loginId, state: 'waiting', authorizationUrl: attempt.authorizationUrl, redirectUri: attempt.redirectUri, expiresAt: this.clock() + this.options.loginTimeoutMs }
      const state: LoginState = { view, attempt, abort, settled: Promise.resolve() }
      this.active = state; this.logins.set(loginId, state)
      // 历史只保留有限的安全进度，已结束流程不再保留 verifier/code。
      for (const [key, login] of this.logins) { if (this.logins.size <= 20) break; if (login !== this.active) this.logins.delete(key) }
      state.settled = this.options.authorization.begin({ key: ACCOUNTS_KEY, method: 'browser', signal: abort.signal,
        interaction: { notify() {}, prompt: async () => { throw new AccountError('请通过授权管理接口提交完整回调地址。', 'PASTE_REQUIRED') } },
      }).then(outcome => { state.view.state = outcome.status; attempt.finish(outcome.status === 'authorized') }, error => {
        state.view.state = abort.signal.aborted ? 'cancelled' : 'failed'
        state.view.error = error instanceof AccountError ? error.message : '登录失败，请重试。'
        attempt.finish(false)
      }).finally(() => { attempt.close(); delete state.attempt; if (this.active === state) this.active = undefined })
      return { ...view }
    } finally { this.starting = false }
  }

  /** Read detached progress for one known login. */
  loginStatus(loginId: string): LoginView {
    const login = this.logins.get(loginId)
    if (!login) throw new AccountError('登录流程不存在或已过期。', 'LOGIN_NOT_FOUND')
    return { ...login.view }
  }

  /** Deliver a manually pasted redirect URL through the same PKCE/state path as the callback. */
  async completeLogin(loginId: string, callbackUrl: string): Promise<LoginView> {
    const login = this.logins.get(loginId)
    if (!login || login !== this.active) throw new AccountError('登录流程不存在或已结束。', 'LOGIN_NOT_FOUND')
    if (!login.attempt) throw new AccountError('登录流程已结束。', 'LOGIN_NOT_FOUND')
    login.attempt.accept(callbackUrl)
    await login.settled
    return this.loginStatus(loginId)
  }

  /** Cancel and drain one login, including its owned callback listener. */
  async cancelLogin(loginId: string): Promise<void> {
    const login = this.logins.get(loginId)
    if (!login) throw new AccountError('登录流程不存在。', 'LOGIN_NOT_FOUND')
    if (login === this.active) { login.abort.abort(new AccountError('登录已取消。', 'CANCELLED')); this.options.authorization.cancel(ACCOUNTS_KEY); await login.settled }
  }

  private async runLogin(session: AuthorizationSession): Promise<void> {
    const state = this.active
    if (!state?.attempt) throw new AccountError('请先通过授权管理接口发起登录。', 'LOGIN_NOT_FOUND')
    const timeout = AbortSignal.timeout(this.options.loginTimeoutMs), signal = AbortSignal.any([session.signal, state.abort.signal, timeout])
    session.notify({ message: '请在浏览器中登录 ChatGPT；也可以粘贴回调地址。', url: state.view.authorizationUrl })
    const code = await raceAbort(state.attempt.code, signal)
    signal.throwIfAborted(); state.view.state = 'exchanging'
    const tokens = await exchangeTokens(this.options, { grant_type: 'authorization_code', code, code_verifier: state.attempt.verifier, redirect_uri: state.attempt.redirectUri },
      AbortSignal.any([signal, AbortSignal.timeout(this.options.tokenTimeoutMs)]))
    signal.throwIfAborted()
    await this.mutate(async grant => {
      signal.throwIfAborted()
      const identity = tokens.userId ?? tokens.email?.trim().toLowerCase()
      if (!identity) throw new AccountError('登录信息缺少用户身份，无法安全区分工作区成员。', 'LOGIN_IDENTITY_REQUIRED')
      // 已有键被任务和重放引用；只在能确认同一用户时替换凭据，不按工作区单独覆盖。
      const existing = Object.values(grant.accounts).find(account => {
        if (account.accountId !== tokens.accountId) return false
        let metadata: ReturnType<typeof tokenMetadata>
        try { metadata = tokenMetadata(account.credential.access, account.credential.idToken, this.clock()) }
        catch (_error) { return false /* 无法辨认的旧凭据保留，不能据工作区推断其所有者。 */ }
        const userId = account.userId ?? metadata.userId
        if (tokens.userId !== undefined && userId !== undefined) return userId === tokens.userId
        const email = account.email ?? metadata.email
        return tokens.email !== undefined && email !== undefined && tokens.email.trim().toLowerCase() === email.trim().toLowerCase()
      })
      const accountKey = existing?.accountKey ?? `acct-${createHash('sha256').update(JSON.stringify([tokens.accountId, identity])).digest('hex').slice(0, 24)}`
      const previous = grant.accounts[accountKey], now = this.clock()
      grant.accounts[accountKey] = { accountKey, accountId: tokens.accountId, label: previous?.label ?? tokens.email ?? tokens.accountId,
        enabled: previous?.enabled ?? true, allowCredits: previous?.allowCredits ?? true,
        autoResetWeek: previous?.autoResetWeek ?? false, autoResetExpiring: previous?.autoResetExpiring ?? false,
        ...(previous?.autoResetSpent === undefined ? {} : { autoResetSpent: previous.autoResetSpent }),
        ...(previous?.resetsUsed === undefined ? {} : { resetsUsed: previous.resetsUsed }),
        priority: previous?.priority ?? 0, revision: (previous?.revision ?? 0) + 1, createdAt: previous?.createdAt ?? now, updatedAt: now, metadataAt: now,
        ...(tokens.email === undefined ? {} : { email: tokens.email }), ...(tokens.plan === undefined ? {} : { plan: tokens.plan }),
        ...(tokens.workspace === undefined ? {} : { workspace: tokens.workspace }), ...(tokens.userId === undefined ? {} : { userId: tokens.userId }),
        ...(tokens.subscriptionUntil === undefined ? {} : { subscriptionUntil: tokens.subscriptionUntil }),
        ...(previous?.lastUsage === undefined ? {} : { lastUsage: previous.lastUsage }), lastRefreshAt: now, credential: readCredential(tokens) }
      this.cooldowns.delete(accountKey); this.cooldownStatuses.delete(accountKey); this.modelCache.delete(accountKey); this.usageCache.delete(accountKey); this.chatUsageCache.delete(accountKey); this.clearModelFailures(accountKey)
      return true
    })
  }

  /** Change account controls using compare-and-swap semantics. */
  async update(accountKey: string, patch: { label?: string; enabled?: boolean; allowCredits?: boolean; autoResetWeek?: boolean; autoResetExpiring?: boolean; priority?: number; revision: number }): Promise<AccountView> {
    this.lifetime.signal.throwIfAborted()
    const label = patch.label?.trim()
    if (label !== undefined && (!label || label.length > 200)) throw new AccountError('账号名称需为 1–200 个字符。', 'INVALID_LABEL')
    if (patch.priority !== undefined && (!Number.isInteger(patch.priority) || Math.abs(patch.priority) > 1000)) throw new AccountError('账号优先级需为 -1000 至 1000 的整数。', 'INVALID_PRIORITY')
    const grant = await this.mutate(async grant => {
      const account = grant.accounts[accountKey]
      if (!account) throw new AccountError('账号不存在。', 'ACCOUNT_NOT_FOUND')
      if (account.revision !== patch.revision) throw new AccountError('账号已更新，请刷新后重试。', 'REVISION_CONFLICT', 409)
      grant.accounts[accountKey] = { ...account, ...(label === undefined ? {} : { label }), ...(patch.enabled === undefined ? {} : { enabled: patch.enabled }),
        ...(patch.allowCredits === undefined ? {} : { allowCredits: patch.allowCredits }),
        ...(patch.autoResetWeek === undefined ? {} : { autoResetWeek: patch.autoResetWeek }),
        ...(patch.autoResetExpiring === undefined ? {} : { autoResetExpiring: patch.autoResetExpiring }),
        ...(patch.priority === undefined ? {} : { priority: patch.priority }), revision: account.revision + 1, updatedAt: this.clock() }
      return true
    })
    return this.view(grant.accounts[accountKey]!)
  }

  /** Serialize all reset operations (manual, weekly auto-reset, expiring auto-reset) per account. */
  private withResetLock<T>(accountKey: string, fn: () => Promise<T>): Promise<T> {
    const previous = this.resetLocks.get(accountKey) ?? Promise.resolve()
    const current = previous.catch(() => undefined).then(fn)
    const release = (): void => { if (this.resetLocks.get(accountKey) === tracked) this.resetLocks.delete(accountKey) }
    const tracked = current.then(release, release)
    this.resetLocks.set(accountKey, tracked)
    return current
  }

  private async fetchAvailableResetCredits(accountKey: string, signal: AbortSignal): Promise<readonly AvailableResetCredit[]> {
    return this.withAccount({ kind: 'usage', accountKey, signal }, async lease => {
      const response = await this.options.fetch(this.endpoint('wham/rate-limit-reset-credits'), {
        headers: lease.headers,
        signal: AbortSignal.any([lease.signal, AbortSignal.timeout(this.options.tokenTimeoutMs)]),
        redirect: 'error',
      })
      if (!response.ok) {
        await response.body?.cancel()
        throw new AccountError('无法读取可用重置次数，未消耗任何重置卡。', 'RESET_CREDITS_READ_FAILED', response.status)
      }
      const parsed = parseAvailableResetCredits(await readBoundedJson(response, 262_144, lease.signal))
      if (parsed === undefined) throw new AccountError('重置卡列表格式无效，未消耗任何重置卡。', 'RESET_INVALID_RESPONSE')
      return parsed
    })
  }

  private clearQuotaBlockAfterReset(accountKey: string): void {
    const cooldown = this.cooldowns.get(accountKey)
    if (cooldown !== undefined) delete cooldown.text
    const statuses = this.cooldownStatuses.get(accountKey)
    if (statuses !== undefined) delete statuses.text
    this.clearModelFailures(accountKey)
    const cached = this.usageCache.get(accountKey)
    if (cached !== undefined && cached.heldReason === 'usage-limit') {
      const next: AccountUsage = { ...cached, held: false }
      delete next.heldReason
      delete next.allowed
      this.usageCache.set(accountKey, next)
    }
  }

  private async recordSpentReset(accountKey: string, why: 'hand' | 'week' | 'expiring', outcome: ResetOutcome, weekUntil?: number): Promise<void> {
    if (outcome.code !== 'reset') return
    this.pendingResets.set(accountKey, { record: { at: this.clock(), why, windows: outcome.windows }, ...(weekUntil === undefined ? {} : { weekUntil }) })
    await this.persistSpentReset(accountKey)
  }

  private async persistSpentReset(accountKey: string): Promise<ResetOutcome | undefined> {
    const pending = this.pendingResets.get(accountKey)
    if (pending === undefined) return undefined
    const { record, weekUntil } = pending
    try {
      await this.mutate(async grant => {
        const account = grant.accounts[accountKey]
        if (account === undefined) return false
        grant.accounts[accountKey] = {
          ...account,
          resetsUsed: appendResetHistory(account.resetsUsed, record, this.clock()),
          ...(record.why === 'week' && weekUntil !== undefined ? { autoResetSpent: { until: weekUntil, at: record.at, windows: record.windows } } : {}),
        }
        return true
      })
    } catch (_error) {
      this.options.reportResetStorageFailure?.(accountKey)
      throw new AccountError('额度已重置，但使用记录保存失败；请修复凭据存储后刷新，勿重复消费重置卡。', 'RESET_STORAGE_FAILED')
    }
    this.pendingResets.delete(accountKey)
    return { code: 'reset', windows: record.windows }
  }

  /** Manually spend the soonest-expiring rate-limit reset credit for one account, matching Magpie's UseCodexReset.
   * @param accountKey Stable account identifier.
   * @param revision Compare-and-swap account revision from the caller's view.
   * @param signal Optional cancellation signal.
   * @returns Upstream outcome and the refreshed account view.
   */
  async useReset(accountKey: string, revision: number, signal?: AbortSignal): Promise<{ outcome: ResetOutcome; account: AccountView }> {
    const combined = AbortSignal.any([this.lifetime.signal, ...(signal === undefined ? [] : [signal])])
    combined.throwIfAborted()
    return this.withResetLock(accountKey, async () => {
      combined.throwIfAborted()
      const recovered = await this.persistSpentReset(accountKey)
      if (recovered !== undefined) return { outcome: recovered, account: await this.getAccountStatus(accountKey) }
      const current = (await this.grant()).accounts[accountKey]
      if (current === undefined) throw new AccountError('账号不存在。', 'ACCOUNT_NOT_FOUND')
      if (current.revision !== revision) throw new AccountError('账号已更新，请刷新后重试。', 'REVISION_CONFLICT', 409)
      if (this.authFailure(current) !== undefined) throw new AccountError('账号授权已失效，请重新登录。', 'ACCOUNT_RELOGIN_REQUIRED', 401)
      const credits = await this.fetchAvailableResetCredits(accountKey, combined)
      const target = credits[0]
      if (target === undefined) {
        return { outcome: { code: 'no_credit', windows: 0 }, account: await this.getAccountStatus(accountKey) }
      }
      const outcome = await this.withAccount({ kind: 'usage', accountKey, signal: combined }, async lease =>
        consumeResetCredit(this.options.fetch, this.endpoint('wham/rate-limit-reset-credits/consume'), lease.headers, target.id, randomUUID(),
          AbortSignal.any([lease.signal, AbortSignal.timeout(this.options.tokenTimeoutMs)])))
      if (outcome.code === 'reset') {
        this.clearQuotaBlockAfterReset(accountKey)
        await this.recordSpentReset(accountKey, 'hand', outcome)
        await this.refreshUsage(accountKey, true).catch(() => undefined)
      }
      return { outcome, account: await this.getAccountStatus(accountKey) }
    })
  }

  /** Automatically spend one reset for an account whose weekly window is exhausted (at most once per week). */
  async autoUseWeeklyReset(accountKey: string, signal?: AbortSignal): Promise<ResetOutcome | undefined> {
    const combined = AbortSignal.any([this.lifetime.signal, ...(signal === undefined ? [] : [signal])])
    if (combined.aborted) return undefined
    const askedAt = this.clock()
    return this.withResetLock(accountKey, async () => {
      if (combined.aborted) return undefined
      await this.persistSpentReset(accountKey)
      const now = this.clock()
      const account = (await this.grant()).accounts[accountKey]
      if (account === undefined || !account.enabled || !account.autoResetWeek || this.authFailure(account) !== undefined) return undefined
      if (account.autoResetSpent !== undefined) {
        // 并发请求在刚刚消费的同一周等待锁释放后直接复用结果。
        if (askedAt < account.autoResetSpent.at) return { code: 'reset', windows: account.autoResetSpent.windows }
        if (now < account.autoResetSpent.until) return undefined
      }
      if (now < (this.autoResetNext.get(accountKey) ?? 0)) return undefined
      try {
        await this.refreshUsage(accountKey, true)
      } catch (_error) {
        this.autoResetNext.set(accountKey, now + 10 * 60 * 1000)
        return undefined
      }
      const usage = this.usageCache.get(accountKey)
      if (usage?.status !== 'ready') {
        this.autoResetNext.set(accountKey, this.clock() + 10 * 60 * 1000)
        return undefined
      }
      const weekUntil = weekUsedUpAt(usage, this.clock())
      if (weekUntil === undefined || (usage?.resetCredits?.availableCount ?? 0) <= 0) {
        this.autoResetNext.set(accountKey, this.clock() + (weekUntil === undefined ? 60 * 1000 : 10 * 60 * 1000))
        return undefined
      }
      let credits: readonly AvailableResetCredit[]
      try { credits = await this.fetchAvailableResetCredits(accountKey, combined) }
      catch (_error) { this.autoResetNext.set(accountKey, this.clock() + 10 * 60 * 1000); return undefined }
      const target = credits[0]
      if (target === undefined) {
        this.autoResetNext.set(accountKey, this.clock() + 10 * 60 * 1000)
        return { code: 'no_credit', windows: 0 }
      }
      if (waitsForWeekRenewal(weekUntil, target.expiresAt, this.clock(), this.autoResetPolicy.waitMs)) {
        this.autoResetNext.set(accountKey, this.clock() + 10 * 60 * 1000)
        return { code: 'week_renews', windows: 0 }
      }
      let outcome: ResetOutcome
      try {
        outcome = await this.withAccount({ kind: 'usage', accountKey, signal: combined }, async lease =>
          consumeResetCredit(this.options.fetch, this.endpoint('wham/rate-limit-reset-credits/consume'), lease.headers, target.id, randomUUID(),
            AbortSignal.any([lease.signal, AbortSignal.timeout(this.options.tokenTimeoutMs)])))
      } catch (_error) {
        this.autoResetNext.set(accountKey, this.clock() + 10 * 60 * 1000)
        return undefined
      }
      if (outcome.code !== 'reset') {
        this.autoResetNext.set(accountKey, this.clock() + 10 * 60 * 1000)
        return outcome
      }
      this.clearQuotaBlockAfterReset(accountKey)
      await this.recordSpentReset(accountKey, 'week', outcome, weekUntil)
      await this.refreshUsage(accountKey, true).catch(() => undefined)
      return outcome
    })
  }

  /** Check enabled accounts opted into expiring auto-reset and spend credits about to expire unused.
   * Matches Magpie's `SpendExpiringCodexResets` with under-lock re-verification (`stillExpiring`).
   * @param signal Cancellation signal.
   * @returns Outcomes for any accounts that triggered an expiring reset.
   */
  async spendExpiringResets(signal?: AbortSignal): Promise<readonly { accountKey: string; outcome: ResetOutcome }[]> {
    const combined = AbortSignal.any([this.lifetime.signal, ...(signal === undefined ? [] : [signal])])
    if (combined.aborted) return []
    const accounts = Object.values((await this.grant()).accounts).filter(account => account.enabled && account.autoResetExpiring && this.authFailure(account) === undefined)
    const results: { accountKey: string; outcome: ResetOutcome }[] = []
    for (const candidate of accounts) {
      if (combined.aborted) break
      const spent = await this.withResetLock(candidate.accountKey, async () => {
        if (combined.aborted) return undefined
        await this.persistSpentReset(candidate.accountKey)
        const current = (await this.grant()).accounts[candidate.accountKey]
        if (current === undefined || !current.enabled || !current.autoResetExpiring || this.authFailure(current) !== undefined) return undefined
        try { await this.refreshUsage(candidate.accountKey, true) }
        catch (_error) { return undefined }
        const usage = this.usageCache.get(candidate.accountKey)
        if (usage?.status !== 'ready' || (usage.resetCredits?.availableCount ?? 0) <= 0) return undefined
        let credits: readonly AvailableResetCredit[]
        try { credits = await this.fetchAvailableResetCredits(candidate.accountKey, combined) }
        catch (_error) { return undefined }
        const target = credits[0]
        if (target === undefined || !expiringResetDue(target.expiresAt, usage, this.clock(), this.autoResetPolicy.leadMs)) return undefined
        let outcome: ResetOutcome
        try {
          outcome = await this.withAccount({ kind: 'usage', accountKey: candidate.accountKey, signal: combined }, async lease =>
            consumeResetCredit(this.options.fetch, this.endpoint('wham/rate-limit-reset-credits/consume'), lease.headers, target.id, randomUUID(),
              AbortSignal.any([lease.signal, AbortSignal.timeout(this.options.tokenTimeoutMs)])))
        } catch (_error) { return undefined }
        if (outcome.code === 'reset') {
          this.clearQuotaBlockAfterReset(candidate.accountKey)
          await this.recordSpentReset(candidate.accountKey, 'expiring', outcome)
          await this.refreshUsage(candidate.accountKey, true).catch(() => undefined)
          return outcome
        }
        return undefined
      })
      if (spent !== undefined) results.push({ accountKey: candidate.accountKey, outcome: spent })
    }
    return results
  }

  /** Remove one account without deleting the shared authorization record. */
  async remove(accountKey: string, revision: number): Promise<void> {
    this.lifetime.signal.throwIfAborted()
    await this.mutate(async grant => {
      const account = grant.accounts[accountKey]
      if (!account) throw new AccountError('账号不存在。', 'ACCOUNT_NOT_FOUND')
      if (account.revision !== revision) throw new AccountError('账号已更新，请刷新后重试。', 'REVISION_CONFLICT', 409)
      delete grant.accounts[accountKey]; return true
    })
    this.native.delete(accountKey); this.modelCache.delete(accountKey); this.usageCache.delete(accountKey); this.chatUsageCache.delete(accountKey); this.cooldowns.delete(accountKey); this.cooldownStatuses.delete(accountKey); this.liveUsageRevision.delete(accountKey)
    this.clearModelFailures(accountKey)
    for (const [key, value] of this.affinity) if (value === accountKey) this.affinity.delete(key)
  }

  /** Native Provider and credential bridge, pinned by account rather than ambient route state. */
  nativeFor(accountKey: string): NativeAccount {
    const cached = this.native.get(accountKey)
    if (cached) return cached
    const read = async () => {
      const account = (await this.grant()).accounts[accountKey]
      if (account !== undefined && this.authFailure(account) !== undefined) throw new AccountError('账号授权已失效，请重新登录。', 'ACCOUNT_RELOGIN_REQUIRED', 401)
      return account?.credential
    }
    const credentials: CredentialStore = {
      read: async provider => { if (provider !== NATIVE_PROVIDER) return undefined; return read() },
      list: async () => await read() === undefined ? [] : [{ providerId: NATIVE_PROVIDER, type: 'oauth' }],
      modify: async (provider, fn, options) => {
        if (provider !== NATIVE_PROVIDER) throw new AccountError('无效的凭据提供方。', 'INVALID_PROVIDER')
        let rejectedRefresh: AccountError | undefined
        const grant = await this.mutate(async grant => {
          options?.signal?.throwIfAborted()
          const current = grant.accounts[accountKey]
          if (!current || !current.enabled) throw new AccountError('账号已删除或停用。', 'ACCOUNT_UNAVAILABLE')
          let result: Awaited<ReturnType<typeof fn>>
          try { result = await fn(current.credential) }
          catch (error) {
            const failure = accountErrorCause(error)
            if (failure?.details.authCode === undefined) throw error
            grant.accounts[accountKey] = { ...current, authFailure: { credentialTag: credentialTag(current.credential), code: failure.details.authCode, at: this.clock() }, revision: current.revision + 1, updatedAt: this.clock() }
            rejectedRefresh = failure
            return true
          }
          if (result === undefined) return false
          if (result.type !== 'oauth') throw new AccountError('订阅账号需要 OAuth 凭据。', 'INVALID_TOKEN')
          const credential = readCredential(result)
          if (credential.accountId !== current.accountId) throw new AccountError('刷新后账号发生变化。', 'ACCOUNT_CHANGED')
          const metadata = tokenMetadata(credential.access, credential.idToken, this.clock())
          const { authFailure: _oldFailure, ...kept } = current
          grant.accounts[accountKey] = { ...kept, credential, ...metadata, revision: current.revision + 1, updatedAt: this.clock(), lastRefreshAt: this.clock(),
            metadataAt: credential.idToken !== current.credential.idToken ? this.clock() : current.metadataAt ?? current.createdAt }
          return true
        })
        if (rejectedRefresh !== undefined) throw rejectedRefresh
        return grant.accounts[accountKey]?.credential
      },
      delete: async () => { throw new AccountError('请使用账号移除操作。', 'USE_ACCOUNT_REMOVE') },
    }
    const native = openaiCodexProvider(), oauth = native.auth.oauth
    if (!oauth) throw new AccountError('安装的 Codex provider 不支持 OAuth。', 'INVALID_PROVIDER')
    const requestOptions = <T extends StreamOptions>(options: T | undefined, onRefusal?: (failure: AccountRejected) => void) => {
      let cacheIdentity: string | undefined, requestedModel: string | undefined
      let requestedVariant: Pick<AccountRequest, 'reasoningEffort' | 'serviceTier'> = {}
      const headers = new Headers()
      for (const [key, value] of Object.entries(options?.headers ?? {})) if (value !== null) headers.set(key, value)
      headers.set('originator', 'codex_cli_rs'); headers.set('version', this.options.clientVersion)
      headers.set('User-Agent', codexUserAgent(this.options.clientVersion))
      codexSessionHeaders(headers, options?.cacheRetention === 'none' ? undefined : options?.sessionId)
      return Object.assign({}, options, { fetch: async (input: string | URL | Request, init?: RequestInit) => {
        const outgoing = new Headers(init?.headers)
        codexSessionHeaders(outgoing, cacheIdentity)
        const signal = init?.signal ?? new AbortController().signal
        const response = this.observeResponse(accountKey, await preflightResponse(await this.options.fetch(input, { ...init, headers: outgoing }), signal), outgoing.get('authorization')?.replace(/^Bearer /i, ''))
        // pi-ai 会把 429 改写成无状态码的说明；在其 JSON 解码前保留可分类的安全错误。
        if ([401, 402, 403, 404, 429].includes(response.status)) {
          const details = await failureDetails(response, this.clock(), signal)
          if (response.status === 404 && details.scope !== 'model') throw new AccountError('模型请求返回 HTTP 404。', 'UPSTREAM_NOT_FOUND', 404, details)
          const failure = new AccountRejected(response.status as 401 | 402 | 403 | 404 | 429, details)
          await this.noteFailure(accountKey, 'text', failure, outgoing.get('authorization')?.replace(/^Bearer /i, ''), requestedModel, requestedVariant)
          onRefusal?.(failure)
          throw failure
        }
        return response
      }, transport: 'sse' as const, maxRetries: 0, headers: Object.fromEntries(headers),
        onPayload: async (payload: unknown, model: Model<Api>) => {
          const body = adaptCodexBody(await options?.onPayload?.(payload, model) ?? payload)
          cacheIdentity = typeof body.prompt_cache_key === 'string' ? body.prompt_cache_key : undefined
          requestedModel = typeof body.model === 'string' ? body.model : model.id
          const reasoning = body.reasoning
          requestedVariant = { ...(reasoning !== null && typeof reasoning === 'object' && 'effort' in reasoning && typeof reasoning.effort === 'string' ? { reasoningEffort: reasoning.effort } : {}),
            ...(typeof body.service_tier === 'string' ? { serviceTier: body.service_tier } : {}) }
          return body
        } })
    }
    const providerWithRefusal = (onRefusal?: (failure: AccountRejected) => void): Provider<'openai-codex-responses'> => ({ ...native, auth: { ...native.auth, oauth: { ...oauth,
      // 已处于 CredentialStore.modify 锁内；这里仅兑换令牌，不重入持久锁。
      refresh: async (credential, signal) => {
        this.refreshing.add(accountKey)
        try { return await exchangeTokens(this.options, { grant_type: 'refresh_token', refresh_token: credential.refresh }, AbortSignal.any([signal, AbortSignal.timeout(this.options.tokenTimeoutMs)]),
          { ...readCredential(credential), type: 'oauth' }) }
        finally { this.refreshing.delete(accountKey) }
      },
    } }, stream: (model, context, options) => native.stream(model, context, requestOptions(options, onRefusal)),
    streamSimple: (model, context, options) => native.streamSimple(model, context, requestOptions(options, onRefusal)) })
    const provider = providerWithRefusal()
    const authContext: AuthContext = { env: async () => undefined, fileExists: async () => false }
    const models = createModels({ credentials, authContext }); models.setProvider(provider)
    const result = { provider, credentials, authContext, models, providerWithRefusal }; this.native.set(accountKey, result); return result
  }

  /** Hold account capacity through completion; only an explicit pre-output AccountRejected permits a bounded account switch. */
  async withAccount<T>(request: AccountRequest, operation: (lease: AccountLease) => Promise<T>): Promise<T> {
    return this.withCandidates(request, undefined, operation)
  }

  /** Adapter-only generation freeze: new accounts cannot enter an already prepared request. */
  async withCandidates<T>(request: AccountRequest, allowed: ReadonlySet<string> | undefined, operation: (lease: AccountLease) => Promise<T>): Promise<T> {
    const signal = AbortSignal.any([this.lifetime.signal, ...(request.signal ? [request.signal] : [])])
    const task = this.runCandidates({ ...request, signal }, allowed, operation)
    this.leases.add(task)
    try { return await task } finally { this.leases.delete(task) }
  }

  private async runCandidates<T>(request: AccountRequest & { signal: AbortSignal }, allowed: ReadonlySet<string> | undefined, operation: (lease: AccountLease) => Promise<T>, wireModel?: string, triedAutoReset = false): Promise<T> {
    request.signal?.throwIfAborted()
    if (request.kind === 'text' && request.model !== undefined && allowed === undefined) {
      const route = selectModelRoute(await this.discoverRoutes(), request.model, request.reasoningEffort, request.serviceTier)
      allowed = new Set(route?.view.accountKeys ?? [])
      wireModel = route?.view.baseModelId
    }
    if (request.kind === 'text' || request.includedQuotaOnly) {
      // 调度不能依赖账号页面被打开；额度查询失败仅使额度未知，不撤销模型权限。
      const candidates = Object.values((await this.grant()).accounts).filter(account => account.enabled
        && (allowed === undefined || allowed.has(account.accountKey)) && (request.accountKey === undefined || request.accountKey === account.accountKey))
      await raceAbort(Promise.all(candidates.map(account => this.refreshUsage(account.accountKey))), request.signal)
    }
    request.signal.throwIfAborted()
    const grant = await this.grant(), now = this.clock()
    if (request.accountKey !== undefined) {
      const pinned = grant.accounts[request.accountKey]
      if (pinned !== undefined && this.authFailure(pinned) !== undefined) throw new AccountError('账号授权已失效，请重新登录。', 'ACCOUNT_RELOGIN_REQUIRED', 401)
    }
    const eligible = Object.values(grant.accounts).filter(account => account.enabled && (allowed === undefined || allowed.has(account.accountKey))
      && this.authFailure(account) === undefined
      && (request.accountKey === undefined || request.accountKey === account.accountKey)
      && (this.cooldowns.get(account.accountKey)?.[request.kind] ?? 0) <= now
      && (this.modelWait(account.accountKey, request, wireModel ?? request.model)?.until ?? 0) <= now
      && !(request.kind === 'text' && quotaBlocks(this.usageCache.get(account.accountKey), account.allowCredits, now))
      && (!request.includedQuotaOnly || imageProbeQuotaAllowed(this.usageCache.get(account.accountKey), account.allowCredits, request.includedQuotaOnly.minimumRemainingPercent)))
    const affinityKey = request.sessionId === undefined ? undefined : `${request.kind}:${request.model ?? ''}:${request.sessionId}`
    const sticky = affinityKey === undefined ? undefined : this.affinity.get(affinityKey)
    eligible.sort((a, b) => (b.priority - a.priority) || ((this.inflight.get(a.accountKey) ?? 0) - (this.inflight.get(b.accountKey) ?? 0))
      || ((this.usageCache.get(a.accountKey)?.primary?.usedPercent ?? 0) - (this.usageCache.get(b.accountKey)?.primary?.usedPercent ?? 0)))
    const account = eligible.find(account => account.accountKey === sticky) ?? eligible[0]
    if (account && request.kind === 'text' && !triedAutoReset && account.allowCredits && account.autoResetWeek) {
      // Magpie resetBeforeCredits: 周限额已耗尽且允许花额外积分时，先用免费重置卡而不是先扣付费积分。
      const usage = this.usageCache.get(account.accountKey)
      if (weekUsedUpAt(usage, now) !== undefined && (usage?.resetCredits?.availableCount ?? 0) > 0) {
        await this.autoUseWeeklyReset(account.accountKey, request.signal)
      }
    }
    if (!account) {
      // Magpie autoReset: 仅当账号池中没有其他可用账号时，才尝试对周限额耗尽且开启自动重置的候选账号消费重置卡。
      if (request.kind === 'text' && !triedAutoReset) {
        const autoResetCandidates = Object.values(grant.accounts)
          .filter(candidate => candidate.enabled && candidate.autoResetWeek && this.authFailure(candidate) === undefined
            && (allowed === undefined || allowed.has(candidate.accountKey))
            && (request.accountKey === undefined || request.accountKey === candidate.accountKey))
          .sort((a, b) => b.priority - a.priority)
        for (const candidate of autoResetCandidates) {
          const outcome = await this.autoUseWeeklyReset(candidate.accountKey, request.signal)
          if (outcome?.code === 'reset') {
            return this.runCandidates(request, allowed, operation, wireModel, true)
          }
        }
      }
      const waiting = Object.values(grant.accounts).filter(account => account.enabled && this.authFailure(account) === undefined
        && (allowed === undefined || allowed.has(account.accountKey)) && (request.accountKey === undefined || request.accountKey === account.accountKey)
        && Math.max(this.cooldowns.get(account.accountKey)?.[request.kind] ?? 0, this.modelWait(account.accountKey, request, wireModel ?? request.model)?.until ?? 0) > now)
        .map(account => {
          const model = this.modelWait(account.accountKey, request, wireModel ?? request.model)
          const at = this.cooldowns.get(account.accountKey)?.[request.kind] ?? 0
          return (model?.until ?? 0) > at ? { at: model!.until, status: model!.status } : { at, status: this.cooldownStatuses.get(account.accountKey)?.[request.kind] ?? 429 }
        })
        .sort((a, b) => a.at - b.at)[0]
      throw new AccountError('没有可用的订阅账号，请登录、启用账号或等待额度恢复。', 'NO_AVAILABLE_ACCOUNT', waiting?.status,
        waiting === undefined ? {} : { retryAt: waiting.at })
    }
    if (affinityKey !== undefined) {
      this.affinity.delete(affinityKey); this.affinity.set(affinityKey, account.accountKey)
      while (this.affinity.size > this.options.sessionAffinityLimit) { const oldest = this.affinity.keys().next().value; if (oldest !== undefined) this.affinity.delete(oldest) }
    }
    this.inflight.set(account.accountKey, (this.inflight.get(account.accountKey) ?? 0) + 1)
    let rejected: AccountRejected | undefined
    let usedAccess: string | undefined
    try {
      const resolved = await this.nativeFor(account.accountKey).models.getAuth(NATIVE_PROVIDER, request.signal === undefined ? {} : { signal: request.signal })
      const accessToken = resolved?.auth.apiKey
      if (!accessToken) throw new AccountError('订阅账号没有有效认证信息，请重新登录。', 'MISSING_CREDENTIAL')
      usedAccess = accessToken
      const metadata = tokenMetadata(accessToken)
      if (metadata.accountId !== account.accountId) throw new AccountError('请求认证与选中账号不一致。', 'ACCOUNT_CHANGED')
      request.signal?.throwIfAborted()
      return await raceAbort(operation({ accountKey: account.accountKey, accountId: account.accountId, accessToken, signal: request.signal,
        ...(wireModel === undefined ? {} : { model: wireModel }),
        headers: { Authorization: `Bearer ${accessToken}`, 'chatgpt-account-id': account.accountId },
        observeResponse: response => this.observeResponse(account.accountKey, response, accessToken) }), request.signal)
    } catch (error) {
      // 凭据刷新发生在发送业务请求之前；终止型刷新拒绝也可转到另一个已捕获账号。
      const cause = accountErrorCause(error)
      if (usedAccess === undefined && cause?.details.authCode !== undefined && request.accountKey === undefined) error = new AccountRejected(401, cause.details)
      if (error instanceof Error && 'status' in error && typeof error.status === 'number' && ([401, 402, 403, 429].includes(error.status)
        || error instanceof AccountError && error.status === 404 && error.details.scope === 'model')) {
        const renewed = error.status === 401 && usedAccess !== undefined && await this.renewRejectedCredential(account.accountKey, usedAccess)
        if (!renewed) await this.noteFailure(account.accountKey, request.kind, error instanceof AccountError ? error : new AccountError('账号请求被拒绝。', 'ACCOUNT_REJECTED', error.status), usedAccess, wireModel ?? request.model, request)
        else this.clearAuthCooldowns(account.accountKey)
      }
      if (error instanceof AccountRejected && request.accountKey === undefined) rejected = error
      else throw error
    } finally { this.inflight.set(account.accountKey, Math.max(0, (this.inflight.get(account.accountKey) ?? 1) - 1)) }
    const remaining = new Set(eligible.filter(candidate => candidate.accountKey !== account.accountKey).map(candidate => candidate.accountKey))
    if (remaining.size === 0) throw rejected
    return this.runCandidates(request, remaining, operation, wireModel)
  }

  private clearAuthCooldowns(accountKey: string): void {
    const cooldown = this.cooldowns.get(accountKey), statuses = this.cooldownStatuses.get(accountKey)
    for (const kind of operations) if (statuses?.[kind] === 401) { delete cooldown?.[kind]; delete statuses[kind] }
  }

  private clearModelFailures(accountKey: string): void {
    const prefix = JSON.stringify([accountKey]).slice(0, -1) + ','
    for (const key of this.modelCooldowns.keys()) if (key.startsWith(prefix)) this.modelCooldowns.delete(key)
    this.modelEtags.delete(accountKey)
  }

  private modelWait(accountKey: string, request: AccountRequest, model?: string): { until: number; status: number } | undefined {
    const prefix = [accountKey, request.kind, model]
    return [this.modelCooldowns.get(JSON.stringify(prefix)),
      this.modelCooldowns.get(JSON.stringify([...prefix, 'reasoning', request.reasoningEffort])),
      this.modelCooldowns.get(JSON.stringify([...prefix, 'serviceTier', request.serviceTier]))]
      .filter((value): value is { until: number; status: number } => value !== undefined).sort((a, b) => b.until - a.until)[0]
  }

  private async noteFailure(accountKey: string, kind: AccountOperation, failure: AccountError, usedAccess?: string, model?: string, variant: Pick<AccountRequest, 'reasoningEffort' | 'serviceTier'> = {}): Promise<void> {
    const cooldown = { ...this.cooldowns.get(accountKey) }, statuses = { ...this.cooldownStatuses.get(accountKey) }
    const until = Math.max(this.clock() + this.options.cooldownMs, failure.details.retryAt ?? 0)
    if (failure.details.scope === 'model' && model !== undefined && failure.status !== 401) {
      for (const [key, item] of this.modelCooldowns) if (item.until <= this.clock()) this.modelCooldowns.delete(key)
      const key = JSON.stringify([accountKey, kind, model, ...(failure.details.variant === undefined ? [] : [failure.details.variant, failure.details.variant === 'reasoning' ? variant.reasoningEffort : variant.serviceTier])]), previous = this.modelCooldowns.get(key)
      this.modelCooldowns.delete(key); this.modelCooldowns.set(key, { until: Math.max(until, previous?.until ?? 0), status: failure.status ?? 403 })
      while (this.modelCooldowns.size > this.options.modelCooldownLimit) { const oldest = this.modelCooldowns.keys().next().value; if (oldest !== undefined) this.modelCooldowns.delete(oldest) }
      return
    }
    for (const operation of failure.status === 401 ? operations : [kind]) if (until > (cooldown[operation] ?? 0)
      || until === cooldown[operation] && failure.status !== 401) {
      cooldown[operation] = until; statuses[operation] = failure.status ?? 0
    }
    this.cooldowns.set(accountKey, cooldown); this.cooldownStatuses.set(accountKey, statuses)
    const code = failure.details.authCode
    if (code !== undefined && usedAccess !== undefined) await this.mutate(async grant => {
      const current = grant.accounts[accountKey]
      if (!current || current.credential.access !== usedAccess) return false
      if (this.authFailure(current)?.code === code) return false
      grant.accounts[accountKey] = { ...current, authFailure: { code, credentialTag: credentialTag(current.credential), at: this.clock() }, revision: current.revision + 1, updatedAt: this.clock() }
      return true
    })
  }

  private async renewRejectedCredential(accountKey: string, rejectedAccess: string): Promise<boolean> {
    try {
      const credential = await this.nativeFor(accountKey).credentials.modify(NATIVE_PROVIDER, async current => {
        if (current?.type !== 'oauth' || current.access !== rejectedAccess) return undefined
        // 上游可在 JWT 到期前撤下 access token；锁内比较可避免并发 401 重复轮换。
        return exchangeTokens(this.options, { grant_type: 'refresh_token', refresh_token: current.refresh }, AbortSignal.timeout(this.options.tokenTimeoutMs),
          { ...readCredential(current), type: 'oauth' })
      })
      return credential?.type === 'oauth' && credential.access !== rejectedAccess
    } catch (_error) {
      // 原 401 继续返回调用方并进入冷却；刷新失败不会转成成功或覆盖新授权。
      return false
    }
  }

  private observeResponse(accountKey: string, response: Response, usedAccess?: string): Response {
    const etag = response.headers.get('x-models-etag')
    if (response.ok && etag !== null && etag.length > 0 && etag.length <= 512) this.modelEtags.set(accountKey, etag)
    return observeCodexQuota(response, this.clock(), windows => {
      const previous = this.usageCache.get(accountKey)
      this.liveUsageRevision.set(accountKey, (this.liveUsageRevision.get(accountKey) ?? 0) + 1)
      const next: AccountUsage = { ...previous, ...windows, status: 'ready', freshness: 'fresh', fetchedAt: this.clock(), lastSuccessfulAt: this.clock(), attemptedAt: this.clock() }
      delete next.errorCode
      if (next.heldReason === 'usage-limit' && [next.primary, next.secondary].every(window => window === undefined || window.usedPercent < 100 || (window.resetAt ?? Infinity) <= this.clock())) {
        next.held = false; delete next.heldReason; delete next.allowed
      }
      this.usageCache.set(accountKey, next)
      if (usedAccess !== undefined) void this.mutate(async grant => {
        const account = grant.accounts[accountKey]
        // 排队落盘时再次比较实时值和凭据，避免旧流或旧账号授权覆盖更新的观察。
        if (this.usageCache.get(accountKey) !== next || account?.credential.access !== usedAccess) return false
        grant.accounts[accountKey] = { ...account, lastUsage: next }; return true
      }).then(grant => {
        if (grant.accounts[accountKey]?.credential.access !== usedAccess && this.usageCache.get(accountKey) === next) this.usageCache.delete(accountKey)
      }, () => {
        if (!this.disposed && this.usageCache.get(accountKey) === next) this.usageCache.set(accountKey, { ...next, status: 'error', freshness: 'stale', errorCode: 'USAGE_STORAGE_FAILED' })
      })
    })
  }

  private endpoint(path: string): string { return `${this.options.baseUrl.replace(/\/$/, '')}/${path}` }

  private async refreshModels(accountKey: string, force = false): Promise<void> {
    const version = await (this.options.resolveClientVersion?.() ?? Promise.resolve(this.options.clientVersion))
    const cached = this.modelCache.get(accountKey)
    if (!force && cached && cached.version === version && cached.settingsRevision === this.modelSettingsRevision && cached.etag === this.modelEtags.get(accountKey) && this.clock() - cached.at < this.options.discoveryTtlMs) return
    const pending = this.modelPending.get(accountKey)
    if (pending) { await pending; return this.refreshModels(accountKey, force) }
    const settings = this.modelSettings, settingsRevision = this.modelSettingsRevision, observedEtag = this.modelEtags.get(accountKey)
    const task = this.withAccount({ kind: 'models', accountKey }, async lease => {
      const response = await this.options.fetch(`${this.endpoint('codex/models')}?client_version=${encodeURIComponent(version)}`, {
        headers: { ...lease.headers, originator: 'codex_cli_rs', version, 'User-Agent': codexUserAgent(version), 'OpenAI-Beta': 'responses=experimental' }, signal: AbortSignal.any([lease.signal, AbortSignal.timeout(this.options.tokenTimeoutMs)]), redirect: 'error' })
      if (!response.ok) throw new AccountError('模型目录读取失败。', 'MODEL_DISCOVERY_FAILED', response.status, await failureDetails(response, this.clock(), lease.signal))
      const snapshot = resolveCodexModels(await readBoundedJson(response, 1_048_576, lease.signal), this.nativeFor(accountKey).provider.getModels(), settings, this.endpoint('codex'))
      if ((await this.grant()).accounts[accountKey]?.credential.access !== lease.accessToken) return
      const returnedEtag = response.headers.get('x-models-etag')
      const etag = returnedEtag !== null && returnedEtag.length > 0 && returnedEtag.length <= 512 ? returnedEtag : observedEtag
      if (this.modelEtags.get(accountKey) === observedEtag && etag !== undefined) this.modelEtags.set(accountKey, etag)
      this.modelCache.set(accountKey, { status: 'ready', at: this.clock(), lastGoodAt: this.clock(), models: snapshot.views, snapshot, version, settingsRevision, ...(etag === undefined ? {} : { etag }) })
    }).catch(() => { if (!this.disposed) this.modelCache.set(accountKey, { status: 'error', at: this.clock(), ...(cached?.lastGoodAt === undefined ? {} : { lastGoodAt: cached.lastGoodAt }), models: cached?.models ?? [],
      snapshot: cached?.snapshot ?? { models: [], views: [], defaults: new Map() }, version, settingsRevision, ...(observedEtag === undefined ? {} : { etag: observedEtag }) }) })
      .finally(() => { this.modelPending.delete(accountKey) })
    this.modelPending.set(accountKey, task); return task
  }

  private async refreshChatUsage(accountKey: string): Promise<void> {
    const pending = this.chatUsagePending.get(accountKey)
    if (pending) return pending
    let errorStatus: number | undefined
    let observedAccess: string | undefined
    const task = this.withAccount({ kind: 'usage', accountKey }, async lease => {
      observedAccess = lease.accessToken
      const signal = AbortSignal.any([lease.signal, AbortSignal.timeout(this.options.tokenTimeoutMs)])
      const response = await this.options.fetch(this.endpoint('conversation/init'), { method: 'POST', redirect: 'error', signal,
        headers: { ...lease.headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ conversation_id: null, conversation_origin: null, gizmo_id: null, requested_default_model: null,
          system_hints: null, timezone: 'UTC', timezone_offset_min: 0 }) })
      if (!response.ok) {
        errorStatus = response.status; await response.body?.cancel()
        // Composer access failure is local to this observation, not an account-wide auth or Work quota failure.
        throw new AccountError('Chat usage metadata could not be read.', 'CHAT_USAGE_HTTP_FAILED')
      }
      const value = parseChatUsage(await readBoundedJson(response, 262_144, signal), this.clock())
      if ((await this.grant()).accounts[accountKey]?.credential.access === lease.accessToken) this.chatUsageCache.set(accountKey, value)
    }).catch(async (error: unknown) => {
      if (this.disposed) return
      const current = (await this.grant()).accounts[accountKey]
      if (current === undefined || observedAccess !== undefined && current.credential.access !== observedAccess) return
      const previous = this.chatUsageCache.get(accountKey)
      const { errorStatus: _oldStatus, ...kept } = previous ?? {}
      this.chatUsageCache.set(accountKey, { ...kept, status: 'error', freshness: previous?.lastSuccessfulAt === undefined ? 'unknown' : 'stale',
        fetchedAt: previous?.fetchedAt ?? this.clock(), attemptedAt: this.clock(),
        errorCode: errorStatus !== undefined ? 'CHAT_USAGE_HTTP_FAILED' : error instanceof ZodError || error instanceof SyntaxError
          || error instanceof AccountError && ['INVALID_RESPONSE', 'RESPONSE_TOO_LARGE'].includes(error.code) ? 'CHAT_USAGE_INVALID_RESPONSE'
          : error instanceof Error && error.name === 'TimeoutError' ? 'CHAT_USAGE_TIMEOUT' : 'CHAT_USAGE_POLL_FAILED',
        ...(errorStatus !== undefined && errorStatus >= 400 && errorStatus <= 599 ? { errorStatus } : {}) })
    }).finally(() => { this.chatUsagePending.delete(accountKey) })
    this.chatUsagePending.set(accountKey, task); return task
  }

  private async refreshUsage(accountKey: string, force = false): Promise<void> {
    const cached = this.usageCache.get(accountKey)
    if (!force && cached && this.clock() - (cached.attemptedAt ?? cached.fetchedAt) < this.options.discoveryTtlMs) return
    const pending = this.usagePending.get(accountKey)
    if (pending) { await pending; return force ? this.refreshUsage(accountKey, true) : undefined }
    const liveRevision = this.liveUsageRevision.get(accountKey) ?? 0
    const task = this.withAccount({ kind: 'usage', accountKey }, async lease => {
      const response = await this.options.fetch(this.endpoint('wham/usage'), { headers: { ...lease.headers, originator: 'codex_cli_rs', version: this.options.clientVersion, 'User-Agent': codexUserAgent(this.options.clientVersion) }, signal: AbortSignal.any([lease.signal, AbortSignal.timeout(this.options.tokenTimeoutMs)]), redirect: 'error' })
      if (!response.ok) throw new AccountError('额度读取失败。', 'USAGE_FAILED', response.status, await failureDetails(response, this.clock(), lease.signal))
      const value = parseAccountUsage(await readBoundedJson(response, 262_144, lease.signal), this.clock())
      if ((value.resetCredits?.availableCount ?? 0) > 0) {
        try {
          const details = await this.options.fetch(this.endpoint('wham/rate-limit-reset-credits'), { headers: lease.headers,
            signal: AbortSignal.any([lease.signal, AbortSignal.timeout(this.options.tokenTimeoutMs)]), redirect: 'error' })
          if (details.ok) {
            const rawDetails = await readBoundedJson(details, 262_144, lease.signal)
            const earliestExpiresAt = resetCreditExpiry(rawDetails, value.resetCredits!.availableCount, this.clock())
            if (earliestExpiresAt !== undefined) value.resetCredits!.earliestExpiresAt = earliestExpiresAt
            const parsedCredits = parseAvailableResetCredits(rawDetails)
            if (parsedCredits !== undefined && parsedCredits.length === value.resetCredits!.availableCount) {
              value.resetCredits!.expiries = parsedCredits.map(credit => credit.expiresAt)
            }
          } else await details.body?.cancel()
        } catch (_error) { lease.signal.throwIfAborted() /* 明细是只读补充；失败时保留 usage 已确认的数量。 */ }
      }
      const latest = (this.liveUsageRevision.get(accountKey) ?? 0) !== liveRevision ? this.usageCache.get(accountKey) : undefined
      // 成功但缺字段也不能被当作额度恢复；已知窗口保留到新的同名窗口或已知重置时间。
      const primary = latest?.primary ?? value.primary ?? cached?.primary, secondary = latest?.secondary ?? value.secondary ?? cached?.secondary
      const next: AccountUsage = { ...value, ...(primary === undefined ? {} : { primary }), ...(secondary === undefined ? {} : { secondary }),
        ...(value.allowed === undefined && value.credits === undefined && cached?.allowed === false
          ? { allowed: false, ...(cached.held === undefined ? {} : { held: cached.held }), ...(cached.heldReason === undefined ? {} : { heldReason: cached.heldReason }) } : {}) }
      let accepted = false
      try {
        await this.mutate(async grant => {
          const account = grant.accounts[accountKey]
          if (account?.credential.access !== lease.accessToken) return false
          if ((this.liveUsageRevision.get(accountKey) ?? 0) !== liveRevision) {
            const live = this.usageCache.get(accountKey)
            if (live?.primary !== undefined) next.primary = live.primary
            if (live?.secondary !== undefined) next.secondary = live.secondary
          }
          // 额度属于同一用户和工作区；独立于控制项 revision 保留，避免重启或轮询失败解除禁用积分的保护。
          grant.accounts[accountKey] = { ...account, lastUsage: next }; accepted = true; return true
        })
      } catch (_error) {
        this.usageCache.set(accountKey, { ...next, status: 'error', freshness: 'stale', errorCode: 'USAGE_STORAGE_FAILED' })
        return
      }
      if (accepted) this.usageCache.set(accountKey, next)
    }).catch((error: unknown) => { if (!this.disposed && (this.liveUsageRevision.get(accountKey) ?? 0) === liveRevision) {
      const kept = this.usageCache.get(accountKey) ?? cached
      const failure = accountErrorCause(error)
      const errorStatus = failure?.status !== undefined && failure.status >= 400 && failure.status <= 599 ? failure.status : undefined
      const errorCode = errorStatus !== undefined ? 'USAGE_HTTP_FAILED' : error instanceof ZodError || error instanceof SyntaxError || failure?.code === 'INVALID_RESPONSE' || failure?.code === 'RESPONSE_TOO_LARGE' ? 'USAGE_INVALID_RESPONSE'
        : error instanceof Error && error.name === 'TimeoutError' ? 'USAGE_TIMEOUT' : 'USAGE_POLL_FAILED'
      // 只投影稳定分类和 HTTP 状态；异常消息可能包含请求、令牌或上游正文。
      const { errorStatus: _previousStatus, ...previous } = kept ?? {}
      this.usageCache.set(accountKey, { ...previous, status: 'error', errorCode, ...(errorStatus === undefined ? {} : { errorStatus }),
        freshness: kept?.lastSuccessfulAt === undefined ? 'unknown' : 'stale', fetchedAt: kept?.fetchedAt ?? this.clock(), attemptedAt: this.clock() })
    } })
      .finally(() => { this.usagePending.delete(accountKey) })
    this.usagePending.set(accountKey, task); return task
  }

  private async discoverRoutes(): Promise<readonly CodexModelRoute[]> {
    this.lifetime.signal.throwIfAborted()
    const accounts = Object.values((await this.grant()).accounts).filter(account => account.enabled && this.authFailure(account) === undefined)
    await Promise.all(accounts.map(account => this.refreshModels(account.accountKey)))
    this.lifetime.signal.throwIfAborted()
    const current = await this.grant()
    return buildModelRoutes(accounts.flatMap(account => {
      const latest = current.accounts[account.accountKey], snapshot = this.modelCache.get(account.accountKey)?.snapshot
      return latest?.enabled === true && this.authFailure(latest) === undefined && snapshot !== undefined ? [{ accountKey: account.accountKey, snapshot: structuredClone(snapshot) }] : []
    }))
  }

  /** Fetch coherent capability routes; retain last-good discovery on transient failure. */
  async models(): Promise<readonly CodexModelView[]> {
    return (await this.discoverRoutes()).map(route => { const { baseModelId: _base, capabilityId: _capability, routeKind: _kind, accountKeys: _accounts, ...view } = route.view; return view })
  }

  /** Inspect safe route IDs and their compatible fallback accounts.
   * @returns Complete capability groups without credential values.
   */
  async modelRoutes(): Promise<readonly CodexModelRouteView[]> { return (await this.discoverRoutes()).map(route => route.view) }

  /** Freeze one route's descriptors and candidate accounts before native preparation.
   * @param model Public model ID or capability alias.
   * @returns One detached discovery generation, when the model is available.
   */
  async captureModelRoute(model: string): Promise<CodexModelRoute | undefined> {
    return selectModelRoute(await this.discoverRoutes(), model)
  }

  /** Capture a model's primary route together with sibling service-tier accounts for Magpie-style tier fallback.
   * @param model Public model ID or capability alias.
   * @returns Primary route, per-account snapshots/tiers, and unioned declared service tiers across compatible accounts.
   */
  async captureModelTierPool(model: string): Promise<{
    readonly primary: CodexModelRoute
    readonly accounts: ReadonlyMap<string, { readonly snapshot: CodexModelSnapshot; readonly baseModelId: string; readonly serviceTiers?: readonly string[] }>
    readonly serviceTiers?: readonly string[]
  } | undefined> {
    const routes = await this.discoverRoutes()
    const primary = selectModelRoute(routes, model)
    if (primary === undefined) return undefined
    const siblingRoutes = primary.view.routeKind === 'capability'
      ? [primary]
      : routes.filter(route => route.view.baseModelId === primary.view.baseModelId
        && route.view.contextWindow === primary.view.contextWindow
        && route.view.maxTokens === primary.view.maxTokens
        && route.view.nativeWebSearch === primary.view.nativeWebSearch
        && route.view.defaultReasoningEffort === primary.view.defaultReasoningEffort
        && JSON.stringify(route.snapshot.models[0]?.thinkingLevelMap) === JSON.stringify(primary.snapshot.models[0]?.thinkingLevelMap)
        && JSON.stringify(route.snapshot.models[0]?.compat) === JSON.stringify(primary.snapshot.models[0]?.compat)
        && JSON.stringify([...route.view.input].sort()) === JSON.stringify([...primary.view.input].sort())
        && JSON.stringify(route.view.reasoningEfforts ?? []) === JSON.stringify(primary.view.reasoningEfforts ?? []))
    const accounts = new Map<string, { readonly snapshot: CodexModelSnapshot; readonly baseModelId: string; readonly serviceTiers?: readonly string[] }>()
    const unionTiers = new Set<string>()
    for (const route of [primary, ...siblingRoutes]) {
      for (const tier of route.view.serviceTiers ?? []) unionTiers.add(tier)
      for (const accountKey of route.view.accountKeys) {
        const cachedView = this.modelCache.get(accountKey)?.snapshot.views.find(view => view.id === route.view.baseModelId)
        const tiers = cachedView?.serviceTiers ?? route.view.serviceTiers
        for (const tier of tiers ?? []) unionTiers.add(tier)
        if (!accounts.has(accountKey)) {
          accounts.set(accountKey, {
            snapshot: primary.snapshot,
            baseModelId: primary.view.baseModelId,
            ...(tiers === undefined ? {} : { serviceTiers: tiers }),
          })
        }
      }
    }
    return {
      primary,
      accounts,
      ...(unionTiers.size === 0 ? {} : { serviceTiers: [...unionTiers] }),
    }
  }

  /** Capture only accounts that can satisfy every advertised capability of the route. */
  async modelAccounts(model: string): Promise<ReadonlySet<string>> {
    return new Set((await this.captureModelRoute(model))?.view.accountKeys ?? [])
  }
}
