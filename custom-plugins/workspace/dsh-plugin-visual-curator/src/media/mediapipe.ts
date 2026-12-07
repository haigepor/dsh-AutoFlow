/** MediaPipe runs in an owned headless Chromium process; source pixels and assets stay on loopback. */
import { createHash, randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { InteractiveSegmenter, FilesetResolver } from '@mediapipe/tasks-vision'
import sharp from 'sharp'
import * as z from 'zod'
import type { sourceSegmentationPolicySchema, sourceSegmentationPromptsSchema } from '../shared/segmentation.ts'
import { MediaError } from './errors.ts'

const modelDigest = '38431bc66b883404e8397f74c3579404315b9b52b04a46c6346fe906a7309b03'
const rowSchema = z.strictObject({ entityId: z.string(), width: z.number().int().positive(), height: z.number().int().positive(),
  left: z.number().int().nonnegative(), top: z.number().int().nonnegative(), right: z.number().int().positive(), bottom: z.number().int().positive(),
  foregroundPixels: z.number().int().positive(), segmentMs: z.number().nonnegative() })
const resultSchema = z.strictObject({ loadMs: z.number().nonnegative(), imageMs: z.number().nonnegative(), totalMs: z.number().nonnegative(), rows: z.array(rowSchema) })

/**
 * @param bytes Immutable original pixels, never a thumbnail or generated candidate.
 * @param prompts Automatically selected positive and exclusion pixels for the declared entities.
 * @param policy Explicit local runtime and inference limits frozen by the new task.
 * @param signal Owning workflow cancellation; closes the owned browser process.
 * @returns Original-size candidate masks, their selected-pixel bounds and measured runtime costs; no semantic approval is implied.
 */
export async function segmentWallpaperSource(bytes: Uint8Array, prompts: z.infer<typeof sourceSegmentationPromptsSchema>, policy: Exclude<z.infer<typeof sourceSegmentationPolicySchema>, { version: 'python-efficientvit-sam-l0-v1' }>, signal: AbortSignal) {
  signal.throwIfAborted()
  const { chromium } = await import('playwright-core')
  signal.throwIfAborted()
  const geometry = await sharp(bytes).metadata()
  if (geometry.width * geometry.height > policy.maxPixels) throw new MediaError('source-segmentation-pixel-limit', 'wallpaper-segmentation', false, 'The original exceeds the local segmentation pixel budget.', 'Choose a larger explicit segmentation budget for a new task.')
  const assetRoot = dirname(fileURLToPath(import.meta.resolve('@mediapipe/tasks-vision')))
  const model = await readFile(new URL(import.meta.url.endsWith('.ts') ? '../../assets/models/interactive_segmentation.task' : './assets/models/interactive_segmentation.task', import.meta.url))
  if (createHash('sha256').update(model).digest('hex') !== modelDigest) throw new MediaError('source-segmentation-model-mismatch', 'wallpaper-segmentation', false, 'The local segmentation model does not match its recorded version.', 'Restore the pinned MediaPipe model before starting a new task.')
  const routePrefix = `/` + randomUUID()
  const masks = new Map<number, Buffer>(), scores = new Map<number, Buffer>()
  const assets = new Map([['/vision_bundle.mjs', join(assetRoot, 'vision_bundle.mjs')], ...['vision_wasm_internal.js', 'vision_wasm_internal.wasm', 'vision_wasm_nosimd_internal.js', 'vision_wasm_nosimd_internal.wasm'].map(name => [`/wasm/${name}`, join(assetRoot, 'wasm', name)] as const)])
  const server = createServer((request, response) => {
    response.setHeader('Cross-Origin-Opener-Policy', 'same-origin')
    response.setHeader('Cross-Origin-Embedder-Policy', 'require-corp')
    const pathname = new URL(request.url ?? '/', 'http://127.0.0.1').pathname
    if (!pathname.startsWith(routePrefix + '/')) { response.writeHead(404).end(); return }
    const path = pathname.slice(routePrefix.length)
    const upload = /^\/(mask|score)\/(\d+)$/.exec(path)
    if (request.method === 'POST' && upload && Number(upload[2]) < prompts.length) {
      const chunks: Buffer[] = []
      let size = 0
      request.on('data', (chunk: Buffer) => { size += chunk.length; if (size > policy.maxPixels * 4) request.destroy(); else chunks.push(chunk) })
      request.on('end', () => { (upload[1] === 'score' ? scores : masks).set(Number(upload[2]), Buffer.concat(chunks)); response.end() })
      request.on('error', () => response.destroy())
      return
    }
    if (request.method !== 'GET') { response.writeHead(405).end(); return }
    if (path === '/') { response.setHeader('Content-Type', 'text/html'); response.end('<!doctype html><meta charset="utf-8"><title>Local object masks</title>'); return }
    if (path === '/source') { response.setHeader('Content-Type', 'application/octet-stream'); response.end(bytes); return }
    if (path === '/model') { response.setHeader('Content-Type', 'application/octet-stream'); response.end(model); return }
    const file = assets.get(path)
    if (!file) { response.writeHead(404).end(); return }
    response.setHeader('Content-Type', path.endsWith('.wasm') ? 'application/wasm' : 'text/javascript')
    void readFile(file).then(body => response.end(body), () => response.writeHead(500).end())
  })
  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('The owned segmentation listener has no TCP address.')
  const base = `http://127.0.0.1:${address.port}${routePrefix}`
  const lifetime = AbortSignal.any([signal, AbortSignal.timeout(policy.timeoutMs)])
  let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined
  let closing: Promise<void> | undefined
  const abort = () => { closing = browser?.close(); void closing?.catch(error => error) }
  lifetime.addEventListener('abort', abort, { once: true })
  try {
    browser = await chromium.launch({ ...(policy.executablePath ? { executablePath: policy.executablePath } : policy.browserChannel === 'chromium' ? {} : { channel: policy.browserChannel }), headless: true, chromiumSandbox: true, timeout: policy.timeoutMs })
    lifetime.throwIfAborted()
    const page = await browser.newPage()
    await page.route('**/*', route => route.request().url().startsWith(base + '/') ? route.continue() : route.abort())
    await page.goto(base + `/`)
    const raw = await page.evaluate(async ({ prompts, threshold, base, ownership }) => {
      const started = performance.now()
      const module: { FilesetResolver: typeof FilesetResolver; InteractiveSegmenter: typeof InteractiveSegmenter } = await import(base + '/vision_bundle.mjs')
      const segmenter = await module.InteractiveSegmenter.createFromOptions(await module.FilesetResolver.forVisionTasks(base + '/wasm'), { baseOptions: { modelAssetPath: base + '/model', delegate: 'CPU' } })
      const loaded = performance.now(), image = await createImageBitmap(await (await fetch(base + '/source')).blob())
      segmenter.setImage(image)
      const encoded = performance.now(), rows = []
      try {
        for (const [index, prompt] of prompts.entries()) {
          const before = performance.now()
          const mask = segmenter.segment([...prompt.positive.map(point => ({ brushMode: 1 as const, point: [point], isCompleted: true })), ...prompt.negative.map(point => ({ brushMode: 2 as const, point: [point], isCompleted: true }))])
          try {
            const values = mask.getAsFloat32Array()
            if (ownership) { const posted = await fetch(base + '/score/' + index, { method: 'POST', body: new Uint8Array(new Float32Array(values).buffer) }); if (!posted.ok) throw new Error('The local confidence scores could not be saved.') }
            const pixels = new Uint8ClampedArray(mask.width * mask.height * 4)
            let left = mask.width, top = mask.height, right = 0, bottom = 0, foregroundPixels = 0
            for (const [i, value] of values.entries()) {
              const on = value >= threshold
              if (on) { const x = i % mask.width, y = Math.floor(i / mask.width); left = Math.min(left, x); top = Math.min(top, y); right = Math.max(right, x + 1); bottom = Math.max(bottom, y + 1); foregroundPixels++ }
              pixels[i * 4] = pixels[i * 4 + 1] = pixels[i * 4 + 2] = on ? 255 : 0; pixels[i * 4 + 3] = 255
            }
            const canvas = document.createElement('canvas'); canvas.width = mask.width; canvas.height = mask.height
            const context = canvas.getContext('2d')
            if (!context) throw new Error('The segmentation mask canvas is unavailable.')
            context.putImageData(new ImageData(pixels, mask.width, mask.height), 0, 0)
            const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(value => value ? resolve(value) : reject(new Error('The segmentation mask could not be encoded.')), 'image/png'))
            const uploaded = await fetch(base + '/mask/' + index, { method: 'POST', body: blob })
            if (!uploaded.ok) throw new Error('The local segmentation mask could not be saved.')
            rows.push({ entityId: prompt.entityId, width: mask.width, height: mask.height, left, top, right, bottom, foregroundPixels, segmentMs: performance.now() - before })
          } finally { mask.close() }
        }
      } finally { segmenter.close(); image.close() }
      return { loadMs: loaded - started, imageMs: encoded - loaded, totalMs: performance.now() - started, rows }
    }, { prompts, threshold: policy.threshold, base, ownership: policy.version === 'mediapipe-interactive-v3' && !!policy.ownership })
    const result = resultSchema.extend({ rows: z.array(rowSchema).length(prompts.length) }).parse(raw)
    const confidenceMaps = policy.version === 'mediapipe-interactive-v3' && policy.ownership ? result.rows.map((row, index) => {
      const confidence = scores.get(index)
      if (confidence?.byteLength !== row.width * row.height * 4) throw new MediaError('source-segmentation-invalid-mask', 'wallpaper-segmentation', false, 'The local confidence map is missing or has different source dimensions.', 'Keep the source and segmentation evidence.')
      return { entityId: row.entityId, confidence: new Float32Array(new Uint8Array(confidence).buffer) }
    }) : undefined
    return { ...result, confidenceMaps, modelSha256: modelDigest, runtimeVersion: '1.2.3' as const, masks: result.rows.map((row, index) => {
      const bytes = masks.get(index), prompt = prompts[index]
      if (!prompt || prompt.entityId !== row.entityId || !bytes || row.width !== geometry.width || row.height !== geometry.height) throw new MediaError('source-segmentation-invalid-mask', 'wallpaper-segmentation', false, 'A local object mask is missing or uses different source dimensions.', 'Keep the original and inspect the segmentation evidence.')
      return { ...row, prompt, bytes, rect: { x: row.left / row.width, y: row.top / row.height, width: (row.right - row.left) / row.width, height: (row.bottom - row.top) / row.height } }
    }) }
  } catch (error) {
    signal.throwIfAborted()
    if (error instanceof MediaError) throw error
    throw new MediaError('source-segmentation-unavailable', 'wallpaper-segmentation', false, 'Local MediaPipe segmentation did not complete.', 'Inspect the pinned model, browser runtime and saved task; no model-coordinate fallback was performed.', { modelOutput: null, issues: [lifetime.aborted ? 'local-timeout' : error instanceof Error ? error.message : String(error)] })
  } finally {
    lifetime.removeEventListener('abort', abort)
    try { await (closing ?? browser?.close()) }
    finally { server.closeAllConnections(); await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())) }
  }
}
