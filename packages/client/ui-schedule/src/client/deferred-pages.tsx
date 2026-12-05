/** Task controls retain their shared catalog while editor pages load on first use. */
import { DeferredView } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ScheduleTaskTabProps } from './ScheduleTaskTab.tsx'
import type { TaskManagerPageProps } from './TaskManagerPage.tsx'

const loadManager = async () => (await import('./TaskManagerPage.tsx')).TaskManagerPage
const loadTask = async () => (await import('./ScheduleTaskTab.tsx')).ScheduleTaskTab

/**
 * Load task management when its main panel is mounted.
 * @param props - Shared task catalog, editor state, actions, and localized copy.
 * @returns The management page or its retryable loading state.
 */
export function DeferredTaskManagerPage(props: TaskManagerPageProps) {
  return <DeferredView load={loadManager} viewProps={props} loadingLabel={props.t('list.loading')}
    errorLabel={props.t('viewLoadError')} retryLabel={props.t('list.retry')} />
}

/**
 * Load task detail when its sidebar tab is mounted, including restored tabs.
 * @param props - Task binding, shared catalog, retained editor state, actions, and localized copy.
 * @returns The task detail or its retryable loading state.
 */
export function DeferredScheduleTaskTab(props: ScheduleTaskTabProps) {
  return <DeferredView load={loadTask} viewProps={props} loadingLabel={props.t('list.loading')}
    errorLabel={props.t('viewLoadError')} retryLabel={props.t('list.retry')} />
}
