import { describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { LlmAdapter, type NativeWebSearchRequest, type ToolCallId } from '@deepseek-ai/dsh-llm'
import type { SessionId } from '@deepseek-ai/dsh-session'
import { brandString } from '@deepseek-ai/dsh-brand'
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } from '@deepseek-ai/dsh-agent-loop-testkit'
import { ToolStep } from '@deepseek-ai/dsh-tools/pipeline'
import WebRuntime from '@deepseek-ai/dsh-web'
import * as ToolWeb from '../src/index.ts'

describe('web tool native model routing', () => {
  it('uses the initiating model, records its input before dispatch and keeps source-card metadata', async () => {
    const ctx = new Context(), dispatched = vi.fn()
    try {
      await mountAgentLoopTestDependencies(ctx)
      await ctx.plugin(WebRuntime)
      class NativeAdapter extends LlmAdapter {
        override resolveModel(provider: string, model: string) {
          return Promise.resolve({ provider, id: model, name: model, nativeWebSearch: true })
        }
        override async searchNative(request: NativeWebSearchRequest) {
          request.recordRequest({ api: 'openai-responses', body: { model: request.model, input: request.query, tools: [{ type: 'web_search' }] } })
          expect(session.snapshotEvents().at(-1)?.type).toBe('web/native-search-llm-request')
          dispatched(request.provider, request.model)
          return { content: 'Current result', sources: [{ url: 'https://example.com/current', title: 'Current source' }], truncated: false }
        }
        override stream(): never { throw new Error('The conversation stream is not a search backend') }
      }
      ctx.llm.registerAdapter(['fixture'], new NativeAdapter())
      await ctx.plugin(ToolWeb)
      const loop = await mountAgentLoopTestHarness(ctx)
      const agent = await loop.create(brandString<SessionId>('native-search-fixture'), { provider: 'fixture', model: 'native-model' })
      const session = agent.session
      session.append('turn/start', { turn: 1 })
      session.append('request/context', { provider: 'fixture', model: 'native-model' })
      const signal = new AbortController().signal
      const toolStep = ToolStep.capture(ctx.tools, agent)
      const batch = await ctx.tools.execute({ calls: [{ type: 'tool-call', id: brandString<ToolCallId>('native-search-call'), name: 'web_search',
        arguments: JSON.stringify({ queries: ['current projects'] }) }], agent, toolStep, signal })
      const result = batch.results[0]?.result
      expect(result, JSON.stringify(result)).toMatchObject({ isError: false })
      expect(dispatched).toHaveBeenCalledWith('fixture', 'native-model')
      expect(result).toMatchObject({ isError: false, meta: { sources: [{ url: 'https://example.com/current', title: 'Current source' }] } })
      const recorded = session.snapshotEvents().filter(event => event.type === 'web/native-search-llm-request').map(event => ({ type: event.type, data: event.data }))
      await expect(`${JSON.stringify(recorded, null, 2)}\n`).toMatchFileSnapshot('./expected/native-search-request.expected.json')
    } finally { await ctx.fiber.dispose() }
  })
})
