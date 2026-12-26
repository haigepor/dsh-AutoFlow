/** Agent personas and their file tools retain each Session's independently selected permissions. */
import { mkdir, mkdtemp, readFile, realpath, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import Loader, { type EntryOptions } from '@deepseek-ai/cordis-plugin-loader'
import { assembleContextFor, type Agent } from '@deepseek-ai/dsh-agent'
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness, provideWorkingDirectoryFixture } from '@deepseek-ai/dsh-agent-loop-testkit'
import { loadOverlayPatches } from '@deepseek-ai/dsh-app-boot'
import AgentPreset from '@deepseek-ai/dsh-agent-preset'
import AgentPresets from '@deepseek-ai/dsh-agent-preset-registry'
import { brandString } from '@deepseek-ai/dsh-brand'
import FsSandbox from '@deepseek-ai/dsh-fs-sandbox'
import PermissionPresets from '@deepseek-ai/dsh-permission-presets'
import * as Persona from '@deepseek-ai/dsh-persona'
import SandboxPolicy from '@deepseek-ai/dsh-sandbox-policy'
import { buildSessionHeader, type Session, type SessionId } from '@deepseek-ai/dsh-session'
import * as ToolFs from '@deepseek-ai/dsh-tool-fs'
import { executeToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import type { ToolCallId } from '@deepseek-ai/dsh-llm'
import { ToolStep } from '@deepseek-ai/dsh-tools/pipeline'
import Approval from '@deepseek-ai/dsh-user-approval'
import { expect, it, onTestFinished } from 'vitest'
import { assertWorkspaceOutsideTemp, outsideTempWorkspaceParent } from '../../../../scripts/snapshot-workspace-parent.ts'

/** Only the persona and file-tool rows participate; asset expressions never reach the Loader. */
function presetEntry(id: 'standard' | 'redteam'): EntryOptions {
  const rows = loadOverlayPatches('preset-permission-independence', fileURLToPath(new URL(`../presets/${id}.patch.yml`, import.meta.url)))
    .flatMap(patch => patch.insert ?? [])
  const declaration = rows.find(row => row.id === `preset-${id}`)!
  const original = declaration.config as { id: string; plugins: EntryOptions[] }
  const persona = original.plugins.find(row => row.id === 'persona')!
  const files = original.plugins.find(row => row.id === 'tool-fs')!
  return { ...declaration, name: 'cordis:preset', config: { id: original.id, plugins: [
    { ...persona, name: 'cordis:persona', config: { prefix: `${id} persona fixture.`, complete: id === 'redteam' } },
    { ...files, name: 'cordis:files' },
  ] } }
}

async function boot() {
  const root = await realpath(await mkdtemp(join(outsideTempWorkspaceParent(), 'dsh-preset-permissions-')))
  const ctx = new Context()
  onTestFinished(async () => {
    try { await ctx.fiber.dispose() } finally { await rm(root, { recursive: true, force: true }) }
  })
  assertWorkspaceOutsideTemp(root)
  const workspace = join(root, 'workspace')
  await mkdir(workspace)
  await mountAgentLoopTestDependencies(ctx)
  provideWorkingDirectoryFixture(ctx, workspace)
  // Permission selection needs a confining executor's capability; this fixture never launches a process.
  ctx.provide('shell', {
    sandboxMode: 'workspace-write',
    resolve() { throw new Error('This composition exercises file tools only') },
    run() { throw new Error('This composition exercises file tools only') },
    start() { throw new Error('This composition exercises file tools only') },
  })
  ctx.baseUrl = 'file:///'
  await ctx.plugin(Loader).await()
  Object.assign(ctx.loader.builtins, {
    presets: AgentPresets, preset: AgentPreset, persona: Persona, files: ToolFs,
    policy: SandboxPolicy, approval: Approval, permissions: PermissionPresets, fs: FsSandbox,
  })
  const entries = loadOverlayPatches('preset-permission-independence', fileURLToPath(new URL('./fixtures/preset-permission-independence.patch.yml', import.meta.url)))
    .flatMap(patch => patch.insert ?? [])
    .map((row) => {
      if (row.id === 'policy') return { ...row, config: { mode: 'workspace-write', workspaceRoot: workspace } }
      if (row.id === 'fs') return { ...row, config: { cwd: workspace } }
      return row
    })
  await ctx.loader.root.update([...entries, presetEntry('standard'), presetEntry('redteam')])
  await ctx.loader.await()
  const harness = await mountAgentLoopTestHarness(ctx)
  ctx.permissionPresets.registerAuto(() => {})
  return { ctx, harness, workspace, root }
}

function permissionEvents(session: Session) {
  return session.snapshotEvents().filter(event => event.type === 'permission/preset'
    || event.type === 'sandbox/mode' || event.type === 'approval/policy')
}

async function write(ctx: Context, agent: Agent, path: string, content: string) {
  return executeToolFixture(ctx, {
    agent, name: 'write', arguments: { file_path: path, content },
    callId: brandString<ToolCallId>(`${agent.session.id}-${path}-${content}`),
    signal: new AbortController().signal, toolStep: ToolStep.capture(ctx.tools, agent),
  })
}

it('switches standard and redteam personas without changing two Sessions permissions or file effects', async () => {
  const { ctx, harness, workspace, root } = await boot()
  const first = await harness.create(brandString<SessionId>('first'), {}, { cwd: workspace })
  const second = await harness.create(brandString<SessionId>('second'), {}, { cwd: workspace })
  ctx.permissionPresets.set(second.session, 'danger-full-access')
  const secondFacts = permissionEvents(second.session)
  for (const permission of ['read-only', 'workspace-write', 'auto', 'danger-full-access']) {
    ctx.permissionPresets.set(first.session, permission)
    const before = permissionEvents(first.session)
    for (const [ordinal, preset] of ['redteam', 'standard', 'redteam', 'standard'].entries()) {
      await ctx.agentPresets.select(first, preset)
      const prompt = await ctx.systemPrompt.assemble(assembleContextFor(first))
      expect(prompt.sections.some(section => section.text.includes(`${preset} persona fixture.`))).toBe(true)
      expect(ctx.tools.getAll(first).map(tool => tool.name)).toContain('write')
      expect(permissionEvents(first.session)).toEqual(before)
      expect(ctx.permissionPresets.current(first.session)).toBe(permission)
      expect(permissionEvents(second.session)).toEqual(secondFacts)
      expect(ctx.approval.overrideOf(first.session)).toBe(permission === 'danger-full-access' ? 'never' : 'ask')
      expect(ctx.sandboxPolicy.resolve({ session: first.session }).mode)
        .toBe(permission === 'auto' ? 'danger-full-access' : permission)
      const file = `${permission}-${preset}-${ordinal}.txt`
      for (const [directory, allowed] of [
        [workspace, permission !== 'read-only'],
        [root, permission === 'auto' || permission === 'danger-full-access'],
      ] as const) {
        const path = join(directory, file)
        const result = await write(ctx, first, path, permission)
        expect(result.isError, `${permission}/${preset}/${directory}`).toBe(!allowed)
        if (allowed) expect(await readFile(path, 'utf8')).toBe(permission)
        else await expect(readFile(path, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })
      }
    }
  }
})

it.each(['workspace-write', 'auto', 'danger-full-access'] as const)('restores %s policy independently of the saved persona', async (permission) => {
  const { ctx, harness, workspace } = await boot()
  const source = await harness.create(brandString<SessionId>('source'), {}, { cwd: workspace })
  ctx.permissionPresets.set(source.session, permission)
  await ctx.agentPresets.select(source, 'redteam')
  const data = await ctx.sessionData.create(
    buildSessionHeader(brandString<SessionId>('restored'), { cwd: workspace }),
    { seed: source.session.snapshotEvents() },
  )
  const { agent } = await ctx.agents.createFromData(data)
  expect(ctx.permissionPresets.current(agent.session)).toBe(permission)
  expect(ctx.sandboxPolicy.resolve({ session: agent.session }).mode)
    .toBe(permission === 'auto' ? 'danger-full-access' : permission)
  expect(ctx.approval.overrideOf(agent.session)).toBe(permission === 'danger-full-access' ? 'never' : 'ask')
  const before = permissionEvents(agent.session)
  await ctx.agentPresets.select(agent, 'standard')
  await ctx.agentPresets.select(agent, 'redteam')
  expect(permissionEvents(agent.session)).toEqual(before)
  expect(ctx.sandboxPolicy.resolve({ session: agent.session }).mode)
    .toBe(permission === 'auto' ? 'danger-full-access' : permission)
  expect(ctx.approval.overrideOf(agent.session)).toBe(permission === 'danger-full-access' ? 'never' : 'ask')
})
