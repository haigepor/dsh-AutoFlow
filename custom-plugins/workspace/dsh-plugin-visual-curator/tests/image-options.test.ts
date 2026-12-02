/** Image source selection must not await an unrelated provider's remote catalog. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { Context } from '@deepseek-ai/cordis'
import LlmRuntime from '@deepseek-ai/dsh-llm'
import { z } from 'zod'
import { LocalAttachmentStore } from '@deepseek-ai/dsh-attachment-local'
import { CuratorService } from '../src/host/service.ts'
import { storageFixture } from './helpers/storage-fixture.ts'
import { serviceFixture } from './helpers/service-fixture.ts'

test('Codex image options do not query or wait for the unselected API provider', async () => {
  const f = await serviceFixture(), ctx = new Context(), llm = new LlmRuntime(ctx)
  const gate = Promise.withResolvers<void>(), calls: string[] = []
  const dispose = ['autoflow-codex', 'visual-curator-openai'].map(provider => llm.registerImageProvider(provider, {
    async listModels() { calls.push(provider); if (provider === 'visual-curator-openai') await gate.promise; return [{ id: 'fixture-image', name: 'Fixture image' }] },
    async listSources() { return [{ id: 'local-account', name: 'Local account', available: true }] },
    async generate() { throw new Error('Image discovery must never generate images') },
  }))
  await f.service.initialize(); f.host.llm = llm
  let ready = false
  const pending = f.action('wallpaper-options', { provider: 'autoflow-codex' }).then(value => { ready = true; return value })
  try {
    await setImmediate()
    assert.equal(ready, true, 'The selected local catalog must resolve while the other provider is blocked')
    assert.deepEqual(calls, ['autoflow-codex'])
    const result = z.object({ models: z.array(z.object({ id: z.string() })), providers: z.array(z.object({ id: z.string() })) }).parse(await pending)
    assert.deepEqual(result.models.map(model => model.id), ['fixture-image'])
    assert.deepEqual(result.providers.map(provider => provider.id), ['autoflow-codex', 'visual-curator-openai'])
    gate.resolve(); calls.length = 0
    await f.action('wallpaper-options', { operationId: 'existing-reader' })
    assert.deepEqual(calls.sort(), ['autoflow-codex', 'visual-curator-openai'], 'Existing full-catalog consumers retain both providers')
    calls.length = 0
    await f.action('wallpaper-options', { provider: 'visual-curator-openai' })
    assert.deepEqual(calls, ['visual-curator-openai'])
  } finally { gate.resolve(); await pending; dispose.forEach(close => close()); await ctx.fiber.dispose(); await f.cleanup() }
})

test('wallpaper options reuse the official catalog failure and job preflight refreshes the same credential', async t => {
  const storage = await storageFixture(), fixture = await serviceFixture(storage.root)
  const ctx = new Context(), llm = new LlmRuntime(ctx)
  const attachments = new LocalAttachmentStore(ctx, { dshHome: storage.root })
  const profile = { id: 'key', label: 'Selected key', credentialRef: 'VISUAL_CURATOR_IMAGE_ONE' }
  const host = { ...fixture.host, llm, attachments, storageDomain: storage.facility, credentials: { ...fixture.host.credentials, resolve: async () => ({ value: 'test-secret', source: 'fixture' }) } }
  const service = new CuratorService(host, { ...fixture.service.config, imageSources: { apiKeys: [profile] } }, { providers: fixture.providers })
  const route = 'visual-curator-openai'
  let requests = 0
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    assert.equal(url, 'https://api.openai.com/v1/models')
    return ++requests === 1 ? new Response(null, { status: 503 }) : Response.json({ data: [{ id: 'gpt-image-2' }] })
  })
  const projection = z.object({ providers: z.array(z.object({ id: z.string(), sources: z.array(z.object({ modelError: z.string().optional(), models: z.array(z.object({ id: z.string() })) })) })) })
  const read = async () => projection.parse(await service.action({ operation: 'wallpaper-options', args: { provider: route } }, fixture.actor, new AbortController().signal)).providers.find(provider => provider.id === route)?.sources[0]
  try {
    await service.initialize()
    assert.equal((await read())?.modelError, 'IMAGE_MODEL_CATALOG_FAILED')
    assert.equal((await read())?.modelError, 'IMAGE_MODEL_CATALOG_FAILED')
    assert.equal(requests, 1)
    assert.equal((await llm.listImageSources(route))[0]?.models?.[0]?.id, 'gpt-image-2')
    assert.deepEqual((await read())?.models, [{ id: 'gpt-image-2' }])
    assert.equal(requests, 2)
  } finally { await service.dispose(); await fixture.cleanup(); await ctx.fiber.dispose(); await storage.cleanup() }
})
