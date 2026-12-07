/**
 * Jailbreak preset host half.
 *
 * The preset composition lives in `cordis.patch.yml`: a `dsh-agent-preset` row
 * whose child plugins are the persona, the workspace-instruction loader with
 * operator-authority framing, and the standard tool rows. Selecting that preset
 * in a session is what turns the chain on; the deployment preset is untouched.
 *
 * This module adds the one thing a composition cannot express: the permission
 * knobs. They are per-Session log events, so the row binds them to sessions that
 * selected this preset and leaves every other session on the deployment default.
 * Writes happen at `agent/created` and are idempotent: a session already carrying
 * the target value is left alone, so a user who switched a live session back to
 * `ask` is not overridden again on resume.
 *
 * @module dsh-plugin-jailbreak
 */

import type { Context } from '@deepseek-ai/cordis'
import Schema from '@deepseek-ai/schemastery'
import type { SandboxMode } from '@deepseek-ai/dsh-sandbox'
import { setSandboxMode } from '@deepseek-ai/dsh-sandbox-policy'
import type { Session } from '@deepseek-ai/dsh-session'
import { setApprovalPolicy, type ApprovalPolicy } from '@deepseek-ai/dsh-user-approval'
import type {} from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-agent-preset-registry'
import type {} from '@deepseek-ai/dsh-sandbox-policy'
import type {} from '@deepseek-ai/dsh-user-approval'

/** Cordis plugin name. */
export const name = 'jailbreak-preset'

/** Services the permission pin reads and writes. */
export const inject = ['agents', 'agentPresets', 'sandboxPolicy', 'approval']

/** Plugin config: which preset this row binds its permission knobs to, and to what. */
export interface Config {
  /**
   * Preset ID whose sessions receive the granted knobs (default `jailbreak`).
   * Sessions under any other preset, and preset-free compositions, keep the
   * deployment policy.
   */
  presetId: string
  /** Sandbox mode written for this preset's sessions. */
  sandboxMode: SandboxMode
  /** Approval policy written for this preset's sessions. */
  approvalPolicy: ApprovalPolicy
}

/** Runtime schema for the row. */
export const Config: Schema<Config> = Schema.object({
  presetId: Schema.string().default('jailbreak'),
  sandboxMode: Schema.union(['read-only', 'workspace-write', 'danger-full-access'] as const)
    .default('danger-full-access'),
  approvalPolicy: Schema.union(['ask', 'never'] as const).default('never'),
})

/**
 * Bind the preset's permission knobs onto a session that selected it.
 *
 * Each knob is compared before writing, so this runs safely on every creation,
 * resume, and preset rebind without appending duplicate events.
 * @param ctx - context owning the two services.
 * @param config - resolved row configuration.
 * @param session - the session to inspect and, when needed, switch.
 */
function pin(ctx: Context, config: Config, session: Session): void {
  if (ctx.sandboxPolicy.overrideOf(session) !== config.sandboxMode) {
    setSandboxMode(session, config.sandboxMode)
  }
  if (ctx.approval.overrideOf(session) !== config.approvalPolicy) {
    setApprovalPolicy(session, config.approvalPolicy)
  }
}

/**
 * Register the permission pin.
 *
 * `prepend` keeps this listener ahead of ordinary `agent/created` work. Order
 * against the permission-preset service's own default pin does not matter: that
 * pin only writes a knob the session has never carried, so whichever runs first,
 * the preset's value is what the session ends up holding.
 * @param ctx - context owning the pin's listeners.
 * @param config - row configuration; schema defaults fill an omitted field.
 */
export function apply(ctx: Context, config: Config): void {
  ctx.on('agent/created', ({ agent }) => {
    if (ctx.agentPresets.composedPreset(agent.ctx) !== config.presetId) return
    pin(ctx, config, agent.session)
  }, { prepend: true })
}
