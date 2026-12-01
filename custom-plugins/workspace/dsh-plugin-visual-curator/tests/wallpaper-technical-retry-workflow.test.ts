/** Real service admission and image-provider receipts bound malformed-canvas replacements. */
import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import sharp from 'sharp'
import { z } from 'zod'
import { Context } from '@deepseek-ai/cordis'
import LlmRuntime, { LlmError, type ImageGenerationTask } from '@deepseek-ai/dsh-llm'
import { brandString } from '@deepseek-ai/dsh-brand'
import LocalAttachmentStore from '../../../../packages/attachment/attachment-local/src/index.ts'
import { dataOf } from '../src/host/runtime.ts'
import { wallpaperGenerationCount, wallpaperReviewKeys, wallpaperStateSchema } from '../src/shared/wallpaper.ts'
import { serviceFixture, useHistoricalWallpaperCpu } from './helpers/service-fixture.ts'
import { wallpaperFixtureResponse } from './helpers/wallpaper-response.ts'

for (const mode of ['once', 'always', 'disabled', 'preview-once'] as const) test(`malformed canvas ${mode} retains physical calls and bounds its technical replacement`, async () => {
  const f = await serviceFixture(), context = new Context(), llm = new LlmRuntime(context), attachments = new LocalAttachmentStore(context, { dshHome: f.root })
  useHistoricalWallpaperCpu(f)
  f.host.llm = llm; f.host.attachments = attachments
  Object.assign(f.service.config.wallpaper, { imageProvider: 'autoflow-codex', imageModel: 'fixture-canvas', maxEditsPerImage: 1, maxReworks: 0, maxTechnicalGenerationRetries: mode === 'disabled' ? 0 : 1 })
  const tasks = new Map<string, ImageGenerationTask>()
  let calls = 0, reviews = 0
  context.effect(() => llm.registerImageProvider('autoflow-codex', {
    async listModels() { return [{ id: 'fixture-canvas', name: 'Fixture canvas' }] },
    async listSources() { return [{ id: 'fixture-account', name: 'Fixture account', available: true, models: [{ id: 'fixture-canvas', name: 'Fixture canvas' }] }] },
    async generate() { throw new Error('Use the recoverable image interface.') },
    async get(handle) { const task = tasks.get(handle.id); if (!task) throw new LlmError('No accepted fixture operation.', 'IMAGE_GENERATION_NOT_FOUND'); return task },
    async start(request) {
      assert.equal(tasks.has(request.id), false)
      assert.equal(request.size, '1872x3328')
      if (mode !== 'preview-once') assert.equal(request.references.length, 3, 'Aspect retries preserve the positioned-canvas reference protocol.')
      if (mode === 'preview-once') {
        assert.ok(request.mask)
        const chunks: Uint8Array[] = []
        for await (const chunk of attachments.readFileStream(request.mask)) chunks.push(chunk)
        const mask = await sharp(Buffer.concat(chunks)).metadata()
        assert.equal(mask.width, request.references[0]?.width)
        assert.equal(mask.height, request.references[0]?.height)
      }
      calls++
      const malformed = mode === 'always' || mode === 'disabled' || calls === 1
      const bytes = await sharp({ create: { width: malformed ? 701 : 1872, height: malformed ? 2243 : 3328, channels: 3, background: '#587181' } }).png().toBuffer()
      const original = await attachments.saveFile({ data: bytes, name: 'provider-original.png' })
      const [preview] = await attachments.saveImages([{ data: bytes, mediaType: 'image/png' }]); assert.ok(preview)
      const task: ImageGenerationTask = { id: request.id, provider: request.provider, model: request.model, taskId: brandString<import('@deepseek-ai/dsh-llm').ImageGenerationTaskId>(`fixture-${calls}`), state: 'succeeded', images: [{ original, preview }] }
      tasks.set(request.id, task)
      return task
    },
  }))
  const send = f.http.request.bind(f.http)
  f.http.request = async (url, request) => {
    if (!url.startsWith('https://vision.example.test')) return send(url, request)
    const envelope = z.object({ messages: z.array(z.object({ role: z.string(), content: z.union([z.string(), z.array(z.object({ text: z.string().optional() }))]) })) }).parse(JSON.parse(Buffer.from(request.body ?? []).toString('utf8')))
    const content = envelope.messages.find(message => message.role === 'user')?.content; assert.ok(Array.isArray(content))
    const descriptor = JSON.parse(content[0]?.text ?? '{}')
    const input = z.object({ input: z.object({ operation: z.string(), images: z.array(z.object({ imageVersionId: z.string(), role: z.string() })) }) }).parse(descriptor).input
    const source = input.images.find(image => image.role === 'wallpaper-original'); assert.ok(source)
    const output = input.images.find(image => image.role === 'actual-wallpaper')
    const plan = { version: 1, imageVersionId: source.imageVersionId, mode: 'single', subject: 'Isolated motorcycle-shaped subject', evidence: 'Scripted evidence for service execution only.', priorities: ['Keep the subject native pixels.'], anchors: ['Continuous sea horizon.'], truncations: [], uncertainties: [], regions: [{ name: 'Vehicle', role: 'subject', rect: { x: 0.1, y: 0.2, width: 0.8, height: 0.7 } }, { name: 'Tank', role: 'critical', rect: { x: 0.4, y: 0.4, width: 0.2, height: 0.1 } }], reason: 'Use the complete available safe area.', editPrompt: 'Continue the original sea and overcast sky without a rectangular transition; retain the tank and wheels.' }
    if (input.operation === 'wallpaper-review') reviews++
    const result = input.operation === 'wallpaper-plan' ? plan : { reviewVersion: 'wallpaper-review-source-v1', subject: plan.subject,
      checks: Object.fromEntries([...wallpaperReviewKeys, 'clarity'].map(key => [key, { result: 'satisfied', reason: 'Scripted fixture pixels.' }])), issues: [], styleResults: [],
      subjectIntegrity: { mode: 'single', source: { extent: 'complete', reason: 'Complete original.', imageVersionId: source.imageVersionId }, output: { extent: 'complete', reason: 'Complete output.', imageVersionId: output?.imageVersionId }, task: { result: 'satisfied', reason: 'Fixture output.' } } }
    return { status: 200, headers: { 'content-type': 'application/json' }, bytes: Buffer.from(JSON.stringify({ choices: [{ message: { content: JSON.stringify(wallpaperFixtureResponse(descriptor, result, f.repository.list('imageVersion'))) }, finish_reason: 'stop' }] })) }
  }
  try {
    const path = join(f.root, 'source.png')
    await writeFile(path, await sharp({ create: { width: 2400, height: 1800, channels: 3, background: '#587181' } }).png().toBuffer())
    await f.service.initialize()
    const receipt = z.object({ runId: z.string() }).parse(await f.action('direct-crop-start', { operationId: 'technical-retry', name: 'Technical canvas replacement', source: { kind: 'local', files: [{ path, name: 'source.png' }] }, ...(mode === 'preview-once' ? { expansionTest: true, imageRoute: { imageProvider: 'autoflow-codex', imageSourceId: 'fixture-account', imageModel: 'fixture-canvas' } } : {}) }))
    await f.jobs.drain()
    const item = wallpaperStateSchema.parse(dataOf(f.domain.require('run', receipt.runId)).checkpoint.wallpaper).items[0]; assert.ok(item)
    assert.equal(item.status, mode === 'once' ? 'passed' : mode === 'preview-once' ? 'expansion-ready' : 'needs-review', JSON.stringify({ error: item.errorCode, reason: item.reason, diagnostics: f.repository.list('request').map(request => z.object({ diagnostics: z.object({ issues: z.array(z.string()) }).optional() }).parse(request.data).diagnostics) }))
    assert.equal(calls, mode === 'disabled' ? 1 : 2)
    assert.equal(item.edits, calls)
    assert.equal(wallpaperGenerationCount(item), calls)
    assert.equal(reviews, mode === 'once' ? 1 : 0)
    assert.deepEqual(item.attempts[0]?.generationFramingFailure, { code: 'canvas-aspect-mismatch', width: 701, height: 2243 })
    assert.equal(item.attempts[0]?.generationAlignment, undefined, 'Wrong-aspect canvases stop before alignment and preview rendering.')
    if (mode !== 'disabled') assert.equal(item.attempts[1]?.technicalRetryOf, 1)
    if (mode === 'always' || mode === 'disabled') assert.equal(item.reason, 'technical-retry-limit')
  } finally { await f.cleanup(); await context.fiber.dispose() }
})
