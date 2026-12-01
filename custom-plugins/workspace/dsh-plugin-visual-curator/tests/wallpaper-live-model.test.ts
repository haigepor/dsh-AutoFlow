import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import sharp from 'sharp'
import { z } from 'zod'
import { wallpaperViewSchema } from '../src/shared/wallpaper.ts'
import { serviceFixture } from './helpers/service-fixture.ts'

test('wallpaper model text streams on the exact image request before it settles and rotates on retry', { timeout: 8000 }, async t => {
  const f = await serviceFixture(undefined, { maxProcessTextChars: 12, maxRetryAttempts: 1, retryDelayMs: 0 })
  const signatureArrived = Promise.withResolvers<void>(), sendReasoning = Promise.withResolvers<void>()
  const sendMoreReasoning = Promise.withResolvers<void>()
  const arrived = Promise.withResolvers<void>(), finish = Promise.withResolvers<void>()
  const retryArrived = Promise.withResolvers<void>(), finishRetry = Promise.withResolvers<void>()
  t.after(async () => {
    sendReasoning.resolve()
    sendMoreReasoning.resolve()
    finish.resolve()
    finishRetry.resolve()
    await f.cleanup()
  })
  f.service.config.wallpaper.concurrency = 1
  const files = await Promise.all(['#61826e', '#c2a755'].map(async (background, index) => {
    const name = `original-${index}.png`, path = join(f.root, name)
    await writeFile(path, await sharp({ create: { width: 320, height: 480, channels: 3, background } }).png().toBuffer())
    return { path, name }
  }))
  let requests = 0
  const upstream = f.http.request.bind(f.http)
  f.http.request = async (url, request) => {
    if (!url.startsWith('https://vision.example.test/')) return upstream(url, request)
    requests++
    if (requests === 2) {
      const start = Buffer.from(`data: ${JSON.stringify({ choices: [{ delta: { reasoning_content: 'retry text' } }] })}\n\n`)
      request.onChunk?.(start, 'text/event-stream')
      retryArrived.resolve()
      await finishRetry.promise
      const end = Buffer.from(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'length' }] })}\n\ndata: [DONE]\n\n`)
      request.onChunk?.(end, 'text/event-stream')
      return { status: 200, headers: { 'content-type': 'text/event-stream' }, bytes: Buffer.concat([start, end]) }
    }
    if (requests !== 1) return { status: 400, headers: {}, bytes: Buffer.alloc(0) }
    const chunks = ['<sign', 'ature>', 'opaque-provider-metadata'.repeat(20), '</si', 'gnature>\r', '\n\n0123456789', 'abcdefgh'].map(reasoning_content =>
      Buffer.from(`data: ${JSON.stringify({ choices: [{ delta: { reasoning_content } }] })}\n\n`))
    for (const chunk of chunks.slice(0, 4)) request.onChunk?.(chunk, 'text/event-stream')
    signatureArrived.resolve()
    await sendReasoning.promise
    for (const chunk of chunks.slice(4, 6)) request.onChunk?.(chunk, 'text/event-stream')
    await sendMoreReasoning.promise
    for (const chunk of chunks.slice(6)) request.onChunk?.(chunk, 'text/event-stream')
    arrived.resolve()
    await finish.promise
    const closing = Buffer.from(`data: ${JSON.stringify({ choices: [{ delta: { content: '{' }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`)
    request.onChunk?.(closing, 'text/event-stream')
    return { status: 200, headers: { 'content-type': 'text/event-stream' }, bytes: Buffer.concat([...chunks, closing]) }
  }
  await f.service.initialize()
  const beforeStart = Date.now()
  const { runId } = z.object({ runId: z.string() }).parse(await f.action('direct-crop-start', {
    operationId: 'isolated-live-wallpaper-progress', name: 'Live model progress', source: { kind: 'local', files },
  }))
  await signatureArrived.promise
  const full = wallpaperViewSchema.parse(await f.action('wallpaper-read', { sourceRunId: runId, limit: 2 }))
  const readPage = async (offset: number) => wallpaperViewSchema.parse(await f.action('wallpaper-read', { sourceRunId: runId, offset, limit: 1 }))
  const [request] = f.repository.list('request').filter(request => request.runId === runId && request.state === 'reserved')
  assert.ok(request)
  const { requestId, images } = z.object({ requestId: z.string(), images: z.array(z.object({ role: z.string(), imageVersionId: z.string() })) }).parse(request.data)
  const originalId = images.find(image => image.role === 'wallpaper-original')?.imageVersionId
  const position = full.state.items.findIndex(item => item.originalId === originalId)
  assert.ok(originalId && position >= 0)
  const imageId = full.state.items[position]?.imageVersionId
  assert.ok(imageId)
  const startedAt = full.liveModel?.[imageId]?.startedAt
  assert.ok(startedAt !== undefined && startedAt >= beforeStart && startedAt <= Date.now())
  assert.deepEqual(full.liveModel, { [imageId]: { stage: 'planning', requestId, startedAt, source: { kind: 'vision', reasoning: '' } } })
  const follow = (imageVersionId: string, displayRequestId = requestId, signal = AbortSignal.timeout(5000)) => f.service.followWallpaperModel(new Request('http://127.0.0.1/api/visual-curator/wallpaper-model-stream', {
    method: 'POST', signal, body: JSON.stringify({ operation: 'wallpaper-model-follow', args: { runId, imageVersionId, requestId: displayRequestId } }),
  }))
  assert.equal((await follow('image-in-another-task')).status, 400)
  assert.equal((await follow(imageId, 'stale-request-id')).status, 400)
  const response = await follow(imageId)
  assert.match(response.headers.get('content-type') ?? '', /^text\/event-stream/u)
  const reader = response.body!.getReader()
  const readText = async (stream = reader) => {
    const frame = await stream.read()
    assert.equal(frame.done, false)
    return z.string().parse(JSON.parse(new TextDecoder().decode(frame.value).slice('data: '.length)))
  }
  assert.equal(await readText(), '')
  const slowReader = (await follow(imageId)).body!.getReader()
  const disconnect = new AbortController()
  const temporaryReader = (await follow(imageId, requestId, disconnect.signal)).body!.getReader()
  assert.equal((await temporaryReader.read()).done, false)
  disconnect.abort()
  assert.equal((await temporaryReader.read()).done, true)
  assert.equal(requests, 1)
  sendReasoning.resolve()
  assert.equal(await readText(), '0123456789')
  sendMoreReasoning.resolve()
  await arrived.promise
  assert.equal(await readText(), '6789abcdefgh')
  const requested = await readPage(position), other = await readPage(1 - position)
  assert.notEqual(other.state.items[0]?.imageVersionId, imageId)
  assert.deepEqual(requested.liveModel, { [imageId]: { stage: 'planning', requestId, startedAt, source: { kind: 'vision', reasoning: '6789abcdefgh' } } })
  assert.equal(other.liveModel, undefined)
  finish.resolve()
  assert.equal((await reader.read()).done, true)
  assert.equal(await readText(slowReader), '')
  assert.equal(await readText(slowReader), '6789abcdefgh')
  assert.equal((await slowReader.read()).done, true)
  await retryArrived.promise
  const retried = (await readPage(position)).liveModel?.[imageId]
  assert.ok(retried)
  assert.notEqual(retried.requestId, requestId)
  assert.equal(retried.startedAt, startedAt)
  assert.equal((await follow(imageId)).status, 400)
  const retryReader = (await follow(imageId, retried.requestId)).body!.getReader()
  assert.equal(await readText(retryReader), 'retry text')
  finishRetry.resolve()
  assert.equal((await retryReader.read()).done, true)
  await f.jobs.drain()
  assert.equal((await readPage(0)).liveModel, undefined)
  assert.equal((await readPage(1)).liveModel, undefined)
})
