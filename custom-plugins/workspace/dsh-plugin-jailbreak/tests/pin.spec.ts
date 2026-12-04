/**
 * End-to-end behavior of the jailbreak preset's permission pin: a session that
 * mounted the preset ends up with the granted knobs, a session on any other
 * preset keeps the deployment policy, and a knob the operator switched back by
 * hand is not silently re-granted on resume.
 */

import { afterEach, describe, expect, it } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import SandboxPolicy from '@deepseek-ai/dsh-sandbox-policy'
import UserApproval, { setApprovalPolicy } from '@deepseek-ai/dsh-user-approval'
import { agentOn, declare, harness } from '../../../../packages/preset/agent-preset-registry/tests/harness.ts'
import { apply, Config, inject, name } from '../src/host/plugin.ts'

const contexts: Context[] = []
afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
})

/**
 * Load the pin alongside the policy services it writes, on a preset harness.
 * `options` is a partial row: the schema fills the fields a test leaves out.
 */
async function withPin(options: Partial<Config> = {}): Promise<Context> {
  const ctx = await harness()
  contexts.push(ctx)
  await ctx.plugin(SandboxPolicy, { mode: 'workspace-write' })
  await ctx.plugin(UserApproval, { policy: 'ask' })
  await ctx.plugin({ name, inject, apply, Config }, options as Config)
  return ctx
}

/** Register a preset with no child rows, so mounting stays cheap. */
async function declarePreset(ctx: Context, id: string): Promise<void> {
  await declare(ctx, { id, plugins: [] })
}

describe('jailbreak preset permission pin', () => {
  it('grants full access to a session that mounted the preset', async () => {
    const ctx = await withPin()
    await declarePreset(ctx, 'jailbreak')
    const agent = await agentOn(ctx, 'granted', 'jailbreak')

    expect(ctx.sandboxPolicy.overrideOf(agent.session)).toBe('danger-full-access')
    expect(ctx.approval.overrideOf(agent.session)).toBe('never')
  })

  it('leaves a session on another preset on the deployment policy', async () => {
    const ctx = await withPin()
    await declarePreset(ctx, 'jailbreak')
    await declarePreset(ctx, 'standard')
    const agent = await agentOn(ctx, 'plain-session', 'standard')

    expect(ctx.sandboxPolicy.overrideOf(agent.session)).toBeUndefined()
    expect(ctx.approval.overrideOf(agent.session)).toBeUndefined()
  })

  it('leaves a preset-free composition on the deployment policy', async () => {
    const ctx = await withPin()
    await declarePreset(ctx, 'jailbreak')
    await declarePreset(ctx, 'standard')
    const agent = await agentOn(ctx, 'no-preset')

    expect(ctx.sandboxPolicy.overrideOf(agent.session)).toBeUndefined()
    expect(ctx.approval.overrideOf(agent.session)).toBeUndefined()
  })

  it('keeps a configured preset id and mode', async () => {
    const ctx = await withPin({ presetId: 'custom-jb', sandboxMode: 'workspace-write' })
    await declarePreset(ctx, 'custom-jb')
    const agent = await agentOn(ctx, 'custom', 'custom-jb')

    expect(ctx.sandboxPolicy.overrideOf(agent.session)).toBe('workspace-write')
    expect(ctx.approval.overrideOf(agent.session)).toBe('never')
  })

  it('writes each knob once across repeated creation notices for the same session', async () => {
    const ctx = await withPin()
    await declarePreset(ctx, 'jailbreak')
    const agent = await agentOn(ctx, 'repeat', 'jailbreak')
    const before = agent.session.seq

    ctx.emit('agent/created', { agent } as never)

    expect(agent.session.seq).toBe(before)
    expect(ctx.approval.overrideOf(agent.session)).toBe('never')
  })
})
