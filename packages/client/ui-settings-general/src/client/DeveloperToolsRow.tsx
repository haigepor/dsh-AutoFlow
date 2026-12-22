/** General Settings control for shared developer-tool visibility and previews. */
import { useCallback, useState } from 'react'
import { Switch } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import { GeneralRow } from './GeneralRow.tsx'

/** Accepted setting and ordered mutation supplied by the settings owner. */
export interface DeveloperToolsRowInjected {
  hooks: { developerTools: ObservableSnapshot<boolean> }
  setEnabled(enabled: boolean): Promise<void>
}

/**
 * Render the developer-tool toggle.
 * @param props - accepted preference, writer and localized copy.
 * @returns the General Settings row.
 */
export function DeveloperToolsRow({ useDeveloperTools, setEnabled, t }:
  PropsRuntime<'settings.general.group.display.item'> & PropsLocale<'settings'> & InjectFace<DeveloperToolsRowInjected>) {
  const enabled = useDeveloperTools(value => value)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const handleChange = useCallback((next: boolean) => {
    setFailed(false)
    setBusy(true)
    void setEnabled(next).catch(() => { setFailed(true) }).finally(() => { setBusy(false) })
  }, [setEnabled])
  return <GeneralRow title={t('developerTools.title')} description={t('developerTools.description')}
    error={failed ? t('developerTools.error') : undefined}>
    <Switch checked={enabled} loading={busy} label={t('developerTools.title')}
      onChange={handleChange} />
  </GeneralRow>
}
