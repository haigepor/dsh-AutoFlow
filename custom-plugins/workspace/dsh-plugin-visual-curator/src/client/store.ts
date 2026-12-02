import { taskPreparationSchema } from '../shared/task-preparation.ts'
import { z } from 'zod'
import { profileSaveReceiptSchema, profileSelectionSchema } from '../shared/profile-selection.ts'
import { referenceStateSchema } from '../shared/reference-state.ts'
import type { ActionArgs, CuratorSnapshot, ImageView, RunView, SafeFailure, Workspace, ReferencePageView, GalleryTaskView, StyleView } from './contract.ts'
import { galleryTaskActive, galleryTaskViewSchema } from '../shared/gallery-task.ts'
import { analysisActive, analysisTaskSchema, analysisDetailSchema, analysisInputSchema, type AnalysisTask, type AnalysisDetail, type AnalysisInput, type AnalysisStreamFrame } from '../shared/analysis-process.ts'
import type { ConfigurationView } from './contract.ts'
import { createAnalysisDetailCache } from './analysis-detail-cache.ts'

interface ReferencePageState { total: number; ids: string[]; counts: ReferencePageView['counts']; nextPageToken?: string; endPageToken: string; tailPageToken?: string; revision?: number; draftRevision?: number; taskVersion?: string; loading: boolean; error: SafeFailure | null }

/** The plugin manager supplies authentication; mutation authorship never comes from action arguments. */
export interface ClientTransport {
  invoke(operation: string, args: ActionArgs, signal?: AbortSignal): Promise<unknown>
  followAnalysis?(args: ActionArgs, receive: (frame: AnalysisStreamFrame) => void, signal: AbortSignal): Promise<void>
}

/** Viewing state survives server refreshes and is independent of durable job execution. */
export interface ClientState {
  analysisTasks: AnalysisTask[]
  analysisDetail: AnalysisDetail | null
  analysisRunId: string
  analysisLoading: boolean
  analysisStreaming: boolean
  analysisError: SafeFailure | null
  analysisInputs: Record<string, AnalysisInput>
  analysisInputLoading: string[]
  analysisInputErrors: Record<string, SafeFailure>
  configSaving: boolean
  configError: SafeFailure | null
  galleryTasks: GalleryTaskView[]
  galleryTaskError: SafeFailure | null
  referencePages: Record<string, ReferencePageState>
  snapshot: CuratorSnapshot | null
  workspace: Workspace
  taskTarget: { runId: string; followLatestWallpaper?: boolean } | null
  styleId: string
  runId: string
  candidateId: string
  cropRunId: string
  cropSelection: number
  selectedImageIds: string[]
  previewId: string
  filter: string
  page: number
  loading: boolean
  pending: string[]
  error: SafeFailure | null
  toast: { id: number; success: boolean; code: string } | null
  sessionToken: string
  scopeSessionId: string
  runLoading: boolean
  runError: SafeFailure | null
}

function failure(error: unknown): SafeFailure {
  if (typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string'
    && 'safeMessage' in error && typeof error.safeMessage === 'string'
    && 'suggestedAction' in error && typeof error.suggestedAction === 'string') {
    return { code: error.code, stage: 'stage' in error && typeof error.stage === 'string' ? error.stage : 'client',
      retryable: 'retryable' in error && error.retryable === true, safeMessage: error.safeMessage, suggestedAction: error.suggestedAction }
  }
  return { code: 'operation-failed', stage: 'client', retryable: false, safeMessage: '', suggestedAction: '' }
}

function snapshotValue(value: unknown): CuratorSnapshot {
  if (typeof value !== 'object' || value === null || !('styles' in value) || !Array.isArray(value.styles)
    || !('images' in value) || !Array.isArray(value.images) || !('runs' in value) || !Array.isArray(value.runs)
    || !('configuration' in value) || typeof value.configuration !== 'object' || value.configuration === null) {
    throw new Error('invalid-snapshot')
  }
  // The Host validates and projects every record before serializing this private response.
  return value as CuratorSnapshot
}

function styleValue(value: unknown, styleId: string): StyleView {
  if (!value || typeof value !== 'object' || !('styleId' in value) || value.styleId !== styleId || !('draftId' in value) || typeof value.draftId !== 'string' || !('referenceIds' in value) || !Array.isArray(value.referenceIds)) throw new Error('invalid-style-read-response')
  return value as StyleView
}

function retainStyleEvidence(style: StyleView, previous: StyleView | undefined): StyleView {
  if (style.evidenceLoaded !== false || !previous || previous.evidenceLoaded === false) return style
  const sameAnalysis = style.analysis?.runId === previous.analysis?.runId && style.analysis?.status === previous.analysis?.status && style.analysis?.observed === previous.analysis?.observed
  const sameProfile = style.modelProfile?.analysisRunId === previous.modelProfile?.analysisRunId
  if (!sameAnalysis || !sameProfile) return style
  return { ...style, evidenceLoaded: true,
    ...(style.analysis && previous.analysis ? { analysis: { ...style.analysis, samples: previous.analysis.samples } } : {}),
    ...(style.modelProfile && previous.modelProfile ? { modelProfile: { ...style.modelProfile, samples: previous.modelProfile.samples } } : {}) }
}

function sessionTokenValue(value: unknown): string {
  if (typeof value !== 'object' || value === null || !('sessionToken' in value) || typeof value.sessionToken !== 'string') throw failure(value)
  return value.sessionToken
}

/** Create the shared workbench store, with stale-response suppression and retained selections.
 * @param transport Authenticated Host action transport.
 * @returns Observable state and commands; dispose only stops Client refresh work.
 */
export function createCuratorStore(transport: ClientTransport) {
  const inputInitial = { analysisInputs: {}, analysisInputLoading: [], analysisInputErrors: {} }
  const analysisInitial = { ...inputInitial, analysisTasks: [], analysisDetail: null, analysisRunId: '', analysisLoading: false, analysisStreaming: false, analysisError: null, configSaving: false, configError: null }
  let state: ClientState = { ...analysisInitial, galleryTasks: [], galleryTaskError: null, referencePages: {}, snapshot: null, workspace: 'styles', taskTarget: null, styleId: '', runId: '', candidateId: '', cropRunId: '', cropSelection: 0, selectedImageIds: [],
    previewId: '', filter: 'all', page: 0, loading: false, pending: [], error: null, toast: null, sessionToken: '', scopeSessionId: '', runLoading: false, runError: null }
  const listeners = new Set<() => void>()
  let disposed = false, readSequence = 0, toastId = 0
  let refreshing: Promise<void> | undefined
  let reloadController: AbortController | undefined
  const invalidateSnapshot = () => {
    ++readSequence
    reloadController?.abort()
    reloadController = undefined
    refreshing = undefined
  }
  let sessionOpening: { sessionId: string; work: Promise<void> } | undefined, sessionReadController: AbortController | undefined
  let scopeSequence = 0, ownerScopeSequence = 0
  let ownerView: (Pick<ClientState, 'referencePages' | 'galleryTasks' | 'analysisTasks' | 'styleId'> & { snapshot: CuratorSnapshot; savedAt: number }) | undefined
  const readOwnerView = () => {
    const ttl = ownerView ? Math.min(ownerView.snapshot.configuration.limits.batchCacheTtlMs ?? 0, ownerView.snapshot.configuration.limits.sessionGrantTtlMs ?? 0) : 0
    return ownerView && Date.now() >= ownerView.savedAt && Date.now() - ownerView.savedAt < ttl ? ownerView : undefined
  }
  const analysisControlVersions = new Map<string, number>()
  const runReads = new Map<string, Promise<void>>()
  const runFilters = new Map<string, import('../shared/search-feedback.ts').RunResultFilter>()
  const runVersions = new Map<string, number>()
  const runFirstCursors = new Map<string, string | undefined>()
  const runControllers = new Map<string, AbortController>()
  const runCache = new Map<string, { run: RunView; firstCursor: string | undefined; readAt: number; savedAt: number }>()
  const runCacheKey = (runId: string, filter: import('../shared/search-feedback.ts').RunResultFilter) => JSON.stringify([state.scopeSessionId, runId, filter])
  const stopRunReads = () => { for (const controller of runControllers.values()) controller.abort(); runControllers.clear(); runReads.clear() }
  function cachedRun(runId: string, filter: import('../shared/search-feedback.ts').RunResultFilter) {
    const limits = state.snapshot?.configuration.limits, now = Date.now()
    if (!limits?.batchCacheTtlMs || !limits.batchCacheMaxViews || !limits.sessionGrantTtlMs) { runCache.clear(); return undefined }
    for (const [key, value] of runCache) if (now < value.savedAt || now - value.savedAt >= limits.batchCacheTtlMs || now - value.readAt >= limits.sessionGrantTtlMs) runCache.delete(key)
    while (runCache.size > limits.batchCacheMaxViews) runCache.delete(runCache.keys().next().value!)
    const key = runCacheKey(runId, filter), cached = runCache.get(key)
    if (cached) { runCache.delete(key); runCache.set(key, cached) }
    return cached
  }
  let imagesFirstCursor: string | undefined
  const referenceReads = new Map<string, Promise<void>>()
  let taskRead: Promise<void> | undefined, taskReadVersion = 0
  let taskWorkspaceRevision: string | undefined
  let detailRead: Promise<void> | undefined, detailController: AbortController | undefined
  let streamController: AbortController | undefined, streamVersion = 0, followUnavailable = false
  const stopFollow = () => { streamController?.abort(); streamController = undefined; followUnavailable = false; ++streamVersion; if (state.analysisStreaming) publish({ analysisStreaming: false }) }
  const inputReads = new Map<string, { work: Promise<void>; controller: AbortController }>()
  const analysisCache = createAnalysisDetailCache()
  const abortInputs = () => { for (const read of inputReads.values()) read.controller.abort(); inputReads.clear() }
  const clearCrop = () => ({ candidateId: '', cropRunId: '', cropSelection: state.cropSelection + 1 })
  // Lightweight metadata does not revoke the loaded result window or its established workflow identities.
  const retainRunDetails = (run: RunView, previous: RunView | undefined): RunView => {
    if (!previous) return run
    const saved = previous.wallpaper
    const wallpaper = saved ? { runId: saved.runId, sourceRunId: saved.sourceRunId, total: saved.total, outputs: saved.outputs.map(output => ({ imageVersionId: output.imageVersionId, sourceImageVersionId: output.sourceImageVersionId })) } : saved
    return { ...run, ...(run.wallpaper === undefined && wallpaper !== undefined ? { wallpaper } : {}),
      ...(run.resultSummary === undefined && previous.resultSummary !== undefined ? { resultSummary: previous.resultSummary } : {}),
      ...(run.continuation === undefined && run.revision === previous.revision && run.status === previous.status && previous.continuation !== undefined ? { continuation: previous.continuation } : {}),
      ...(previous.resultFilter ? { resultFilter: previous.resultFilter } : {}), results: previous.results, ...(previous.pageToken ? { pageToken: previous.pageToken } : {}) }
  }
  const mergeImages = (fresh: ImageView[], previous: ImageView[]) => [...new Map([...previous, ...fresh].map(image => [image.referenceId ?? image.imageVersionId, image])).values()]

  function publish(update: Partial<ClientState>): void {
    if (disposed) return
    state = { ...state, ...update }
    for (const listener of listeners) listener()
  }
  const invoke = async (operation: string, args: ActionArgs, signal?: AbortSignal): Promise<unknown> => {
    const token = state.sessionToken, scope = scopeSequence
    try { return await transport.invoke(operation, token && operation !== 'session-open' ? { ...args, sessionToken: token } : args, signal) }
    catch (error) {
      if (!signal?.aborted && token && token === state.sessionToken && scope === scopeSequence && failure(error).code === 'owner-denied') {
        // 授权失效先撤下私有画面，再显示错误；旧请求不能重新发布这些资源。
        ++scopeSequence; ++ownerScopeSequence; ownerView = undefined; analysisControlVersions.clear(); invalidateSnapshot(); stopRunReads(); runCache.clear(); runFirstCursors.clear(); runFilters.clear(); runVersions.clear(); referenceReads.clear()
        stopFollow(); detailController?.abort(); abortInputs(); analysisCache.invalidate(); taskRead = undefined
        publish({ ...analysisInitial, ...clearCrop(), sessionToken: '', scopeSessionId: '', snapshot: null, taskTarget: null, runId: '', previewId: '', selectedImageIds: [], galleryTasks: [], referencePages: {}, error: failure(error) })
      }
      throw error
    }
  }

  async function refreshAnalysisDetail(): Promise<void> {
    if (!state.analysisRunId || detailRead) return detailRead
    const runId = state.analysisRunId, scope = scopeSequence, controller = new AbortController(), version = streamVersion, controlVersion = analysisControlVersions.get(state.analysisRunId), prior = state.analysisDetail
    detailController = controller
    const work = invoke('analysis-detail', { runId, ...(prior?.observationCursor ? { observationCursor: prior.observationCursor } : {}) }, controller.signal).then(value => {
      const { observationBase, ...received } = analysisDetailSchema.parse(value)
      if (observationBase && (!prior || !received.observationCursor || observationBase !== prior.observationCursor)) throw new Error('invalid-analysis-observation-base')
      const detail = observationBase && prior ? { ...received, observations: received.observations.length ? [...prior.observations, ...received.observations] : prior.observations, images: prior.images } : received
      if (detail.task.runId !== runId) throw new Error('invalid-analysis-detail')
      if (!disposed && scope === scopeSequence && state.analysisRunId === runId && !controller.signal.aborted && controlVersion === analysisControlVersions.get(runId)) {
        const current = state.analysisDetail
        const retainLive = version !== streamVersion && current?.process && (!detail.process || current.process.updatedAt >= detail.process.updatedAt)
        const visible = retainLive ? { ...detail, process: current.process, task: { ...detail.task, status: current.task.status, phase: current.task.phase } } : detail
        if (state.snapshot?.configuration.limits.analysisCacheTtlMs) analysisCache.save(visible, state.analysisInputs, Date.now())
        publish({ analysisDetail: visible, analysisLoading: false, analysisError: null })
        startFollow()
      }
    }).catch(error => { if (!disposed && scope === scopeSequence && state.analysisRunId === runId && !controller.signal.aborted) { analysisCache.markStale(runId); publish({ analysisLoading: false, analysisError: failure(error) }) } })
      .finally(() => { if (detailRead === work) detailRead = undefined })
    detailRead = work
    return work
  }

  function startFollow(): void {
    if (!transport.followAnalysis || streamController || followUnavailable || !state.analysisRunId || !state.analysisDetail || !analysisActive(state.analysisDetail.task.status)) return
    const controller = new AbortController(), runId = state.analysisRunId, scope = scopeSequence
    streamController = controller
    let settleRead: Promise<void> | undefined, readAgain = false
    const refreshSavedOutput = () => {
      readAgain = true
      if (settleRead) return
      settleRead = (async () => {
        do { readAgain = false; await detailRead; if (disposed || controller.signal.aborted || state.analysisRunId !== runId) return; await refreshAnalysisDetail() } while (readAgain)
      })().finally(() => {
        settleRead = undefined
        if (readAgain && !disposed && !controller.signal.aborted && scope === scopeSequence && state.analysisRunId === runId) refreshSavedOutput()
      })
    }
    void transport.followAnalysis({ runId, ...(state.sessionToken ? { sessionToken: state.sessionToken } : {}) }, frame => {
      if (disposed || controller.signal.aborted || scope !== scopeSequence || state.analysisRunId !== runId || frame.runId !== runId || !state.analysisDetail) return
      ++streamVersion
      publish({ analysisStreaming: true, analysisDetail: { ...state.analysisDetail, ...(frame.process ? { process: frame.process } : {}), task: { ...state.analysisDetail.task, status: frame.status, phase: frame.process?.phase ?? state.analysisDetail.task.phase } } })
      if (frame.checkpoint) refreshSavedOutput()
    }, controller.signal).catch(error => {
      // 推送连接失败后继续使用已有的只读详情轮询，不重发模型请求。
      if (!disposed && !controller.signal.aborted && scope === scopeSequence) { followUnavailable = true; publish({ analysisStreaming: false }) }
    }).finally(() => {
      if (streamController === controller) { streamController = undefined; if (!disposed && scope === scopeSequence) publish({ analysisStreaming: false }) }
    })
  }

  async function controlAnalysis(runId: string, command: 'pause' | 'resume'): Promise<void> {
    const key = `${command}:${runId}`
    if (state.pending.includes(key)) return
    const scope = scopeSequence, styleId = state.styleId, version = (analysisControlVersions.get(runId) ?? 0) + 1
    analysisControlVersions.set(runId, version); analysisCache.invalidate(runId)
    runVersions.set(runId, (runVersions.get(runId) ?? 0) + 1); runReads.delete(runId)
    publish({ pending: [...state.pending, key], ...(state.analysisRunId === runId ? { analysisError: null } : !state.analysisRunId ? { error: null } : {}) })
    try {
      const task = analysisTaskSchema.parse(await invoke(`analysis-${command}`, { runId }))
      if (task.runId !== runId) throw new Error('invalid-analysis-control-response')
      if (disposed || scope !== scopeSequence || version !== analysisControlVersions.get(runId)) return
      const selected = state.analysisRunId === runId
      if (selected) { stopFollow(); detailController?.abort(); detailRead = undefined }
      ++taskReadVersion; taskRead = undefined
      publish({ analysisTasks: [task, ...state.analysisTasks.filter(item => item.runId !== runId)],
        ...(selected ? { analysisLoading: false } : {}),
        ...(state.analysisDetail?.task.runId === runId ? { analysisDetail: { ...state.analysisDetail, task } } : {}),
        ...(state.snapshot ? { snapshot: { ...state.snapshot,
          styles: state.snapshot.styles.map(style => {
            if (style.analysis?.runId !== runId) return style
            const { error: previousError, continuation: previousContinuation, ...analysis } = style.analysis
            return { ...style, analysis: { ...analysis, status: task.status, stage: task.phase, observed: task.observed, total: task.total, ...(task.continuation ? { continuation: task.continuation } : {}), ...(task.error ? { error: task.error } : {}) } }
          }),
          runs: state.snapshot.runs.map(run => {
            if (run.runId !== runId) return run
            const { error: previousError, ...saved } = run
            return { ...saved, status: task.status, ...(task.error ? { error: task.error } : {}) }
          }) } } : {}) })
      if (selected) { startFollow(); if (!state.analysisDetail) void refreshAnalysisDetail() }
      void refreshGalleryTasks()
    } catch (error) {
      if (!disposed && scope === scopeSequence && version === analysisControlVersions.get(runId) && state.analysisRunId === runId) {
        // 控制结果未知时只重读状态，不重发控制；旧详情不能留下永不结束的骨架屏。
        detailController?.abort(); detailRead = undefined
        publish({ analysisLoading: false, analysisError: failure(error) }); void refreshAnalysisDetail()
      } else if (!disposed && scope === scopeSequence && version === analysisControlVersions.get(runId) && !state.analysisRunId && state.styleId === styleId) publish({ error: failure(error) })
    }
    finally { if (!disposed && scope === scopeSequence) publish({ pending: state.pending.filter(item => item !== key) }) }
  }

  function loadAnalysisInput(requestId: string): Promise<void> {
    if (!state.analysisRunId || state.analysisInputs[requestId]) return Promise.resolve()
    const existing = inputReads.get(requestId)
    if (existing) return existing.work
    const runId = state.analysisRunId, scope = scopeSequence, controller = new AbortController()
    const { [requestId]: previousError, ...errors } = state.analysisInputErrors
    publish({ analysisInputLoading: [...state.analysisInputLoading, requestId], analysisInputErrors: errors })
    const current = () => !disposed && scope === scopeSequence && state.analysisRunId === runId && !controller.signal.aborted
    const work = invoke('analysis-input', { runId, requestId }, controller.signal).then(value => {
      const input = analysisInputSchema.parse(value)
      if (input.requestId !== requestId) throw new Error('invalid-analysis-input')
      if (current()) {
        const inputs = { ...state.analysisInputs, [requestId]: input }
        if (state.analysisDetail) analysisCache.update(state.analysisDetail, inputs)
        publish({ analysisInputs: inputs })
      }
    }).catch(error => { if (current()) publish({ analysisInputErrors: { ...state.analysisInputErrors, [requestId]: failure(error) } }) })
      .finally(() => { if (inputReads.get(requestId)?.work === work) inputReads.delete(requestId); if (current()) publish({ analysisInputLoading: state.analysisInputLoading.filter(id => id !== requestId) }) })
    inputReads.set(requestId, { work, controller })
    return work
  }

  function referenceTaskVersion(styleId: string): string {
    const task = state.galleryTasks.find(item => item.styleId === styleId)
    return task ? `${task.id}:${task.completed + task.registered}:${task.failed}` : ''
  }
  function referencesCurrent(styleId: string): boolean {
    const page = state.referencePages[styleId], style = state.snapshot?.styles.find(item => item.styleId === styleId)
    return !!page && !!style && !page.error && page.revision === style.revision && page.draftRevision === style.draftRevision && page.taskVersion === referenceTaskVersion(styleId)
  }
  async function readReferences(styleId: string, append = false, changes = false): Promise<void> {
    if (!state.snapshot?.collectionPaging || referenceReads.has(styleId)) return referenceReads.get(styleId)
    const prior = state.referencePages[styleId], scope = scopeSequence, taskVersion = referenceTaskVersion(styleId)
    changes = changes && !!prior?.tailPageToken && !prior.error
    const pageToken = changes ? prior!.tailPageToken : append ? prior?.nextPageToken : undefined
    if (append && !pageToken) return
    publish({ referencePages: { ...state.referencePages, [styleId]: { total: prior?.total ?? 0, ids: prior?.ids ?? [], counts: prior?.counts ?? { all: 0, positive: 0, negative: 0, undecided: 0 }, endPageToken: prior?.endPageToken ?? '', ...prior, loading: true, error: null } } })
    const work = invoke('references-list', { styleId, ...(pageToken ? { pageToken } : {}) }).then(value => {
      if (!value || typeof value !== 'object' || !('styleId' in value) || value.styleId !== styleId || !('images' in value) || !Array.isArray(value.images) || !('referenceIds' in value) || !Array.isArray(value.referenceIds) || !('endPageToken' in value) || typeof value.endPageToken !== 'string') throw new Error('invalid-reference-page')
      if (disposed || scope !== scopeSequence || !state.snapshot) return
      const page = value as ReferencePageView
      const style = state.snapshot.styles.find(style => style.styleId === styleId)
      if (!style) return
      if (page.revision < style.revision) return
      const unchangedPrefix = (prior?.ids ?? style.referenceIds).every((id, index) => page.referenceIds[index] === id)
      const preserve = !append && prior && prior.ids.length > 0 && unchangedPrefix && page.images.length < page.total
      const nextPageToken = changes ? prior!.nextPageToken ?? page.nextPageToken : preserve ? prior.nextPageToken ?? (page.total > prior.total ? prior.endPageToken : undefined) : page.nextPageToken
      let endPageToken = page.endPageToken
      if (changes && prior!.nextPageToken || !changes && preserve) endPageToken = prior!.endPageToken
      const keep = state.snapshot.images.filter(image => image.styleId !== styleId || (append || preserve || changes) && !!image.referenceId && page.referenceIds.includes(image.referenceId))
      const changed = style.referenceIds.length !== page.referenceIds.length || !unchangedPrefix
      const updated = { ...style, revision: page.revision, draftRevision: page.draftRevision, referenceIds: page.referenceIds,
        ...(changed && style.modelProfile ? { modelProfile: { ...style.modelProfile, stale: true } } : {}), ...(changed && style.analysis ? { analysis: { ...style.analysis, stale: true } } : {}) }
      publish({ snapshot: { ...state.snapshot, images: mergeImages(page.images, keep), styles: state.snapshot.styles.map(item => item.styleId === styleId ? updated : item) }, referencePages: { ...state.referencePages, [styleId]: {
        total: page.total, ids: page.referenceIds, counts: page.counts, ...(nextPageToken ? { nextPageToken } : {}), endPageToken,
        ...(page.tailPageToken ? { tailPageToken: page.tailPageToken } : {}), revision: page.revision, draftRevision: page.draftRevision, taskVersion, loading: false, error: null,
      } } })
    }).catch(async error => {
      // 集合前缀被其他写入修改时，丢弃失效尾游标并只重读一次首屏。
      if (!disposed && scope === scopeSequence && changes && failure(error).code === 'invalid-input') {
        referenceReads.delete(styleId)
        return readReferences(styleId)
      }
      if (!disposed && scope === scopeSequence && state.referencePages[styleId]) publish({ referencePages: { ...state.referencePages, [styleId]: { ...state.referencePages[styleId]!, loading: false, error: failure(error) } } })
    }).finally(() => {
      if (referenceReads.get(styleId) === work) {
        referenceReads.delete(styleId)
        if (!disposed && scope === scopeSequence && state.referencePages[styleId]?.loading) publish({ referencePages: { ...state.referencePages, [styleId]: { ...state.referencePages[styleId]!, loading: false } } })
      }
    })
    referenceReads.set(styleId, work)
    return work
  }
  function loadReferences(styleId: string, append = false): Promise<void> { return readReferences(styleId, append) }

  async function refreshGalleryTasks(): Promise<void> {
    if (!state.snapshot?.collectionPaging || taskRead) return taskRead
    const scope = scopeSequence, version = taskReadVersion
    const work = invoke('gallery-reference-tasks', {}).then(async value => {
      if (!value || typeof value !== 'object' || !('tasks' in value)) throw new Error('invalid-gallery-tasks')
      const tasks = galleryTaskViewSchema.array().parse(value.tasks)
      const analyses = 'analyses' in value ? analysisTaskSchema.array().parse(value.analyses) : []
      if (disposed || scope !== scopeSequence || version !== taskReadVersion) return
      const old = state.galleryTasks
      const workspaceRevision = 'workspaceRevision' in value && typeof value.workspaceRevision === 'string' ? value.workspaceRevision : undefined
      if (workspaceRevision && workspaceRevision === taskWorkspaceRevision && !state.galleryTaskError && JSON.stringify(tasks) === JSON.stringify(old) && JSON.stringify(analyses) === JSON.stringify(state.analysisTasks)) return
      taskWorkspaceRevision = workspaceRevision
      const finished = analyses.some(task => !analysisActive(task.status) && state.analysisTasks.some(before => before.runId === task.runId && analysisActive(before.status)))
      const snapshot = state.snapshot
      publish({ galleryTasks: tasks, galleryTaskError: null, analysisTasks: analyses, ...(snapshot ? { snapshot: { ...snapshot,
        styles: snapshot.styles.map(style => {
          const task = analyses.find(item => item.styleId === style.styleId)
          if (!task) return style
          const { error: previousError, continuation: previousContinuation, ...previous } = style.analysis?.runId === task.runId ? style.analysis : {}
          return { ...style, analysis: { stale: false, samples: [], ...previous, runId: task.runId, status: task.status, stage: task.phase, observed: task.observed, total: task.total, model: task.model, ...(task.continuation ? { continuation: task.continuation } : {}), ...(task.outcome ? { outcome: task.outcome } : {}), ...(task.error ? { error: task.error } : {}) } }
        }), runs: [...analyses.map(task => {
          const { error: previousError, ...previous } = snapshot.runs.find(run => run.runId === task.runId) ?? { counts: {} }
          return { taskBrief: '', results: [], warnings: [], ...previous, runId: task.runId, styleId: task.styleId, kind: 'analyze' as const, status: task.status, counts: { ...previous?.counts, observed: task.observed }, ...(task.error ? { error: task.error } : {}) }
        }), ...snapshot.runs.filter(run => !analyses.some(task => task.runId === run.runId))],
      } } : {}) })
      const current = tasks.find(task => task.styleId === state.styleId), before = old.find(task => task.id === current?.id)
      if (current && (!before || current.completed !== before.completed || current.registered !== before.registered || current.status !== before.status) && !referencesCurrent(current.styleId)) {
        await referenceReads.get(current.styleId)
        if (disposed || scope !== scopeSequence) return
        await readReferences(current.styleId, false, !!before && current.completed + current.registered > before.completed + before.registered)
      }
      const changed = state.snapshot && 'workspaceRevision' in value && value.workspaceRevision !== state.snapshot.workspaceRevision
      if (finished || changed && !tasks.some(task => galleryTaskActive(task.status)) && !analyses.some(task => analysisActive(task.status))) void reload(!state.runId, true)
      else if (changed) {
        // 分析或引用期间不重建完整快照，当前搜图和独立裁图仍需读取新检查点。
        for (const runId of new Set([state.runId, state.cropRunId])) {
          if (disposed || scope !== scopeSequence) return
          const run = state.snapshot?.runs.find(run => run.runId === runId)
          if (run && run.kind !== 'analyze' && analysisActive(run.status)) await loadRun(runId)
        }
      }
    }).catch(error => { if (!disposed && scope === scopeSequence) publish({ galleryTaskError: failure(error) }) })
      .finally(() => { if (taskRead === work) taskRead = undefined })
    taskRead = work
    return work
  }
  async function loadRun(runId: string, append = false, resultFilter = runFilters.get(runId) ?? 'all', followLatestWallpaper = false): Promise<void> {
    if (!state.snapshot || state.scopeSessionId && !state.sessionToken) return
    const changedFilter = runFilters.get(runId) !== resultFilter
    let retainedCategory = false
    if (changedFilter) {
      runFilters.set(runId, resultFilter); runVersions.set(runId, (runVersions.get(runId) ?? 0) + 1)
      runControllers.get(runId)?.abort(); runControllers.delete(runId); runReads.delete(runId); runFirstCursors.delete(runId); append = false
      const cached = cachedRun(runId, resultFilter)
      retainedCategory = !!cached
      if (cached) runFirstCursors.set(runId, cached.firstCursor)
      publish({ snapshot: { ...state.snapshot, runs: state.snapshot.runs.map(run => {
        if (run.runId !== runId) return run
        const { pageToken: previousCursor, ...fields } = run
        return { ...fields, resultFilter, results: cached?.run.results ?? [], ...(cached?.run.pageToken ? { pageToken: cached.run.pageToken } : {}) }
      }) } })
    }
    const version = runVersions.get(runId)
    if (runReads.has(runId)) return runReads.get(runId)
    const scope = scopeSequence, controller = new AbortController(), startedAt = Date.now(), cacheKey = runCacheKey(runId, resultFilter)
    const prior = state.snapshot?.runs.find(run => run.runId === runId)
    if (append && !prior?.pageToken) return
    runControllers.set(runId, controller)
    if (state.runId === runId || state.cropRunId === runId) publish({ runLoading: !retainedCategory, runError: null })
    const request = invoke('run-get', { runId, resultFilter, ...(followLatestWallpaper ? { followLatestWallpaper: true } : {}), ...(append && prior?.pageToken ? { pageToken: prior.pageToken } : {}) }, controller.signal).then(value => {
      if (typeof value !== 'object' || value === null || !('runId' in value) || typeof value.runId !== 'string' || value.runId !== runId && !(followLatestWallpaper && 'resolvedFromRunId' in value && value.resolvedFromRunId === runId) || !('results' in value) || !Array.isArray(value.results)) throw new Error('invalid-run')
      if (disposed || controller.signal.aborted || scope !== scopeSequence || version !== runVersions.get(runId) || !state.snapshot) return
      const run = value as RunView
      if (run.runId !== runId) {
        if (state.taskTarget?.runId !== runId || state.runId !== runId) return
        runFilters.set(run.runId, resultFilter)
        runCache.set(runCacheKey(run.runId, resultFilter), { run, firstCursor: run.pageToken, readAt: startedAt, savedAt: Date.now() })
        publish({ runId: run.runId, taskTarget: { runId: run.runId }, runLoading: false, runError: null, ...(run.styleId ? { styleId: run.styleId } : {}), snapshot: { ...state.snapshot, runs: [...state.snapshot.runs.filter(row => row.runId !== run.runId), run] } })
        return
      }
      const previous = state.snapshot.runs.find(item => item.runId === runId)
      const firstCursor = runFirstCursors.get(runId)
      const sameFirstCursor = previous?.resultFilter === resultFilter && firstCursor !== undefined && run.pageToken === firstCursor
      const retainCursor = !append && previous && previous.results.length > run.results.length && sameFirstCursor
        && run.results.every(image => previous.results.some(old => old.imageVersionId === image.imageVersionId))
      const { pageToken, ...fields } = run
      const nextCursor = retainCursor ? previous.pageToken : pageToken
      if (!append) runFirstCursors.set(runId, pageToken)
      // 首游标更新使旧尾页失效；未变化时保留尾页，并以服务端顺序和字段刷新首屏。
      const freshIds = new Set(run.results.map(image => image.imageVersionId))
      const results = append ? mergeImages(run.results, previous?.results ?? []) : [...run.results, ...(sameFirstCursor ? previous?.results.filter(image => !freshIds.has(image.imageVersionId)) ?? [] : [])]
      const updated: RunView = { ...fields, resultFilter, results, ...(nextCursor ? { pageToken: nextCursor } : {}) }
      const cached = runCache.get(cacheKey), keptResources = append || sameFirstCursor && results.length > run.results.length
      runCache.set(cacheKey, { run: updated, firstCursor: runFirstCursors.get(runId), readAt: keptResources && cached ? cached.readAt : startedAt, savedAt: Date.now() })
      cachedRun(runId, resultFilter)
      publish({ snapshot: { ...state.snapshot, runs: previous ? state.snapshot.runs.map(item => item.runId === runId ? updated : item) : [updated, ...state.snapshot.runs] },
        ...(state.runId === runId || state.cropRunId === runId ? { runLoading: [...runControllers.keys()].some(id => id !== runId && (id === state.runId || id === state.cropRunId)), runError: null, ...(state.runId === runId && state.taskTarget && run.styleId ? { styleId: run.styleId } : {}) } : {}) })
    }).catch(error => { if (!disposed && !controller.signal.aborted && scope === scopeSequence && version === runVersions.get(runId) && (state.runId === runId || state.cropRunId === runId)) publish({ runLoading: [...runControllers.keys()].some(id => id !== runId && (id === state.runId || id === state.cropRunId)), runError: failure(error) }) })
      .finally(() => { if (runReads.get(runId) === request) runReads.delete(runId); if (runControllers.get(runId) === controller) runControllers.delete(runId) })
    runReads.set(runId, request)
    return request
  }
  async function reload(skipSelectedRuns = false, reuseReferences = false): Promise<void> {
    if (disposed || state.scopeSessionId && !state.sessionToken) return
    if (refreshing) return refreshing
    const sequence = ++readSequence, controller = new AbortController()
    reloadController = controller
    if (!state.snapshot) publish({ loading: true })
    const request = invoke('snapshot', { includeStyleSamples: false, includeImages: false, includeRunSummaries: false }, controller.signal).then(async value => {
      if (disposed || sequence !== readSequence) return
      const snapshot = snapshotValue(value)
      const previous = state.snapshot
      const retainCursor = previous && previous.images.length > snapshot.images.length && snapshot.nextPageToken === imagesFirstCursor
        && snapshot.images.every(image => previous.images.some(old => old.imageVersionId === image.imageVersionId))
      const { nextPageToken, ...fields } = snapshot
      const nextCursor = retainCursor ? previous.nextPageToken : nextPageToken
      imagesFirstCursor = nextPageToken
      const merged: CuratorSnapshot = { ...fields, images: mergeImages(snapshot.images, previous?.images ?? []),
        styles: snapshot.styles.map(style => retainStyleEvidence(style, previous?.styles.find(item => item.styleId === style.styleId))),
        runs: snapshot.runs.map(run => retainRunDetails(run, previous?.runs.find(item => item.runId === run.runId))),
        ...(nextCursor ? { nextPageToken: nextCursor } : {}) }
      const styleId = state.taskTarget && !previous ? snapshot.runs.find(run => run.runId === state.taskTarget?.runId)?.styleId ?? state.styleId : snapshot.styles.some(style => style.styleId === state.styleId && !style.archived) ? state.styleId : snapshot.styles.find(style => !style.archived)?.styleId ?? ''
      publish({ snapshot: merged, loading: false, error: null, styleId,
        runId: skipSelectedRuns ? state.runId : state.runId || snapshot.runs.find(run => !styleId || run.styleId === styleId)?.runId || '' })
      // A task canvas refreshes only its explicitly opened reference page, without prefetching other collections.
      if ((state.workspace !== 'tasks' || state.referencePages[state.styleId] !== undefined) && snapshot.collectionPaging && state.styleId && (!reuseReferences || !referencesCurrent(state.styleId))) { await referenceReads.get(state.styleId); if (disposed || sequence !== readSequence) return; await loadReferences(state.styleId) }
      if (disposed || sequence !== readSequence) return
      if (!skipSelectedRuns && state.runId) await loadRun(state.runId)
      if (disposed || sequence !== readSequence) return
      // 独立裁图任务继续刷新，但不切走左侧的来源任务和候选列表。
      if (!skipSelectedRuns && state.cropRunId && state.cropRunId !== state.runId) await loadRun(state.cropRunId)
    }).catch(error => {
      if (!disposed && sequence === readSequence) publish({ loading: false, error: failure(error) })
    }).finally(() => {
      if (reloadController === controller) { reloadController = undefined; refreshing = undefined }
    })
    refreshing = request
    return request
  }
  async function execute(operation: string, args: ActionArgs, key = operation): Promise<unknown> {
    const controlledRun = operation === 'run-control' && typeof args.runId === 'string' ? args.runId : undefined
    const deletedRun = operation === 'run-delete' && typeof args.runId === 'string' ? args.runId : undefined
    if (deletedRun) key = `${key}:${deletedRun}`
    if (controlledRun) key = `${key}:${controlledRun}:${String(args.command)}`
    if (operation === 'profile-save' && typeof args.styleId === 'string') key = `${key}:${args.styleId}`
    if (state.pending.includes(key)) return undefined
    if (operation !== 'profile-save' && operation !== 'style-rename') analysisCache.invalidate()
    const scope = scopeSequence, version = controlledRun ? (runVersions.get(controlledRun) ?? 0) + 1 : 0
    const controlVersion = controlledRun ? (analysisControlVersions.get(controlledRun) ?? 0) + 1 : 0
    // 对话框与任务历史共用控制顺序，晚到的暂停回执不能覆盖后发的取消。
    if (controlledRun) { runVersions.set(controlledRun, version); analysisControlVersions.set(controlledRun, controlVersion); runReads.delete(controlledRun) }
    publish({ pending: [...state.pending, key] })
    try {
      const result = await invoke(operation, args)
      if (operation === 'profile-save') {
        const receipt = profileSaveReceiptSchema.parse(result)
        if (receipt.styleId !== args.styleId || receipt.previousProfileId !== args.expectedProfileId) throw new Error('invalid-profile-save-response')
        if (!disposed && scope === scopeSequence && state.snapshot) {
          publish({ snapshot: { ...state.snapshot, styles: state.snapshot.styles.map(style => {
            const profile = style.modelProfile
            if (style.styleId !== receipt.styleId || !profile || profile.analysisRunId !== receipt.analysisRunId || profile.id !== receipt.previousProfileId && profile.id !== receipt.id) return style
            return { ...style, modelProfile: { ...profile, id: receipt.id, revision: receipt.revision, stale: receipt.stale, options: receipt.options } }
          }) }, toast: { id: ++toastId, success: true, code: 'saved' } })
        }
        return receipt
      }
      if (operation === 'style-rename') {
        const renamed = z.object({ id: z.string(), name: z.string(), revision: z.number().int().positive() }).parse(result)
        if (renamed.id !== args.styleId) throw new Error('invalid-style-rename-response')
        if (!disposed && scope === scopeSequence && state.snapshot) publish({ snapshot: { ...state.snapshot,
          styles: state.snapshot.styles.map(style => style.styleId === renamed.id && style.revision <= renamed.revision ? { ...style, name: renamed.name, revision: renamed.revision } : style),
        }, toast: { id: ++toastId, success: true, code: 'saved' } })
        return result
      }
      if (operation === 'style-create') {
        if (!result || typeof result !== 'object' || !('id' in result) || typeof result.id !== 'string') throw new Error('invalid-style-create-response')
        if (disposed || scope !== scopeSequence) return result
        // 创建回执确认后只读取当前集合，不等待全工作台的图片与历史输出投影。
        ++taskReadVersion; taskRead = undefined
        if (state.snapshot) {
          const value = await invoke('style-get', { styleId: result.id })
          const style = styleValue(value, result.id)
          if (disposed || scope !== scopeSequence || !state.snapshot) return result
          invalidateSnapshot()
          publish({ ...clearCrop(), snapshot: { ...state.snapshot, styles: [...state.snapshot.styles.filter(item => item.styleId !== style.styleId), style] }, styleId: style.styleId, workspace: 'styles', taskTarget: null, runId: '', runLoading: false, selectedImageIds: [], previewId: '', page: 0, toast: { id: ++toastId, success: true, code: 'saved' } })
          if (state.snapshot?.collectionPaging) await loadReferences(style.styleId)
          return result
        }
        publish({ ...clearCrop(), styleId: result.id, runId: '', selectedImageIds: [], previewId: '', page: 0 })
      }
      if (deletedRun) {
        if (!result || typeof result !== 'object' || !('runId' in result) || result.runId !== deletedRun || !('deleted' in result) || result.deleted !== true) throw new Error('invalid-run-delete-response')
        if (disposed || scope !== scopeSequence || !state.snapshot) return result
        // 旧列表和详情不能把已删除记录重新加入页面；这里只删记录，不重新加载图片。
        invalidateSnapshot(); ++taskReadVersion; taskRead = undefined
        runVersions.set(deletedRun, (runVersions.get(deletedRun) ?? 0) + 1); runReads.delete(deletedRun)
        runFirstCursors.delete(deletedRun); runFilters.delete(deletedRun)
        const runs = state.snapshot.runs.filter(run => run.runId !== deletedRun)
        publish({ snapshot: { ...state.snapshot, runs }, runId: state.runId === deletedRun ? runs[0]?.runId ?? '' : state.runId,
          cropRunId: state.cropRunId === deletedRun ? '' : state.cropRunId,
          runLoading: state.runId === deletedRun ? false : state.runLoading, runError: state.runId === deletedRun ? null : state.runError,
          analysisTasks: state.analysisTasks.filter(task => task.runId !== deletedRun),
          toast: { id: ++toastId, success: true, code: 'saved' } })
        return result
      }
      if (controlledRun) {
        if (!result || typeof result !== 'object' || !('runId' in result) || result.runId !== controlledRun || !('results' in result) || !Array.isArray(result.results)) throw new Error('invalid-run-control-response')
        if (disposed || scope !== scopeSequence || version !== runVersions.get(controlledRun) || controlVersion !== analysisControlVersions.get(controlledRun) || !state.snapshot) return result
        const run = result as RunView, previous = state.snapshot.runs.find(item => item.runId === controlledRun)
        const updated = retainRunDetails(run, previous)
        // 控制回执比此前发出的轮询新；保留已加载图片和结果，且旧暂停不能覆盖后发取消。
        ++taskReadVersion; taskRead = undefined
        publish({ snapshot: { ...state.snapshot,
          runs: previous ? state.snapshot.runs.map(item => item.runId === controlledRun ? updated : item) : [updated, ...state.snapshot.runs],
          styles: state.snapshot.styles.map(style => style.analysis?.runId === controlledRun ? { ...style, analysis: { ...style.analysis, status: run.status } } : style),
        }, analysisDetail: state.analysisDetail?.task.runId === controlledRun ? { ...state.analysisDetail, task: { ...state.analysisDetail.task, status: run.status } } : state.analysisDetail, runLoading: state.runId === controlledRun ? false : state.runLoading, analysisTasks: state.analysisTasks.map(task => task.runId === controlledRun ? { ...task, status: run.status } : task), toast: { id: ++toastId, success: true, code: 'saved' } })
        startFollow()
        return result
      }
      // 提交前启动的轮询不能代替提交后的刷新，否则下一批仍会携带旧修订号。
      invalidateSnapshot()
      publish({ toast: { id: ++toastId, success: true, code: 'saved' } })
      await reload(operation === 'style-create')
      return result
    } catch (error) {
      const safe = failure(error)
      publish({ toast: { id: ++toastId, success: false, code: safe.code } })
      throw safe
    } finally { publish({ pending: state.pending.filter(value => value !== key) }) }
  }

  async function reconcileProfile(styleId: string): Promise<void> {
    const scope = scopeSequence, initial = state.snapshot?.styles.find(style => style.styleId === styleId), profileId = initial?.modelProfile?.id
    if (initial?.evidenceLoaded === false) {
      const detail = styleValue(await invoke('style-get', { styleId }), styleId)
      if (disposed || scope !== scopeSequence || !state.snapshot) return
      const current = state.snapshot.styles.find(style => style.styleId === styleId)
      if (!current) return
      if (current.revision !== initial.revision || current.draftRevision !== initial.draftRevision || current.modelProfile?.id !== profileId || current.analysis?.runId !== initial.analysis?.runId) throw new Error('revision-conflict')
      publish({ snapshot: { ...state.snapshot, styles: state.snapshot.styles.map(item => item.styleId === styleId ? detail : item) } })
      return
    }
    const response = z.object({ styleId: z.string(), profile: profileSelectionSchema.nullable() }).parse(await invoke('profile-current', { styleId }))
    if (response.styleId !== styleId || response.profile && response.profile.styleId !== styleId) throw new Error('invalid-profile-current-response')
    if (disposed || scope !== scopeSequence || !state.snapshot) return
    const style = state.snapshot.styles.find(style => style.styleId === styleId)
    if (!style || style.modelProfile?.id !== profileId) return
    const current = response.profile
    if (!current || !style.modelProfile || current.analysisRunId !== style.modelProfile.analysisRunId) {
      const detail = styleValue(await invoke('style-get', { styleId }), styleId)
      if (disposed || scope !== scopeSequence || !state.snapshot) return
      const latest = state.snapshot.styles.find(item => item.styleId === styleId)
      if (latest?.revision !== style.revision || latest.draftRevision !== style.draftRevision || latest.modelProfile?.id !== profileId) return
      publish({ snapshot: { ...state.snapshot, styles: state.snapshot.styles.map(item => item.styleId === styleId ? detail : item) } })
      return
    }
    const updated = { ...style, modelProfile: { ...style.modelProfile, id: current.id, revision: current.revision, stale: current.stale, options: current.options } }
    publish({ snapshot: { ...state.snapshot, styles: state.snapshot.styles.map(item => item.styleId === styleId ? updated : item) } })
  }

  function openSession(sessionId: string, taskRunId?: string, followLatestWallpaper = false): Promise<void> {
    const target = taskRunId ? { runId: taskRunId, ...(followLatestWallpaper ? { followLatestWallpaper: true } : {}) } : null
    if (state.scopeSessionId === sessionId && state.sessionToken && state.snapshot) {
      if (!target) return Promise.resolve()
      publish({ ...clearCrop(), workspace: 'tasks', taskTarget: target, runId: target.runId, runError: null })
      return loadRun(target.runId, false, runFilters.get(target.runId) ?? 'selected', target.followLatestWallpaper)
    }
    if (sessionOpening?.sessionId === sessionId && state.scopeSessionId === sessionId) {
      if (target) publish({ workspace: 'tasks', taskTarget: target, runId: target.runId, runLoading: true, runError: null })
      return sessionOpening.work
    }
    if (!state.scopeSessionId && state.snapshot) ownerView = { snapshot: state.snapshot, styleId: state.styleId, referencePages: state.referencePages, galleryTasks: state.galleryTasks, analysisTasks: state.analysisTasks, savedAt: Date.now() }
    analysisCache.invalidate()
    const opening = ++scopeSequence, controller = new AbortController()
    invalidateSnapshot(); stopRunReads(); runFirstCursors.clear(); referenceReads.clear(); taskRead = undefined
    sessionReadController?.abort(); sessionReadController = controller
    stopFollow(); detailController?.abort(); detailRead = undefined; abortInputs()
    publish({ ...analysisInitial, ...clearCrop(), snapshot: null, loading: true, error: null, sessionToken: '', scopeSessionId: sessionId,
      taskTarget: target, runId: target?.runId ?? '', ...(target ? { workspace: 'tasks' as const } : {}), runLoading: !!target, runError: null,
      previewId: '', selectedImageIds: [], galleryTasks: [], referencePages: {} })
    const work: Promise<void> = (async () => {
      let sessionToken: string
      try { sessionToken = sessionTokenValue(await transport.invoke('session-open', { sessionId }, controller.signal)) }
      catch (error) {
        if (disposed || opening !== scopeSequence) return
        const cached = readOwnerView()
        ++scopeSequence
        publish({ snapshot: cached?.snapshot ?? null, referencePages: cached?.referencePages ?? {}, galleryTasks: cached?.galleryTasks ?? [], analysisTasks: cached?.analysisTasks ?? [],
          ...(cached ? { styleId: cached.styleId } : {}), sessionToken: '', scopeSessionId: '', taskTarget: null, runId: '', loading: false, runLoading: false, error: failure(error) })
        throw error
      }
      if (disposed || controller.signal.aborted || opening !== scopeSequence) return
      publish({ sessionToken, galleryTaskError: null, page: 0 })
      await reload(!!state.taskTarget)
      if (disposed || opening !== scopeSequence || !state.taskTarget) return
      await loadRun(state.taskTarget.runId, false, runFilters.get(state.taskTarget.runId) ?? 'selected', state.taskTarget.followLatestWallpaper)
    })().finally(() => { if (sessionOpening?.work === work) sessionOpening = undefined; if (sessionReadController === controller) sessionReadController = undefined })
    sessionOpening = { sessionId, work }
    return work
  }

  function closeSession(): void {
    const ownerOnly = !state.sessionToken && !state.scopeSessionId
    const cached = ownerOnly && state.snapshot ? { snapshot: state.snapshot, styleId: state.styleId, galleryTasks: state.galleryTasks, analysisTasks: state.analysisTasks,
      referencePages: Object.fromEntries(Object.entries(state.referencePages).map(([id, page]) => [id, { ...page, loading: false }])) } : readOwnerView()
    analysisCache.invalidate()
    ++scopeSequence; invalidateSnapshot(); stopRunReads(); runFirstCursors.clear(); imagesFirstCursor = undefined
    sessionReadController?.abort(); sessionReadController = undefined; sessionOpening = undefined
    referenceReads.clear(); taskRead = undefined
    stopFollow(); detailController?.abort(); detailRead = undefined; abortInputs()
    publish({ ...analysisInitial, ...clearCrop(), galleryTasks: cached?.galleryTasks ?? [], galleryTaskError: null, analysisTasks: cached?.analysisTasks ?? [], referencePages: cached?.referencePages ?? {},
      sessionToken: '', scopeSessionId: '', snapshot: cached?.snapshot ?? null, ...(cached ? { styleId: cached.styleId } : {}), taskTarget: null, runId: '', selectedImageIds: [], previewId: '', page: 0,
      loading: !cached && !ownerOnly, runLoading: false, runError: null, error: null })
    if (!ownerOnly) void reload(true, !!cached)
  }

  async function openTask(runId: string, sessionId?: string, followLatestWallpaper = false): Promise<void> {
    if (sessionId) {
      await openSession(sessionId, runId, followLatestWallpaper)
      return
    }
    if (state.scopeSessionId) closeSession()
    const target = { runId }, scope = scopeSequence, run = state.snapshot?.runs.find(item => item.runId === runId)
    publish({ ...clearCrop(), workspace: 'tasks', taskTarget: target, runId, ...(run?.styleId ? { styleId: run.styleId } : {}), runLoading: true, runError: null })
    if (!state.snapshot) await reload(true, true)
    if (!disposed && scope === scopeSequence && state.taskTarget === target) await loadRun(runId, false, runFilters.get(runId) ?? 'selected')
  }

  return {
    getSnapshot: () => state,
    getScopeId: () => scopeSequence,
    getOwnerScopeId: () => ownerScopeSequence,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener) } },
    reload(skipSelectedRuns = false, reuseReferences = false) { analysisCache.invalidate(); return reload(skipSelectedRuns, reuseReferences) }, execute,
    async ensureLoaded(): Promise<void> { if (!state.snapshot || state.error) await reload() },
    prepareTask: async (args: ActionArgs) => taskPreparationSchema.parse(await invoke('task-prepare', args)),
    loadReferences, refreshGalleryTasks, refreshAnalysisDetail, reconcileProfile,
    async saveConfiguration(args: ActionArgs, beforeSave?: () => Promise<void>): Promise<void> {
      if (state.configSaving) return
      analysisCache.invalidate()
      const scope = scopeSequence
      publish({ configSaving: true, configError: null })
      try {
        await beforeSave?.()
        const result = await invoke('config-save', args)
        if (!result || typeof result !== 'object' || !('configuration' in result) || !result.configuration || typeof result.configuration !== 'object' || !('revision' in result.configuration)) throw new Error('invalid-configuration-response')
        if (disposed || scope !== scopeSequence || !state.snapshot) return
        invalidateSnapshot()
        publish({ snapshot: { ...state.snapshot, configuration: result.configuration as ConfigurationView }, toast: { id: ++toastId, success: true, code: 'saved' } })
      } catch (error) { if (!disposed && scope === scopeSequence) publish({ configError: failure(error) }); throw failure(error) }
      finally { if (scope === scopeSequence) publish({ configSaving: false }) }
    },
    async referenceState(styleId: string, signal: AbortSignal) {
      return referenceStateSchema.parse(await invoke('reference-state', { styleId }, signal))
    },
    async startAnalysis(args: ActionArgs): Promise<unknown> {
      const key = `analysis:${String(args.styleId)}`
      if (state.pending.includes(key)) return
      analysisCache.invalidate()
      publish({ pending: [...state.pending, key], error: null })
      try {
        const result = await invoke('reference-analyze', args)
        // 启动前的旧轮询不能阻塞已接受的任务，也不能覆盖本次新状态。
        ++taskReadVersion; taskRead = undefined
        void refreshGalleryTasks()
        return result
      }
      catch (error) { publish({ error: failure(error) }); throw failure(error) }
      finally { publish({ pending: state.pending.filter(item => item !== key) }) }
    },
    async stopAnalysis(runId: string): Promise<void> {
      const key = `stop:${runId}`
      if (state.pending.includes(key)) return
      analysisControlVersions.set(runId, (analysisControlVersions.get(runId) ?? 0) + 1)
      analysisCache.invalidate(runId)
      publish({ pending: [...state.pending, key], analysisError: null })
      try { await invoke('analysis-stop', { runId }); await refreshGalleryTasks(); await refreshAnalysisDetail() }
      catch (error) { publish({ analysisError: failure(error), error: failure(error) }) }
      finally { publish({ pending: state.pending.filter(item => item !== key) }) }
    },
    pauseAnalysis: (runId: string) => controlAnalysis(runId, 'pause'),
    resumeAnalysis: (runId: string) => controlAnalysis(runId, 'resume'),
    openAnalysis(runId: string) {
      if (state.analysisDetail) analysisCache.update(state.analysisDetail, state.analysisInputs)
      stopFollow(); detailController?.abort(); detailRead = undefined; abortInputs()
      // 终态短时重开不重复读取；运行态保留画面，同时恢复最新详情和推送。
      const cached = analysisCache.read(runId, state.snapshot?.configuration.limits.analysisCacheTtlMs ?? 0, Date.now(), state.analysisTasks.find(task => task.runId === runId))
      publish({ ...inputInitial, analysisRunId: runId, analysisDetail: cached?.detail ?? null, analysisInputs: cached?.inputs ?? {}, analysisLoading: !cached, analysisStreaming: false, analysisError: null })
      if (!cached || cached.stale || analysisActive(cached.detail.task.status)) void refreshAnalysisDetail()
    },
    closeAnalysis() { if (state.analysisDetail) analysisCache.update(state.analysisDetail, state.analysisInputs); stopFollow(); detailController?.abort(); detailRead = undefined; abortInputs(); publish({ ...inputInitial, analysisRunId: '', analysisDetail: null, analysisLoading: false, analysisStreaming: false, analysisError: null }) },
    loadAnalysisInput,
    async startGalleryReferences(args: ActionArgs, source: 'gallery' | 'completed-search' = 'gallery'): Promise<GalleryTaskView> {
      const scope = scopeSequence
      const task = galleryTaskViewSchema.parse(await invoke(source === 'completed-search' ? 'task-reference-start' : 'gallery-reference-start', args))
      if (!disposed && scope === scopeSequence) {
        ++taskReadVersion; taskRead = undefined
        publish({ galleryTasks: [task, ...state.galleryTasks.filter(item => item.id !== task.id)], galleryTaskError: null })
        void refreshGalleryTasks()
      }
      return task
    },
    async resumeGalleryReferences(taskId: string): Promise<void> {
      const scope = scopeSequence
      const task = galleryTaskViewSchema.parse(await invoke('gallery-reference-resume', { taskId }))
      if (!disposed && scope === scopeSequence) {
        ++taskReadVersion; taskRead = undefined
        publish({ galleryTasks: state.galleryTasks.map(item => item.id === task.id ? task : item), galleryTaskError: null })
        void refreshGalleryTasks()
      }
    },
    async stopGalleryReferences(taskId: string): Promise<void> {
      const scope = scopeSequence
      const task = galleryTaskViewSchema.parse(await invoke('gallery-reference-stop', { taskId }))
      if (!disposed && scope === scopeSequence) {
        ++taskReadVersion; taskRead = undefined
        publish({ galleryTasks: state.galleryTasks.map(item => item.id === task.id ? task : item) })
        void refreshGalleryTasks()
      }
    },
    invoke,
    loadRun,
    selectCandidate(candidateId: string) { publish({ ...clearCrop(), candidateId }) },
    async followCrop(runId: string, selection: number) {
      // 选图、筛选或授权范围已改变时，迟到的生成响应只保留在任务历史中。
      if (disposed || selection !== state.cropSelection) return
      publish({ cropRunId: runId })
      await loadRun(runId)
    },
    async loadMoreImages() {
      if (state.snapshot?.collectionPaging) return loadReferences(state.styleId, true)
      const token = state.snapshot?.nextPageToken
      if (!token || state.pending.includes('images-page')) return
      const scope = scopeSequence
      publish({ pending: [...state.pending, 'images-page'] })
      try {
        const next = snapshotValue(await invoke('snapshot', { pageToken: token }))
        if (disposed || scope !== scopeSequence || !state.snapshot) return
        const { nextPageToken, ...fields } = state.snapshot
        publish({ snapshot: { ...fields, images: mergeImages(next.images, state.snapshot.images), ...(next.nextPageToken ? { nextPageToken: next.nextPageToken } : {}) } })
      } catch (error) { if (scope === scopeSequence) publish({ error: failure(error) }) }
      finally { publish({ pending: state.pending.filter(item => item !== 'images-page') }) }
    },
    openSession, closeSession, openTask,
    selectWorkspace(workspace: Workspace) { publish({ ...clearCrop(), workspace, taskTarget: null, page: 0, filter: 'all' }) },
    selectStyle(styleId: string) {
      if (state.taskTarget && state.styleId !== styleId) { stopRunReads(); publish({ ...clearCrop(), styleId, workspace: 'styles', taskTarget: null, runId: '', runLoading: false, runError: null, page: 0 }) }
      else if (state.styleId !== styleId) {
        const currentRun = state.runId ? state.snapshot?.runs.find(item => item.runId === state.runId) : undefined
        const foreignRun = !!state.runId && (!currentRun || !!currentRun.styleId && currentRun.styleId !== styleId)
        if (foreignRun) stopRunReads()
        publish({ styleId, page: 0, ...(foreignRun ? { runId: '', runLoading: false, runError: null } : {}) })
      } else publish({ styleId, page: 0 })
      if (state.snapshot?.collectionPaging && !referencesCurrent(styleId)) void readReferences(styleId, false, !!state.referencePages[styleId] && state.referencePages[styleId]!.taskVersion !== referenceTaskVersion(styleId))
    },
    selectRun(runId: string) { const run = state.snapshot?.runs.find(item => item.runId === runId); publish({ ...clearCrop(), runId, ...(state.taskTarget ? { taskTarget: { runId } } : {}), ...(run?.styleId ? { styleId: run.styleId } : {}), page: 0 }); void loadRun(runId, false, run?.kind === 'search' || run?.kind === 'crop' ? 'selected' : 'all') },
    setFilter(filter: string) { publish({ ...clearCrop(), filter, page: 0 }) },
    setPage(page: number) { publish({ ...clearCrop(), page: Math.max(0, page) }) },
    preview(previewId: string) { publish({ previewId }) },
    select(imageVersionId: string) {
      publish({ selectedImageIds: state.selectedImageIds.includes(imageVersionId)
        ? state.selectedImageIds.filter(id => id !== imageVersionId) : [...state.selectedImageIds, imageVersionId] })
    },
    clearSelection() { publish({ selectedImageIds: [] }) },
    dismissToast() { publish({ toast: null }) },
    /** @param reloadSnapshot Whether to reload immediately; omission preserves eager reset, while false waits for the next workbench read. */
    reset(reloadSnapshot = true) {
      ++ownerScopeSequence; ownerView = undefined; analysisControlVersions.clear(); runCache.clear()
      analysisCache.invalidate()
      taskWorkspaceRevision = undefined
      ++scopeSequence; invalidateSnapshot(); stopRunReads(); runFirstCursors.clear(); imagesFirstCursor = undefined
      sessionReadController?.abort(); sessionReadController = undefined; sessionOpening = undefined
      referenceReads.clear(); taskRead = undefined
      stopFollow(); detailController?.abort(); detailRead = undefined; abortInputs()
      publish({ ...analysisInitial, ...clearCrop(), galleryTasks: [], galleryTaskError: null, referencePages: {}, snapshot: null, taskTarget: null, loading: false, error: null, runLoading: false, runError: null,
        ...(state.sessionToken || state.scopeSessionId ? { sessionToken: '', scopeSessionId: '', runId: '', selectedImageIds: [], previewId: '' } : {}) })
      if (reloadSnapshot) void reload()
    },
    dispose() { stopFollow(); detailController?.abort(); abortInputs(); analysisCache.invalidate(); ownerView = undefined; analysisControlVersions.clear(); runCache.clear(); disposed = true; ++scopeSequence; ++ownerScopeSequence; invalidateSnapshot(); sessionReadController?.abort(); stopRunReads(); listeners.clear() },
  }
}

/** A resource path is usable only inside this plugin's authenticated Host route.
 * @param path Host-projected preview or export path.
 * @returns Safe same-origin path, or an empty string for any other destination.
 */
export function safeResourcePath(path: string): string {
  if (!/^\/?api\/visual-curator\/resource\?/.test(path) || /[\\\u0000-\u001f]/.test(path)) return ''
  return path.startsWith('/') ? path : `/${path}`
}

/** Encode one already-selected local file without persisting a mutable filesystem path.
 * @param bytes File bytes obtained from the browser file picker.
 * @returns Base64 payload for Host decoding and media validation.
 */
export function encodeUpload(bytes: Uint8Array): string {
  let binary = ''
  for (let offset = 0; offset < bytes.length; offset += 8192) binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192))
  return btoa(binary)
}

export type CuratorStore = ReturnType<typeof createCuratorStore>
