/** @jsxRuntime classic */
/** @jsx React.createElement */
/** @jsxFrag React.Fragment */
/** One upper-right conversation card switches saved launch requirements to actual Run feedback. */
import type { PointerEvent } from 'react'
import type { ConversationFeedbackState } from './conversation-feedback.ts'
import type { WorkbenchText } from './workbench-locale.ts'
import { createSelectField } from './select-field.tsx'
import { safeResourcePath } from './store.ts'
import type { RunResultFilter } from '../shared/search-feedback.ts'
import type { ScheduledPipelineProgressState } from './scheduled-pipeline-progress.ts'
import { formatScheduledPipelineSummary, scheduledPipelineErrorMessage, scheduledPipelineStageText } from './scheduled-pipeline.tsx'

export interface ConversationTaskDockProps {
  sessionId: string; t: WorkbenchText
  useFeedback<T>(selector: (state: ConversationFeedbackState) => T): T
  useScheduledPipeline?<T>(selector: (state: ScheduledPipelineProgressState) => T): T
  selectTask(runId: string): void; refreshTask(runId?: string): void; openTask(runId: string): Promise<void>
  stopTask?(runId: string): Promise<void>
  stopLaunch?(launchId: string): Promise<void>
  retryPresentation?(launchId: string): Promise<void>
  stopPipeline?(id: string): Promise<unknown>
  pausePipeline?(id: string, itemKey?: string): Promise<unknown>
  resumePipeline?(id: string, itemKey?: string): Promise<unknown>
  retryPipeline?(id: string, itemKey?: string): Promise<unknown>
  refreshPipeline?(): void
  openSession?(sessionId: string): void
  filterTask(runId: string, resultFilter: RunResultFilter): void
  loadMoreTask(runId: string): void
}

const DEFAULT_WIDTH = 300, MIN_WIDTH = 280, MAX_WIDTH = 640
const PAUSABLE_ITEM_STAGES = new Set(['queued', 'importing', 'analyzing', 'searching', 'cropping'])

function formatTimelineAt(iso: string): string {
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' })
}

const KNOWN_PIPELINE_STAGES = new Set(['pulling', 'processing', 'queued', 'importing', 'analyzing', 'searching', 'cropping', 'paused', 'awaiting-upload', 'completed', 'failed', 'skipped', 'stopped'])

function timelineStageLabel(t: WorkbenchText, stage: string): string {
  return KNOWN_PIPELINE_STAGES.has(stage) ? scheduledPipelineStageText(t, stage as Parameters<typeof scheduledPipelineStageText>[1]) : stage
}

/** @param React Shared runtime. @param ui Native accessible controls. @returns One Session-keyed task card with bounded pointer and keyboard width adjustment. */
export function createConversationTaskDock(React: typeof import('react'), ui: typeof import('@deepseek-ai/dsh-client-ui-primitives')) {
  const SelectField = createSelectField(React, ui)
  function Thumbnail({ src, name, onFailure }: { src: string | undefined; name: string; onFailure(): void }) {
    const [failed, setFailed] = React.useState(false)
    return src && !failed ? <img src={src} alt={name} loading="lazy" decoding="async" onError={() => { setFailed(true); onFailure() }} /> : null
  }
  function TaskDock({ sessionId, t, useFeedback, useScheduledPipeline, selectTask, refreshTask, openTask, stopTask, stopLaunch, retryPresentation, stopPipeline, pausePipeline, resumePipeline, retryPipeline, refreshPipeline, openSession, filterTask, loadMoreTask }: ConversationTaskDockProps) {
    const state = useFeedback(value => value), tasks = state.tasks
    const pipelineState = useScheduledPipeline ? useScheduledPipeline(value => value) : null
    const pipeline = pipelineState?.value?.entries.find(entry => entry.coordinatorSessionId === sessionId)
    const runId = state.selectedRunId, task = tasks?.items.find(item => item.runId === runId)
    const entry = runId ? state.runs[runId] : undefined, run = entry?.run
    const launch = !task ? tasks?.launch : undefined
    const [metric, setMetric] = React.useState<{ runId: string; key: 'selected' | 'candidates' | 'unique' | 'review' }>()
    const [capsule, setCapsule] = React.useState(false)
    const [collapsedPipeline, setCollapsedPipeline] = React.useState<string>()
    const [expanded, setExpanded] = React.useState(false), [opening, setOpening] = React.useState(false), [openFailed, setOpenFailed] = React.useState(false)
    const [stopping, setStopping] = React.useState(false), [stopFailed, setStopFailed] = React.useState(false)
    const [pausing, setPausing] = React.useState(false), [resuming, setResuming] = React.useState(false)
    const [pauseResumeFailed, setPauseResumeFailed] = React.useState(false)
    const [pausingItemKey, setPausingItemKey] = React.useState<string>(), [resumingItemKey, setResumingItemKey] = React.useState<string>()
    const [detailsItemKey, setDetailsItemKey] = React.useState<string>()
    const [itemMenuKey, setItemMenuKey] = React.useState<string>()
    const [pipelineMenuOpen, setPipelineMenuOpen] = React.useState(false)
    const [retryingPipeline, setRetryingPipeline] = React.useState(false), [retryPipelineFailed, setRetryPipelineFailed] = React.useState(false)
    const [width, setWidth] = React.useState<number | null>(null), [resizing, setResizing] = React.useState(false)
    const card = React.useRef<HTMLElement>(null), toggle = React.useRef<HTMLButtonElement>(null)
    const drag = React.useRef<{ pointerId: number; x: number; width: number; previous: number | null; max: number } | null>(null)
    const detailsId = React.useId()
    const [syncing, setSyncing] = React.useState(false), [syncError, setSyncError] = React.useState(false)
    const presentation = tasks?.launch?.presentation
    const presentationNotice = presentation?.state === 'failed' || presentation?.state === 'unavailable' || syncError ? <div className="vc-conversation-task-notice" role="alert">{t('taskPresentationSyncFailed')}{tasks?.launch && retryPresentation && <ui.Button size="sm" variant="ghost" disabled={syncing} onClick={async () => {
      const id = tasks.launch?.id
      if (!id || syncing) return
      setSyncing(true); setSyncError(false)
      try { await retryPresentation(id) } catch (error) { setSyncError(true) } finally { setSyncing(false) }
    }}>{t('taskPresentationSync')}</ui.Button>}</div> : null
    const visible = !!task || !!launch || !!pipeline || !!tasks?.error
    React.useLayoutEffect(() => {
      const node = card.current, body = node?.closest<HTMLElement>('[data-conversation-content]')
      if (!node || !body || body.hasAttribute('data-conversation-task-rail')) return
      const property = '--vc-task-card-width', previous = body.style.getPropertyValue(property)
      let owned = ''
      const update = () => {
        const next = `${node.getBoundingClientRect().width}px`
        if (next === owned) return
        owned = next; body.style.setProperty(property, next)
      }
      update()
      const observer = new ResizeObserver(update); observer.observe(node)
      return () => { observer.disconnect(); if (body.style.getPropertyValue(property) === owned) { if (previous) body.style.setProperty(property, previous); else body.style.removeProperty(property) } }
    }, [visible, capsule])
    const changeExpanded = (next: boolean) => {
      setExpanded(next)
    }
    const maxWidth = () => {
      const containerWidth = card.current?.closest<HTMLElement>('[data-conversation-content]')?.clientWidth ?? DEFAULT_WIDTH + 608
      const proportional = Math.round(containerWidth * 0.36)
      return Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, proportional, containerWidth - 608))
    }
    const clamp = (value: number, maximum = maxWidth()) => Math.round(Math.min(maximum, Math.max(MIN_WIDTH, value)))
    const finishResize = (event: PointerEvent<HTMLDivElement>, cancelled = false) => {
      const current = drag.current
      if (!current || current.pointerId !== event.pointerId) return
      drag.current = null; setResizing(false)
      setWidth(cancelled ? current.previous : clamp(current.width + current.x - event.clientX, current.max))
      if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
    }
    // 目录先收到终态时不能继续显示较旧详情中的运行状态。
    const newerTask = task?.revision !== undefined && (run?.revision === undefined || task.revision > run.revision)
    const sourceStatus = newerTask ? task.status : run?.status ?? task?.status
    const wallpaperGoal = !!run?.wallpaperRequired
    const linkedLaunch = run?.launchId && tasks?.launch?.id === run.launchId ? tasks.launch : undefined
    const launchBlocked = linkedLaunch?.status === 'stopped' || linkedLaunch?.status === 'failed'
    // 只有存在待裁图的合格图片且启动未被停止时，缺失的子任务才代表即将进入后台处理。
    const wallpaperPending = wallpaperGoal && sourceStatus === 'completed' && !run.wallpaper && !run.workflowComplete
      && (run.resultSummary?.selected ?? 0) > 0 && !launchBlocked
    const status = wallpaperGoal && sourceStatus === 'completed'
      ? run.wallpaper?.status ?? (wallpaperPending ? 'created' : launchBlocked && !run.workflowComplete ? 'cancelled' : 'completed')
      : sourceStatus
    const attention = wallpaperGoal && sourceStatus === 'completed' && status === 'completed' && !run.workflowComplete
    const active = !!status && ['created', 'running', 'pausing', 'cancelling'].includes(status)
    const label = attention ? 'wallpaperAttention' : wallpaperGoal && sourceStatus === 'completed' && active ? 'wallpaperWorking' : status ?? 'taskReading'
    const passed = wallpaperGoal ? run.wallpaper?.passed ?? 0 : run?.resultSummary?.selected ?? 0
    const openSelectedTask = () => {
      const target = runId
      if (!target || opening) return
      setOpening(true); setOpenFailed(false)
      void openTask(target).catch(() => setOpenFailed(true)).finally(() => setOpening(false))
    }

    const minimize = <ui.Tooltip portal label={t('taskMinimize')}><ui.Button className="vc-conversation-task-minimize" size="sm" variant="ghost" aria-label={t('taskMinimize')} onClick={() => setCapsule(true)}><ui.IconChevronDownOutlineRegular size={14} /></ui.Button></ui.Tooltip>
    if (visible && capsule) {
      if (!task && !launch && pipeline) {
        const dotState = pipeline.status === 'running' ? 'ongoing' : pipeline.status === 'failed' ? 'error' : pipeline.status === 'completed' ? 'done' : 'idle'
        return <section ref={card} className="vc-conversation-task" data-conversation-task="" data-capsule="" data-conversation-pipeline={pipeline.id} aria-label={t('scheduledPipeline')}><ui.Tooltip portal label={t('taskRestore')}><ui.Button className="vc-conversation-task-capsule" size="sm" variant="ghost" aria-label={t('taskRestore')} onClick={() => setCapsule(false)}><ui.StateDot state={dotState} /><span>{t('scheduledPipeline')}</span><small>{scheduledPipelineStageText(t, pipeline.stage)}</small><ui.IconChevronDownOutlineRegular size={12} /></ui.Button></ui.Tooltip></section>
      }
      const preparing = !task && !!launch, live = preparing ? launch.status === 'working' || launch.status === 'accepted' : active
      const capsuleLabel = preparing ? launch.status === 'failed' ? 'failed' : launch.status === 'stopped' ? 'searchLaunchBadgeStopped' : 'workflowConversationPreparation' : label
      return <section ref={card} className="vc-conversation-task" data-conversation-task="" data-capsule="" data-task-run={runId} aria-label={t('taskConversation')}><ui.Tooltip portal label={t('taskRestore')}><ui.Button className="vc-conversation-task-capsule" size="sm" variant="ghost" aria-label={t('taskRestore')} onClick={() => setCapsule(false)}><ui.StateDot state={live ? 'ongoing' : (preparing ? launch.status : status) === 'failed' ? 'error' : attention || status === 'paused' || status === 'interrupted' ? 'idle' : 'done'} /><span>{t('searchKind')}</span>{run?.resultSummary && <strong>{passed}{run.resultSummary.target !== null ? ' / ' + run.resultSummary.target : ''}</strong>}<small>{t(capsuleLabel)}</small><ui.IconChevronDownOutlineRegular size={12} /></ui.Button></ui.Tooltip></section>
    }
    if (!task && !launch && pipeline) {
      const pipelineExpanded = collapsedPipeline !== pipeline.id
      const pipelineActive = pipeline.status === 'running'
      const pipelinePaused = pipeline.status === 'paused'
      const pipelineError = scheduledPipelineErrorMessage(pipeline.error, t)
      const tagTone = pipeline.status === 'failed' ? 'danger' : pipeline.status === 'completed' ? 'success' : pipelineActive ? 'info' : pipelinePaused ? 'warning' : 'neutral'
      const dotState = pipeline.status === 'failed' ? 'error' : pipelineActive ? 'ongoing' : pipeline.status === 'completed' ? 'done' : 'idle'
      const detailsItem = detailsItemKey ? pipeline.items.find(item => item.key === detailsItemKey) : undefined
      const detailsTokenUsage = detailsItem?.tokenUsage ?? pipeline.tokenUsage
      type PipelineAction = { id: string; label: string; variant?: 'outline' | 'ghost'; disabled?: boolean; danger?: boolean; busy?: boolean; onClick(): void }
      const pipelineActions: PipelineAction[] = []
      if (pipelinePaused && resumePipeline) pipelineActions.push({
        id: 'resume', label: t(resuming ? 'scheduledPipelineResuming' : 'scheduledPipelineResume'), variant: 'outline', disabled: resuming, busy: resuming,
        onClick: () => { if (resuming) return; setResuming(true); setPauseResumeFailed(false); void resumePipeline(pipeline.id).catch(() => setPauseResumeFailed(true)).finally(() => setResuming(false)) },
      })
      if (pipelineActive && pausePipeline) pipelineActions.push({
        id: 'pause', label: t(pausing ? 'scheduledPipelinePausing' : 'scheduledPipelinePause'), variant: 'outline', disabled: pausing, busy: pausing,
        onClick: () => { if (pausing) return; setPausing(true); setPauseResumeFailed(false); void pausePipeline(pipeline.id).catch(() => setPauseResumeFailed(true)).finally(() => setPausing(false)) },
      })
      if ((pipeline.status === 'failed' || pipeline.status === 'stopped') && retryPipeline) pipelineActions.push({
        id: 'retry', label: t('retry'), variant: 'outline', disabled: retryingPipeline, busy: retryingPipeline,
        onClick: () => { if (retryingPipeline) return; setRetryingPipeline(true); setRetryPipelineFailed(false); void retryPipeline(pipeline.id).catch(() => setRetryPipelineFailed(true)).finally(() => setRetryingPipeline(false)) },
      })
      if ((pipelineActive || pipelinePaused) && stopPipeline) pipelineActions.push({
        id: 'stop', label: t(stopping ? 'scheduledPipelineStopping' : 'scheduledPipelineStop'), danger: true, disabled: stopping, busy: stopping,
        onClick: () => { if (stopping) return; setStopping(true); setStopFailed(false); void stopPipeline(pipeline.id).catch(() => setStopFailed(true)).finally(() => setStopping(false)) },
      })
      if (refreshPipeline) pipelineActions.push({
        id: 'refresh', label: t('taskRefresh'), variant: 'ghost',
        onClick: () => refreshPipeline(),
      })
      const [primaryPipelineAction, ...morePipelineActions] = pipelineActions
      return <section ref={card} className="vc-conversation-task vc-conversation-launch" data-conversation-task="" data-conversation-pipeline={pipeline.id} data-expanded={pipelineExpanded || undefined} aria-label={t('scheduledPipeline')}
        onKeyDown={event => { if (event.key === 'Escape' && pipelineExpanded && !detailsItem && !pipelineMenuOpen) { event.stopPropagation(); setCollapsedPipeline(pipeline.id); toggle.current?.focus() } }}>
        <header className="vc-conversation-task-header"><span className="vc-conversation-task-title"><ui.IconClockOutlineRegular size={16} /><span className="vc-conversation-task-title-text" title={t('scheduledPipeline')}>{t('scheduledPipeline')}</span></span><ui.Tag className="vc-conversation-task-status" tone={tagTone}><ui.StateDot state={dotState} />{scheduledPipelineStageText(t, pipeline.stage)}</ui.Tag>{minimize}</header>
        <p className="vc-conversation-task-brief">{formatScheduledPipelineSummary(t, pipeline)}</p>
        <p className="vc-conversation-task-notice">{t('scheduledPipelineMatched').replace('{matched}', String(pipeline.totalMatched)).replace('{skipped}', String(pipeline.skippedExisting))}</p>
        {pipelineError && <p className="vc-conversation-task-notice" role="alert">{pipelineError}</p>}
        {stopFailed && <p className="vc-conversation-task-notice" role="alert">{t('taskStopFailed')}</p>}
        {pauseResumeFailed && <p className="vc-conversation-task-notice" role="alert">{t('error')}</p>}
        {retryPipelineFailed && <p className="vc-conversation-task-notice" role="alert">{t('error')}</p>}
        <footer className="vc-conversation-task-actions">
          {pipeline.items.length > 0 && <ui.Button ref={toggle} size="sm" variant="ghost" aria-expanded={pipelineExpanded} aria-controls={detailsId} onClick={() => setCollapsedPipeline(pipelineExpanded ? pipeline.id : undefined)}>{t(pipelineExpanded ? 'taskCollapse' : 'taskExpand')}<ui.IconChevronDownOutlineRegular size={12} /></ui.Button>}
          <div className="vc-conversation-pipeline-controls">
            {primaryPipelineAction && <ui.Button size="sm" variant={primaryPipelineAction.variant ?? 'outline'} disabled={primaryPipelineAction.disabled} onClick={primaryPipelineAction.onClick}>{primaryPipelineAction.busy && <ui.StateDot state="ongoing" />}{primaryPipelineAction.label}</ui.Button>}
            {morePipelineActions.length > 0 && <ui.Menu className="vc-sa-item-more-menu" listClassName="vc-menu" open={pipelineMenuOpen} onClose={() => setPipelineMenuOpen(false)} portal autoFocus items={morePipelineActions.map(action => ({ id: action.id, label: action.label, ...(action.danger ? { danger: true } : {}), ...(action.disabled ? { disabled: true } : {}) }))} onSelect={selectedId => {
              const chosen = morePipelineActions.find(action => action.id === selectedId)
              setPipelineMenuOpen(false)
              chosen?.onClick()
            }} anchor={<ui.Button size="sm" variant="ghost" className="vc-sa-item-more-btn" aria-label={t('moreActions')} aria-haspopup="menu" aria-expanded={pipelineMenuOpen} onClick={() => setPipelineMenuOpen(open => !open)}><span aria-hidden="true">⋯</span></ui.Button>} />}
          </div>
        </footer>
        {pipeline.items.length > 0 && <ui.AnimatedCollapse id={detailsId} open={pipelineExpanded} keepMounted className="vc-pipeline-collapse" contentClassName="vc-pipeline-collapse-content"><div className="vc-conversation-launch-body"><ul className="vc-sa-progress-list">
          {pipeline.items.map(item => {
            const itemError = scheduledPipelineErrorMessage(item.error, t)
            const previewSafe = item.previewPath ? safeResourcePath(item.previewPath) : undefined
            const previewUrl = previewSafe ? new URL(previewSafe.slice(1), document.baseURI).href : undefined
            const title = `${item.name} · ${item.itemId}`
            const canPauseItem = !!pausePipeline && PAUSABLE_ITEM_STAGES.has(item.stage)
            const canResumeItem = !!resumePipeline && item.stage === 'paused'
            const progressTotal = item.downloadProgress?.totalBytes
            const progressWidth = item.stage === 'importing' && progressTotal && progressTotal > 0
              ? `${Math.min(100, Math.max(4, Math.round((item.downloadProgress!.receivedBytes / progressTotal) * 100)))}%`
              : undefined
            type ItemAction = { id: string; label: string; disabled?: boolean; onClick(): void }
            const itemActions: ItemAction[] = []
            if (canResumeItem) itemActions.push({ id: 'resume', label: t('scheduledPipelineItemResume'), disabled: resumingItemKey === item.key, onClick: () => { void (async () => { setResumingItemKey(item.key); setPauseResumeFailed(false); try { await resumePipeline!(pipeline.id, item.key) } catch (error) { setPauseResumeFailed(true) } finally { setResumingItemKey(undefined) } })() } })
            if (item.stage === 'failed' && retryPipeline) itemActions.push({ id: 'retry', label: t('retry'), disabled: retryingPipeline, onClick: () => { if (retryingPipeline) return; void (async () => { setRetryingPipeline(true); setRetryPipelineFailed(false); try { await retryPipeline(pipeline.id, item.key) } catch (error) { setRetryPipelineFailed(true) } finally { setRetryingPipeline(false) } })() } })
            if (openSession && item.cropSessionId) itemActions.push({ id: 'open-crop', label: t('scheduledOpenCrop'), onClick: () => openSession(item.cropSessionId!) })
            if (openSession && item.searchSessionId) itemActions.push({ id: 'open-search', label: t('scheduledOpen'), onClick: () => openSession(item.searchSessionId!) })
            if (item.stage === 'awaiting-upload' && !!item.partialSummary && retryPipeline) itemActions.push({ id: 'retry', label: t('retry'), disabled: retryingPipeline, onClick: () => { if (retryingPipeline) return; void (async () => { setRetryingPipeline(true); setRetryPipelineFailed(false); try { await retryPipeline(pipeline.id, item.key) } catch (error) { setRetryPipelineFailed(true) } finally { setRetryingPipeline(false) } })() } })
            if (canPauseItem) itemActions.push({ id: 'pause', label: t('scheduledPipelineItemPause'), disabled: pausingItemKey === item.key, onClick: () => { void (async () => { setPausingItemKey(item.key); setPauseResumeFailed(false); try { await pausePipeline!(pipeline.id, item.key) } catch (error) { setPauseResumeFailed(true) } finally { setPausingItemKey(undefined) } })() } })
            itemActions.push({ id: 'details', label: t('scheduledPipelineItemDetails'), onClick: () => setDetailsItemKey(item.key) })
            const [primaryAction, ...moreItemActions] = itemActions
            return <li key={item.key} className="vc-sa-progress-item">
              <div className="vc-sa-progress-item-main">
                {previewUrl && <img className="vc-sa-progress-thumb" src={previewUrl} alt={title} loading="lazy" decoding="async" />}
                <div className="vc-sa-progress-item-info">
                  <span className="vc-sa-progress-item-title">
                    <span className="vc-sa-grade-badge" data-grade={item.grade}>{item.grade}</span>
                    <span title={title}>{title}</span>
                  </span>
                  <span className="vc-sa-progress-item-meta">
                    {item.stage === 'awaiting-upload' && item.partialSummary
                      ? t('scheduledPipelinePartial').replace('{passed}', String(item.partialSummary.cropPassedCount)).replace('{total}', String(item.partialSummary.cropTotalCount || item.partialSummary.targetCount))
                      : scheduledPipelineStageText(t, item.stage)} · {t('scheduledPipelineItemCounts').replace('{qualified}', String(item.qualifiedCount)).replace('{target}', String(pipeline.config.targetCountPerImage)).replace('{passed}', String(item.cropPassedCount)).replace('{total}', String(item.cropTotalCount))}
                  </span>
                  {itemError && <span className="vc-sa-progress-item-error" role="alert">{itemError}</span>}
                </div>
              </div>
              <span className="vc-dataset-actions">
                {primaryAction && <ui.Button variant="outline" size="sm" disabled={primaryAction.disabled} onClick={primaryAction.onClick}>{primaryAction.label}</ui.Button>}
                {moreItemActions.length > 0 && <ui.Menu className="vc-sa-item-more-menu" listClassName="vc-menu" open={itemMenuKey === item.key} onClose={() => setItemMenuKey(undefined)} portal autoFocus items={moreItemActions.map(action => ({ id: action.id, label: action.label, ...(action.disabled ? { disabled: true } : {}) }))} onSelect={selectedId => {
                  const chosen = moreItemActions.find(action => action.id === selectedId)
                  setItemMenuKey(undefined)
                  chosen?.onClick()
                }} anchor={<ui.Button size="sm" variant="ghost" className="vc-sa-item-more-btn" aria-label={t('moreActions')} aria-haspopup="menu" aria-expanded={itemMenuKey === item.key} onClick={() => setItemMenuKey(current => current === item.key ? undefined : item.key)}><span aria-hidden="true">⋯</span></ui.Button>} />}
              </span>
              {item.stage === 'importing' && <span className="vc-sa-progress-bar" role="progressbar" aria-label={scheduledPipelineStageText(t, item.stage)} data-indeterminate={!progressWidth ? 'true' : undefined} style={progressWidth ? { width: progressWidth } : undefined} />}
            </li>
          })}
        </ul></div></ui.AnimatedCollapse>}
        {detailsItem && <ui.Modal open onClose={() => setDetailsItemKey(undefined)} title={`${detailsItem.name} · ${detailsItem.itemId}`} description={t('scheduledPipelineDetailsTitle')} closeLabel={t('close')} className="vc-dialog vc-sa-details-modal">
          <div className="vc-sa-details-body">
            {detailsTokenUsage && <section className="vc-sa-section">
              <h4 className="vc-sa-section-title">{t('scheduledPipelineTokenUsageTitle')} · {t('scheduledPipelineTokenCalls').replace('{count}', String(detailsTokenUsage.calls))}</h4>
              <dl className="vc-sa-token-grid">
                <div><dt>{t('scheduledPipelineTokenInput')}</dt><dd>{detailsTokenUsage.inputTokens.toLocaleString()}</dd></div>
                <div><dt>{t('scheduledPipelineTokenOutput')}</dt><dd>{detailsTokenUsage.outputTokens.toLocaleString()}</dd></div>
                <div><dt>{t('scheduledPipelineTokenCacheHit')}</dt><dd>{(detailsTokenUsage.cacheHitTokens ?? 0).toLocaleString()}</dd></div>
                <div><dt>{t('scheduledPipelineTokenTotal')}</dt><dd>{(detailsTokenUsage.totalTokens ?? (detailsTokenUsage.inputTokens + detailsTokenUsage.outputTokens)).toLocaleString()}</dd></div>
              </dl>
            </section>}
            <section className="vc-sa-section">
              <h4 className="vc-sa-section-title">{t('scheduledPipelineTimelineTitle')}</h4>
              {detailsItem.timeline && detailsItem.timeline.length > 0 ? <ol className="vc-sa-timeline">
                {detailsItem.timeline.map((entry, index) => <li key={`${entry.at}-${index}`} className="vc-sa-timeline-item">
                  <span className="vc-sa-timeline-stage">{timelineStageLabel(t, entry.stage)}</span>
                  <time className="vc-sa-timeline-time">{formatTimelineAt(entry.at)}</time>
                  {entry.detail && <span className="vc-sa-timeline-detail">{entry.detail}</span>}
                </li>)}
              </ol> : <p className="vc-muted">{t('scheduledPipelineTimelineEmpty')}</p>}
            </section>
          </div>
        </ui.Modal>}
      </section>
    }
    if (!task && launch) {
      const active = launch.status === 'working' || launch.status === 'accepted'
      const badge = launch.status === 'failed' ? 'failed' : launch.status === 'stopped' ? 'searchLaunchBadgeStopped' : launch.status === 'accepted' ? 'taskLaunchAwaitingSearch' : 'searchLaunchBadgePreparing'
      return <section ref={card} className="vc-conversation-task vc-conversation-launch" data-conversation-task="" data-conversation-launch={launch.id} data-expanded={expanded || undefined} aria-label={t('taskConversation')}
        onKeyDown={event => { if (event.key === 'Escape' && expanded) { event.stopPropagation(); setExpanded(false); toggle.current?.focus() } }}>
        <header className="vc-conversation-task-header"><span className="vc-conversation-task-title"><ui.IconSearchOutlineRegular size={16} />{t('searchKind')}</span><ui.Tag className="vc-conversation-task-status" tone={launch.status === 'failed' ? 'danger' : active ? 'info' : 'neutral'}><ui.StateDot state={active ? 'ongoing' : launch.status === 'failed' ? 'error' : 'idle'} />{t(badge)}</ui.Tag>{minimize}</header>
        <p className="vc-conversation-task-brief" title={launch.input.taskBrief}>{launch.input.taskBrief}</p>
        <div className="vc-conversation-launch-target"><span>{t('taskLaunchTarget')}</span><strong>{launch.input.targetCount}</strong></div>
        {active && <p className="vc-conversation-launch-phase" role="status">{t(launch.status === 'accepted' ? 'taskLaunchAcceptedHint' : launch.stage === 'preparing-dataset' ? 'searchLaunchDatasetPreparing' : launch.stage === 'submitting' ? 'taskLaunchSubmittingHint' : 'taskLaunchAttachingHint')}</p>}
        {launch.error && <p className="vc-conversation-task-notice" role="alert">{launch.error.safeMessage}</p>}
        {presentationNotice}
        {tasks?.error && <p className="vc-conversation-task-notice" role="alert">{t('taskReadFailed')}</p>}
        {stopFailed && <p className="vc-conversation-task-notice" role="alert">{t('taskStopFailed')}</p>}
        <footer className="vc-conversation-task-actions"><ui.Button ref={toggle} size="sm" variant="ghost" aria-expanded={expanded} aria-controls={detailsId} onClick={() => setExpanded(!expanded)}>{t(expanded ? 'taskLaunchCollapse' : 'taskRunInformation')}<ui.IconChevronDownOutlineRegular size={12} /></ui.Button>
          {active && stopLaunch && <ui.Button size="sm" variant="outline" disabled={stopping} onClick={async () => { if (stopping) return; setStopping(true); setStopFailed(false); try { await stopLaunch(launch.id) } catch (error) { setStopFailed(true) } finally { setStopping(false) } }}>{stopping && <ui.StateDot state="ongoing" />}{t('taskStopBackground')}</ui.Button>}
        </footer>
        <ui.AnimatedCollapse id={detailsId} open={expanded} keepMounted><div className="vc-conversation-launch-body"><p className="vc-conversation-launch-brief">{launch.input.taskBrief}</p>{active && <p className="vc-conversation-task-notice">{t('taskLaunchPendingHint')}</p>}<ui.Button size="sm" variant="ghost" onClick={() => refreshTask()}>{t('taskRefresh')}</ui.Button></div></ui.AnimatedCollapse>
      </section>
    }
    if (!task && !tasks?.error) return null
    const categoryKey = { potential: 'taskPotential', selected: run?.outputKind === 'preview' ? 'taskPreviewMatched' : 'taskFinal', review: 'taskReview', rejected: 'taskRejected', failed: 'taskTechnical', processing: 'taskProcessing', pending: 'taskPending', source: 'taskSourceImage' } as const
    const categoryTone = { potential: 'warning', selected: 'success', review: 'warning', rejected: 'quiet', failed: 'danger', processing: 'info', pending: 'neutral', source: 'info' } as const
    const resource = (path: string) => { const safe = safeResourcePath(path); return safe ? new URL(safe.slice(1), document.baseURI).href : undefined }
    const refresh = () => { refreshTask(); if (runId) refreshTask(runId) }
    const resultCount = run?.results.length ?? 0
    const resultFilter = entry?.resultFilter ?? 'all'
    const selectedMetric = metric && metric.runId === runId ? metric.key : resultFilter === 'selected' ? 'selected' : resultFilter === 'review' ? 'review' : 'candidates'
    const chooseMetric = (key: 'selected' | 'candidates' | 'unique' | 'review', filter: RunResultFilter) => {
      if (!runId) return
      setMetric({ runId, key }); filterTask(runId, filter); if (!expanded) changeExpanded(true)
    }
    const resultTotal = resultFilter === 'selected' ? run?.resultSummary?.selected : resultFilter === 'review' ? run?.resultSummary?.needsReview : run?.resultSummary?.candidates
    return <section ref={card} className="vc-conversation-task" data-conversation-task="" data-task-run={runId} data-expanded={expanded || undefined} data-resizing={resizing || undefined}
      style={width === null ? undefined : { width }} aria-label={t('taskConversation')}
      onKeyDown={event => { if (event.key === 'Escape' && expanded) { event.stopPropagation(); changeExpanded(false); toggle.current?.focus() } }}>
      <ui.Tooltip label={t('taskResizeWidthHint')} side="left" portal>
        <div className="vc-conversation-task-resize" role="separator" tabIndex={0} aria-orientation="vertical" aria-label={t('taskResizeWidth')}
          aria-valuemin={MIN_WIDTH} aria-valuemax={maxWidth()} aria-valuenow={Math.min(width ?? DEFAULT_WIDTH, maxWidth())}
          onBlur={event => { if (getComputedStyle(event.currentTarget).display === 'none') toggle.current?.focus() }}
          onPointerDown={event => {
            if (event.button !== 0) return
            event.preventDefault(); event.currentTarget.focus()
            // 手势开始时读取所属会话的尺寸，右边缘保持不动，向左拖动增加宽度。
            drag.current = { pointerId: event.pointerId, x: event.clientX, width: card.current?.getBoundingClientRect().width ?? DEFAULT_WIDTH, previous: width, max: maxWidth() }
            event.currentTarget.setPointerCapture(event.pointerId); setResizing(true)
          }}
          onPointerMove={event => { const current = drag.current; if (current?.pointerId === event.pointerId) setWidth(clamp(current.width + current.x - event.clientX, current.max)) }}
          onPointerUp={event => finishResize(event)} onPointerCancel={event => finishResize(event, true)} onLostPointerCapture={event => finishResize(event, true)}
          onDoubleClick={() => setWidth(null)}
          onKeyDown={event => {
            if (event.key === 'Escape' && drag.current) {
              const current = drag.current; drag.current = null; setResizing(false); setWidth(current.previous)
              if (event.currentTarget.hasPointerCapture(current.pointerId)) event.currentTarget.releasePointerCapture(current.pointerId)
              event.preventDefault(); event.stopPropagation(); return
            }
            const delta = event.key === 'ArrowLeft' ? 24 : event.key === 'ArrowRight' ? -24 : undefined
            if (delta !== undefined || event.key === 'Home' || event.key === 'End') {
              event.preventDefault(); const current = card.current?.getBoundingClientRect().width ?? DEFAULT_WIDTH
              setWidth(clamp(event.key === 'Home' ? MIN_WIDTH : event.key === 'End' ? maxWidth() : current + (delta ?? 0)))
            }
          }} />
      </ui.Tooltip>
      <header className="vc-conversation-task-header">
        <span className="vc-conversation-task-title">{task?.kind === 'crop' ? <ui.IconListPenOutlineRegular size={16} /> : <ui.IconSearchOutlineRegular size={16} />}{t(task?.kind === 'crop' ? 'cropKind' : 'searchKind')}</span>
        <ui.Tag className="vc-conversation-task-status" tone={status === 'failed' ? 'danger' : active ? 'info' : attention || status === 'paused' || status === 'interrupted' ? 'warning' : status === 'completed' ? 'success' : 'neutral'}><ui.StateDot state={status === 'failed' ? 'error' : active ? 'ongoing' : status === 'completed' && !attention ? 'done' : 'idle'} />{t(label)}</ui.Tag>{minimize}
      </header>
      {tasks && tasks.items.length > 1 && <div className="vc-conversation-task-selector"><SelectField label={t('taskSwitch')} value={runId ?? ''} options={tasks.items.map(item => ({ value: item.runId, label: item.taskBrief || t(item.kind === 'crop' ? 'cropKind' : 'searchKind') }))} onChange={selectTask} /></div>}
      {run && <div className="vc-conversation-task-metrics" role="group" aria-label={t('taskRunInformation')}>
        <div className="vc-conversation-task-metrics-grid">
          {run.resultSummary && <button type="button" data-result="selected" aria-pressed={!wallpaperGoal && selectedMetric === 'selected'} disabled={wallpaperGoal && opening} onClick={() => wallpaperGoal ? openSelectedTask() : chooseMetric('selected', 'selected')}>
            <span className="vc-conversation-task-metric-label" title={t(wallpaperGoal ? 'wallpaperFinalCount' : run.outputKind === 'preview' ? 'taskPreviewMatched' : 'taskFinal')}>{t(wallpaperGoal ? 'wallpaperFinalCount' : run.outputKind === 'preview' ? 'taskPreviewMatched' : 'taskFinal')}</span>
            <span className="vc-conversation-task-stat"><strong>{passed}</strong>{run.resultSummary.target !== null && <small> / {run.resultSummary.target}</small>}</span>
          </button>}
          {run.counts.candidates !== undefined && <button type="button" data-result="candidates" aria-pressed={selectedMetric === 'candidates'} onClick={() => chooseMetric('candidates', 'all')}>
            <span className="vc-conversation-task-metric-label" title={t('taskCandidates')}>{t('taskCandidates')}</span>
            <span className="vc-conversation-task-stat"><strong>{run.counts.candidates}</strong></span>
          </button>}
          {run.counts.distinct !== undefined && <button type="button" data-result="unique" aria-pressed={selectedMetric === 'unique'} onClick={() => chooseMetric('unique', 'all')}>
            <span className="vc-conversation-task-metric-label" title={t(run.outputKind === 'preview' ? 'taskUniqueLinks' : 'taskDistinct')}>{t(run.outputKind === 'preview' ? 'taskUniqueLinks' : 'taskDistinct')}</span>
            <span className="vc-conversation-task-stat"><strong>{run.counts.distinct}</strong></span>
          </button>}
          {run.resultSummary && <button type="button" data-result="review" aria-pressed={selectedMetric === 'review'} onClick={() => chooseMetric('review', 'review')}>
            <span className="vc-conversation-task-metric-label" title={t('taskReview')}>{t('taskReview')}</span>
            <span className="vc-conversation-task-stat"><strong>{run.resultSummary.needsReview}</strong></span>
          </button>}
        </div>
        {(run.counts.screeningReviewed !== undefined || (run.counts.candidates ?? 0) > 0) && <div className="vc-conversation-task-metric-row" data-result="screening">
          <span className="vc-conversation-task-metric-label" title={t('searchMetricScreening')}>{t('searchMetricScreening')}</span>
          {(run.counts.candidates ?? 0) > 0 && <span className="vc-conversation-task-metric-track" aria-hidden="true"><span style={{ width: `${Math.min(100, Math.max(0, Math.round(((run.counts.screeningReviewed ?? 0) / Math.max(1, run.counts.candidates!)) * 100)))}%` }} /></span>}
          <span className="vc-conversation-task-stat"><strong>{run.counts.screeningReviewed ?? 0}</strong>{run.counts.candidates !== undefined && <small> / {run.counts.candidates}</small>}</span>
        </div>}
      </div>}
      {(tasks?.error || entry?.error) && <p className="vc-conversation-task-notice" role="status">{t('taskReadFailed')} <ui.Button size="sm" variant="ghost" onClick={refresh}>{t('taskRefresh')}</ui.Button></p>}
      {presentationNotice}
      <div className="vc-conversation-task-actions">
        {runId && <ui.Button size="sm" variant="outline" disabled={opening} onClick={openSelectedTask}>{t('taskOpen')}</ui.Button>}
        {active && runId && stopTask && <ui.Button size="sm" variant="ghost" disabled={stopping || status === 'cancelling'} onClick={() => { setStopping(true); setStopFailed(false); void stopTask(runId).catch(() => setStopFailed(true)).finally(() => setStopping(false)) }}>{t(stopping || status === 'cancelling' ? 'cancelling' : 'taskStopBackground')}</ui.Button>}
        <ui.Button ref={toggle} size="sm" variant="ghost" aria-expanded={expanded} aria-controls={detailsId} onClick={() => changeExpanded(!expanded)}>{t(expanded ? 'taskCollapse' : 'taskExpand')}<ui.IconChevronDownOutlineRegular size={12} /></ui.Button>
      </div>
      {openFailed && <p className="vc-conversation-task-notice" role="alert">{t('taskScopeFailed')}</p>}
      {stopFailed && <p className="vc-conversation-task-notice" role="alert">{t('taskStopFailed')}</p>}
      <ui.AnimatedCollapse id={detailsId} open={expanded} keepMounted className="vc-conversation-task-collapse" contentClassName="vc-conversation-task-collapse-content"><div className="vc-conversation-task-details">
        <div className="vc-conversation-task-results-heading"><span>{t(resultFilter === 'selected' ? run?.outputKind === 'preview' ? 'taskPreviewMatched' : 'taskFinal' : resultFilter === 'review' ? 'taskReview' : selectedMetric === 'unique' ? run?.outputKind === 'preview' ? 'taskUniqueLinks' : 'taskDistinct' : 'taskPreview')}</span><small>{resultCount} / {resultTotal ?? resultCount}</small></div>
        {run && resultCount > 0 && entry?.error !== 'owner-denied' && <div className="vc-conversation-task-previews">{run.results.map(image => {
          const path = resource(image.previewPath)
          const thumbnail = image.thumbnailPath ? resource(image.thumbnailPath) : undefined
          return path ? <a key={image.imageVersionId} href={path} aria-label={image.name} target="_blank" rel="noreferrer"><span className="vc-conversation-task-media"><Thumbnail key={thumbnail ?? ''} src={thumbnail} name={image.name} onFailure={() => refreshTask(runId)} /></span><ui.Tag tone={categoryTone[image.resultCategory ?? 'processing']}>{t(categoryKey[image.resultCategory ?? 'processing'])}</ui.Tag></a> : null
        })}</div>}
        {!resultCount && <p className="vc-conversation-task-notice">{t(!run || entry?.freshness === 'loading' ? 'taskReading' : 'taskDockNoResults')}</p>}
        {run?.pageToken && runId && <ui.Button className="vc-conversation-task-more" size="sm" variant="outline" disabled={entry?.loadingMore} onClick={() => loadMoreTask(runId)}>{entry?.loadingMore && <ui.StateDot state="ongoing" />}{t('taskMoreResults')}</ui.Button>}
        {run?.counts.screeningReviewed !== undefined && <p className="vc-conversation-task-notice"><span>{t('taskScreeningReviewed')} {run.counts.screeningReviewed}</span><span>{t('taskScreeningRejected')} {run.counts.screeningRejected ?? 0}</span><span>{t('taskDeepReviewed')} {run.counts.deepReviewed ?? 0}</span>{!!run.counts.screeningFallback && <span>{t('taskScreeningFallback')} {run.counts.screeningFallback}</span>}</p>}
        {!!(run?.resultSummary?.technicalFailed || run?.resultSummary?.unavailable) && <p className="vc-conversation-task-notice">{!!run?.resultSummary?.technicalFailed && <span>{t('taskTechnical')} {run.resultSummary.technicalFailed}</span>}{!!run?.resultSummary?.unavailable && <span>{t('taskUnavailable')} {run.resultSummary.unavailable}</span>}</p>}
        {run?.delivery && <div className="vc-conversation-task-delivery"><ui.IconDownloadOutlineRegular size={14} /><div><span>{t(run.delivery.status === 'delivered' ? 'taskDeliveryReady' : 'taskDockDeliveryPending')}</span>{run.delivery.directory && <small className="vc-task-directory">{run.delivery.directory}</small>}</div></div>}
      </div></ui.AnimatedCollapse>
    </section>
  }
  return function ConversationTaskDock(props: ConversationTaskDockProps) { return <TaskDock key={props.sessionId} {...props} /> }
}
