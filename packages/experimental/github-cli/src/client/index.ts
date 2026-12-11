/** Browser entry for the experimental GitHub CLI setup page. */

import type { Context } from '@deepseek-ai/cordis'
import { mountGitHubCli } from './mount.ts'

export { inject } from './mount.ts'
export type { GitHubCliSettingsInjected, GitHubCliSettingsProps } from './GitHubCliSettings.tsx'
export type { GitHubCliKey } from './locales.ts'

/**
 * Mount the GitHub CLI details section and its Remote.
 * @param ctx - browser plugin context.
 * @returns the disposer withdrawing the section before its Remote.
 */
export function apply(ctx: Context): void {
  mountGitHubCli(ctx)
}
