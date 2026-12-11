/** A Workspace remembers the last explicit /permission selection for its later Sessions. */

import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context, type Fiber } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } from '@deepseek-ai/dsh-agent-loop-testkit'
import { brandString } from '@deepseek-ai/dsh-brand'
import CommandRuntime from '@deepseek-ai/dsh-commands'
import PermissionPresetService from '@deepseek-ai/dsh-permission-presets'
import { createScope } from '@deepseek-ai/dsh-scope'
import type { Session, SessionId } from '@deepseek-ai/dsh-session'
import Storage from '@deepseek-ai/dsh-storage'
import { DomainFacility } from '@deepseek-ai/dsh-storage-domain'
import ApprovalService from '@deepseek-ai/dsh-user-approval'
import WorkspaceRegistry, { type Workspace } from '@deepseek-ai/dsh-workspace'
import { describe, expect, it, onTestFinished } from 'vitest'
import { MemoryMediaPool, MemoryStorageBackend } from '../../../storage/storage-domain/tests/helpers/memory-backend.ts'

interface Bench {
  readonly ctx: Context
  readonly root: string
  readonly workspace: Workspace
  readonly permissionFiber: Fiber
}

/** Boot the real storage, Workspace, command, and permission composition. */
async function boot(pool = new MemoryMediaPool(), directory?: string): Promise<Bench> {
  const ctx = new Context()
  onTestFinished(async () => {
    await ctx.fiber.dispose()
    if (directory !== undefined) await rm(directory, { recursive: true, force: true })
  })
  await mountAgentLoopTestDependencies(ctx)
  await mountAgentLoopTestHarness(ctx)
  await ctx.plugin(CommandRuntime)
  ctx.provide('shell', {
    sandboxMode: 'workspace-write',
    resolve() { throw new Error('permission tests do not execute shell commands') },
    run() { throw new Error('permission tests do not execute shell commands') },
    start() { throw new Error('permission tests do not execute shell commands') },
  })
  await ctx.plugin(ApprovalService, { policy: 'ask' })
  await ctx.plugin(Storage)
  ctx.storage.backend.register('memory', new MemoryStorageBackend(pool))
  const facility = new DomainFacility(ctx, { backend: 'memory' })
  ctx.storage.mount('domain', facility)
  ctx.provide('storageDomain', facility)
  ctx.provide('sessionPersistence', {
    create: () => Promise.resolve({
      append: () => Promise.resolve(),
      flush: () => Promise.resolve(),
      close: () => Promise.resolve(),
    }),
    list: () => Promise.resolve([]),
    open: () => { throw new Error('permission workspace tests do not open stored sessions') },
    stat: () => Promise.resolve(undefined),
  } as never)
  await ctx.plugin(WorkspaceRegistry)
  const permissionFiber = await ctx.plugin(PermissionPresetService, {})

  const root = directory ?? await realpath(await mkdtemp(join(tmpdir(), 'dsh-permission-workspace-')))
  const workspace = await ctx.workspaceRegistry.create(root)
  return { ctx, root, workspace, permissionFiber }
}

/** Create one live ordinary Session in a directory. */
async function createSession(ctx: Context, cwd: string, id: string): Promise<Session> {
  const { agent } = await ctx.agents.create({
    sessionId: brandString<SessionId>(id),
    meta: { cwd },
  })
  return agent.session
}

/** Mint the scoped Agent shape the command executor addresses. */
async function agentFor(ctx: Context, session: Session): Promise<Agent> {
  const agent = ctx.agents.get(session.id)
  if (agent === undefined) throw new Error(`no live Agent for Session "${session.id}"`)
  await ctx.plugin(Object.assign((inner: Context) => { createScope(inner, agent) }, { inject: ['commands'] }))
  return agent
}

/** Run the user-facing command path. */
async function choose(ctx: Context, session: Session, preset: string): Promise<void> {
  const execution = await ctx.commands.execute(
    await agentFor(ctx, session), `/permission ${preset}`, [], new AbortController().signal,
  )
  expect(execution?.result).toEqual({ kind: 'success', text: `preset ${preset}` })
}

function current(ctx: Context, session: Session): string {
  return ctx.permissionPresets.current(session)
}

describe('Workspace permission inheritance', () => {
  it('uses the last explicit /permission selection for later Sessions in that Workspace', async () => {
    const { ctx, root, workspace } = await boot()
    const first = await createSession(ctx, root, 'workspace-first')
    await workspace.attachSession(first.id)
    expect(ctx.workspaceRegistry.list()[0]?.sessionIds).toContain(first.id)
    await choose(ctx, first, 'danger-full-access')
    expect(current(ctx, first)).toBe('danger-full-access')

    const later = await createSession(ctx, root, 'workspace-later')
    expect(current(ctx, later)).toBe('danger-full-access')
  })

  it('keeps Workspaces isolated and does not rewrite an existing Session', async () => {
    const { ctx, root, workspace } = await boot()
    const first = await createSession(ctx, root, 'isolated-first')
    const existing = await createSession(ctx, root, 'isolated-existing')
    existing.append('turn/start', { turn: 1 })
    existing.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
    await workspace.attachSession(first.id)
    await workspace.attachSession(existing.id)
    await choose(ctx, first, 'danger-full-access')
    expect(current(ctx, existing)).toBe('workspace-write')

    const otherRoot = await realpath(await mkdtemp(join(tmpdir(), 'dsh-permission-other-')))
    onTestFinished(async () => { await rm(otherRoot, { recursive: true, force: true }) })
    await ctx.workspaceRegistry.create(otherRoot)

    const other = await createSession(ctx, otherRoot, 'isolated-other')
    expect(current(ctx, other)).toBe('workspace-write')
    expect(current(ctx, first)).toBe('danger-full-access')
  })

  it('does not turn the current-session-only Auto preset into a Workspace default', async () => {
    const { ctx, root, workspace } = await boot()
    await ctx.plugin(Object.assign((pluginCtx: Context) => {
      pluginCtx.permissionPresets.registerAuto(() => {})
    }, { inject: ['permissionPresets'] }))
    const first = await createSession(ctx, root, 'auto-first')
    await workspace.attachSession(first.id)
    await choose(ctx, first, 'danger-full-access')
    await choose(ctx, first, 'auto')

    const later = await createSession(ctx, root, 'auto-later')
    expect(current(ctx, later)).toBe('danger-full-access')
  })

  it('keeps lower-level set() and setPreset() current-session-only', async () => {
    const { ctx, root, workspace } = await boot()
    const first = await createSession(ctx, root, 'direct-first')
    await workspace.attachSession(first.id)
    ctx.permissionPresets.set(first, 'danger-full-access')
    expect(current(ctx, first)).toBe('danger-full-access')

    const later = await createSession(ctx, root, 'direct-later')
    expect(current(ctx, later)).toBe('workspace-write')

    const firstRemote = await createSession(ctx, root, 'direct-remote-first')
    await workspace.attachSession(firstRemote.id)
    expect(ctx.permissionPresets.setPreset({
      sessionId: firstRemote.id,
      preset: 'danger-full-access',
    })).toEqual({ currentValue: 'danger-full-access' })

    const laterRemote = await createSession(ctx, root, 'direct-remote-later')
    expect(current(ctx, laterRemote)).toBe('workspace-write')
  })

  it('brings live blank Sessions onto the current Workspace default', async () => {
    const { ctx, root, workspace, permissionFiber } = await boot()
    const first = await createSession(ctx, root, 'blank-first')
    const blank = await createSession(ctx, root, 'blank-reused')
    await workspace.attachSession(first.id)
    await workspace.attachSession(blank.id)
    expect(current(ctx, blank)).toBe('workspace-write')

    await choose(ctx, first, 'danger-full-access')
    expect(current(ctx, blank)).toBe('danger-full-access')

    await permissionFiber.dispose()
    await ctx.plugin(PermissionPresetService, {})

    expect(current(ctx, blank)).toBe('danger-full-access')
  })

  it('persists the Workspace default across Host restarts', async () => {
    const pool = new MemoryMediaPool()
    const root = await realpath(await mkdtemp(join(tmpdir(), 'dsh-permission-restart-')))
    onTestFinished(async () => { await rm(root, { recursive: true, force: true }) })

    const first = await boot(pool, root)
    const session = await createSession(first.ctx, root, 'persist-first')
    await first.workspace.attachSession(session.id)
    const saved = Promise.withResolvers<undefined>()
    first.ctx.on('domain/changed', (change) => {
      if (change.domain === 'permission_presets' && change.table === 'workspace_defaults') saved.resolve(undefined)
    })
    await choose(first.ctx, session, 'danger-full-access')
    await saved.promise
    await first.ctx.fiber.dispose()

    const second = await boot(pool, root)
    const later = await createSession(second.ctx, root, 'persist-later')
    expect(current(second.ctx, later)).toBe('danger-full-access')
  })
})
