// @vitest-environment jsdom
/** The GitHub CLI details section as a user sees it in each setup state. */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { bindSnapshotSelector, makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { GitHubCliSettings, type GitHubCliSettingsProps } from '../src/client/GitHubCliSettings.tsx'
import { zh } from '../src/client/locales.ts'
import type { GitHubCliStatus } from '../src/types.ts'

afterEach(() => { cleanup() })

const MISSING: GitHubCliStatus = {
  platform: 'win32', installed: false, version: null, path: null, authenticated: false, account: null,
  message: null, installable: true, loginCommand: 'gh auth login --hostname github.com', docsUrl: 'https://github.com/cli/cli#installation',
}
const SIGNED_OUT: GitHubCliStatus = {
  ...MISSING, installed: true, version: '2.83.2', path: 'C:\\gh.exe', authenticated: false,
  loginCommand: 'C:\\gh.exe auth login --hostname github.com',
}
const READY: GitHubCliStatus = {
  ...SIGNED_OUT, authenticated: true, account: 'octocat',
}

function bench(initial: GitHubCliStatus | null, error: string | null = null) {
  const status = createSnapshotStore<GitHubCliStatus | null>(initial, { flush: 'sync' })
  const failure = createSnapshotStore<string | null>(error, { flush: 'sync' })
  const refresh = vi.fn(async () => {})
  const install = vi.fn(async () => ({ ok: true, status: MISSING, output: '', message: null }))
  const login = vi.fn(async () => ({ opened: true, command: 'gh auth login --hostname github.com', message: null }))
  const props = {
    useStatus: bindSnapshotSelector(status), useError: bindSnapshotSelector(failure),
    refresh, install, login, t: makeTranslate(zh),
  } as Partial<GitHubCliSettingsProps> as GitHubCliSettingsProps
  const view = render(<GitHubCliSettings {...props} />)
  return { view, refresh, install, login, status }
}

describe('GitHubCliSettings', () => {
  it('offers installation while missing and reports the action', async () => {
    const b = bench(MISSING)
    expect(screen.getByText('未安装 GitHub CLI')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '安装 GitHub CLI' }))
    await waitFor(() => { expect(b.install).toHaveBeenCalledOnce() })
  })

  it('offers sign-in with the exact command while installed', async () => {
    const b = bench(SIGNED_OUT)
    expect(screen.getByText('尚未登录 github.com')).toBeTruthy()
    expect(screen.getByText('C:\\gh.exe auth login --hostname github.com')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '登录 GitHub' }))
    await waitFor(() => { expect(b.login).toHaveBeenCalledOnce() })
    await waitFor(() => { expect(screen.getByText('已打开登录终端')).toBeTruthy() })
  })

  it('shows the signed-in account and refreshes on focus', async () => {
    const b = bench(READY)
    expect(screen.getByText('已登录 octocat')).toBeTruthy()
    fireEvent(window, new Event('focus'))
    await waitFor(() => { expect(b.refresh).toHaveBeenCalled() })
  })

  it('shows route failures in place', () => {
    bench(null, 'network down')
    expect(screen.getByRole('alert').textContent).toContain('network down')
  })
})
