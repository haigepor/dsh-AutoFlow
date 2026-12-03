/** @jsxRuntime classic */
/** @jsx React.createElement */
/** @jsxFrag React.Fragment */
/** Match each live model request to the active image step and render it with native reasoning content. */
import type { PropsRenderFactories } from '@deepseek-ai/dsh-client-ui-slots/client'
import { wallpaperImageWorkStatus, type WallpaperItem, type WallpaperLiveModel, type WallpaperView } from '../shared/wallpaper.ts'
import type { WallpaperPreparationItem } from '../shared/wallpaper-preparation.ts'
import type { WorkbenchText } from './workbench-locale.ts'
import type { WallpaperLiveConversation, WallpaperLiveConversationRequest, WallpaperLiveReasoning } from './wallpaper-live-conversation.ts'
import type { ImageWorkflowStage } from './workflow-image-branches.ts'
import { describeWallpaperPreparationRequest } from './wallpaper-conversation.tsx'

type ModelActivity = { requestId: string; startedAt?: number | undefined; progress?: WallpaperLiveModel['progress']; workers?: WallpaperLiveModel['workers']; workerParentSessionId?: string | undefined; source: { kind: 'conversation'; request: WallpaperLiveConversationRequest } | { kind: 'vision'; reasoning: string; runId: string; imageVersionId: string } }

/** A real native child session, independent of a reasoning snapshot or RPC filter. */
export type WallpaperWorkerSession = { sessionId: string; label: string; parentSessionId?: string | undefined }

/** @param work Current image preparation. @returns Card that owns the pending model request. */
export function preparationModelStage(work: WallpaperPreparationItem | undefined): 'planning' | 'rendering' | undefined {
  if (!work?.requestId) return undefined
  const request = describeWallpaperPreparationRequest(work.requestId)
  if (!request) return undefined
  return request.stage === 'expansion' || request.stage === 'placement-edges'
    || request.stage === 'critical-safety-edges' && !!(work.crop || work.expansion) ? 'rendering' : 'planning'
}

/**
 * @param view The current authenticated batch view.
 * @param item The image being displayed on the canvas.
 * @param stage The current card stage.
 * @param attempt The displayed revision; defaults to the current revision.
 * @returns Only a request belonging to this image and stage, independent of historical receipts.
 */
export function wallpaperStageModelActivity(view: WallpaperView, item: WallpaperItem, stage: ImageWorkflowStage, attempt = item.attempts.at(-1)): ModelActivity | undefined {
  const status = wallpaperImageWorkStatus(view, item.imageVersionId)
  if (attempt !== item.attempts.at(-1) || item.status === 'cancelled' || (status !== 'created' && status !== 'running' && status !== 'pausing')) return undefined
  const preparation = item.preparation
  if (view.preparationSession && preparation?.requestId && stage === preparationModelStage(preparation)) {
    const identity = describeWallpaperPreparationRequest(preparation.requestId)
    if (identity?.runId !== view.runId || identity.sourceImageVersionId !== preparation.sourceImageVersionId || identity.revision !== preparation.revision) return undefined
    if (preparation.receipts.some(receipt => receipt.requestId === identity.id)) return undefined
    const { sessionId, cropSessionId, expansionSessionId } = view.preparationSession
    return { requestId: identity.id, source: { kind: 'conversation', request: {
      kind: 'preparation', requestId: identity.id, parentSessionId: sessionId,
      sessionId: identity.role === 'expansion' ? expansionSessionId : cropSessionId,
    } } }
  }
  if (stage === 'planning' && view.cropTest && item.cropTest?.requestId && (item.cropTest.phase === 'analyzing' || item.cropTest.phase === 'checking')) {
    return { requestId: item.cropTest.requestId, source: { kind: 'conversation', request: {
      kind: 'native', sessionId: view.cropTest.sessionId, requestId: item.cropTest.requestId,
    } } }
  }
  const live = view.liveModel?.[item.imageVersionId]
  if (live?.stage !== stage) return undefined
  if (live.source.kind === 'vision') return { requestId: live.requestId, startedAt: live.startedAt, progress: live.progress, workers: live.workers, workerParentSessionId: view.inspectionSession?.sessionId, source: { ...live.source, runId: view.runId, imageVersionId: item.imageVersionId } }
  const parentSessionId = view.batchSession && live.source.sessionId !== view.batchSession.sessionId ? view.batchSession.sessionId : undefined
  return { requestId: live.requestId, startedAt: live.startedAt, progress: live.progress, source: { kind: 'conversation', request: {
    kind: parentSessionId === undefined ? 'native' : 'native-session', sessionId: live.source.sessionId, requestId: live.requestId,
    ...(parentSessionId === undefined ? {} : { parentSessionId }),
  } } }
}

/** @param React Shared runtime. @param ui Native primitives. @returns A bounded model activity disclosure for image workflow cards. */
export function createWallpaperStageReasoning(React: typeof import('react'), ui: typeof import('@deepseek-ai/dsh-client-ui-primitives/client')) {
  function ReasoningClock({ startedAt, running, elapsedMs, label }: { startedAt: number; running: boolean; elapsedMs?: number | undefined; label: string }) {
    const secondsSinceStart = () => Math.max(0, Math.floor((!running && elapsedMs !== undefined ? elapsedMs : Date.now() - startedAt) / 1000))
    const [seconds, setSeconds] = React.useState(secondsSinceStart)
    React.useEffect(() => {
      const update = () => setSeconds(secondsSinceStart())
      update()
      if (!running) return
      const interval = window.setInterval(update, 1000)
      return () => window.clearInterval(interval)
    }, [startedAt, running, elapsedMs])
    const minutes = Math.floor(seconds / 60)
    const clock = [minutes, seconds % 60].map(value => String(value).padStart(2, '0')).join(':')
    return <time className="vc-workflow-model-clock" role="timer" aria-label={label} dateTime={`PT${seconds}S`}>{clock}</time>
  }

  function WorkerReasoning({ worker, renderFactorySlot, t, onOpenWorker, parentSessionId }: PropsRenderFactories & { worker: NonNullable<WallpaperLiveModel['workers']>[number]; t: WorkbenchText; onOpenWorker?: ((worker: WallpaperWorkerSession) => void) | undefined; parentSessionId?: string | undefined }) {
    const [open, setOpen] = React.useState(false)
    const text = worker.reasoning.trim() ? worker.reasoning : undefined
    const running = worker.status === 'running'
    const statuses = { running: 'canvasWorkerRunning', completed: 'canvasWorkerCompleted', cancelled: 'canvasWorkerCancelled', failed: 'canvasWorkerFailed' } as const
    const title = t('canvasParallelWorker').replace('{batch}', String(worker.group))
    return <div className="vc-workflow-model-worker" data-worker-request-id={worker.requestId} data-status={worker.status}>
      <ui.DisclosureRow title={title} icon={<ui.IconThinkOutlineRegular size={14} />}
        headerAccessory={worker.sessionId && onOpenWorker && <ui.Button size="sm" variant="ghost" data-wallpaper-worker-session={worker.sessionId}
          onClick={() => { if (worker.sessionId) onOpenWorker({ sessionId: worker.sessionId, label: title, parentSessionId }) }}>{t('wallpaperExecutionOpenSession')}</ui.Button>}
        rowClassName="vc-workflow-model-heading" contentClassName="vc-workflow-model-line" open={open && !!text} expandable={!!text} expandOnRowClick keepContentWhenOpen
        collapsedContent={<><span className="vc-workflow-model-worker-status">{t(statuses[worker.status])}</span>
          {running || worker.elapsedMs !== undefined ? <ReasoningClock startedAt={worker.startedAt} running={running} elapsedMs={worker.elapsedMs} label={t('canvasWorkerElapsed').replace('{batch}', String(worker.group))} />
            : <span className="vc-workflow-model-clock">{t('canvasWorkerElapsedUnavailable')}</span>}</>}
        onToggle={() => setOpen(value => !value)}>
        {text ? <div className="vc-workflow-model-output nodrag nopan nowheel" role="region" aria-label={t('canvasWorkerReasoning').replace('{batch}', String(worker.group))} title={t('wallpaperExecutionSnapshotHint')} tabIndex={0}>
          {renderFactorySlot('conversation.chat.reasoning.content', { text, running })}
        </div> : null}
      </ui.DisclosureRow>
    </div>
  }

  return function WallpaperStageReasoning({ activity, liveConversation, renderFactorySlot, t, onOpenWorker }: PropsRenderFactories & {
    activity: ModelActivity | undefined; liveConversation: WallpaperLiveConversation | undefined; t: WorkbenchText; onOpenWorker?: ((worker: WallpaperWorkerSession) => void) | undefined
  }) {
    const vision = activity?.source.kind === 'vision' ? activity.source : undefined
    const request = activity?.source.kind === 'conversation' ? activity.source.request : undefined
    const workers = activity?.workers, parallel = workers !== undefined
    const { requestId, startedAt } = activity ?? {}, { kind, sessionId, parentSessionId } = request ?? {}
    const runId = vision?.runId, imageVersionId = vision?.imageVersionId
    const owner = JSON.stringify([requestId, kind, sessionId, parentSessionId, runId, imageVersionId, parallel])
    const [firstRequestAt, setFirstRequestAt] = React.useState(() => requestId ? startedAt ?? Date.now() : undefined)
    const [received, setReceived] = React.useState<WallpaperLiveReasoning & { owner: string }>()
    const [open, setOpen] = React.useState(true)
    const scroll = React.useRef<HTMLDivElement>(null)
    const following = React.useRef(true)
    const current = received?.owner === owner ? received : undefined
    const polled = parallel ? undefined : vision?.reasoning
    const reasoning = current?.text || (polled?.trim() ? polled : requestId ? undefined : received?.text)
    const text = reasoning || current?.response
    const tools = current?.tools ?? []
    const pendingTools = tools.filter(tool => tool.status !== 'completed' && tool.status !== 'failed')
    const streaming = !!requestId && (current?.streaming ?? !!polled)
    // Text belongs to one request; a new empty request must not revive a prior request after it settles.
    React.useEffect(() => {
      if (requestId) {
        setFirstRequestAt(startedAt ?? Date.now())
        setReceived(previous => previous?.owner === owner ? previous : { owner, text: '', streaming: false })
      }
    }, [owner, requestId, startedAt])
    React.useEffect(() => {
      if (!polled?.trim()) return
      setReceived(previous => previous?.owner === owner && previous.streaming ? previous : { owner, text: polled, streaming: false })
    }, [owner, polled])
    React.useEffect(() => {
      if (!liveConversation || !requestId || parallel) return
      let frame: number | undefined, latest: WallpaperLiveReasoning | undefined, active = true
      const stopFrame = () => {
        if (frame !== undefined) window.cancelAnimationFrame(frame)
        frame = undefined
      }
      const publish = () => {
        frame = undefined
        if (!active) return
        const next = latest
        if (next?.startedAt !== undefined) {
          const nativeStart = next.startedAt
          setFirstRequestAt(previous => previous === undefined ? nativeStart : Math.min(previous, nativeStart))
        }
        setReceived(previous => {
          if (next) return { owner, ...next }
          if (previous?.owner === owner && previous.streaming) return { ...previous, streaming: false }
          return previous
        })
      }
      const receive = (next: WallpaperLiveReasoning | undefined) => {
        if (!active) return
        latest = next
        if (!next?.streaming) { stopFrame(); publish(); return }
        frame ??= window.requestAnimationFrame(publish)
      }
      const release = runId && imageVersionId ? liveConversation.watchVision?.({ runId, imageVersionId, requestId }, receive)
        : kind && sessionId ? liveConversation.watch({ kind, sessionId, requestId, ...(parentSessionId ? { parentSessionId } : {}) }, receive)
        : undefined
      return () => { active = false; stopFrame(); release?.() }
    }, [liveConversation, owner, kind, sessionId, requestId, parentSessionId, runId, imageVersionId, parallel])
    React.useLayoutEffect(() => { following.current = true }, [owner])
    React.useLayoutEffect(() => {
      const viewport = scroll.current
      if (open && viewport && following.current) viewport.scrollTop = viewport.scrollHeight - viewport.clientHeight
    }, [text, open, owner])
    if (firstRequestAt === undefined || !requestId && !text) return null
    const preview = !open && text ? text.trimEnd().split('\n').at(-1)?.trim() : undefined
    const sourceOutline = requestId?.match(/:source-outline(?::[^:]+)*:(measure|confirm):([1-9]\d*)$/)
    const progress = activity?.progress
    const preparationStage = requestId ? describeWallpaperPreparationRequest(requestId)?.stage : undefined
    const preparationLabels = { observation: 'preparationChatObservation', edges: 'preparationChatEdges', 'calibrate-observation': 'preparationChatCalibration',
      'placement-edges': 'preparationChatPlacement', 'critical-safety-edges': 'preparationChatSafety', expansion: 'preparationChatExpansion' } as const
    const label = parallel ? progress ? t(progress.phase === 'source-outline-confirm' ? 'canvasParallelConfirmProgress' : 'canvasParallelMeasureProgress').replace('{batch}', String(progress.current)).replace('{total}', String(progress.total)) : t('canvasParallelInspection')
      : pendingTools.length ? t(pendingTools.some(tool => tool.preparing) ? 'canvasToolPreparing' : 'canvasToolExecuting').replace('{tools}', pendingTools.map(tool => tool.name).join(', '))
      : progress ? t(progress.phase === 'source-outline-confirm' ? 'canvasOutlineConfirmProgress' : 'canvasOutlineMeasureProgress').replace('{batch}', String(progress.current)).replace('{total}', String(progress.total))
      : sourceOutline ? t(sourceOutline[1] === 'confirm' ? 'canvasOutlineConfirm' : 'canvasOutlineMeasure').replace('{batch}', sourceOutline[2] ?? '')
      : preparationStage ? t(preparationLabels[preparationStage])
      : requestId?.includes(':source-extrema') ? t('canvasExtremaCheck')
      : requestId?.includes(':framing:') ? t('canvasFramingCheck')
      : requestId?.includes(':boundary-detail') || requestId?.endsWith(':safety-crops') ? t('canvasBoundaryCheck')
      : requestId?.includes(':final-review:') ? t('canvasFinalCheck')
      : requestId?.includes(':critical-detail') ? t('canvasCriticalCheck')
      : requestId?.includes(':review:') ? t('canvasSourceComparison')
      : !requestId ? t('processSaved') : !text ? t('modelWaiting') : t('processReasoning')
    return <div className="vc-workflow-model-reasoning nodrag nopan nowheel" data-workflow-model-reasoning data-parallel-workers={parallel || undefined}>
      <ui.DisclosureRow title={label} icon={<ui.IconThinkOutlineRegular size={14} />}
        rowClassName="vc-workflow-model-heading" contentClassName="vc-workflow-model-line" open={open && (parallel ? workers.length > 0 : !!text || tools.length > 0)} expandable={parallel ? workers.length > 0 : !!text || tools.length > 0} expandOnRowClick keepContentWhenOpen
        collapsedContent={!parallel && <>{!text && requestId && <span className="vc-workflow-model-waiting" role="status" aria-label={t('modelWaiting')}><span className="vc-workflow-model-waiting-dots" aria-hidden="true"><i /><i /><i /></span></span>}{preview && <span className="vc-workflow-model-preview">{preview}</span>}<ReasoningClock startedAt={firstRequestAt} running={!!requestId} label={t('canvasActivityElapsed')} /></>}
        onToggle={() => setOpen(value => !value)}>
        {parallel ? workers.length > 0 && <div className="vc-workflow-model-workers">{workers.map(worker => <WorkerReasoning key={worker.requestId} worker={worker} renderFactorySlot={renderFactorySlot} t={t} onOpenWorker={onOpenWorker} parentSessionId={activity?.workerParentSessionId} />)}</div>
          : (text || tools.length > 0) ? <div className="vc-workflow-model-output nodrag nopan nowheel" ref={scroll} role="region" aria-label={t(reasoning ? 'processReasoning' : 'processModelOutput')} tabIndex={0}
          onScroll={event => { const viewport = event.currentTarget; following.current = viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight <= 12 }}>
          {text && renderFactorySlot('conversation.chat.reasoning.content', { text, running: streaming })}
          {tools.length > 0 && <ol className="vc-workflow-model-tools">{tools.map((tool, index) => <li key={`${tool.name}:${index}`} data-tool-status={tool.status}><details><summary><ui.IconCodeOutlineRegular size={14} /><code>{tool.name}</code><span>{t(tool.status === 'failed' ? 'canvasWorkerFailed' : tool.status === 'completed' ? 'canvasWorkerCompleted' : tool.preparing ? 'canvasToolPreparing' : 'canvasWorkerRunning').replace('{tools}', '')}</span></summary>{tool.arguments && <pre>{tool.arguments}</pre>}{tool.result && <pre>{tool.result}</pre>}</details></li>)}</ol>}
        </div> : null}
      </ui.DisclosureRow>
    </div>
  }
}
