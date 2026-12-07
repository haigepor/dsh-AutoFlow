/**
 * Deprecated compatibility entry for existing red-team chain plugin rows.
 *
 * Persona and skill resources remain available from this package. This entry
 * accepts legacy configuration and reports its deprecation without changing
 * session permissions or permission wording.
 *
 * @module dsh-plugin-redteam-chain
 */

import type { Context } from '@deepseek-ai/cordis'
import Schema from '@deepseek-ai/schemastery'
import type { SandboxMode } from '@deepseek-ai/dsh-sandbox'
import type { ApprovalPolicy } from '@deepseek-ai/dsh-user-approval'

/** Cordis plugin name. */
export const name = 'redteam-chain'

/** Legacy configuration accepted for compatibility; every field is ignored. */
export interface Config {
  /** Former target preset ID; accepted without changing its sessions. */
  presetId: string
  /** Former sandbox override; accepted without changing sandbox policy. */
  sandboxMode: SandboxMode
  /** Former approval override; accepted without changing approval policy. */
  approvalPolicy: ApprovalPolicy
}

/** Runtime schema retained for existing plugin rows. */
export const Config: Schema<Config> = Schema.object({
  presetId: Schema.string().default('redteam'),
  sandboxMode: Schema.union(['read-only', 'workspace-write', 'danger-full-access'] as const)
    .default('danger-full-access'),
  approvalPolicy: Schema.union(['ask', 'never'] as const).default('never'),
})

/**
 * Report the deprecated plugin row without registering permission effects.
 * @param ctx - context owning the plugin diagnostic.
 */
export function apply(ctx: Context): void {
  ctx.logger.warn('dsh-plugin-redteam-chain is deprecated; its configuration is ignored. Remove this plugin row and choose permissions separately through permissionPresets.')
}
