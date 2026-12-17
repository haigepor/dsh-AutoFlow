import packageInfo from '../../package.json' with { type: 'json' }
import { ConversationRecords, photoResultEnvelope } from './afp-conversation-records.js'
import { randomBytes, randomUUID } from 'node:crypto'
import { Store, digest } from './afp-state-store.js'
import { Connection } from './afp-credentials.js'
import { Changes } from './afp-change-plans.js'
import { WorkbenchData } from './afp-workbench-data.js'
import { AfpDownloads, downloadErrorCode } from './afp-downloads.js'
import { categories, chooseCategories, refreshRun, summary } from './afp-refresh-workflow.js'
import { planAfpSearch } from '../vendor/auto-afp-img/afp-search-planner.mjs'
import { CATEGORY_PROFILES } from '../vendor/auto-afp-img/afp-photo-search.mjs'
import { isPrivateSelection, selectionDocIds } from '../vendor/auto-afp-img/afp-collection-run.mjs'
import { resolveConfig } from '../../config-schema.js'
import { readFailure } from '../vendor/auto-afp-img/read-failure.mjs'
import { boundedWork } from '../vendor/auto-afp-img/bounded-work.mjs'
import { AfpDiagnostics, diagnosticFailure } from './afp-diagnostics.js'
import { categoryTargets, resolveCategoryBinding } from './afp-category-bindings.js'
import { CollectionCache } from './afp-collection-cache.js'
import { RefreshPool } from './afp-refresh-pool.js'
import { createCandidateDedup } from './afp-candidate-dedup.js'
import { AfpAgentOperations } from './afp-agent-operations.js'

function photoMembership(selection) {
  const rows = Array.isArray(selection) ? selection : selection?.docs ?? selection?.content ?? selection?.documents ?? []
  if (!Array.isArray(rows)) throw new Error('Invalid AFP collection contents')
  return new Set(rows.map(item => typeof item === 'string' ? item : item?.id ?? item?.uno)
    .filter(id => typeof id === 'string').map(id => id.trim()).filter(Boolean))
}

/** Shared profile service. Closing a view never cancels an admitted task. */
export class AfpService {
  constructor(ctx, config, dependencies = {}) {
    this.ctx = ctx; this.config = config
    this.store = dependencies.store ?? new Store(ctx.profileContext.home, ctx.profileContext.dir, config.maxStateBytes, config)
    this.diagnostics = new AfpDiagnostics(this.store, config)
    this.conversationRecords = new ConversationRecords(this.store, config)
    this.connection = dependencies.connection ?? new Connection(ctx.credentials, config, globalThis.fetch, { llm: ctx.llm, attachments: ctx.attachments })
    this.workbench = dependencies.workbench ?? new WorkbenchData({ ctx, config, store: this.store, connection: this.connection })
    this.connect = (...args) => this.connection.open(...args)
    this.pool = new RefreshPool(config)
    this.admissions = new Set()
    this.collectionCache = new CollectionCache(this.store, config, this.connect, this.pool,
      (message, error) => this.ctx.logger?.warn(message, diagnosticFailure(error, 'collections')))
    this.changes = dependencies.changes ?? new Changes({ store: this.store, config, connect: this.connect })
    this.flags = new Set(); this.live = new Map(); this.challenges = new Map(); this.stopping = false; this.writeEpoch = 0
    this.pageOwner = `profile:${digest(ctx.profileContext.dir)}`
    this.previewCacheScope = randomUUID()
    this.downloads = dependencies.downloads ?? new AfpDownloads({ ctx, config, connection: this.connection, store: this.store,
      schedule: (feature, label, operation, owner, downloadId) => this.job(feature, owner, label, operation, undefined, { operation: 'download', target: downloadId }), requireFeature: feature => this.require(feature) })
    this.agentOperations = new AfpAgentOperations(this)
  }
  get dedupSnapshot() { return this.collectionCache.snapshot }

  /** The refresh feature starts one read-only check, independent of jobs and views. */
  startDailyCheck() {
    if (this.warmup || !this.config.dailyCollectionCache || !this.config.dedupSnapshotTtlMs || this.config.dedupReadMode !== 'full') return
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(this.config.preparationTimeoutMs)])
    const done = this.warmIfConfigured(signal).catch(error => {
      if (!controller.signal.aborted) this.collectionCache.warn('AFP background check failed; next refresh will revalidate', error)
    }).finally(() => { this.warmup = null })
    this.warmup = { controller, done }
  }
  async warmIfConfigured(signal) {
    if (this.ctx.credentials) {
      const configured = async key => (await this.ctx.credentials.describe(this.config[key])).configured
      if (!await configured('accessTokenRef') && !(await configured('usernameRef') && await configured('passwordRef'))) return
    }
    signal.throwIfAborted()
    await this.collectionCache.warm(signal)
  }
  async stopDailyCheck() {
    this.warmup?.controller.abort()
    await this.warmup?.done
    this.collectionCache.invalidate()
  }
  require(feature) { if (this.stopping || !this.flags.has(feature)) throw new Error(`AFP feature unavailable: ${feature}`) }
  async enable(feature) {
    if (this.flags.has(feature)) throw new Error(`Duplicate AFP feature: ${feature}`)
    this.flags.add(feature)
    if (feature === 'read') { this.previewCacheScope = randomUUID(); this.workbench.enableReads() }
    if (feature === 'write') this.writeEpoch++
    return async () => {
      this.flags.delete(feature)
      if (feature === 'read') this.previewCacheScope = randomUUID()
      if (feature === 'write') { this.writeEpoch++; this.challenges.clear() }
      const tasks = [...this.live.values()].filter(task => task.feature === feature)
      for (const task of tasks) task.controller.abort()
      await Promise.allSettled(tasks.map(task => task.done))
      if (feature === 'read') await this.workbench.disableReads()
      if (feature === 'refresh') await this.stopDailyCheck()
    }
  }
  async dispose() {
    this.stopping = true; this.challenges.clear(); this.flags.clear()
    const tasks = [...this.live.values()]
    for (const task of tasks) task.controller.abort()
    await this.workbench.dispose()
    this.downloads.dispose()
    this.agentOperations.dispose()
    await Promise.allSettled(tasks.map(task => task.done))
    await this.stopDailyCheck()
    this.conversationRecords.dispose()
  }
  /** Admit a Session-owned Agent job or an unowned profile job; outcomes wait for resource release. */
  job(feature, owner, label, operation, runId, notice) {
    this.require(feature)
    const taskId = randomUUID()
    const jobId = this.ctx.jobs.start({ kind: 'afp', ...(owner ? { owner } : {}), label, outputLimitBytes: this.config.outputLimitBytes,
      run: handle => {
        const controller = new AbortController(), task = { taskId, feature, owner, controller, done: null, runId }
        this.live.set(taskId, task)
        const tracked = { ...handle, updateProgress: progress => { task.progress = progress; handle.updateProgress(progress) } }
        task.done = Promise.resolve().then(() => feature === 'write'
          ? this.membershipWrite(() => operation(controller.signal, tracked)) : operation(controller.signal, tracked)).then(
          result => {
            this.notifyResult(notice ?? { operation: feature, target: runId ?? taskId }, result, controller.signal.aborted, owner)
            return { status: controller.signal.aborted ? 'killed' : ['failed', 'cancelled'].includes(result.status) ? 'failed' : 'completed', result: JSON.stringify(result) }
          },
          error => {
            this.notifyResult(notice ?? { operation: feature, target: runId ?? taskId }, { status: 'failed' }, controller.signal.aborted, owner)
            return { status: controller.signal.aborted ? 'killed' : 'failed', detail: feature === 'write'
              ? 'AFP operation failed. Check setup and the saved report; remote writes may be partial.'
              : JSON.stringify(readFailure(error, feature)) }
          },
        ).finally(() => this.live.delete(taskId))
        return { cancel: () => controller.abort(), done: task.done }
      },
    })
    return { jobId, taskId }
  }
  /** A stopped remote write may still need reconciliation. */
  notifyResult({ operation, target }, result, aborted, owner) {
    try {
      const { failed = 0, partial = 0, pending = 0 } = result
      const uncertain = pending || operation === 'write' && result.status !== 'completed'
      if (!uncertain && (aborted || result.status === 'cancelled')) return
      let outcome = 'completed'
      if (uncertain) outcome = 'pending'
      else if (result.status === 'paused' || result.status === 'partial' || partial || failed && result.completed) outcome = 'partial'
      else if (result.status === 'failed' || failed) outcome = 'error'
      const completed = operation === 'refresh'
        ? result.categories?.reduce((total, category) => total + category.kept, 0) : result.completed
      this.ctx.get?.('sessionStatus')?.recordTask?.({ source: 'afp', operation, target, outcome,
        ...(owner ? { sessionId: owner } : {}), ...(completed === undefined ? {} : { completed }),
        failed, pending: pending + partial })
    } catch (error) { this.ctx.logger?.warn('AFP task notification unavailable', error) }
  }

  /** Invalidate preparation reuse around writes, including partial failures and concurrent scans.
   * @param {Function} operation Confirmed membership mutation; its result and failure are preserved.
   * @returns {Promise<unknown>} Mutation outcome after invalidating any overlapping scan.
   */
  async membershipWrite(operation) {
    const cache = this.collectionCache
    cache.writers++
    cache.invalidate()
    try { return await operation() }
    finally { cache.writers--; cache.invalidate() }
  }
  get refreshAtLimit() {
    const active = [...this.live.values()].filter(task => task.feature === 'refresh')
    return active.length + this.admissions.size >= this.config.maxConcurrentRefreshRuns
  }
  async startRefresh(args, owner, signal, progress = () => {}) {
    this.require('refresh'); signal.throwIfAborted()
    if (args.runId && (this.admissions.has(args.runId) || [...this.live.values()].some(task => task.runId === args.runId))) throw new Error('AFP refresh run is busy')
    if (this.refreshAtLimit) {
      throw Object.assign(new Error('AFP refresh run limit reached'), { code: 'AFP_REFRESH_RUN_LIMIT' })
    }
    const slot = args.runId || Symbol()
    this.admissions.add(slot)
    try { return await this.admitRefresh(args, owner, signal, progress) }
    finally { this.admissions.delete(slot) }
  }
  async admitRefresh(args, owner, signal, progress) {
    const targetOverride = Object.hasOwn(args, 'targetPerCategory')
    const thresholdOverride = Object.hasOwn(args, 'threshold')
    const minimumOverride = Object.hasOwn(args, 'minimumReviewedPerCategory')
    const hasOverrides = targetOverride || thresholdOverride || minimumOverride
    if (args.runId && (args.categories || hasOverrides)) throw new Error('Resume uses saved categories and settings; overrides require a new page run')
    if (owner && thresholdOverride) throw new Error('Threshold overrides are available only for new page runs')
    const runConfig = hasOverrides ? resolveConfig({ ...this.config,
      ...(targetOverride ? { targetPerCategory: args.targetPerCategory } : {}),
      ...(thresholdOverride ? { threshold: args.threshold } : {}),
      ...(minimumOverride ? { minimumReviewedPerCategory: args.minimumReviewedPerCategory } : {}),
    }) : this.config
    const run = args.runId ? await this.store.readRun(args.runId) : await this.store.createRun(chooseCategories(args.categories), runConfig)
    // 同 Host 重复续跑在准入前拒绝；跨进程竞争继续由文件锁负责。
    if ([...this.live.values()].some(task => task.runId === run.id)) throw new Error('AFP refresh run is busy')
    const scheduled = this.job('refresh', owner, 'AFP visual dry-run', (taskSignal, handle) => this.store.lock(`run:${run.id}`, async () => {
      let claims
      let stage = 'connection'
      const diagnostic = this.diagnostics.begin(run.id, scheduled.jobId)
      const notify = event => diagnostic.sync('progress-update', () => progress(event))
      const update = event => diagnostic.sync('progress-update', () => handle.updateProgress(JSON.stringify(event)))
      const append = event => diagnostic.sync('progress-output', () => handle.append(JSON.stringify(event) + '\n'))
      const save = current => diagnostic.measure('checkpoint-save', () => this.store.saveRun(current))
      const setupController = new AbortController()
      const operationSignal = AbortSignal.any([taskSignal, setupController.signal])
      let setupTimer
      try {
        notify({ stage, state: 'running', runId: run.id })
        const current = await this.store.readRun(run.id)
        this.store.activeRuns.add(run.id)
        if (current.account) claims = this.pool.enter(current, current.account)
        // 准备阶段也进入 running；旧 created 状态不能表示连接或去重进度。
        const prepare = async nextStage => {
          clearTimeout(setupTimer)
          if (nextStage !== 'visual') setupTimer = setTimeout(() => setupController.abort(new DOMException('AFP preparation timed out', 'TimeoutError')),
            nextStage === 'collections' ? current.settings.preparationTimeoutMs : current.settings.requestTimeoutMs)
          stage = nextStage; current.status = 'running'; current.stage = nextStage
          await save(current)
          const event = { stage: nextStage, state: 'running', runId: run.id, completed: current.decisions.length }
          notify(event); update(event); append(event)
        }
        await prepare('connection')
        const services = await diagnostic.measure('connection', () => this.connect(operationSignal, false, true))
        const account = services.account
        if (current.account && current.account !== services.account) throw new Error('AFP account changed since refresh')
        // 旧账号报告没有快照时仍代表默认目标；续跑不能套用后来更改的账号绑定。
        const legacyBindings = Boolean(args.runId && current.account && current.bindings === undefined)
        current.account = account
        claims ??= this.pool.enter(current, account)
        // 每次运行固定目标绑定；后续改绑定不能把旧报告解释为新收藏夹的结果。
        current.bindings ??= legacyBindings ? {} : (await this.store.readBindings(services.account)).values
        await prepare('collections')
        const approvedHistory = await diagnostic.measure('approved-history', () =>
          this.store.readApprovedHistory(account, current.id, operationSignal))
        const cache = this.collectionCache
        const generation = await this.store.collectionGeneration(account)
        const version = cache.version
        const checkMembership = async () => {
          const latest = await this.store.collectionGeneration(account)
          if (version !== cache.version || latest.id !== generation.id || latest.writing || cache.writers) {
            throw new Error('AFP membership changed during screening')
          }
        }
        const settings = current.settings
        const cached = settings.dedupSnapshotTtlMs && settings.dedupReadMode === 'full' ? await cache.load(account, generation) : null
        current.dedup ??= { collections: {} }
        const readAll = async ({ fresh = false } = {}) => {
          const previous = (current.dedup.generation ?? null) === generation.id ? current.dedup : null
          const result = await diagnostic.measure('collections', () => cache.read({
            account, settings, generation, fresh, previous, cached,
          }, {
            signal: operationSignal, trace: diagnostic,
            save: checkpoint => {
              current.dedup = { ...checkpoint, collections: { ...checkpoint.collections } }
              return save(current)
            },
            progress: ({ completed, total, ...event }) => {
              const counts = { ...event, collectionCompleted: completed, collectionTotal: total }
              notify(counts); update(counts); append(counts)
            },
          }))
          operationSignal.throwIfAborted()
          current.dedup = result.checkpoint
          return new Set(result.ids)
        }
        let reserved = new Set()
        const useCandidates = settings.dedupReadMode === 'candidate' || cache.needsCandidateCheck(cached, settings, services.client)
        const candidateReader = useCandidates ? await createCandidateDedup({
          client: this.pool.memberships(services.client, operationSignal), signal: operationSignal, reserved, pageSize: settings.pageSize, readAll,
          version: () => cache.version, writesPending: () => cache.writers > 0,
        }) : null
        if (!candidateReader) reserved = await readAll()
        const readReserved = candidateReader?.mode === 'candidate' ? async values => {
          if (!values.length) return
          await prepare('collections')
          await diagnostic.measure('candidate-membership', () => candidateReader.update(values))
          await prepare('visual')
        } : undefined
        await prepare('visual')
        const result = await diagnostic.measure('workflow', () => refreshRun({ run: current, store: { saveRun: save }, config: current.settings,
          ...this.pool.clients(services, taskSignal), reserved, readReserved, approvedHistory, claims, checkMembership, signal: taskSignal, diagnostic,
          onProgress: event => {
            notify({ ...event, stage: event.stage ?? 'visual', state: 'running', completed: event.reviewed })
            // 已读取预览的 ID 只供认证页面展示，后台文本输出保留计数，避免重复传入模型。
            const { previewPhotoIds, reviewedPhotos, ...counts } = event
            stage = 'progress-update'; update(counts)
            stage = 'progress-output'; append(counts)
            stage = event.stage ?? 'visual'
          } }))
        notify({ state: 'completed', stage: 'completed', completed: result.decisions.length, total: result.decisions.length })
        await diagnostic.finish(result.status)
        return summary(result)
      } catch (error) {
        // 历史验证与检查点写入失败使用具体步骤，其余错误保留连接、收藏夹等业务阶段。
        const failureStep = diagnostic.errorStage(error, stage)
        const failureStage = ['checkpoint-save', 'approved-history'].includes(failureStep) ? failureStep : stage
        const paused = taskSignal.aborted && taskSignal.reason?.name === 'AfpPause'
        const outcome = taskSignal.aborted ? paused ? 'paused' : 'cancelled' : 'failed'
        const failure = taskSignal.aborted ? { code: paused ? 'paused' : 'cancelled', stage, retryable: true }
          : readFailure(operationSignal.aborted ? operationSignal.reason : error, failureStage)
        // 仅记录本地阶段与代码位置，不记录远端异常正文、令牌或媒体引用。
        // 先落盘原始失败，再通知 UI；回调或 logger 异常不能掩盖第一处错误。
        await diagnostic.finish(outcome, operationSignal.aborted ? operationSignal.reason : error, stage)
        try { this.ctx.logger?.warn('AFP refresh failed', { runId: run.id, stage, cancelled: taskSignal.aborted, frames: diagnosticFailure(error, stage).frames }) }
        catch (loggerError) { /* 持久诊断已保存，日志订阅器故障不替换任务失败。 */ }
        // 仅持有运行锁的任务可更新失败状态，避免并发续跑覆写正在工作的任务。
        const saved = await this.store.readRun(run.id)
        saved.status = outcome
        saved.stage = failure.stage
        if (paused) delete saved.failure
        else saved.failure = failure
        await this.store.saveRun(saved)
        try { progress({ state: taskSignal.aborted ? 'stopped' : 'failed', stage, errorCode: failure.code }) }
        catch (progressError) { /* 原始失败和诊断已保存，进度回调不能替换失败结果。 */ }
        return summary(saved)
      } finally {
        clearTimeout(setupTimer)
        claims?.release()
        this.store.activeRuns.delete(run.id)
      }
    }), run.id)
    return { ...scheduled, runId: run.id }
  }
  async collections(signal, progress = () => {}) {
    this.require('read')
    const { client, account } = await this.connection.open(signal, false, false, false, event => progress({ retryCount: event.retryCount })), selections = await client.listSelections(), result = []
    const targets = categoryTargets(selections, account ? (await this.store.readBindings(account)).values : {})
    const rows = await boundedWork(targets, this.config.collectionConcurrency, async profile => {
      progress({ stage: 'collections', completed: result.length, total: CATEGORY_PROFILES.length, category: profile.category })
      const matches = selections.filter(item => item.id === profile.id)
      const privateTarget = profile.status === 'private'
      const count = privateTarget ? Number.isSafeInteger(matches[0].docsCount) && matches[0].docsCount >= 0
        ? matches[0].docsCount : selectionDocIds(await client.getSelection(matches[0].id)).size : null
      const row = { category: profile.category, selectionName: profile.name, status: profile.status, count }
      result.push(row)
      return row
    }, signal)
    return { categories: rows }
  }
  search(query) {
    this.require('read')
    if (typeof query !== 'string' || !query.trim() || query.length > 2000) throw new Error('Invalid AFP query')
    return planAfpSearch({ query, nature: 'photos', language: this.config.language })
  }
  async report(args) {
    if (Boolean(args.runId) === Boolean(args.planId)) throw new Error('Choose runId or planId')
    if (args.runId) {
      const result = summary(await this.store.readRun(args.runId))
      let trace
      try { trace = await this.diagnostics.read(args.runId) }
      catch (error) { return { ...result, diagnostics: { unavailable: true } } }
      if (trace) {
        const seen = new Set()
        const errors = trace.errors.filter(error => {
          const key = JSON.stringify(error)
          if (seen.has(key)) return false
          seen.add(key); return true
        }).slice(0, 5)
        // 工具 meta.durationMs 仅计本次读取；运行耗时和原始失败独立投影，事件仍由用户按需导出。
        result.diagnostics = { durationScope: 'refresh-attempt', durationMs: trace.durationMs,
          outcome: trace.outcome, failure: trace.failure, errors, timings: trace.timings }
      }
      return result
    }
    const plan = await this.store.readPlan(args.planId)
    return { planId: plan.id, operation: plan.operation, state: plan.state, result: plan.result ?? null }
  }
  async reports() {
    const signal = new AbortController().signal
    const pages = await Promise.all(['runs', 'plans'].map(kind => this.workbench.historyList({ kind, limit: Math.min(12, this.config.pageSize) }, signal)))
    return pages.flatMap(page => page.items.map(item => item.kind === 'run' ? item.run
      : { planId: item.id, operation: item.plan.operation, state: item.status, result: item.plan.result }))
  }
  async status() {
    return { ...(await this.connection.status()), writesEnabled: this.flags.has('write'), features: [...this.flags], categories, scope: 'profile',
      refreshAtLimit: this.refreshAtLimit,
      tasks: [...this.live.values()].filter(task => !task.owner).map(({ taskId, feature, progress, runId }) => ({ taskId, feature, runId: runId ?? null, progress: progress ?? null })),
      downloads: await this.downloads.status(), reports: await this.reports(), pollIntervalMs: this.config.pollIntervalMs }
  }
  /** Mutate explicit photo memberships after validating targets and source membership.
   * @param {object} args Operation, photo IDs, source map and target.
   * @param {AbortSignal} signal Operation cancellation.
   * @param {object} [expected] Agent-approved account and membership snapshot, checked inside the write lock.
   * @returns {Promise<object>} Per-photo completed, partial, uncertain and failed outcomes.
   */
  async collectionOperation(args, signal, expected) {
    this.require('write')
    const action = args.action
    const photoIds = Array.isArray(args.photoIds) ? [...new Set(args.photoIds.map(value => {
      if (typeof value !== 'string' || value.length < 1 || value.length > 256 || /[\u0000-\u001f\u007f]/.test(value)) throw new Error('Invalid AFP photo ID')
      return value
    }))] : []
    if (!['remove', 'copy', 'move'].includes(action) || !photoIds.length || photoIds.length > 120) throw new Error('Invalid AFP collection operation')
    const sources = args.photoSources
    if (!sources || typeof sources !== 'object' || Array.isArray(sources)
      || Object.keys(sources).some(id => !photoIds.includes(id))) throw new Error('Invalid AFP source collection map')
    const targetId = args.targetCollectionId
    if (action !== 'remove' && (typeof targetId !== 'string' || targetId.length > 256)) throw new Error('Choose an AFP target collection')
    const { client, account } = await this.connection.open(signal, true)
    return this.membershipWrite(() => this.store.mutateCollections(account, async () => {
      const selections = await client.listSelections()
      const byId = new Map(selections.filter(item => typeof item?.id === 'string').map(item => [item.id, item]))
      // Agent approvals bind to membership and names checked inside the write lock.
      if (expected) {
        const rows = []
        for (const row of expected.rows) {
          const selection = byId.get(row.id)
          rows.push({ id: row.id, name: selection?.name, docs: [...selectionDocIds(await client.getSelection(row.id))].sort() })
        }
        if (digest(JSON.stringify({ account, rows })) !== expected.hash) throw new Error('AFP collections changed; create a new plan')
      }
      const sourceIds = [...new Set(photoIds.flatMap(id => {
        const values = sources[id] ?? []
        if (!Array.isArray(values) || values.some(value => typeof value !== 'string' || value.length > 256)) throw new Error('Invalid AFP source collection list')
        return values
      }))]
      const target = action === 'remove' ? null : byId.get(targetId)
      if (action !== 'remove' && (!target || !isPrivateSelection(target) || target.readOnly === true)) throw new Error('Target collection is missing, shared or read-only')
      if (action !== 'copy') {
        for (const id of sourceIds) {
          const selection = byId.get(id)
          if (!selection || !isPrivateSelection(selection) || selection.readOnly === true) throw new Error('A source collection is missing, shared or read-only')
        }
      }
      if (action === 'move' && sourceIds.includes(targetId)) throw new Error('Choose a different target collection')
      const photoRows = await client.photosByIds(photoIds)
      const photos = new Map((Array.isArray(photoRows) ? photoRows : []).map(photo => [String(photo?.id ?? photo?.uno ?? ''), photo]))
      const memberships = new Map()
      // 加入操作只需读取目标；已知来源可能只读或已消失，不能阻止添加关系。
      for (const id of [...(action === 'copy' ? [] : sourceIds), ...(target ? [targetId] : [])]) memberships.set(id, photoMembership(await client.getSelection(id)))
      for (const photoId of photoIds) {
        const assigned = sources[photoId] ?? []
        if (action !== 'copy' && (!assigned.length || assigned.some(id => !memberships.get(id)?.has(photoId)))) {
          throw new Error('A selected image no longer belongs to the indicated writable source')
        }
      }
      const outcomes = []
      for (const photoId of photoIds) {
        signal.throwIfAborted()
        const photo = photos.get(photoId)
        if (!photo) { outcomes.push({ photoId, status: 'failed', errorCode: 'photo-unavailable' }); continue }
        const assigned = sources[photoId] ?? []
        const trackedIds = [...new Set([...assigned, ...(target ? [targetId] : [])])]
        const currentSourceIds = () => trackedIds.filter(id => (action === 'copy' && id !== targetId) || memberships.get(id)?.has(photoId))
        const doc = { id: photoId, ...(typeof photo.guid === 'string' ? { guid: photo.guid } : {}),
          ...(typeof photo.title === 'string' ? { title: photo.title } : {}), docClass: 'picture',
          ...(typeof photo?.partner?.gcp?.provider_code === 'string' ? { provider: photo.partner.gcp.provider_code } : {}) }
        let operationMutated = false, membershipWritePending = false
        const alreadyPresent = target && memberships.get(targetId).has(photoId)
        try {
          if (target && !memberships.get(targetId).has(photoId)) {
            membershipWritePending = true
            await client.addSelectionDoc(targetId, doc)
            operationMutated = true
            const verifiedTarget = photoMembership(await client.getSelection(targetId))
            if (!verifiedTarget.has(photoId)) throw new Error('target-verification-failed')
            memberships.set(targetId, verifiedTarget)
            membershipWritePending = false
          }
          if (action !== 'copy') {
            for (const sourceId of assigned) {
              membershipWritePending = true
              await client.deleteSelectionDocs(sourceId, [photoId])
              operationMutated = true
              const verifiedSource = photoMembership(await client.getSelection(sourceId))
              if (verifiedSource.has(photoId)) throw new Error('source-removal-unverified')
              memberships.set(sourceId, verifiedSource)
              membershipWritePending = false
            }
          }
          outcomes.push({ photoId, title: String(photo.title ?? photoId).slice(0, 200), status: 'completed', errorCode: null, sourceCollectionIds: currentSourceIds(),
            ...(action === 'copy' ? { membershipChange: alreadyPresent ? 'already-present' : 'added' } : {}) })
        } catch (error) {
          outcomes.push({ photoId, title: String(photo.title ?? photoId).slice(0, 200), status: membershipWritePending ? 'pending' : operationMutated ? 'partial' : 'failed',
            errorCode: membershipWritePending ? 'write-result-uncertain' : /verification|unverified/i.test(String(error?.message)) ? 'verification-failed' : 'operation-failed',
            ...(membershipWritePending ? {} : { sourceCollectionIds: currentSourceIds() }) })
        }
      }
      return { action, completed: outcomes.filter(item => item.status === 'completed').length,
        partial: outcomes.filter(item => item.status === 'partial').length, pending: outcomes.filter(item => item.status === 'pending').length,
        failed: outcomes.filter(item => item.status === 'failed').length, items: outcomes }
    }))
  }
  /** Acquire or refresh the AFP token through the configured credential provider. */
  async acquireToken(signal) {
    await this.connection.open(signal)
    return { acquired: true }
  }
  async pagePlan(args, signal) {
    this.require('write')
    const epoch = this.writeEpoch
    const report = await this.changes.plan(args, this.pageOwner, signal)
    this.require('write')
    if (epoch !== this.writeEpoch) throw new Error('AFP write capability changed; create a new preview')
    // 确认凭据仅发给页面，重启后须重新预览；不写入报告或会话。
    this.challenges.clear()
    const confirmation = randomBytes(32).toString('hex')
    this.challenges.set(confirmation, { planId: report.planId, expiresAt: report.expiresAt })
    return { ...report, confirmation }
  }
  async pageConfirm({ planId, confirmation, confirmed }, signal) {
    this.require('write'); signal.throwIfAborted()
    const challenge = this.challenges.get(confirmation)
    if (confirmed !== true || !challenge || challenge.planId !== planId || challenge.expiresAt <= Date.now()) throw new Error('AFP confirmation refused, expired or already consumed')
    // 入队前消费，重复网络提交不会再次执行。
    this.challenges.delete(confirmation)
    await this.changes.check(planId, this.pageOwner)
    return { ...this.job('write', undefined, 'AFP confirmed profile write', taskSignal => this.changes.execute(planId, this.pageOwner, taskSignal), undefined, { operation: 'write', target: planId }), planId }
  }
  async cancel(taskId) {
    const task = this.live.get(taskId)
    if (!task || task.owner) throw new Error('AFP profile task is no longer running; Agent jobs use Session cancellation')
    task.controller.abort(); await task.done
    return { taskId, cancelled: true }
  }
  /** Pause an active profile refresh or a refresh owned by the requesting Session.
   * @param {string} runId Active visual run.
   * @param {string} [owner] Invoking Session; omission permits only unowned profile tasks.
   * @returns {Promise<object>} Acknowledgement after the durable checkpoint and locks settle.
   */
  async pauseRun(runId, owner) {
    this.require('refresh')
    await this.store.readRun(runId)
    const task = [...this.live.values()].find(task => task.runId === runId)
    if (!task || (owner ? task.owner !== owner : task.owner) || task.feature !== 'refresh') throw new Error('AFP run is not active; use Session cancellation or the owning AFP Agent')
    task.controller.abort(new DOMException('AFP run paused', 'AfpPause'))
    await task.done
    const saved = await this.store.readRun(runId)
    if (saved.status !== 'paused') throw new Error('AFP pause checkpoint was not saved')
    return { runId, paused: true }
  }
  /** Active reports must be paused first; profile-scoped archival never deletes AFP collections. */
  async deleteRun(runId) {
    if (this.stopping) throw new Error('AFP service unavailable')
    if ([...this.live.values()].some(task => task.runId === runId)) throw new Error('AFP run is busy; pause it before deleting')
    const result = await this.store.archiveRun(runId)
    this.challenges.clear()
    return result
  }
  /** Persist a local category association with a unique writable collection owned by this account.
   * @param {object} args Category and collection ID, or null for unbinding.
   * @param {AbortSignal} signal Caller cancellation.
   * @param {string} [expectedHash] Agent-approved account, bindings and target digest.
   * @returns {Promise<object>} Saved category association.
   */
  async bindCategory({ category, collectionId }, signal, expectedHash) {
    this.require('read')
    chooseCategories([category])
    if (collectionId !== null && (typeof collectionId !== 'string' || !collectionId || collectionId.length > 256
      || /[\u0000-\u001f\u007f]/.test(collectionId))) throw new Error('Invalid AFP collection ID')
    const { client, account } = await this.connection.open(signal)
    return this.store.lock(`account:${account}`, async () => {
      const selections = await client.listSelections()
      const record = await this.store.readBindings(account)
      if (expectedHash !== undefined && digest(JSON.stringify({ account, bindings: record.values,
        target: collectionId === null ? null : selections.find(item => item.id === collectionId) })) !== expectedHash) {
        throw new Error('AFP category binding changed; create a new plan')
      }
      const resolved = resolveCategoryBinding(selections, record.values, category, collectionId)
      if (resolved.kind === 'invalid-target') throw new Error('AFP binding target is missing, ambiguous, shared or read-only')
      if (resolved.kind === 'category-conflict') throw new Error('AFP collection is bound to another category')
      const binding = resolved.target ? { id: collectionId, name: resolved.target.name } : null
      signal.throwIfAborted(); this.require('read')
      await this.store.saveBindings(account, { ...record.values, [category]: binding })
      this.challenges.clear(); this.writeEpoch++
      return { category, binding }
    })
  }
  async previewResponse(request) {
    if (this.stopping || !this.flags.has('read')) return new Response('AFP read unavailable', {
      status: 403, headers: { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' },
    })
    return this.workbench.previewResponse(request)
  }
  /** 接收同源工作台元数据请求，绕过 plugin-manager 的模型输出上限，但保留独立响应字节上限。 */
  async workbenchDataResponse(request) {
    return this.workbench.track(request.signal, false, signal => this.readWorkbenchData(request, signal))
  }
  async readWorkbenchData(request, signal) {
    const headers = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'content-type': 'application/json; charset=utf-8' }
    const response = (status, code, value) => new Response(JSON.stringify(value ?? { ok: false, error: { code } }), { status, headers })
    const invalid = () => response(400, 'invalid-request')
    const tooLarge = () => response(413, 'response-too-large')
    const unavailable = () => response(503, 'unavailable')
    let reader, cancelBody
    try {
      if (request.method !== 'POST' || new URL(request.url).search || !/^application\/json(?:\s*;\s*charset\s*=\s*utf-8)?$/i.test(request.headers.get('content-type') ?? '') || !request.body) return invalid()
      reader = request.body.getReader()
      cancelBody = () => { void reader.cancel(signal.reason).catch(error => { /* 取消已结束的请求体时忽略流错误。 */ }) }
      signal.addEventListener('abort', cancelBody, { once: true })
      const chunks = []
      let size = 0
      while (true) {
        signal.throwIfAborted()
        const { done, value } = await reader.read()
        if (done) break
        size += value.byteLength
        if (size > this.config.maxResponseBytes) {
          await reader.cancel().catch(error => { /* 请求体已超过限制，忽略取消流时的解析错误。 */ })
          return tooLarge()
        }
        chunks.push(value)
      }
      const bytes = new Uint8Array(size)
      let offset = 0
      for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength }
      let payload
      try { payload = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) }
      catch (error) { /* 无效 UTF-8 或 JSON 只返回固定请求错误，不回显正文。 */ return invalid() }
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)
        || Object.keys(payload).some(key => !['operation', 'args'].includes(key))
        || typeof payload.operation !== 'string' || !Object.hasOwn(payload, 'operation')) return invalid()
      const allowed = new Set(['conversation-progress', 'conversation-result', 'account-summary', 'account-profile', 'photo-search', 'photo-details', 'collection-list', 'collection-items', 'run-items', 'history-list', 'download-options', 'diagnostics'])
      if (!allowed.has(payload.operation)) return invalid()
      const args = payload.args ?? {}
      if (!args || typeof args !== 'object' || Array.isArray(args)) return invalid()
      signal.throwIfAborted()
      let result
      try {
        if (payload.operation.startsWith('conversation-')) result = await this.conversationData(payload.operation, args)
        else result = await this.pageAction({ operation: payload.operation, args: JSON.stringify(args) }, signal)
      }
      catch (error) { signal.throwIfAborted(); return response(503, downloadErrorCode(error) ?? 'unavailable') }
      const body = JSON.stringify({ ok: true, value: result })
      if (new TextEncoder().encode(body).byteLength > this.config.maxResponseBytes) return tooLarge()
      return new Response(body, { status: 200, headers })
    } catch (error) {
      signal.throwIfAborted()
      if (error instanceof SyntaxError || error instanceof TypeError || error instanceof RangeError) return invalid()
      return unavailable()
    } finally {
      if (cancelBody) signal.removeEventListener('abort', cancelBody)
      reader?.releaseLock()
    }
  }
  async conversationData(operation, args) {
    this.require('read')
    if (typeof args.sessionId !== 'string' || !Number.isSafeInteger(args.turn) || args.turn < 1
      || Object.keys(args).some(key => !['sessionId', 'turn', 'callId', 'resultRef'].includes(key))) throw new Error('Invalid AFP arguments')
    const session = this.ctx.get('sessions')?.get(args.sessionId)
    if (operation === 'conversation-progress') {
      if (!session || session.snapshotEvents().findLast(event => event.type === 'turn/start')?.data.turn !== args.turn) return []
      return this.conversationRecords.snapshot(args.sessionId, args.turn, args.callId)
    }
    const events = session ? session.snapshotEvents() : (await this.ctx.sessionQuery.readSession(args.sessionId)).events
    const calls = new Map()
    let matched = false
    for (const event of events) {
      const data = event.data
      if (event.type === 'tool/call' && data.turn === args.turn) calls.set(data.callId, data.name)
      if (event.type === 'tool/result' && data.turn === args.turn && calls.has(data.message.toolCallId)
        && photoResultEnvelope(data.message, data.meta)?.resultRef === args.resultRef) {
        matched = true; args = { ...args, callId: data.message.toolCallId }
      }
      if (event.type === 'tool/ptc-dispatch' && calls.has(data.rootCallId) && photoResultEnvelope(data)?.resultRef === args.resultRef) {
        matched = true; args = { ...args, callId: data.subCallId }
      }
    }
    if (!matched) throw new Error('AFP selection lacks current turn evidence')
    return this.conversationRecords.read(args, args.resultRef)
  }
  async pageAction(input, signal, progress) {
    if (Object.keys(input).some(key => !['operation', 'args'].includes(key)) || typeof input.operation !== 'string') throw new Error('Invalid AFP page operation')
    const args = JSON.parse(input.args ?? '{}')
    if (!args || typeof args !== 'object' || Array.isArray(args)) throw new Error('Invalid AFP operation arguments')
    const allowed = { status: [], collections: [], search: ['query'], refresh: ['categories', 'runId', 'targetPerCategory', 'minimumReviewedPerCategory', 'threshold'],
      'account-summary': [], 'account-profile': [], 'photo-search': ['query', 'cursor', 'limit', 'language', 'skillId', 'posterLanguage', 'maxReleaseAgeYears', 'contentType'], 'photo-details': ['photoId'],
      'collection-list': [], 'collection-items': ['collectionId', 'offset', 'limit'],
      'run-items': ['runId', 'category', 'decision', 'offset', 'limit'], 'history-list': ['kind', 'offset', 'limit'],
      'download-options': ['photoIds'], 'pick-download-directory': ['path'], 'browse-download-directory': ['path'],
      'download-prepare': ['items', 'directoryId', 'prefix', 'suffix'], 'download-confirm': ['planId', 'confirmation', 'confirmed'],
      'collection-operation': ['action', 'photoIds', 'photoSources', 'targetCollectionId'],
      'pause-run': ['runId'], 'delete-run': ['runId'],
      'category-binding': ['category', 'collectionId'],
      diagnostics: ['runId'], report: ['runId', 'planId'], cancel: ['taskId'], plan: ['operation', 'categories', 'runId'], confirm: ['planId', 'confirmation', 'confirmed'] }
    if (!Object.hasOwn(allowed, input.operation) || Object.keys(args).some(key => !allowed[input.operation].includes(key))) throw new Error('Unknown AFP operation or argument')
    switch (input.operation) {
      // 缓存和动画设置只提供给插件页面；Agent 状态输出保持原有字段。
      case 'status': return { ...(await this.status()), runtime: { version: packageInfo.version }, previewAnimation: { enabled: this.config.previewAnimationEnabled }, previewCache: { scope: this.previewCacheScope,
        maxEntries: this.config.previewCacheMaxEntries, maxBytes: this.config.previewCacheMaxBytes, ttlMs: this.config.previewCacheTtlMs,
        retryCount: this.config.previewRetryCount, retryDelayMs: this.config.previewRetryDelayMs } }
      case 'collections': return this.collections(signal)
      case 'search': return this.search(args.query)
      case 'account-summary': return this.workbench.accountSummary(signal)
      case 'account-profile': this.require('read'); return this.workbench.accountProfile(signal)
      case 'photo-search': this.require('read'); return this.workbench.photoSearch(args, signal, progress)
      case 'photo-details': this.require('read'); return this.workbench.photoDetails(args, signal)
      case 'collection-list': this.require('read'); return this.workbench.collectionList(signal)
      case 'collection-items': this.require('read'); return this.workbench.collectionItems(args, signal)
      case 'run-items': return this.workbench.runItems(args, signal)
      case 'history-list': return this.workbench.historyList(args, signal)
      case 'download-options': this.require('read'); return this.downloads.options(args, signal)
      case 'pick-download-directory': this.require('read'); return this.downloads.pickDirectory(signal, args)
      case 'browse-download-directory': this.require('read'); return this.downloads.browseDirectory(args, signal)
      case 'download-prepare': this.require('read'); return this.downloads.prepare(args, signal)
      case 'download-confirm': this.require('read'); return this.downloads.confirm(args, signal)
      case 'collection-operation': {
        const notice = { operation: 'collection', target: randomUUID() }
        try {
          const result = await this.collectionOperation(args, signal)
          this.notifyResult(notice, result, signal.aborted)
          return result
        } catch (error) {
          this.notifyResult(notice, { status: 'failed' }, signal.aborted)
          throw error
        }
      }
      case 'refresh': return this.startRefresh(args, undefined, signal)
      case 'report': return this.report(args)
      case 'diagnostics': return this.diagnostics.read(args.runId)
      case 'cancel': return this.cancel(args.taskId)
      case 'pause-run': return this.pauseRun(args.runId)
      case 'delete-run': return this.deleteRun(args.runId)
      case 'category-binding': return this.bindCategory(args, signal)
      case 'plan': return this.pagePlan(args, signal)
      case 'confirm': return this.pageConfirm(args, signal)
      default: throw new Error('Unknown AFP operation')
    }
  }
}
