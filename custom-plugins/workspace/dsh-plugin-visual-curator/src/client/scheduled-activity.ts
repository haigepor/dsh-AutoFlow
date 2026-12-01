/** Automation activity follows execution owners, not retained per-image stages. */
import type { ScheduledPipelineProgressState } from './scheduled-pipeline-progress.ts'
import type { ScheduledSearchProgressState } from './scheduled-search-progress.ts'

/** @param pipelines Latest pipeline projection. @param searches Latest search projection. @returns Schedule ids whose executions are still active. */
export function activeScheduledTaskIds(pipelines: ScheduledPipelineProgressState['value'], searches: ScheduledSearchProgressState['value']): ReadonlySet<string> {
  const active = new Set<string>()
  for (const entry of pipelines?.entries ?? []) {
    if (entry.status === 'running') active.add(entry.scheduleId)
  }
  for (const entry of searches?.entries ?? []) {
    const scheduleId = entry.launch.input.automation?.scheduleId
    if (!scheduleId || entry.launch.status === 'stopped' || entry.launch.status === 'failed') continue
    const searchActive = entry.launch.status === 'working' || entry.run !== undefined && ['created', 'running', 'pausing', 'cancelling'].includes(entry.run.status)
    const cropActive = entry.launch.wallpaper !== undefined && ['created', 'running', 'pausing', 'cancelling'].includes(entry.launch.wallpaper.status)
    if (searchActive || cropActive) active.add(scheduleId)
  }
  return active
}
