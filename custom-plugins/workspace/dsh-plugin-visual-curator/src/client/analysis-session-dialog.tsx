/** @jsxRuntime classic */
/** @jsx React.createElement */
/** @jsxFrag React.Fragment */
/** Native reference analysis renders persisted parent and worker Sessions. */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { PropsRenderFactories } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
import type { ClientState } from './store.ts'
import type { WorkbenchText } from './workbench-locale.ts'
import { analysisActive } from '../shared/analysis-process.ts'
import { analysisCanContinue } from './analysis-diagnostics.tsx'
import { analysisWorkers, type AnalysisWorker } from './analysis-workers.ts'
import { createSelectField } from './select-field.tsx'

/** @param React Host React. @param ui Shared DSH primitives. @returns Native conversation modal with independent worker navigation. */
export function createAnalysisSessionDialog(React: typeof import('react'), ui: typeof import('@deepseek-ai/dsh-client-ui-primitives')) {
  const SelectField = createSelectField(React, ui)
  function WorkerClock({ worker, t }: { worker: AnalysisWorker; t: WorkbenchText }) {
    const read = () => worker.status === 'running' && worker.startedAt !== undefined ? Math.max(0, Date.now() - worker.startedAt) : worker.elapsedMs
    const [elapsed, setElapsed] = React.useState(read)
    React.useEffect(() => {
      setElapsed(read())
      if (worker.status !== 'running' || worker.startedAt === undefined) return
      const timer = window.setInterval(() => setElapsed(read()), 1000)
      return () => window.clearInterval(timer)
    }, [worker.status, worker.startedAt, worker.elapsedMs])
    if (elapsed === undefined) return null
    const seconds = Math.floor(elapsed / 1000)
    return <time dateTime={`PT${seconds}S`} title={t('analysisWorkerElapsed')}>{String(Math.floor(seconds / 60)).padStart(2, '0')}:{String(seconds % 60).padStart(2, '0')}</time>
  }
  return function AnalysisSessionDialog({ state, t, renderFactorySlot, onClose, onRecords, onStop, onPause, onResume, onReanalyze, reanalysisDisabled }: {
    state: ClientState; t: WorkbenchText; renderFactorySlot: PropsRenderFactories['renderFactorySlot']; onClose(): void; onRecords(): void; onStop(runId: string): void; onPause?(runId: string): void; onResume?(runId: string): void; onReanalyze?(styleId: string): void; reanalysisDisabled?: boolean;
  }) {
    const detail = state.analysisDetail, task = detail?.task ?? state.analysisTasks.find(item => item.runId === state.analysisRunId)
    const [selection, setSelection] = React.useState<{ runId: string; sessionId: string } | null>(null)
    const agents = task?.agents, tasks = Object.values(agents?.tasks ?? {})
    const workers = analysisWorkers(agents, detail?.requests ?? [], task?.status ?? 'created')
    const selected = selection?.runId === task?.runId ? workers.find(worker => worker.sessionId === selection?.sessionId) : undefined
    const pending = tasks.filter(item => !item.childSessionId && item.status === 'queued').length
    const active = !!task && analysisActive(task.status), busy = state.pending.some(item => item === `pause:${task?.runId}` || item === `resume:${task?.runId}` || item === `stop:${task?.runId}`)
    const phaseLabels = { queued: 'analysisQueued', running: 'running', completed: 'completed', failed: 'failed', paused: 'paused', cancelled: 'cancelled', interrupted: 'interrupted' } as const
    const workerLabel = (index: number) => t('analysisWorkerLabel').replace('{number}', String(index + 1))
    const options = [{ value: '', label: t('analysisMainSession') }, ...workers.map((worker, index) => ({ value: worker.sessionId, label: `${workerLabel(index)} · ${t(worker.task.stage === 'observing' ? 'sampleObservations' : 'processSummary')} · ${t(phaseLabels[worker.status])}` }))]
    const status = <span className="vc-analysis-conversation-status"><ui.StateDot state={active ? 'ongoing' : task?.status === 'completed' ? 'done' : 'warning'} />{task && t(task.status)}</span>
    const choose = (sessionId: string) => { if (task) setSelection({ runId: task.runId, sessionId }) }
    return <ui.Modal open={!!state.analysisRunId} onClose={onClose} title={t('analysisProcess')} {...(task ? { description: task.name } : {})} closeLabel={t('close')} className="vc-dialog vc-analysis-native" contentClassName="vc-analysis-native-content"
      footer={<div className="vc-analysis-native-footer"><span>{t(active ? 'analysisContinueHint' : 'analysisRetainedHint')}</span><div className="vc-dataset-actions">
        <ui.Button variant="ghost" onClick={onRecords}><ui.IconListPenOutlineRegular size={16} />{t('analysisSavedRecords')}</ui.Button>
        {task && onPause && ['created', 'running', 'pausing'].includes(task.status) && <ui.Button variant="outline" disabled={busy || task.status === 'pausing'} onClick={() => onPause(task.runId)}>{t(task.status === 'pausing' ? 'pausing' : 'pauseAnalysis')}</ui.Button>}
        {task && onResume && ['paused', 'interrupted', 'failed'].includes(task.status) && <ui.Button variant="outline" disabled={busy || !analysisCanContinue(task)} onClick={() => onResume(task.runId)}>{t('resumeAnalysis')}</ui.Button>}
        {task && onReanalyze && ['completed', 'failed', 'cancelled'].includes(task.status) && <ui.Button variant="outline" disabled={reanalysisDisabled || busy} onClick={() => onReanalyze(task.styleId)}>{t('reanalyze')}</ui.Button>}
        {task && (active || task.status === 'paused' || task.status === 'interrupted') && <ui.Button variant="outline" disabled={busy} onClick={() => onStop(task.runId)}>{t('stopAnalysis')}</ui.Button>}
        <ui.Button variant="primary" onClick={onClose}>{t('close')}</ui.Button>
      </div></div>}>
      {task?.error && <div className="vc-notice" role="alert">{task.error.safeMessage}</div>}
      <div className="vc-analysis-session-mobile"><div role="status">{status}<span>{t('processSaved')} {task?.observed ?? 0} / {task?.total ?? 0}</span></div><SelectField label={t('analysisConversations')} value={selected?.sessionId ?? ''} options={options} onChange={choose} /></div>
      <div className="vc-analysis-session-layout"><aside className="vc-analysis-session-sidebar" aria-label={t('analysisConversations')}>
        <header><h3>{t('analysisConversations')}</h3><span role="status">{status}</span></header>
        <nav className="vc-analysis-session-nav" aria-label={t('analysisConversations')}>
          <ui.Button variant="ghost" data-selected={!selected || undefined} aria-current={!selected ? 'page' : undefined} onClick={() => choose('')}><ui.IconThinkOutlineRegular size={16} /><span>{t('analysisMainSession')}</span></ui.Button>
          {workers.length > 0 && <section><h3>{t('analysisWorkers')}<small>{workers.length}</small></h3>{workers.map((worker, index) => <ui.Button key={worker.sessionId} variant="ghost" className="vc-analysis-worker" data-worker-session={worker.sessionId} data-selected={selected?.sessionId === worker.sessionId || undefined} aria-label={`${workerLabel(index)} · ${worker.task.label} · ${t(phaseLabels[worker.status])}`} title={worker.task.label} aria-current={selected?.sessionId === worker.sessionId ? 'page' : undefined} onClick={() => choose(worker.sessionId)}>
            <ui.AgentAvatar seed={worker.sessionId} size={24} busy={worker.status === 'running'} />
            <span className="vc-analysis-worker-copy"><strong>{workerLabel(index)}</strong><small><span>{t(worker.task.stage === 'observing' ? 'sampleObservations' : 'processSummary')}</span><span title={t('analysisWorkerTasks').replace('{done}', String(worker.completed)).replace('{total}', String(worker.total))}>{worker.completed}/{worker.total}</span></small></span>
            <span className="vc-analysis-worker-meta"><span>{t(phaseLabels[worker.status])}</span><WorkerClock worker={worker} t={t} /></span>
          </ui.Button>)}</section>}
          {pending > 0 && <p className="vc-analysis-pending-tasks">{t('analysisWaitingTasks').replace('{count}', String(pending))}</p>}

        </nav>
        <footer><span>{t('processSaved')}</span><span>{task?.observed ?? 0} / {task?.total ?? 0}</span></footer>
      </aside><section className="vc-analysis-session-pane" aria-label={selected ? workerLabel(workers.indexOf(selected)) : t('analysisMainSession')}>
        {agents && renderFactorySlot('conversation.embedded-session', { targetSessionId: brandString<SessionId>(selected?.sessionId ?? agents.mainSessionId), interactive: false, ...(selected ? { parent: { sessionId: brandString<SessionId>(agents.mainSessionId), mode: 'continuable' as const } } : {}) })}
      </section></div>
    </ui.Modal>
  }
}
