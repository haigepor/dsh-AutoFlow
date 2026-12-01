/** Root registrations constrain real Loader-composed local activations and their reservations. */
import { expect, expectTypeOf, it, onTestFinished, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import type { Agent } from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import { mountAgentLoopTestDependencies } from '@deepseek-ai/dsh-agent-loop-testkit'
import { LlmAdapter, type GenerateOptions, type StreamChunk } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import * as SubagentSpawn from '@deepseek-ai/dsh-subagent-spawn-in-process'
import { textResponse } from '../../../core/agent-loop/tests/mock-adapter.ts'
import SubagentRuntime, { type SubagentCapacity } from '../src/index.ts'
import { mountLocalActivations } from './local-activation.ts'
import { managerState } from './manager-internals.ts'

class GatedAdapter extends LlmAdapter {
  readonly requests: GenerateOptions[] = []
  readonly release = Promise.withResolvers<undefined>()

  async * stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.requests.push(options)
    await this.release.promise
    for (const chunk of textResponse('child complete')) yield chunk
  }
}

async function setup() {
  const ctx = new Context()
  const adapter = new GatedAdapter()
  onTestFinished(async () => {
    adapter.release.resolve(undefined)
    await ctx.fiber.dispose()
  })
  await ctx.plugin(Loader)
  ctx.loader.builtins.include = Include
  ctx.loader.builtins.capacityLoop = AgentLoop
  ctx.loader.builtins.capacityRuntime = SubagentRuntime
  ctx.loader.builtins.capacitySpawn = SubagentSpawn
  await mountAgentLoopTestDependencies(ctx)
  await mountLocalActivations(ctx)
  await ctx.loader.root.update([{
    id: 'root-capacity-fixture', name: 'cordis:include',
    config: { path: new URL('./fixtures/root-capacity/cordis.yml', import.meta.url).href },
  }])
  for (const entry of ctx.loader.entries()) await entry.fiber?.await()
  ctx.llm.registerAdapter(['mock'], adapter)
  const parent = await ctx.agents.create({ sessionId: SessionId('capacity-root'), agentOptions: { provider: 'mock', model: 'mock' } })
  const start = (root: Agent = parent.agent, provider = 'spawn') => ctx.subagents.startActivation({
    provider, parent: root, delivery: 'caller', label: 'Capacity work',
    prompt: [{ type: 'text', text: 'Complete this independent task.' }], signal: new AbortController().signal,
  })
  return { ctx, adapter, parent, start }
}

it('admits six registered slots, rejects a seventh and admits again after settlement', async () => {
  const { ctx, adapter, parent, start } = await setup()
  const unregister = ctx.subagents.registerRootCapacity(parent.agent, 6)
  onTestFinished(unregister)
  expectTypeOf(ctx.subagents.capacityOf(parent.agent)).toEqualTypeOf<SubagentCapacity>()
  const children = await Promise.all(Array.from({ length: 6 }, () => start()))
  expect(ctx.subagents.capacityOf(parent.agent)).toEqual({ globalLimit: 8, rootLimit: 6, effectiveLimit: 6, activeCount: 6 })
  await expect(start()).rejects.toMatchObject({ code: 'ACTIVATION_LIMIT_REACHED' })
  adapter.release.resolve(undefined)
  await Promise.all(children.map(child => child.result))
  expect(ctx.subagents.capacityOf(parent.agent).activeCount).toBe(0)
  const resumed = await start()
  await resumed.result
  expect(ctx.subagents.capacityOf(parent.agent).activeCount).toBe(0)
})

it('shares registered capacity with nested callers while leaving another root unchanged', async () => {
  const { ctx, adapter, parent, start } = await setup()
  const unregister = ctx.subagents.registerRootCapacity(parent.agent, 2)
  onTestFinished(unregister)
  const first = await start()
  const child = ctx.agents.get(first.childId)
  if (child === undefined) throw new Error('the accepted local child must be resident')
  const nested = await start(child)
  expect(ctx.subagents.capacityOf(child)).toEqual({ globalLimit: 8, rootLimit: 2, effectiveLimit: 2, activeCount: 2 })
  await expect(start(child)).rejects.toMatchObject({ code: 'ACTIVATION_LIMIT_REACHED' })
  expect(() => ctx.subagents.registerRootCapacity(child, 1)).toThrow(expect.objectContaining({ code: 'UNAUTHORIZED' }))
  const other = await ctx.agents.create({ sessionId: SessionId('independent-capacity-root'), agentOptions: { provider: 'mock', model: 'mock' } })
  const independent = await start(other.agent)
  expect(ctx.subagents.capacityOf(other.agent)).toEqual({ globalLimit: 8, effectiveLimit: 8, activeCount: 1 })
  adapter.release.resolve(undefined)
  await Promise.all([first.result, nested.result, independent.result])
})

it('combines registrations by minimum and withdraws each contribution with its owner', async () => {
  const { ctx, parent } = await setup()
  const subagents = ctx.subagents
  const six = subagents.registerRootCapacity(parent.agent, 6)
  const owner = await ctx.plugin(function tighterCapacity(scope) {
    scope.effect(() => subagents.registerRootCapacity(parent.agent, 3), 'Root capacity registration')
  })
  expect(ctx.subagents.capacityOf(parent.agent)).toEqual({ globalLimit: 8, rootLimit: 3, effectiveLimit: 3, activeCount: 0 })
  six()
  six()
  expect(ctx.subagents.capacityOf(parent.agent).effectiveLimit).toBe(3)
  await owner.dispose()
  expect(ctx.subagents.capacityOf(parent.agent)).toEqual({ globalLimit: 8, effectiveLimit: 8, activeCount: 0 })
})

it('a lower registration refuses new work without cancelling occupied slots', async () => {
  const { ctx, adapter, parent, start } = await setup()
  const initial = ctx.subagents.registerRootCapacity(parent.agent, 6)
  onTestFinished(initial)
  const first = await start(), second = await start()
  const lower = ctx.subagents.registerRootCapacity(parent.agent, 1)
  expect(ctx.subagents.capacityOf(parent.agent)).toEqual({ globalLimit: 8, rootLimit: 1, effectiveLimit: 1, activeCount: 2 })
  expect(ctx.agents.get(first.childId)).toBeDefined()
  expect(ctx.agents.get(second.childId)).toBeDefined()
  await expect(start()).rejects.toMatchObject({ code: 'ACTIVATION_LIMIT_REACHED' })
  lower()
  const third = await start()
  adapter.release.resolve(undefined)
  await Promise.all([first.result, second.result, third.result])
})

it('never raises the host limit even when a root registration is larger', async () => {
  const { ctx, adapter, parent, start } = await setup()
  const unregister = ctx.subagents.registerRootCapacity(parent.agent, 10)
  onTestFinished(unregister)
  const children = await Promise.all(Array.from({ length: 8 }, () => start()))
  expect(ctx.subagents.capacityOf(parent.agent)).toEqual({ globalLimit: 8, rootLimit: 10, effectiveLimit: 8, activeCount: 8 })
  await expect(start()).rejects.toMatchObject({ code: 'ACTIVATION_LIMIT_REACHED' })
  adapter.release.resolve(undefined)
  await Promise.all(children.map(child => child.result))
})

it('counts an unpublished reservation and releases it after Agent creation fails', async () => {
  const { ctx, adapter, parent, start } = await setup()
  const unregister = ctx.subagents.registerRootCapacity(parent.agent, 1)
  onTestFinished(unregister)
  const entered = Promise.withResolvers<undefined>(), fail = Promise.withResolvers<undefined>()
  onTestFinished(() => fail.resolve(undefined))
  const create = vi.spyOn(managerState(ctx).ownerCtx.agents, 'create').mockImplementationOnce(async () => {
    entered.resolve(undefined)
    await fail.promise
    throw new Error('Agent creation failed')
  })
  onTestFinished(() => create.mockRestore())
  const failure = start().catch((error: unknown) => error)
  await entered.promise
  expect(ctx.subagents.capacityOf(parent.agent)).toEqual({ globalLimit: 8, rootLimit: 1, effectiveLimit: 1, activeCount: 1 })
  await expect(start()).rejects.toMatchObject({ code: 'ACTIVATION_LIMIT_REACHED' })
  fail.resolve(undefined)
  expect(await failure).toMatchObject({ message: 'Agent creation failed' })
  create.mockRestore()
  expect(ctx.subagents.capacityOf(parent.agent).activeCount).toBe(0)
  const replacement = await start()
  adapter.release.resolve(undefined)
  await replacement.result
})

it('registers only exact live roots and does not transfer limits to a same-id replacement', async () => {
  const { ctx, parent } = await setup()
  expect(() => ctx.subagents.registerRootCapacity({ ...parent.agent }, 6)).toThrow(expect.objectContaining({ code: 'UNAUTHORIZED' }))
  expect(() => ctx.subagents.capacityOf({ ...parent.agent })).toThrow(expect.objectContaining({ code: 'UNAUTHORIZED' }))
  const unregister = ctx.subagents.registerRootCapacity(parent.agent, 6)
  await parent.dispose()
  expect(() => ctx.subagents.registerRootCapacity(parent.agent, 6)).toThrow(expect.objectContaining({ code: 'UNAUTHORIZED' }))
  const replacement = await ctx.agents.create({ sessionId: parent.agent.id, agentOptions: { provider: 'mock', model: 'mock' } })
  expect(ctx.subagents.capacityOf(replacement.agent)).toEqual({ globalLimit: 8, effectiveLimit: 8, activeCount: 0 })
  unregister()
  expect(ctx.subagents.capacityOf(replacement.agent).effectiveLimit).toBe(8)
})

it.each([0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])('rejects invalid root capacity %s at registration', async (limit) => {
  const { ctx, parent } = await setup()
  expect(() => ctx.subagents.registerRootCapacity(parent.agent, limit)).toThrow(expect.objectContaining({ code: 'INVALID_CAPACITY' }))
  expect(ctx.subagents.capacityOf(parent.agent)).toEqual({ globalLimit: 8, effectiveLimit: 8, activeCount: 0 })
})
