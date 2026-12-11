/** Browser half: the GitHub CLI status, install, and sign-in controls on the bundle details page. */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { GitHubCliInstallResult, GitHubCliLoginResult, GitHubCliStatus } from '../types.ts'
import { GitHubCliSettings, type GitHubCliSettingsInjected } from './GitHubCliSettings.tsx'
import { de, en, es, fr, ja, NS, pt, ru, zh } from './locales.ts'

/** Services the browser half reads. */
export const inject = ['slots', 'locale']

/** The bundle whose details page hosts this plugin's section. */
const BUNDLE = '@deepseek-ai/dsh-github-cli'

/** Read one error's message. */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Read one JSON route, turning a non-success response into a readable failure. */
async function readJson<Value>(path: string, method: 'GET' | 'POST'): Promise<Value> {
  const response = await fetch(path, { method, headers: { accept: 'application/json' } })
  const body: unknown = await response.json().catch(() => ({}))
  if (!response.ok) {
    const message = typeof body === 'object' && body !== null && 'message' in body && typeof body.message === 'string'
      ? body.message : String(response.status)
    throw new Error(message)
  }
  return body as Value
}

/**
 * Register the dictionaries and the bundle details section.
 * @param ctx - browser plugin context.
 */
export function mountGitHubCli(ctx: Context): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en, ja, es, fr, de, ru, pt }), 'github-cli: dictionaries')
  const status = createSnapshotStore<GitHubCliStatus | null>(null)
  const error = createSnapshotStore<string | null>(null)
  const refresh = async (): Promise<void> => {
    try {
      error.set(null)
      status.set(await readJson<GitHubCliStatus>('/github-cli/status', 'GET'))
    } catch (failure) {
      error.set(messageOf(failure))
    }
  }
  const install = async (): Promise<GitHubCliInstallResult> => {
    const result = await readJson<GitHubCliInstallResult>('/github-cli/install', 'POST')
    status.set(result.status)
    error.set(null)
    return result
  }
  const login = async (): Promise<GitHubCliLoginResult> => await readJson<GitHubCliLoginResult>('/github-cli/login', 'POST')
  const face: GitHubCliSettingsInjected = { hooks: { status, error }, refresh, install, login }
  void refresh()
  ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register({
    name: 'plugins.bundle.config', key: BUNDLE, locale: NS, inject: () => face,
  }, GitHubCliSettings))
}
