/** General Settings control for the shipped turn-commentary guidance. */
import { useState } from 'react'
import { Switch } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import css from './CommentaryRow.module.css'

/** Accepted setting and ordered mutation supplied by the settings owner. */
export interface CommentaryRowInjected {
  hooks: { commentary: ObservableSnapshot<boolean> }
  setEnabled(enabled: boolean): Promise<void>
}

/**
 * Render the turn-commentary toggle.
 * @param props - accepted preference, writer and localized copy.
 * @returns the General Settings row.
 */
export function CommentaryRow({ useCommentary, setEnabled, t }:
  PropsRuntime<'settings.general.group.display.item'> & PropsLocale<'settings'> & InjectFace<CommentaryRowInjected>) {
  const enabled = useCommentary(value => value)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  return <div className={css.row}>
    <div>
      <div className={css.title}>{t('commentary.title')}</div>
      <div className={css.description}>{t('commentary.description')}</div>
      {failed && <div role="alert">{t('commentary.error')}</div>}
    </div>
    <Switch checked={enabled} disabled={busy} label={t('commentary.title')}
      onChange={(next) => {
        setFailed(false)
        setBusy(true)
        void setEnabled(next).catch(() => { setFailed(true) }).finally(() => { setBusy(false) })
      }} />
  </div>
}
