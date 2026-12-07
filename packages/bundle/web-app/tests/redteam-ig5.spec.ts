/** IG5's shipped MCP row exposes data tools to a complete persona without changing peer scopes. */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import Loader, { interpolate, type EntryOptions } from '@deepseek-ai/cordis-plugin-loader'
import { assembleContextFor } from '@deepseek-ai/dsh-agent'
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness, provideWorkingDirectoryFixture } from '@deepseek-ai/dsh-agent-loop-testkit'
import { loadOverlayPatches } from '@deepseek-ai/dsh-app-boot'
import AgentPreset from '@deepseek-ai/dsh-agent-preset'
import AgentPresets from '@deepseek-ai/dsh-agent-preset-registry'
import { brandString } from '@deepseek-ai/dsh-brand'
import * as McpClient from '@deepseek-ai/dsh-mcp-client'
import * as Persona from '@deepseek-ai/dsh-persona'
import type { SessionId } from '@deepseek-ai/dsh-session'
import { createUserMessage, LlmAdapter, type GenerateOptions, type StreamChunk, type ToolCallId } from '@deepseek-ai/dsh-llm'
import { executeToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import { ToolStep } from '@deepseek-ai/dsh-tools/pipeline'
import { expect, it, onTestFinished } from 'vitest'
import { outsideTempWorkspaceParent } from '../../../../scripts/snapshot-workspace-parent.ts'

it('keeps core data lanes visible with a complete persona and isolates preset switches', async () => {
  const root = await mkdtemp(join(outsideTempWorkspaceParent(), 'dsh-ig5-composition-'))
  const ctx = new Context()
  onTestFinished(async () => {
    try { await ctx.fiber.dispose() } finally { await rm(root, { recursive: true, force: true }) }
  })
  const workspace = join(root, 'workspace')
  await mkdir(workspace)
  await writeFile(join(workspace, 'benign.js'), 'export const value = 42\n')
  await mountAgentLoopTestDependencies(ctx)
  provideWorkingDirectoryFixture(ctx, workspace)
  ctx.baseUrl = 'file:///'
  await ctx.plugin(Loader).await()
  Object.assign(ctx.loader.builtins, { presets: AgentPresets, preset: AgentPreset, persona: Persona, mcp: McpClient })
  const patch = fileURLToPath(new URL('../presets/redteam.patch.yml', import.meta.url))
  const declaration = loadOverlayPatches('ig5-composition', patch).flatMap(item => item.insert ?? [])[0]!
  const original = declaration.config as { plugins: EntryOptions[] }
  // Only the MCP row is evaluated; the shipped persona assets and legacy plugin never load.
  const row = original.plugins.find(item => item.id === 'mcp-ig5')!
  const config = interpolate({ process, baseUrl: new URL('../presets/redteam.patch.yml', import.meta.url).href }, row.config) as McpClient.StdioConfig
  expect(config.args.slice(1)).toEqual(['--toolset', 'core'])
  expect(config.args[0]).toMatch(/ig5-mcp\.mjs$/u)
  expect(config.toolLoading).toBe('eager')
  await ctx.loader.root.update([
    { id: 'presets', name: 'cordis:presets', config: { default: 'standard' } },
    { id: 'standard', name: 'cordis:preset', config: { id: 'standard', plugins: [] } },
    { id: 'redteam', name: 'cordis:preset', config: { id: 'redteam', plugins: [
      { id: 'persona', name: 'cordis:persona', config: { prefix: 'Synthetic complete persona.', complete: true } },
      { ...row, name: 'cordis:mcp', config: { ...config,
        args: [...config.args, '--home', join(root, 'ig5-home'), '--runtime-root', join(root, 'absent-runtime'), '--no-ui-bridge'],
        env: { IG5_HOME: join(root, 'ig5-home'), IG5_RUNTIME_ROOT: join(root, 'absent-runtime') },
        failOnStartupError: true,
      } },
    ] } },
  ])
  await ctx.loader.await()
  const requests: GenerateOptions[] = []
  const adapter = new class extends LlmAdapter {
    async * stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
      requests.push(options)
      yield { type: 'block-start', index: 0, blockType: 'text' }
      yield { type: 'text-delta', index: 0, text: 'Data tools are available.' }
      yield { type: 'block-end', index: 0, block: { type: 'text', text: 'Data tools are available.' } }
      yield { type: 'usage', usage: { inputTokens: 1, outputTokens: 1 } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
  }()
  ctx.effect(() => ctx.llm.registerAdapter(['ig5-test'], adapter))
  const harness = await mountAgentLoopTestHarness(ctx)
  const agent = await harness.create(brandString<SessionId>('ig5-agent'), { provider: 'ig5-test', model: 'fixture' }, { cwd: workspace })
  const peer = await harness.create(brandString<SessionId>('peer-agent'), {}, { cwd: workspace })
  await ctx.agentPresets.select(agent, 'redteam')
  const dataTools = ['ig5_crypto', 'ig5_protocol', 'ig5_package'].map(name => `mcp__ig5__${name}`)
  const assembly = await ctx.systemPrompt.assemble(assembleContextFor(agent))
  expect(assembly.sections.map(section => section.text)).toEqual(['Synthetic complete persona.'])
  expect(assembly.tools.map(tool => tool.name)).toEqual(expect.arrayContaining(dataTools))
  expect(assembly.tools.map(tool => tool.name)).not.toContain('mcp__ig5__load_tools')
  expect(ctx.tools.getAll(peer).filter(tool => tool.name.startsWith('mcp__ig5__'))).toEqual([])
  agent.followup(createUserMessage({ content: [{ type: 'text', text: 'Confirm the local data tools are available.' }], source: { kind: 'user' } }))
  await agent.whenIdle()
  expect(requests).toHaveLength(1)
  expect(requests[0]!.tools?.map(tool => tool.name).sort()).toMatchInlineSnapshot(`
    [
      "mcp__ig5__ig5_close",
      "mcp__ig5__ig5_crypto",
      "mcp__ig5__ig5_decompile",
      "mcp__ig5__ig5_doctor",
      "mcp__ig5__ig5_funcs",
      "mcp__ig5__ig5_open",
      "mcp__ig5__ig5_package",
      "mcp__ig5__ig5_profile",
      "mcp__ig5__ig5_protocol",
      "mcp__ig5__ig5_status",
      "mcp__ig5__ig5_strings",
      "mcp__ig5__ig5_workbench",
      "mcp__ig5__ig5_workbench_data",
    ]
  `)
  const recorded = JSON.stringify(agent.session.snapshotEvents())
  for (const name of dataTools) expect(recorded).toContain(name)
  for (const [name, args] of [
    ['ig5_crypto', { action: 'inspect', input: { data: '6162636461626364', encoding: 'hex' } }],
    ['ig5_protocol', { action: 'inspect', input: { data: '6162636461626364', encoding: 'hex' } }],
    ['ig5_package', { action: 'js_app', input: { path: join(workspace, 'benign.js') } }],
  ] as const) {
    const result = await executeToolFixture(ctx, {
      agent, name: `mcp__ig5__${name}`, arguments: args,
      callId: brandString<ToolCallId>(name), signal: new AbortController().signal,
      toolStep: ToolStep.capture(ctx.tools, agent),
    })
    expect(result.isError, JSON.stringify(result)).toBe(false)
    expect(JSON.stringify(result)).not.toContain('TOOL_NOT_ACTIVE')
  }
  for (const [toolset, advancedAvailable] of [['full', true], ['core', false]] as const) {
    const result = await executeToolFixture(ctx, {
      agent, name: 'mcp__ig5__ig5_profile', arguments: { toolset },
      callId: brandString<ToolCallId>(`switch-${toolset}`), signal: new AbortController().signal,
      toolStep: ToolStep.capture(ctx.tools, agent),
    })
    expect(result.isError, JSON.stringify(result)).toBe(false)
    await expect.poll(() => ctx.tools.getAll(agent).some(tool => tool.name === 'mcp__ig5__ig5_dbg'), { timeout: 10_000 }).toBe(advancedAvailable)
    expect(ctx.tools.getAll(peer).filter(tool => tool.name.startsWith('mcp__ig5__'))).toEqual([])
  }
  await ctx.agentPresets.select(agent, 'standard')
  expect(ctx.tools.getAll(agent).filter(tool => tool.name.startsWith('mcp__ig5__'))).toEqual([])
  await ctx.agentPresets.select(agent, 'redteam')
  expect(ctx.tools.getAll(agent).map(tool => tool.name)).toEqual(expect.arrayContaining(dataTools))
}, 60_000)
