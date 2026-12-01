/** Worker rows follow real child identity and authoritative task timing. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { analysisWorkers } from '../src/client/analysis-workers.ts'
import type { AnalysisAgentState } from '../src/shared/analysis-agent.ts'
import { analysisRequestSchema } from '../src/shared/analysis-process.ts'

type Task = AnalysisAgentState['tasks'][string]
const task = (taskId: string, status: Task['status'], childSessionId?: string): Task => ({ taskId, label: taskId, status, stage: 'observing', imageIds: [], ...(childSessionId ? { childSessionId } : {}) })
const receipt = (taskId: string, childSessionId: string, queuedAt: number, elapsedMs: number) => analysisRequestSchema.parse({ requestId: `request-${taskId}`, createdAt: '2026-11-24T00:00:00Z', state: 'committed', operation: 'analyze', model: 'fixture', imageIds: [], available: true, agent: { transport: 'native-batch-agent', taskId, parentSessionId: 'main', childSessionId, phase: 'settled', timing: { queuedAt }, elapsedMs } })
const state = (tasks: AnalysisAgentState['tasks']): AnalysisAgentState => ({ version: 'analysis-agent-batch-v1', mainSessionId: 'main', tasks })

test('reused observation tasks keep one child entry and select its current assignment', () => {
  const a = task('first', 'completed', 'child-a'), b = task('second', 'completed', 'child-b'), c = task('third', 'running', 'child-a')
  const workers = analysisWorkers(state({ a, b, c, waiting: task('unassigned', 'queued') }), [receipt('first', 'child-a', 1000, 1200), receipt('second', 'child-b', 1100, 1500), receipt('third', 'child-a', 3000, 500)], 'running')
  assert.equal(workers.length, 2)
  assert.deepEqual(workers.map(worker => ({ sessionId: worker.sessionId, taskId: worker.task.taskId, status: worker.status, completed: worker.completed, total: worker.total, startedAt: worker.startedAt, elapsedMs: worker.elapsedMs })), [
    { sessionId: 'child-a', taskId: 'third', status: 'running', completed: 1, total: 2, startedAt: 3000, elapsedMs: 500 },
    { sessionId: 'child-b', taskId: 'second', status: 'completed', completed: 1, total: 1, startedAt: 1100, elapsedMs: 1500 },
  ])
})

test('saved receipt timing selects the latest completed assignment independent of record order', () => {
  const latest = task('latest', 'completed', 'child'), first = task('first', 'completed', 'child')
  const [worker] = analysisWorkers(state({ latest, first }), [receipt('first', 'child', 1000, 250), receipt('latest', 'child', 5000, 650)], 'completed')
  assert.equal(worker?.task.taskId, 'latest')
  assert.equal(worker?.elapsedMs, 650)
})

test('historical children without timing retain their identity without inventing elapsed values', () => {
  const [worker] = analysisWorkers(state({ prior: task('prior', 'completed', 'child') }), [], 'completed')
  assert.equal(worker?.sessionId, 'child')
  assert.equal(worker?.elapsedMs, undefined)
  assert.equal(worker?.startedAt, undefined)
})

test('pausing or cancelling affects unfinished assignments while committed children remain complete', () => {
  const active = { ...task('active', 'failed', 'child-a'), errorCode: 'cancelled' }, complete = task('complete', 'completed', 'child-b')
  for (const status of ['paused', 'cancelled'] as const) assert.deepEqual(analysisWorkers(state({ active, complete }), [], status).map(worker => worker.status), [status, 'completed'])
  assert.equal(analysisWorkers(state({ active: task('active', 'running', 'child') }), [], 'interrupted')[0]?.status, 'interrupted')
})
