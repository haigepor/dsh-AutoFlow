import { afterEach, expect, it, vi } from 'vitest'
import { LlmError } from '@deepseek-ai/dsh-llm'
import { adapter, server } from './helpers.ts'
const cleanup: (() => Promise<void>)[] = []
afterEach(async () => { while (cleanup.length) await cleanup.pop()!() })

it('uses the selected DeepSeek model and its chat credential for native search', async () => {
  const http = await server((response) => {
    response.setHeader('content-type', 'application/json')
    response.end(JSON.stringify({ content: [{ type: 'web_search_tool_result', tool_use_id: 's1', content: [
      { type: 'web_search_result', url: 'https://example.com/current', title: 'Current source', encrypted_content: 'fixture' },
    ] }] }))
  })
  cleanup.push(() => http.close())
  const llm = adapter({ baseURL: http.url, models: [{ id: 'deepseek-v4.1-flash' }] })
  const recorded: unknown[] = []
  const result = await llm.searchNative({ provider: 'deepseek-official', model: 'deepseek-v4.1-flash', query: 'current projects', maxResults: 2,
    signal: new AbortController().signal, recordRequest: (request) => { expect(http.requests).toHaveLength(0); recorded.push(request) } })
  expect(http.requests[0]).toMatchObject({ headers: { 'x-api-key': 'test-key' }, body: { model: 'deepseek-v4.1-flash', tools: [{ type: 'web_search_20250305', name: 'web_search' }] } })
  expect(result.sources).toMatchObject([{ url: 'https://example.com/current', title: 'Current source' }])
  expect(recorded).toHaveLength(1)
})

it('ends an in-flight native search when its captured credential is withdrawn', async () => {
  const connected = Promise.withResolvers<undefined>()
  const stopped = Promise.withResolvers<undefined>()
  const http = await server((response) => {
    response.once('close', () => { stopped.resolve(undefined) })
    connected.resolve(undefined)
  })
  cleanup.push(() => http.close())
  const withdrawn = new AbortController()
  const onRequestError = vi.fn(async (error: unknown) => new LlmError('credential withdrawn', 'ACCOUNT_SIGN_IN_REQUIRED', { cause: error }))
  const llm = adapter({ baseURL: http.url, models: [{ id: 'deepseek-v4.1-flash' }] }, {
    resolveAuth: () => Promise.resolve({ headers: { 'x-api-key': 'test-key' }, revoked: withdrawn.signal, onRequestError }),
  })
  const search = llm.searchNative({ provider: 'deepseek-official', model: 'deepseek-v4.1-flash', query: 'current projects', maxResults: 2,
    signal: new AbortController().signal, recordRequest: () => {} })
  const failed = expect(search).rejects.toMatchObject({ code: 'ACCOUNT_SIGN_IN_REQUIRED', message: 'credential withdrawn' })
  await connected.promise
  withdrawn.abort()
  await failed
  await stopped.promise
  expect(onRequestError).toHaveBeenCalledExactlyOnceWith(withdrawn.signal.reason)
})

it('preserves a native-search provider failure when its credential error callback rejects', async () => {
  const http = await server((response) => {
    response.statusCode = 401
    response.setHeader('content-type', 'application/json')
    response.end(JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: 'Invalid fixture credential' } }))
  })
  cleanup.push(() => http.close())
  const llm = adapter({ baseURL: http.url, models: [{ id: 'deepseek-v4.1-flash' }] }, {
    resolveAuth: () => Promise.resolve({ headers: { 'x-api-key': 'test-key' },
      onRequestError: async () => { throw new Error('credential storage unavailable') },
    }),
  })
  await expect(llm.searchNative({ provider: 'deepseek-official', model: 'deepseek-v4.1-flash', query: 'current projects', maxResults: 2,
    signal: new AbortController().signal, recordRequest: () => {} })).rejects.toMatchObject({ code: 'AUTH', failure: { status: 401 } })
})
