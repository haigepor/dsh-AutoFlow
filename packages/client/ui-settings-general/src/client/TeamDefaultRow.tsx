/** New root Sessions read this preference once; it never edits an existing tree. */
import { useCallback, useState } from 'react'
import { Switch } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ConfigFormSnapshot } from '@deepseek-ai/dsh-client-ui-settings/client'
import type { HostObservable, InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import { GeneralRow } from './GeneralRow.tsx'

/** The Team service owns the default; the Session switch is independent. */
export interface TeamDefaultRowInjected {
  hooks: { teamDefault: HostObservable<ConfigFormSnapshot<{ defaultEnabled: boolean }>> }
  /**
   * @param enabled - Team mode for future root Sessions.
   * @returns whether the Host accepted the new default.
   */
  setEnabled(enabled: boolean): Promise<boolean>
}

/**
 * Show the last accepted default even when a write fails.
 * @param props - Host preference, writer and localized copy.
 * @returns a switch in General settings.
 */
export function TeamDefaultRow({ useTeamDefault, setEnabled, t }:
  PropsRuntime<'settings.general.group.interaction.item'> & PropsLocale<'settings'> & InjectFace<TeamDefaultRowInjected>) {
  const settings = useTeamDefault(value => value)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const changeDefault = useCallback((enabled: boolean) => {
    setBusy(true)
    setFailed(false)
    void setEnabled(enabled).then((accepted) => { setFailed(!accepted) }, () => { setFailed(true) })
      .finally(() => { setBusy(false) })
  }, [setBusy, setEnabled, setFailed])
  return <GeneralRow title={t('teamDefault.title')} description={t('teamDefault.description')}
    error={failed ? t('saveFailed') : undefined}>
    <Switch checked={settings.value?.defaultEnabled === true} label={t('teamDefault.title')}
      loading={busy} disabled={settings.status !== 'ready' || !settings.writable}
      onChange={changeDefault} />
  </GeneralRow>
}
