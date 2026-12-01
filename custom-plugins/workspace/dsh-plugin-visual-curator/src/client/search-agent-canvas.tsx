/** @jsxRuntime classic */
/** @jsx React.createElement */
/** Search stages project actual native receipts rather than synthesizing crop sessions. */
import type { PropsRenderFactories } from '@deepseek-ai/dsh-client-ui-slots'
import type { SearchBatch } from '../shared/search-batches.ts'
import type { SearchAgentState } from '../shared/search-agent.ts'
import type { WallpaperLiveConversation } from './wallpaper-live-conversation.ts'
import type { WorkbenchText } from './workbench-locale.ts'
import type { WorkflowPhase } from './workflow-node-state.ts'
import { createWallpaperStageReasoning, type WallpaperWorkerSession } from './wallpaper-stage-reasoning.tsx'

/** Native task stages in dependency order; retrieval directions share the same stage. */
export const searchCanvasStages = ['planning', 'retrieving', 'screening', 'reviewing'] as const
/** Search stage identifier, separate from wallpaper stages. */
export type SearchCanvasStage = typeof searchCanvasStages[number]
/** Locale-owned search stage headings. */
export const searchCanvasTitles = { planning: 'searchAgentPlanning', retrieving: 'searchAgentRetrieval', screening: 'taskStageScreening', reviewing: 'taskStageReviewing' } as const

/** @param batch Current authorized execution. @param stage Search stage. @param taskId Optional single branch task ID. @returns State derived only from real child receipts and the Run's stop state. */
export function searchAgentPhase(batch: SearchBatch, stage: SearchCanvasStage, taskId?: string): WorkflowPhase {
  const stageTasks = Object.values(batch.agents?.tasks ?? {}).filter(task => task.stage === stage)
  const tasks = taskId ? stageTasks.filter(task => task.taskId === taskId) : stageTasks
  if (!tasks.length) return ['completed', 'failed', 'cancelled', 'interrupted'].includes(batch.status) ? 'idle' : 'queued'
  if (tasks.some(task => task.status === 'running' || task.status === 'queued')) {
    if (batch.status === 'paused' || batch.status === 'pausing') return 'paused'
    if (batch.status === 'cancelled' || batch.status === 'cancelling') return 'cancelled'
    if (batch.status === 'failed' || batch.status === 'interrupted') return 'attention'
    return 'running'
  }
  return tasks.some(task => task.status === 'failed') ? 'attention' : 'completed'
}

/** @param React Shared renderer. @param ui Existing controls. @returns Search task counters and links to their real native child conversations. */
export function createSearchAgentCard(React: typeof import('react'), ui: typeof import('@deepseek-ai/dsh-client-ui-primitives')) {
  const StageReasoning = createWallpaperStageReasoning(React, ui)
  return function SearchAgentCard({ state, stage, taskId, t, onWorker, liveConversation, renderFactorySlot }: {
    state: SearchAgentState
    stage: SearchCanvasStage
    taskId?: string | undefined
    t: WorkbenchText
    onWorker(worker: WallpaperWorkerSession): void
    liveConversation?: WallpaperLiveConversation | undefined
    renderFactorySlot?: PropsRenderFactories['renderFactorySlot'] | undefined
  }) {
    const allTasks = Object.values(state.tasks).filter(task => task.stage === stage)
    const filtered = taskId ? allTasks.filter(task => task.taskId === taskId) : allTasks
    const priority = (status: string) => status === 'running' ? 0 : status === 'failed' ? 1 : status === 'queued' || status === 'paused' || status === 'interrupted' ? 2 : 3
    const ordered = taskId ? filtered : [...filtered].sort((a, b) => priority(a.status) - priority(b.status))
    const visibleTasks = taskId ? ordered : ordered.slice(0, 6)
    const omittedCount = ordered.length - visibleTasks.length
    const activeTask = ordered.find(task => task.status === 'running') ?? ordered.find(task => task.status === 'queued')
    return <div className="vc-flow-node-body nodrag nopan nowheel" data-search-agent-stage={stage}>
      {!taskId && <div className="vc-flow-metrics"><strong>{ordered.filter(task => task.status === 'completed').length}</strong><span>/ {ordered.length}</span><span>{t('searchAgentTasks')}</span></div>}
      {!ordered.length && <p className="vc-flow-muted">{t('wallpaperNextStep')}</p>}
      <div className="vc-search-agent-tasks">{visibleTasks.map(task => <div key={task.taskId} className="vc-search-agent-task" data-status={task.status}><div><ui.StateDot state={task.status === 'completed' ? 'done' : task.status === 'running' ? 'ongoing' : task.status === 'failed' ? 'error' : 'idle'} /><span title={task.label}>{task.label}</span></div>{task.childSessionId && <ui.Button size="sm" variant="ghost" onClick={() => onWorker({ sessionId: task.childSessionId!, parentSessionId: state.mainSessionId, label: task.label })}>{t('wallpaperExecutionOpenSession')}</ui.Button>}{task.errorCode && <code>{task.errorCode}</code>}</div>)}{omittedCount > 0 && <small className="vc-flow-muted">+{omittedCount}</small>}</div>
      {activeTask && renderFactorySlot && <StageReasoning
        key={activeTask.taskId}
        activity={{
          requestId: activeTask.taskId,
          source: {
            kind: 'conversation',
            request: activeTask.childSessionId
              ? { kind: 'native-session', sessionId: activeTask.childSessionId, parentSessionId: state.mainSessionId, requestId: activeTask.taskId }
              : { kind: 'native-session', sessionId: state.mainSessionId, requestId: activeTask.taskId },
          },
        }}
        liveConversation={liveConversation}
        renderFactorySlot={renderFactorySlot}
        t={t}
        onOpenWorker={onWorker}
      />}
    </div>
  }
}
