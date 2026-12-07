/** Mark the Session panel toggle while a change request or its environment needs attention. */

import type { ReactNode } from 'react'
import { IconWarningTriangleOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { HostObservable, InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-session-panel/client'
import type { NS } from './locales.ts'
import type { PanelSnapshot } from './source.ts'
import { needsAttention } from './status.ts'
import css from './Forge.module.css'

/** Business face of the attention indicator. */
export interface AttentionIndicatorInjected {
  /** Panel snapshot of the Session; bound as `usePanel`. */
  readonly hooks: { readonly panel: HostObservable<PanelSnapshot> }
}

/** Full props of the attention indicator. */
export type AttentionIndicatorProps =
  PropsRuntime<'conversation.session.panel.indicator'>
  & InjectFace<AttentionIndicatorInjected>
  & PropsLocale<typeof NS>

/**
 * Report change requests needing attention, a failed checkout inspection or
 * worktree creation, and a panel stream that ended while subscribed.
 * @param props - panel snapshot hook, summary mode, and copy.
 * @returns a visible alert count in summary mode, otherwise a named dot, or null without alerts.
 */
export function AttentionIndicator({ usePanel, summary = false, t }: AttentionIndicatorProps): ReactNode {
  const requests = usePanel(snapshot => snapshot.state?.changeRequests.filter(needsAttention).length ?? 0)
  const failures = usePanel(snapshot => Number(snapshot.disconnected)
    + Number(snapshot.state?.checkout.state === 'failed')
    + Number(snapshot.state !== null && snapshot.state.worktree.failure !== null))
  const count = requests + failures
  if (count === 0) return null
  if (summary) return (
    <span className={css.attentionSummary} data-panel-summary="attention">
      <IconWarningTriangleOutlineRegular size={14} />
      {t('header.alerts', { count })}
    </span>
  )
  return (
    <span className={css.attention} data-forge-attention="">
      <span className={css.visuallyHidden}>{failures > 0 ? t('header.alerts', { count }) : t('header.attention')}</span>
    </span>
  )
}
