/** Bundle details for the experimental GitHub CLI setup plugin. */

import { useEffect, useState } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { HostObservable, InjectFace, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { GitHubCliInstallResult, GitHubCliLoginResult, GitHubCliStatus } from '../types.ts'
import type { NS } from './locales.ts'
import css from './GitHubCliSettings.module.css'

/** The state and verbs the bundle details page receives. */
export interface GitHubCliSettingsInjected {
  readonly hooks: {
    readonly status: HostObservable<GitHubCliStatus | null>
    readonly error: HostObservable<string | null>
  }
  /** Re-read the Host status. */
  readonly refresh: () => Promise<void>
  /** Run the platform installer and return its result. */
  readonly install: () => Promise<GitHubCliInstallResult>
  /** Open the terminal sign-in flow and return its result. */
  readonly login: () => Promise<GitHubCliLoginResult>
}

/** Props of the bundle details section. */
export type GitHubCliSettingsProps = InjectFace<GitHubCliSettingsInjected> & PropsLocale<typeof NS>

/** Render one result message without exposing an empty placeholder. */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Render GitHub CLI install and sign-in controls for the plugin details page.
 * @param props - the injected status hooks and actions, and the translator.
 * @returns the status line, the action for the current state, and a command while signed out.
 */
export function GitHubCliSettings(props: GitHubCliSettingsProps) {
  const { useStatus, useError, refresh, install, login, t } = props
  const status = useStatus(value => value)
  const error = useError(value => value)
  const [busy, setBusy] = useState<'install' | 'login' | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  useEffect(() => {
    const onFocus = (): void => { void refresh() }
    window.addEventListener('focus', onFocus)
    return () => { window.removeEventListener('focus', onFocus) }
  }, [refresh])

  const state = status === null ? 'checking'
    : !status.installed ? 'missing'
      : status.authenticated ? 'ready' : 'signedOut'
  const statusText = (): string => {
    if (status === null) return t('status.checking')
    if (!status.installed) return t('status.missing')
    if (status.authenticated) return t('status.ready', { account: status.account ?? '' })
    return t('status.signedOut')
  }
  const installedText = status === null ? ''
    : status.version === null ? t('status.versionUnknown') : t('status.installed', { version: status.version })

  const runInstall = async (): Promise<void> => {
    setBusy('install')
    setNotice(null)
    try {
      const result = await install()
      if (!result.ok) setNotice(t('installFailed', { message: result.message ?? '' }))
    } catch (failure) {
      setNotice(t('installFailed', { message: messageOf(failure) }))
    } finally {
      setBusy(null)
    }
  }
  const runLogin = async (): Promise<void> => {
    setBusy('login')
    setNotice(null)
    try {
      const result = await login()
      setNotice(result.opened ? t('signinOpened') : t('signinFailed', { message: result.message ?? '' }))
    } catch (failure) {
      setNotice(t('signinFailed', { message: messageOf(failure) }))
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className={css.section}>
      <p className={css.status} data-state={state} role="status">
        <span className={css.dot} aria-hidden="true" />
        <span>{statusText()}</span>
        {status !== null && status.installed && <span className={css.version}>{installedText}</span>}
        <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => { void refresh() }}>
          {busy === null ? t('refresh') : t('refreshing')}
        </Button>
      </p>
      {error !== null && <p className={css.alert} role="alert">{t('error', { message: error })}</p>}
      {status !== null && !status.installed && (
        <>
          <p className={css.hint}>{status.installable ? t('installHint') : t('installManual')}</p>
          <div className={css.actions}>
            {status.installable && (
              <Button size="sm" disabled={busy !== null} onClick={() => { void runInstall() }}>
                {busy === 'install' ? t('installing') : t('install')}
              </Button>
            )}
            <a className={css.link} href={status.docsUrl} target="_blank" rel="noopener noreferrer">{t('docs')}</a>
          </div>
        </>
      )}
      {status !== null && status.installed && !status.authenticated && (
        <>
          <p className={css.hint}>{t('signinHint')}</p>
          <div className={css.actions}>
            <Button size="sm" disabled={busy !== null} onClick={() => { void runLogin() }}>
              {busy === 'login' ? t('signingIn') : t('signin')}
            </Button>
            <span className={css.commandLabel}>{t('command')}</span>
          </div>
          <code className={css.command}>{status.loginCommand}</code>
        </>
      )}
      {notice !== null && <p className={css.notice} role="status">{notice}</p>}
    </div>
  )
}
