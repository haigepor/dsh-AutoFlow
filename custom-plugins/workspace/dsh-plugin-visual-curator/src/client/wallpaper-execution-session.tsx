/** @jsxRuntime classic */
/** @jsx React.createElement */
/** @jsxFrag React.Fragment */
/** Shared live execution navigation for preview and production canvases. */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { SessionRequestId } from '@deepseek-ai/dsh-api-session-controller/types'
import type { PropsRenderFactories } from '@deepseek-ai/dsh-client-ui-slots'
import type { createWallpaperCanvas } from './wallpaper-canvas.tsx'
import type { WorkbenchText } from './workbench-locale.ts'
import { describeWallpaperPreparationRequest } from './wallpaper-conversation.tsx'
import { createWallpaperStageReasoning, wallpaperStageModelActivity, type WallpaperWorkerSession } from './wallpaper-stage-reasoning.tsx'
import type { WallpaperLiveConversation } from './wallpaper-live-conversation.ts'
import type { WallpaperBatchSidebar } from './wallpaper-batch-sidebar.tsx'

/** Root conversation or one crop/expansion execution role. */
export type WallpaperExecutionRole = 'root' | 'crop' | 'expansion'
type Control = ReturnType<ReturnType<typeof createWallpaperCanvas>['useWallpaper']>
type Target = { kind: 'session'; sessionId: string; parentSessionId?: string; parentMode?: 'unknown'; requestId?: string; turn?: number; interactive: boolean }
  | { kind: 'records'; role: WallpaperExecutionRole }
type Sessions = { root: Target; crop?: Target | undefined; expansion?: Target | undefined }
type ExecutionTask = WallpaperWorkerSession & { role: 'crop' | 'expansion'; status: 'running' | 'completed' | 'cancelled' | 'failed' | 'unknown'; startedAt?: number; elapsedMs?: number }

function executionTasks(control: Pick<Control, 'value' | 'item'>, t: WorkbenchText): ExecutionTask[] {
  const { value, item } = control
  if (!value || !item) return []
  const tasks = new Map<string, ExecutionTask>()
  const stageLabels = { planning: 'wallpaperPlanning', rendering: 'wallpaperRendering', reviewing: 'wallpaperReviewing' } as const
  for (const [index, record] of (value.executionRecords ?? []).filter(record => record.imageVersionId === item.imageVersionId).entries()) {
    const sessionId = record.metadata?.childSessionId
    if (!sessionId) continue
    const group = record.requestId?.match(/:source-outline(?::[^:]+)*:(measure|confirm):([1-9]\d*)$/u)
    const label = group ? t(group[1] === 'confirm' ? 'wallpaperExecutionConfirmTask' : 'wallpaperExecutionOutlineTask').replace('{group}', group[2] ?? '')
      : t('wallpaperExecutionRequestTask').replace('{stage}', t(stageLabels[record.stage])).replace('{number}', String(index + 1))
    tasks.set(sessionId, { sessionId, label, parentSessionId: record.metadata?.parentSessionId, role: record.stage === 'planning' ? 'crop' : 'expansion',
      status: record.error ? record.error.code === 'cancelled' ? 'cancelled' : 'failed' : record.state === 'committed' ? 'completed' : record.state === 'reserved' ? 'running' : 'unknown',
      ...(record.state === 'reserved' ? { startedAt: Date.parse(record.createdAt) } : {}), ...(record.metadata?.elapsedMs === undefined ? {} : { elapsedMs: record.metadata.elapsedMs }) })
  }
  const live = value.liveModel?.[item.imageVersionId]
  for (const worker of live?.workers ?? []) {
    if (!worker.sessionId) continue
    const label = t(live?.progress?.phase === 'source-outline-confirm' ? 'wallpaperExecutionConfirmTask' : 'wallpaperExecutionOutlineTask').replace('{group}', String(worker.group))
    tasks.set(worker.sessionId, { sessionId: worker.sessionId, label, parentSessionId: value.inspectionSession?.sessionId, role: live?.stage === 'rendering' ? 'expansion' : 'crop',
      status: worker.status, startedAt: worker.startedAt, ...(worker.elapsedMs === undefined ? {} : { elapsedMs: worker.elapsedMs }) })
  }
  return [...tasks.values()]
}

/** @param control Current batch and image, which may precede wallpaper admission. @param mainSessionId Confirmed interactive search Session; omission uses wallpaper records. @returns Available workers or the interactive root; legacy specialist Sessions remain read-only. */
export function wallpaperExecutionSessions(control: Pick<Control, 'value' | 'item' | 'preparationSession' | 'cropTestSession'>, mainSessionId?: string): Sessions | undefined {
  if (control.value?.batchSession) return { root: { kind: 'session', sessionId: control.value.batchSession.sessionId, interactive: true }, crop: { kind: 'records', role: 'crop' }, expansion: { kind: 'records', role: 'expansion' } }
  const preparation = control.preparationSession
  if (preparation) {
    const work = control.item?.preparation
    const request = work?.requestId ? describeWallpaperPreparationRequest(work.requestId) : undefined
    const current = request?.runId === control.value?.runId && request?.sourceImageVersionId === work?.sourceImageVersionId ? request : undefined
    const crop = current?.role === 'crop' || work?.receipts.some(receipt => receipt.stage !== 'expansion' && receipt.childSessionId === preparation.cropSessionId)
    const expansion = current?.role === 'expansion' || work?.receipts.some(receipt => receipt.stage === 'expansion' && receipt.childSessionId === preparation.expansionSessionId)
    const pending = current && !work?.receipts.some(receipt => receipt.requestId === current.id)
    const child = (role: 'crop' | 'expansion', sessionId: string): Target => {
      const receipt = work?.receipts.findLast(receipt => (receipt.stage === 'expansion') === (role === 'expansion') && receipt.childSessionId === sessionId)
      const focus = pending && current.role === role ? undefined : receipt
      // Pending work follows the live worker; a completed role still opens its saved evidence turn.
      return { kind: 'session', sessionId, parentSessionId: preparation.sessionId, interactive: false,
        ...(focus ? { requestId: focus.requestId, turn: focus.turn } : {}) }
    }
    return { root: { kind: 'session', sessionId: preparation.sessionId, interactive: false }, crop: crop ? child('crop', preparation.cropSessionId) : undefined,
      expansion: expansion ? child('expansion', preparation.expansionSessionId) : undefined }
  }
  const legacy = control.cropTestSession ?? control.value?.expansionSession, inspection = control.value?.inspectionSession
  const legacyCrop: Target | undefined = inspection ? { kind: 'records', role: 'crop' } : control.cropTestSession ? { kind: 'session', sessionId: control.cropTestSession.sessionId, interactive: false } : control.item?.originalId ? { kind: 'records', role: 'crop' } : undefined
  if (legacy) return { root: { kind: 'session', sessionId: legacy.sessionId, interactive: false },
    ...(legacyCrop ? { crop: legacyCrop } : {}),
    ...(control.value?.expansionSession ? { expansion: { kind: 'session' as const, sessionId: control.value.expansionSession.sessionId, interactive: false } } : {}) }
  if (!control.value) return mainSessionId ? { root: { kind: 'session', sessionId: mainSessionId, interactive: true } } : undefined
  const attempt = control.item?.attempts.at(-1), live = control.item && control.value.liveModel?.[control.item.imageVersionId]
  return { root: mainSessionId ? { kind: 'session', sessionId: mainSessionId, interactive: true } : { kind: 'records', role: 'root' },
    crop: inspection || control.item?.originalId ? { kind: 'records', role: 'crop' } : undefined,
    expansion: control.item?.originalId || attempt?.canvasId || attempt?.generation || live?.stage === 'rendering' ? { kind: 'records', role: 'expansion' } : undefined }
}

/** @param React Shared runtime. @param ui Existing controls. @returns Navigation and live native conversation shared by both canvases. */
export function createWallpaperExecutionSession(React: typeof import('react'), ui: typeof import('@deepseek-ai/dsh-client-ui-primitives')) {
  const StageReasoning = createWallpaperStageReasoning(React, ui)
  function usePane(scope: string) {
    const [state, setState] = React.useState<{ scope: string; phase: 'closed' | 'open' | 'closing'; role: WallpaperExecutionRole; transcript?: boolean; worker?: (WallpaperWorkerSession & { imageVersionId?: string | undefined }) | undefined }>({ scope, phase: 'closed', role: 'root' })
    const phase = state.scope === scope ? state.phase : 'closed', role = state.scope === scope ? state.role : 'root'
    const worker = state.scope === scope ? state.worker : undefined
    const transcript = state.scope === scope && state.transcript === true
    const surface = React.useRef<HTMLDivElement>(null), panel = React.useRef<HTMLElement>(null), toggle = React.useRef<HTMLButtonElement>(null)
    const opener = React.useRef<HTMLElement | null>(null), restoreAfterClose = React.useRef(false), id = React.useId()
    const drag = React.useRef<{ pointerId: number; startX: number; startWidth: number } | null>(null)
    const [resizing, setResizing] = React.useState(false), [preferredWidth, setPreferredWidth] = React.useState(440), [surfaceWidth, setSurfaceWidth] = React.useState(0)
    const overlay = surfaceWidth <= 760, maximum = Math.min(860, overlay ? surfaceWidth : Math.floor(surfaceWidth * 0.65)), minimum = Math.min(300, maximum)
    const clamp = (width: number) => Math.min(maximum, Math.max(minimum, width)), width = clamp(preferredWidth)
    const mounted = phase !== 'closed', covered = mounted && overlay && surfaceWidth > 0 && width === surfaceWidth
    const restore = React.useCallback(() => {
      if (opener.current?.isConnected && opener.current !== document.body) opener.current.focus()
      else toggle.current?.focus()
    }, [])
    const open = (role: WallpaperExecutionRole = 'root') => {
      if (document.activeElement instanceof HTMLElement && !panel.current?.contains(document.activeElement)) opener.current = document.activeElement
      restoreAfterClose.current = false
      setState({ scope, role, phase: 'open' })
    }
    const close = () => {
      drag.current = null; setResizing(false); setState(current => ({ ...current, phase: 'closing' }))
      restoreAfterClose.current = covered
      if (covered) toggle.current?.focus()
      else restore()
    }
    React.useLayoutEffect(() => {
      const node = surface.current
      if (!node) return
      const measure = () => setSurfaceWidth(node.clientWidth)
      measure()
      const observer = new ResizeObserver(measure); observer.observe(node)
      return () => observer.disconnect()
    }, [])
    React.useLayoutEffect(() => {
      if (phase === 'open' && panel.current && !panel.current.contains(document.activeElement)) panel.current.focus()
      if (phase === 'closed' && restoreAfterClose.current) { restoreAfterClose.current = false; restore() }
    }, [phase, role, worker?.sessionId, restore])
    return { phase, role, worker, transcript, mounted, covered, surface, panel, toggle, id, overlay, width, minimum, maximum, clamp, drag, resizing, setResizing, setPreferredWidth, open, close,
      openWorker(target: WallpaperWorkerSession & { imageVersionId?: string | undefined }) { setState(current => ({ ...current, scope, phase: 'open', worker: target })) },
      showTranscript(transcript: boolean) { setState(current => ({ ...current, transcript, worker: undefined })) },
      finishClose() { setState(current => ({ ...current, phase: 'closed' })) } }
  }
  type PaneState = ReturnType<typeof usePane>
  function Navigation({ sessions, role, onRole, t, workerLabel }: { sessions: Sessions; role: WallpaperExecutionRole; onRole(role: WallpaperExecutionRole): void; t: WorkbenchText; workerLabel?: string | undefined }) {
    return <nav className="vc-crop-session-breadcrumb" aria-label={t('preparationPreviewConversationNavigation')}>
      <ui.Button size="sm" variant={role === 'root' ? 'toolbar' : 'ghost'} data-wallpaper-session-view="root"
        aria-current={role === 'root' && !workerLabel ? 'page' : undefined} onClick={() => onRole('root')}>{t('preparationPreviewRoot')}</ui.Button>
      {role !== 'root' && sessions[role] && <><ui.IconChevronRightOutlineRegular size={14} aria-hidden="true" /><ui.Button size="sm" variant="ghost" data-wallpaper-session-view={role}
        aria-current={!workerLabel ? 'page' : undefined} onClick={() => onRole(role)}>{t(role === 'crop' ? 'preparationPreviewCropBreadcrumb' : 'preparationPreviewExpansionBreadcrumb')}</ui.Button></>}
      {workerLabel && <span className="vc-execution-worker-breadcrumb" aria-current="page"><ui.IconChevronRightOutlineRegular size={14} aria-hidden="true" /><span>{workerLabel}</span></span>}
    </nav>
  }
  function Steps({ sessions, role, onRole, t }: { sessions: Sessions; role: WallpaperExecutionRole; onRole(role: WallpaperExecutionRole): void; t: WorkbenchText }) {
    return <nav className="vc-execution-steps" aria-label={t('wallpaperExecutionSteps')}>
      {(['crop', 'expansion'] as const).filter(step => sessions[step]).map(step => <ui.Button key={step} size="sm" variant={role === step ? 'toolbar' : 'ghost'} data-wallpaper-session-view={step}
        aria-pressed={role === step} onClick={() => onRole(step)}>{t(step === 'crop' ? 'preparationPreviewCropBreadcrumb' : 'preparationPreviewExpansionBreadcrumb')}</ui.Button>)}
    </nav>
  }
  function TaskClock({ task, t }: { task: ExecutionTask; t: WorkbenchText }) {
    const readElapsed = () => task.status === 'running' && task.startedAt !== undefined ? Math.max(0, Date.now() - task.startedAt) : task.elapsedMs
    const [elapsed, setElapsed] = React.useState(readElapsed)
    React.useEffect(() => {
      const update = () => setElapsed(readElapsed())
      update()
      if (task.status !== 'running' || task.startedAt === undefined) return
      const timer = window.setInterval(update, 1000)
      return () => window.clearInterval(timer)
    }, [task.status, task.startedAt, task.elapsedMs])
    if (elapsed === undefined) return <span className="vc-execution-task-time">{t('canvasWorkerElapsedUnavailable')}</span>
    const seconds = Math.floor(elapsed / 1000)
    return <time className="vc-execution-task-time" dateTime={`PT${seconds}S`} aria-label={t('wallpaperExecutionTaskElapsed')}>{String(Math.floor(seconds / 60)).padStart(2, '0')}:{String(seconds % 60).padStart(2, '0')}</time>
  }
  function Tasks({ tasks, selected, onSelect, t }: { tasks: readonly ExecutionTask[]; selected: string | undefined; onSelect(task: ExecutionTask): void; t: WorkbenchText }) {
    const labels = { running: 'canvasWorkerRunning', completed: 'canvasWorkerCompleted', cancelled: 'canvasWorkerCancelled', failed: 'canvasWorkerFailed', unknown: 'wallpaperReceiptUnknown' } as const
    return <section className="vc-execution-tasks" aria-label={t('wallpaperExecutionTasks')}>
      <small className="vc-execution-tasks-title">{t('wallpaperExecutionTasks')} · {tasks.length}</small>
      <div className="vc-execution-task-list" role="list">{tasks.map(task => <div key={task.sessionId} role="listitem"><ui.Button size="sm" variant={task.sessionId === selected ? 'toolbar' : 'ghost'} className="vc-execution-task"
        data-wallpaper-worker-session={task.sessionId} data-task-status={task.status} aria-pressed={task.sessionId === selected} onClick={() => onSelect(task)}>
        <span className="vc-execution-task-name">{task.label}</span><span className="vc-execution-task-state">{t(labels[task.status])}</span><TaskClock task={task} t={t} />
      </ui.Button></div>)}</div>
    </section>
  }
  function Records({ role, control, t, liveConversation, renderFactorySlot, onOpenWorker, hasSavedConversation }: { role: WallpaperExecutionRole; control: Control; t: WorkbenchText; liveConversation: WallpaperLiveConversation | undefined; renderFactorySlot: PropsRenderFactories['renderFactorySlot'] | undefined; onOpenWorker(worker: WallpaperWorkerSession): void; hasSavedConversation: boolean }) {
    const { value, item } = control
    if (!value || !item) return <ui.StateDot state="ongoing" />
    const live = value.liveModel?.[item.imageVersionId]
    const stage = role === 'crop' ? 'planning' : role === 'expansion' ? 'rendering' : live?.stage ?? 'planning'
    const activity = wallpaperStageModelActivity(value, item, stage, control.attempt)
    const records = value.executionRecords?.filter(record => record.imageVersionId === item.imageVersionId && (role === 'root' || record.stage === (role === 'crop' ? 'planning' : 'rendering')))
    const generations = role === 'crop' ? [] : item.attempts.filter(attempt => attempt.generation)
    const labels = { planning: 'wallpaperPlanning', rendering: 'wallpaperRendering', reviewing: 'wallpaperReviewing' } as const
    return <div className="vc-execution-records" data-wallpaper-execution-records>
      <div className="vc-flow-facts"><strong>{t('wallpaperImage')} {control.offset + 1}/{value.total}</strong><ui.Tag>{t(value.status === 'completed' && (item.status === 'needs-review' || item.status === 'technical-failed') ? 'wallpaperAttention' : value.status)}</ui.Tag></div>
      <small className="vc-flow-muted">{t('wallpaperExecutionRecords')}</small>
      {(role === 'root' || hasSavedConversation) && <p className="vc-flow-muted" role="status">{t(hasSavedConversation ? 'wallpaperExecutionOverviewHint' : 'wallpaperExecutionNoRootSession')}</p>}
      {records?.map(record => <section key={record.id} className="vc-execution-record" data-wallpaper-execution-record={record.id}>
        <header><strong>{t(labels[record.stage])}</strong><ui.Tag>{t(record.reusedFromRunId ? 'wallpaperExecutionReused' : record.state === 'committed' ? 'wallpaperExecutionSaved' : record.state === 'reserved' ? 'running' : 'wallpaperReceiptUnknown')}</ui.Tag></header>
        <small>{record.model}</small>{record.reusedFromRunId && <small>{t('wallpaperExecutionReusedHint')}</small>}
        {record.summary && <p className="vc-execution-summary">{record.summary}</p>}
        {record.error && <p className="vc-execution-error-summary" role="status"><code>{record.error.code}</code>{record.error.safeMessage && <span>{record.error.safeMessage}</span>}</p>}
        <details data-wallpaper-execution-raw><summary>{t('wallpaperExecutionRawResult')}</summary><div className="vc-execution-raw-content">
          <details><summary>{t('wallpaperExecutionRequest')}</summary><code>{record.requestId ?? record.id}</code><p>{record.promptVersion}</p></details>
          {record.summary && <p>{record.summary}</p>}
          {record.error && <details data-wallpaper-execution-error><summary>{t('wallpaperExecutionError')}</summary><code>{record.error.code}</code>{record.error.safeMessage && <p>{record.error.safeMessage}</p>}</details>}
          {record.metadata && <details data-wallpaper-execution-metadata><summary>{t('wallpaperExecutionMetadata')}</summary><pre>{JSON.stringify(record.metadata, null, 2)}</pre></details>}
          {record.output !== undefined && <details><summary>{t('wallpaperExecutionOutput')}</summary><pre>{JSON.stringify(record.output, null, 2)}</pre></details>}
        </div></details>
      </section>)}
      {generations.map(attempt => <section key={attempt.revision} className="vc-execution-record" data-wallpaper-generation-record>
        <header><strong>{t('wallpaperRendering')} · {attempt.revision}</strong></header><small>{attempt.generation?.model}</small>
        <code>{attempt.generation?.taskId}</code>{attempt.generationAdvisory && <p>{attempt.generationAdvisory.message}</p>}
      </section>)}
      {activity && !activity.workers?.length && renderFactorySlot && <StageReasoning key={`${value.runId}:${item.imageVersionId}:${activity.requestId}`} activity={activity} liveConversation={liveConversation} renderFactorySlot={renderFactorySlot} t={t} onOpenWorker={onOpenWorker} />}
      {!activity && !records?.length && !generations.length && !hasSavedConversation && <p className="vc-flow-muted" role="status">{t(value.executionRecords ? 'wallpaperExecutionEmpty' : 'wallpaperLoadingImage')}</p>}
    </div>
  }
  function Conversation({ target, control, t, liveConversation, renderFactorySlot, onOpenWorker, hasSavedConversation }: { target: Target; control: Control; t: WorkbenchText; liveConversation: WallpaperLiveConversation | undefined; renderFactorySlot: PropsRenderFactories['renderFactorySlot'] | undefined; onOpenWorker(worker: WallpaperWorkerSession): void; hasSavedConversation: boolean }) {
    if (target.kind === 'records') return <Records role={target.role} control={control} t={t} liveConversation={liveConversation} renderFactorySlot={renderFactorySlot} onOpenWorker={onOpenWorker} hasSavedConversation={hasSavedConversation} />
    if (!renderFactorySlot) return <p role="alert">{t('wallpaperMissingCapability')}</p>
    return renderFactorySlot('conversation.embedded-session', {
      targetSessionId: brandString<SessionId>(target.sessionId), interactive: false,
      ...(target.parentSessionId ? { parent: { sessionId: brandString<SessionId>(target.parentSessionId), mode: target.parentMode ?? 'continuable' as const } } : {}),
      ...(target.requestId ? { requestId: brandString<SessionRequestId>(target.requestId) } : {}),
      ...(target.turn === undefined ? {} : { turn: target.turn }),
    })
  }
  function Pane({ pane, sessions, control, t, liveConversation, renderFactorySlot, batchSidebar }: { pane: PaneState; sessions: Sessions | undefined; control: Control; t: WorkbenchText; liveConversation: WallpaperLiveConversation | undefined; renderFactorySlot: PropsRenderFactories['renderFactorySlot'] | undefined; batchSidebar?: WallpaperBatchSidebar | undefined }) {
    // A batch root survives page reads; before admission the confirmed search root is interactive.
    const nativeBinding = React.useRef<{ sourceId: string; origin: 'source' | 'batch'; sessionId?: string }>({ sourceId: control.sourceId, origin: 'source' })
    if (nativeBinding.current.sourceId !== control.sourceId) nativeBinding.current = { sourceId: control.sourceId, origin: 'source' }
    const root = sessions?.root, sourceSessionId = root?.kind === 'session' && root.interactive ? root.sessionId : undefined
    if (control.value) nativeBinding.current = { sourceId: control.sourceId, origin: control.value.batchSession ? 'batch' : 'source',
      ...(control.value.batchSession ? { sessionId: control.value.batchSession.sessionId } : sourceSessionId ? { sessionId: sourceSessionId } : {}) }
    else if (nativeBinding.current.origin === 'source') nativeBinding.current = { sourceId: control.sourceId, origin: 'source', ...(sourceSessionId ? { sessionId: sourceSessionId } : {}) }
    const nativeSessionId = nativeBinding.current.sessionId
    const [requestedSidebar, setRequestedSidebar] = React.useState<{ sourceId: string; sessionId: string }>()
    const [sidebarFailed, setSidebarFailed] = React.useState(false)
    const sidebarSessionId = requestedSidebar?.sourceId === control.sourceId && requestedSidebar.sessionId === nativeSessionId ? nativeSessionId : undefined
    React.useLayoutEffect(() => {
      if (pane.phase === 'open' && nativeSessionId && sidebarSessionId !== nativeSessionId)
        setRequestedSidebar({ sourceId: control.sourceId, sessionId: nativeSessionId })
    }, [pane.phase, nativeSessionId, sidebarSessionId, control.sourceId])
    React.useLayoutEffect(() => sidebarSessionId && batchSidebar ? batchSidebar.bind(sidebarSessionId) : undefined, [sidebarSessionId, batchSidebar])
    React.useEffect(() => {
      if (!nativeSessionId || sidebarSessionId !== nativeSessionId || !batchSidebar || pane.phase !== 'open') return
      const opening = new AbortController()
      setSidebarFailed(false)
      void batchSidebar.withReadySession(nativeSessionId, opening.signal, () => {
        if (pane.worker) {
          const saved = executionTasks(control, t).find(task => task.sessionId === pane.worker?.sessionId)
          batchSidebar.openWorker(saved ?? { ...pane.worker, parentSessionId: pane.worker.parentSessionId ?? nativeSessionId })
        } else if (pane.role === 'root') batchSidebar.open()
        else batchSidebar.openCatalog()
        pane.finishClose()
      }).catch(() => { if (!opening.signal.aborted) setSidebarFailed(true) })
      return () => { opening.abort() }
    }, [nativeSessionId, sidebarSessionId, batchSidebar, pane.phase, pane.worker, pane.role])
    if (nativeSessionId && !batchSidebar) return <p role="alert">{t('wallpaperMissingCapability')}</p>
    if (nativeSessionId) return pane.phase !== 'open' ? null : sidebarFailed
      ? <p role="alert">{t('taskScopeFailed')} <ui.Button size="sm" variant="ghost" onClick={pane.finishClose}>{t('close')}</ui.Button></p>
      : <p role="status"><ui.StateDot state="ongoing" /> {t('taskReading')}</p>
    if (!pane.mounted || !sessions) return null
    const tasks = executionTasks(control, t), requestedWorker = pane.worker?.imageVersionId === control.item?.imageVersionId ? pane.worker : undefined
    const selectedTask = requestedWorker && tasks.find(task => task.sessionId === requestedWorker.sessionId), worker = selectedTask || requestedWorker
    const role = selectedTask?.role ?? (sessions[pane.role] ? pane.role : 'root'), baseTarget = sessions[role]
    const hasSavedConversation = !worker && baseTarget?.kind === 'session'
    const target: Target | undefined = worker ? { kind: 'session', sessionId: worker.sessionId, interactive: false, ...(worker.parentSessionId ? { parentSessionId: worker.parentSessionId, parentMode: 'unknown' } : {}) }
      : hasSavedConversation && !pane.transcript ? { kind: 'records', role } : baseTarget
    if (!target) return null
    const style: import('react').CSSProperties & { '--vc-session-width': string } = { '--vc-session-width': `${pane.width}px` }
    return <div className="vc-crop-test-session-shell" data-pane-state={pane.phase} data-overlay={pane.overlay || undefined} style={style}
      aria-hidden={pane.phase !== 'open' || undefined} {...pane.phase === 'open' ? {} : { inert: '' }}
      onAnimationEnd={event => { if (event.target === event.currentTarget && pane.phase === 'closing') pane.finishClose() }}>
      <aside id={pane.id} ref={pane.panel} tabIndex={-1} className="vc-crop-test-session" aria-label={t(role === 'root' ? 'preparationPreviewRoot' : role === 'crop' ? 'preparationPreviewCropReceipt' : 'preparationPreviewExpansionReceipt')}
        data-resizing={pane.resizing || undefined} onKeyDown={event => { if (event.key === 'Escape' && !event.defaultPrevented) { event.preventDefault(); pane.close() } }}>
        <div className="vc-crop-test-session-resize" data-wallpaper-session-resize role="separator" tabIndex={0} aria-orientation="vertical" aria-label={t('cropTestResizeSession')}
          aria-controls={pane.id} aria-valuemin={pane.minimum} aria-valuemax={pane.maximum} aria-valuenow={pane.width}
          onPointerDown={event => { if (event.button !== 0 || pane.drag.current) return; event.preventDefault(); event.currentTarget.focus(); event.currentTarget.setPointerCapture(event.pointerId); pane.drag.current = { pointerId: event.pointerId, startX: event.clientX, startWidth: pane.width }; pane.setResizing(true) }}
          onPointerMove={event => { const drag = pane.drag.current; if (drag?.pointerId === event.pointerId) pane.setPreferredWidth(pane.clamp(drag.startWidth + drag.startX - event.clientX)) }}
          onLostPointerCapture={event => { if (pane.drag.current?.pointerId === event.pointerId) { pane.drag.current = null; pane.setResizing(false) } }}
          onDoubleClick={() => pane.setPreferredWidth(440)} onKeyDown={event => {
            const width = event.key === 'ArrowLeft' ? pane.width + 24 : event.key === 'ArrowRight' ? pane.width - 24 : event.key === 'Home' ? pane.minimum : event.key === 'End' ? pane.maximum : undefined
            if (width !== undefined) { event.preventDefault(); pane.setPreferredWidth(pane.clamp(width)) }
          }} />
        <header><Navigation sessions={sessions} role={role} onRole={pane.open} t={t} workerLabel={worker?.label} /><ui.Button className="vc-crop-session-close" size="sm" variant="ghost" aria-label={t('cropTestCloseSession')} onClick={pane.close}><ui.IconCloseOutlineRegular size={16} /></ui.Button></header>
        <Steps sessions={sessions} role={role} onRole={pane.open} t={t} />
        {hasSavedConversation && <nav className="vc-execution-views" aria-label={t('wallpaperExecutionViews')}>
          <ui.Button size="sm" variant={!pane.transcript ? 'toolbar' : 'ghost'} data-wallpaper-execution-view="overview" aria-pressed={!pane.transcript} onClick={() => pane.showTranscript(false)}>{t('wallpaperExecutionOverview')}</ui.Button>
          <ui.Button size="sm" variant={pane.transcript ? 'toolbar' : 'ghost'} data-wallpaper-execution-view="conversation" aria-pressed={pane.transcript} onClick={() => pane.showTranscript(true)}>{t('wallpaperExecutionConversation')}</ui.Button>
        </nav>}
        {role !== 'root' && tasks.some(task => task.role === role) && <Tasks tasks={tasks.filter(task => task.role === role)} selected={worker?.sessionId} t={t}
          onSelect={task => pane.openWorker({ ...task, imageVersionId: control.item?.imageVersionId })} />}
        <div className="vc-execution-session-body"><Conversation target={target} control={control} t={t} liveConversation={liveConversation} renderFactorySlot={renderFactorySlot} onOpenWorker={worker => pane.openWorker({ ...worker, imageVersionId: control.item?.imageVersionId })} hasSavedConversation={hasSavedConversation} /></div>
      </aside>
    </div>
  }
  return { Navigation, Conversation, Pane, usePane }
}
