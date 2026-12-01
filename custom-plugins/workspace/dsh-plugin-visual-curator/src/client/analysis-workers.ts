/** Native worker navigation uses Session identity rather than one row per task. */
import type { AnalysisAgentState } from '../shared/analysis-agent.ts'
import type { AnalysisRequest, AnalysisTask } from '../shared/analysis-process.ts'

type Task = AnalysisAgentState['tasks'][string]
/** One actual child Session and the most recent task it owns. */
export interface AnalysisWorker {
  sessionId: string
  task: Task
  status: Task['status'] | 'paused' | 'cancelled' | 'interrupted'
  completed: number
  total: number
  startedAt?: number
  elapsedMs?: number
}

/** @param agents Run-owned native task index. @param requests Actual saved task receipts. @param parentStatus Owning analysis status. @returns One entry per assigned child Session; unassigned tasks remain tasks. */
export function analysisWorkers(agents: AnalysisAgentState | undefined, requests: readonly AnalysisRequest[], parentStatus: AnalysisTask['status']): AnalysisWorker[] {
  const receipts = new Map(requests.flatMap(request => request.agent ? [[request.agent.taskId, request.agent] as const] : []))
  const groups = new Map<string, [Task, ...Task[]]>()
  for (const task of Object.values(agents?.tasks ?? {})) {
    if (!task.childSessionId) continue
    const assigned = groups.get(task.childSessionId)
    if (assigned) assigned.push(task)
    else groups.set(task.childSessionId, [task])
  }
  return [...groups].map(([sessionId, tasks]) => {
    const task = tasks.reduce((current, candidate) => {
      const currentTime = receipts.get(current.taskId)?.timing?.queuedAt, candidateTime = receipts.get(candidate.taskId)?.timing?.queuedAt
      if (currentTime !== undefined && candidateTime !== undefined) return candidateTime >= currentTime ? candidate : current
      const currentActive = current.status === 'running' || current.status === 'queued', candidateActive = candidate.status === 'running' || candidate.status === 'queued'
      return currentActive && !candidateActive ? current : candidate
    }, tasks[0])
    const receipt = receipts.get(task.taskId)
    const unfinished = task.status === 'running' || task.status === 'queued' || task.status === 'failed' && task.errorCode === 'cancelled'
    const status = unfinished && parentStatus === 'paused' ? 'paused' : unfinished && parentStatus === 'cancelled' ? 'cancelled' : unfinished && (parentStatus === 'failed' || parentStatus === 'interrupted') ? 'interrupted' : task.status
    return { sessionId, task, status, completed: tasks.filter(task => task.status === 'completed').length, total: tasks.length,
      ...(receipt?.timing ? { startedAt: receipt.timing.queuedAt } : {}), ...(receipt ? { elapsedMs: receipt.elapsedMs } : {}) }
  })
}
