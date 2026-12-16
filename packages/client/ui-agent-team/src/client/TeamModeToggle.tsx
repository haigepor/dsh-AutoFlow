/** Session-owned Agent Teams summary and settings inside the model menu. */

import { useCallback, useId, useState } from 'react'
import { IconChevronRightOutlineRegular, Switch } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-model-selection/client'
import type {} from '@deepseek-ai/dsh-agent-team/client'
import type {} from '@deepseek-ai/dsh-agent'
import type { NS } from './locales.ts'
import css from './TeamModeToggle.module.css'

/** Session selection callbacks supplied to the Team settings pane. */
export interface TeamModePaneInjected {
  /** Save the selection; null means success, otherwise the string describes the failure. */
  selectTeamMode: (enabled: boolean) => Promise<string | null>
  /** Open a Session-targeted confirmation outside this menu. */
  requestDisableConfirmation: () => void
}

/** Full props of the model-menu Team summary. */
export type TeamModeToggleProps = PropsRuntime<'conversation.input.model.options'> & PropsLocale<typeof NS> & TeamModePaneInjected

/** Full props of the model-menu Team settings pane. */
export type TeamModePaneProps = PropsRuntime<'conversation.input.model.pane'>
  & PropsLocale<typeof NS> & TeamModePaneInjected

/**
 * Show the saved Team state and open its settings without changing the mode.
 * @param props - Session projection, pane navigation, and locale.
 * @returns the summary when Team mode is available on a root Session.
 */
export function TeamModeToggle(props: TeamModeToggleProps) {
  const addressedChild = props.useSession(snapshot => snapshot.subagent !== null)
  const listedChild = props.useSessions(state => state.byId[props.sessionId]?.origin === 'subagent')
  if (addressedChild || listedChild) return null
  return <RootTeamModePane {...props} summary={props.openPane} />
}

/**
 * Present the explanation and persisted Team switch for a root Session.
 * @param props - Session projections, mode operations, menu dismissal, and locale.
 * @returns the Team settings content when its projection is available.
 */
export function TeamModePane(props: TeamModePaneProps) {
  const addressedChild = props.useSession(snapshot => snapshot.subagent !== null)
  const listedChild = props.useSessions(state => state.byId[props.sessionId]?.origin === 'subagent')
  if (addressedChild || listedChild) return null
  return <RootTeamModePane {...props} />
}

/** Read and change the selection only for root Sessions. */
function RootTeamModePane({
  useProjection, locked, dismiss, reportFailure, selectTeamMode, requestDisableConfirmation, t, summary,
}: TeamModePaneProps & { summary?: TeamModeToggleProps['openPane'] }) {
  const mode = useProjection('agentTeam')
  const modelSelection = useProjection('modelSelection')
  const [pending, setPending] = useState(false)
  const descriptionId = useId()
  const select = useCallback((enabled: boolean): void => {
    if (!enabled && modelSelection !== undefined && modelSelection.lastUsed !== null) {
      dismiss()
      requestDisableConfirmation()
      return
    }
    setPending(true)
    void selectTeamMode(enabled).then((failure) => {
      if (failure !== null) reportFailure(t('mode.failed', { message: failure }))
    }, (error: unknown) => {
      reportFailure(t('mode.failed', { message: error instanceof Error ? error.message : String(error) }))
    }).finally(() => { setPending(false) })
  }, [modelSelection, dismiss, requestDisableConfirmation, selectTeamMode, reportFailure, t])
  if (mode === undefined) return null
  if (summary !== undefined) return (
    <div className={css.summary}>
      <button type="button" role="menuitem" className={css.summaryLabel} data-model-menu-pane="agent-team"
        disabled={locked} title={t('mode.description')}
        onClick={() => { summary({ key: 'agent-team', title: t('command.title') }) }}>
        <span>{t('command.title')}</span>
        <IconChevronRightOutlineRegular size={12} aria-hidden="true" className={css.chevron} />
      </button>
      <Switch checked={mode.enabled} loading={pending} disabled={locked || modelSelection === undefined}
        label={t('mode.label')} onChange={select} />
    </div>
  )
  return (
    <div className={css.pane}>
      <div className={css.row}>
        <span className={css.label}>{t('mode.label')}</span>
        <Switch className={css.toggle} checked={mode.enabled} loading={pending} disabled={locked || modelSelection === undefined} label={t('mode.label')} onChange={select} autoFocus describedBy={descriptionId} />
      </div>
      <p id={descriptionId} className={css.description}>{t('mode.description')}</p>
    </div>
  )
}
