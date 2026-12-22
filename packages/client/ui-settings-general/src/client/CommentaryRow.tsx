/** General Settings control for the shipped turn-commentary guidance. */
import { useCallback, useState } from 'react'
import { Switch } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import { GeneralRow } from './GeneralRow.tsx'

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
  const handleChange = useCallback((next: boolean) => {
    setFailed(false)
    setBusy(true)
    void setEnabled(next).catch(() => { setFailed(true) }).finally(() => { setBusy(false) })
  }, [setEnabled])
  return <GeneralRow title={t('commentary.title')} description={t('commentary.description')}
    error={failed ? t('commentary.error') : undefined}>
    <Switch checked={enabled} loading={busy} label={t('commentary.title')}
      onChange={handleChange} />
  </GeneralRow>
}
