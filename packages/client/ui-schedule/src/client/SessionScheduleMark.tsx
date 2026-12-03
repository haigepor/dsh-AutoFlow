/**
 * Sidebar Session-row clock mark: one Session's active scheduled-task
 * indicator, seated in the row's leading 16px cell before the title.
 *
 * The row offers that cell to this seat only while its own primary state is
 * idle, so an approval request, a new message, or live activity keeps the
 * row's state dot in the same cell and never mounts the mark. The mark
 * projects the one shared Host task catalog onto this Session; it activates,
 * retains, and unarchives nothing, and it never reads a Session log.
 */

import {
  IconClockOutlineRegular,
  StateDot,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import {
  useSessionScheduleFacts,
  useSessionScheduleRunning,
  type SessionScheduleActivityObservable,
  type SessionScheduleCatalogObservable,
} from './session-schedule-state.ts'
import { NS } from './locales.ts'
import css from './SessionScheduleMark.module.css'

/** Injected share of the Session-row clock mark: shared Host catalog and live activity set. */
export interface SessionScheduleMarkInjected {
  /** Shared catalog and optional live-activity observables; the renderer binds selector hooks. */
  readonly hooks: {
    readonly catalog: SessionScheduleCatalogObservable
    readonly activity?: SessionScheduleActivityObservable
  }
}

/** Full props of the Session-row clock mark. */
export type SessionScheduleMarkProps =
  PropsRuntime<'sidebar.session.row.leading'> & PropsLocale<typeof NS> & InjectFace<SessionScheduleMarkInjected>

/**
 * Render a running spinner while any task involving this Session is active, or the clock mark while scheduled tasks are active.
 * @param props.sessionId - Session this row shows.
 * @param props.useCatalog - selector hook over the shared Host task catalog.
 * @param props.useActivity - optional selector hook over active scheduled task IDs.
 * @param props.t - Schedule catalog locale seat.
 * @returns the mark, or nothing while unresolved, failed, idle-ended, or empty.
 */
export function SessionScheduleMark({
  sessionId, useCatalog, useActivity, t,
}: SessionScheduleMarkProps) {
  const facts = useSessionScheduleFacts(useCatalog, sessionId)
  const isRunning = useSessionScheduleRunning(useCatalog, sessionId, useActivity)
  if (!facts.hasActive && !isRunning) return null
  return (
    <span
      className={css.mark}
      data-session-schedule-mark={isRunning ? 'running' : ''}
      // A press on the mark must not activate the Session through the row's
      // own click target; the row keeps every other cell as its activation area.
      onClick={(event) => { event.stopPropagation() }}
    >
      {isRunning ? <StateDot state="ongoing" /> : <IconClockOutlineRegular size={14} />}
      {/* The glyph is aria-hidden, so the status reaches assistive technology
          only through this label, as the row's status dots do. */}
      <span className={css.visuallyHidden}>
        {isRunning ? t('mark.running') : t('mark.aria', { count: facts.records.length })}
      </span>
    </span>
  )
}
