/** Local Python EfficientViT-SAM-L0 ONNX segmentation bridge backed by python/visual-segmentation. */
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'
import * as z from 'zod'
import type { sourceSegmentationPolicySchema, sourceSegmentationPromptsSchema } from '../shared/segmentation.ts'
import type { NormalizedRect } from '../shared/wallpaper-validation-diagnostics.ts'
import { MediaError } from './errors.ts'

/** Frozen Python EfficientViT-SAM-L0 local segmentation policy. */
export type PythonL0SegmentationPolicy = Extract<z.infer<typeof sourceSegmentationPolicySchema>, { version: 'python-efficientvit-sam-l0-v1' }>

const preflightResultSchema = z.strictObject({
  status: z.literal('ok'),
  runtimeVersion: z.literal('python-l0-v1'),
  onnxruntimeVersion: z.string().min(1),
  numpyVersion: z.string().min(1),
  modelSha256: z.string().regex(/^[0-9a-f]{64}$/),
  encoderSha256: z.string().regex(/^[0-9a-f]{64}$/),
  decoderSha256: z.string().regex(/^[0-9a-f]{64}$/),
})

const segmentRowSchema = z.strictObject({
  entityId: z.string().min(1),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  bboxHalfOpenPixels: z.tuple([z.number().int().nonnegative(), z.number().int().nonnegative(), z.number().int().positive(), z.number().int().positive()]).nullable(),
  foregroundPixels: z.number().int().nonnegative(),
  maskPath: z.string().min(1),
  originalColorPath: z.string().nullable(),
  overlayPath: z.string().nullable(),
  maskPixelsSha256: z.string().regex(/^[0-9a-f]{64}$/),
  score: z.number().finite(),
  encoderCacheHit: z.boolean(),
  roi: z.tuple([z.number().int().nonnegative(), z.number().int().nonnegative(), z.number().int().positive(), z.number().int().positive()]),
  segmentMs: z.number().nonnegative(),
})

const segmentResultSchema = z.strictObject({
  status: z.literal('completed'),
  version: z.literal('python-l0-segment-v1'),
  runtime: z.literal('python'),
  runtimeVersion: z.literal('python-l0-v1'),
  onnxruntimeVersion: z.string().min(1),
  modelSha256: z.string().regex(/^[0-9a-f]{64}$/),
  loadMs: z.number().nonnegative(),
  imageMs: z.number().nonnegative(),
  totalMs: z.number().nonnegative(),
  encodedRoiCount: z.number().int().nonnegative(),
  rows: z.array(segmentRowSchema),
})

const failureReceiptSchema = z.object({
  status: z.literal('failed'),
  errorType: z.string().optional(),
  message: z.string(),
})

/** Map a normalized [0, 1] prompt coordinate to an EXIF-oriented original-image integer pixel.
 * Uses the exact same floor-and-clamp rule as wallpaperMaskPointChecks and wallpaperMaskAuditViews.
 * @param point Normalized coordinate in [0, 1].
 * @param width Original image pixel width.
 * @param height Original image pixel height.
 * @returns Integer pixel [x, y] with 0 <= x < width and 0 <= y < height.
 */
export function normalizedPointToSourcePixel(point: { x: number; y: number }, width: number, height: number): [number, number] {
  const x = Math.min(width - 1, Math.max(0, Math.floor(point.x * width)))
  const y = Math.min(height - 1, Math.max(0, Math.floor(point.y * height)))
  return [x, y]
}

/** Derive continuous original-image box bounds and a padded integer half-open ROI that encloses all prompt pixels.
 * @param rect Optional declared normalized entity rectangle; falls back to the tight prompt bounding box when absent.
 * @param positivePixels Positive original-image integer pixels.
 * @param negativePixels Negative original-image integer pixels.
 * @param width Original image pixel width.
 * @param height Original image pixel height.
 * @param paddingRatio Context padding fraction relative to the entity's long side.
 * @returns Continuous box [x0, y0, x1, y1] and integer half-open ROI [rx0, ry0, rx1, ry1] inside [0, width] x [0, height].
 */
export function computeEntityBoxAndRoi(
  rect: NormalizedRect | undefined,
  positivePixels: readonly [number, number][],
  negativePixels: readonly [number, number][],
  width: number,
  height: number,
  paddingRatio: number,
): { box: [number, number, number, number]; roi: [number, number, number, number] } {
  const allPoints = [...positivePixels, ...negativePixels]
  let bx0: number
  let by0: number
  let bx1: number
  let by1: number
  if (rect) {
    bx0 = Math.max(0, Math.min(width - 1, rect.x * width))
    by0 = Math.max(0, Math.min(height - 1, rect.y * height))
    bx1 = Math.max(bx0 + 1, Math.min(width, (rect.x + rect.width) * width))
    by1 = Math.max(by0 + 1, Math.min(height, (rect.y + rect.height) * height))
  } else {
    const xs = positivePixels.map(point => point[0])
    const ys = positivePixels.map(point => point[1])
    bx0 = Math.min(...xs)
    by0 = Math.min(...ys)
    bx1 = Math.min(width, Math.max(...xs) + 1)
    by1 = Math.min(height, Math.max(...ys) + 1)
  }
  const pad = Math.round(Math.max(bx1 - bx0, by1 - by0) * paddingRatio)
  const minX = allPoints.reduce((acc, point) => Math.min(acc, point[0]), Math.floor(bx0))
  const minY = allPoints.reduce((acc, point) => Math.min(acc, point[1]), Math.floor(by0))
  const maxX = allPoints.reduce((acc, point) => Math.max(acc, point[0] + 1), Math.ceil(bx1))
  const maxY = allPoints.reduce((acc, point) => Math.max(acc, point[1] + 1), Math.ceil(by1))
  const rx0 = Math.max(0, minX - pad)
  const ry0 = Math.max(0, minY - pad)
  const rx1 = Math.min(width, Math.max(rx0 + 1, maxX + pad))
  const ry1 = Math.min(height, Math.max(ry0 + 1, maxY + pad))
  return { box: [bx0, by0, bx1, by1], roi: [rx0, ry0, rx1, ry1] }
}

/** Resolve the repository's python/visual-segmentation root, failing loud when the module is missing.
 * @param configuredRoot Optional explicit directory overriding automatic workspace discovery.
 * @returns Absolute directory containing `dsh_visual_segmentation/__main__.py`.
 */
export function resolvePythonSegmentationModuleRoot(configuredRoot?: string): string {
  const candidates = configuredRoot
    ? [resolve(configuredRoot)]
    : [
        resolve(fileURLToPath(new URL('../../../../../python/visual-segmentation', import.meta.url))),
        resolve(fileURLToPath(new URL('../../../../python/visual-segmentation', import.meta.url))),
        resolve(process.cwd(), 'python/visual-segmentation'),
      ]
  for (const candidate of candidates) {
    if (existsSync(join(candidate, 'dsh_visual_segmentation', '__main__.py'))) return candidate
  }
  throw new MediaError(
    'source-segmentation-unavailable',
    'wallpaper-segmentation',
    false,
    'The python/visual-segmentation module could not be located.',
    'Configure sourceSegmentation.moduleRoot or ensure python/visual-segmentation exists in the workspace.',
  )
}

async function runPythonCommand(
  executable: string,
  args: readonly string[],
  cwd: string,
  timeoutMs: number,
  signal: AbortSignal,
): Promise<{ code: number; stdout: string; stderr: string; timedOut: boolean }> {
  signal.throwIfAborted()
  const lifetime = AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)])
  return await new Promise((resolveRun, rejectRun) => {
    const child = spawn(executable, [...args], {
      cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    })
    let stdout = ''
    let stderr = ''
    let settled = false
    const onAbort = () => {
      if (!child.killed) child.kill('SIGTERM')
    }
    lifetime.addEventListener('abort', onAbort, { once: true })
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => { stdout += chunk })
    child.stderr.on('data', (chunk: string) => { stderr += chunk })
    child.once('error', error => {
      if (settled) return
      settled = true
      lifetime.removeEventListener('abort', onAbort)
      rejectRun(error)
    })
    child.once('close', code => {
      if (settled) return
      settled = true
      lifetime.removeEventListener('abort', onAbort)
      resolveRun({ code: code ?? 1, stdout, stderr, timedOut: lifetime.aborted && !signal.aborted })
    })
  })
}

function modelsPayload(policy: PythonL0SegmentationPolicy) {
  return {
    encoder: resolve(policy.encoderPath),
    encoderSha256: policy.encoderSha256,
    decoder: resolve(policy.decoderPath),
    decoderSha256: policy.decoderSha256,
    ...(policy.windowsDllDirectory ? { windowsDllDirectory: resolve(policy.windowsDllDirectory) } : {}),
  }
}

/** Verify Python runtime imports, optional Windows DLLs and pinned L0 ONNX weight digests without running inference.
 * @param policy Explicit Python EfficientViT-SAM-L0 configuration.
 * @param signal Cancellation signal bound to the caller lifetime.
 * @returns Verified runtime versions and combined model SHA-256 digest.
 */
export async function preflightPythonL0Segmentation(
  policy: PythonL0SegmentationPolicy,
  signal: AbortSignal,
): Promise<z.infer<typeof preflightResultSchema>> {
  signal.throwIfAborted()
  const moduleRoot = resolvePythonSegmentationModuleRoot(policy.moduleRoot)
  const workDir = await mkdtemp(join(tmpdir(), 'dsh-l0-preflight-'))
  try {
    const reqPath = join(workDir, 'preflight.json')
    await writeFile(reqPath, JSON.stringify({ models: modelsPayload(policy) }, null, 2) + '\n', 'utf8')
    const run = await runPythonCommand(
      policy.pythonExecutable,
      ['-B', '-X', 'utf8', '-m', 'dsh_visual_segmentation', 'preflight', '--request', reqPath],
      moduleRoot,
      policy.timeoutMs,
      signal,
    )
    signal.throwIfAborted()
    if (run.code !== 0) {
      const detail = run.stderr.trim() || (run.timedOut ? 'local-timeout' : `exit-${run.code}`)
      const isDigest = /digest mismatch|does not exist/i.test(detail)
      throw new MediaError(
        isDigest ? 'source-segmentation-model-mismatch' : 'source-segmentation-unavailable',
        'wallpaper-segmentation',
        false,
        isDigest
          ? 'The configured Python L0 model files are missing or do not match their pinned SHA-256 digests.'
          : 'Python EfficientViT-SAM-L0 preflight failed.',
        'Verify pythonExecutable, windowsDllDirectory and pinned L0 ONNX weights before starting a task.',
        { modelOutput: null, issues: [detail] },
      )
    }
    return preflightResultSchema.parse(JSON.parse(run.stdout.trim()))
  } finally {
    await rm(workDir, { recursive: true, force: true })
  }
}

/** Run local Python EfficientViT-SAM-L0 ONNX segmentation on immutable original pixels.
 * @param bytes Immutable EXIF-oriented original image bytes.
 * @param prompts Frozen positive and exclusion normalized points per entity.
 * @param boxes Optional entity bounding rectangles in normalized source coordinates.
 * @param policy Frozen Python EfficientViT-SAM-L0 policy with pinned SHA-256 digests.
 * @param signal Owning workflow cancellation signal; terminates the child Python process on abort.
 * @returns Original-size binary candidate masks, pixel digests, scores and measured timings; no semantic approval is implied.
 */
export async function segmentWallpaperSourcePythonL0(
  bytes: Uint8Array,
  prompts: z.infer<typeof sourceSegmentationPromptsSchema>,
  boxes: ReadonlyMap<string, NormalizedRect> | undefined,
  policy: PythonL0SegmentationPolicy,
  signal: AbortSignal,
) {
  signal.throwIfAborted()
  const geometry = await sharp(bytes).metadata()
  if (!geometry.width || !geometry.height) {
    throw new MediaError('source-segmentation-invalid-mask', 'wallpaper-segmentation', false, 'The original image dimensions could not be decoded.', 'Keep the original image and inspect its format.')
  }
  if (geometry.width * geometry.height > policy.maxPixels) {
    throw new MediaError('source-segmentation-pixel-limit', 'wallpaper-segmentation', false, 'The original exceeds the local segmentation pixel budget.', 'Choose a larger explicit segmentation budget for a new task.')
  }
  const moduleRoot = resolvePythonSegmentationModuleRoot(policy.moduleRoot)
  const workDir = await mkdtemp(join(tmpdir(), 'dsh-l0-segment-'))
  try {
    const sourcePath = join(workDir, 'source.img')
    await writeFile(sourcePath, bytes)
    const sourceSha256 = createHash('sha256').update(bytes).digest('hex')
    const pythonPrompts = prompts.map(prompt => {
      const positivePixels = prompt.positive.map(point => normalizedPointToSourcePixel(point, geometry.width, geometry.height))
      const negativePixels = prompt.negative.map(point => normalizedPointToSourcePixel(point, geometry.width, geometry.height))
      const { box, roi } = computeEntityBoxAndRoi(
        boxes?.get(prompt.entityId),
        positivePixels,
        negativePixels,
        geometry.width,
        geometry.height,
        policy.roiPaddingRatio,
      )
      return { entityId: prompt.entityId, positivePixels, negativePixels, box, roi }
    })
    const requestPayload = {
      version: 'python-l0-segment-v1',
      threads: policy.threads,
      models: modelsPayload(policy),
      source: { path: sourcePath, sha256: sourceSha256, width: geometry.width, height: geometry.height },
      prompts: pythonPrompts,
      exportOriginalColor: false,
      exportOverlay: false,
    }
    const reqPath = join(workDir, 'request.json')
    const outDir = join(workDir, 'out')
    await writeFile(reqPath, JSON.stringify(requestPayload, null, 2) + '\n', 'utf8')
    const run = await runPythonCommand(
      policy.pythonExecutable,
      ['-B', '-X', 'utf8', '-m', 'dsh_visual_segmentation', 'segment', '--request', reqPath, '--output', outDir],
      moduleRoot,
      policy.timeoutMs,
      signal,
    )
    signal.throwIfAborted()
    if (run.code !== 0) {
      let detail = run.stderr.trim() || (run.timedOut ? 'local-timeout' : `exit-${run.code}`)
      const failurePath = join(outDir, 'failure.json')
      if (existsSync(failurePath)) {
        try {
          const parsedFailure = failureReceiptSchema.parse(JSON.parse(await readFile(failurePath, 'utf8')))
          detail = parsedFailure.message
        } catch (_parseError) { /* Keep raw stderr when failure.json is incomplete. */ }
      }
      const isDigest = /digest mismatch|does not exist/i.test(detail)
      throw new MediaError(
        isDigest ? 'source-segmentation-model-mismatch' : 'source-segmentation-unavailable',
        'wallpaper-segmentation',
        false,
        isDigest
          ? 'The local Python L0 model does not match its recorded version or path.'
          : 'Local Python EfficientViT-SAM-L0 segmentation did not complete.',
        'Inspect the pinned L0 weights, Python runtime and saved task; no model-coordinate fallback was performed.',
        { modelOutput: null, issues: [detail] },
      )
    }
    const result = segmentResultSchema.extend({ rows: z.array(segmentRowSchema).length(prompts.length) }).parse(
      JSON.parse(await readFile(join(outDir, 'result.json'), 'utf8')),
    )
    const masks = await Promise.all(result.rows.map(async (row, index) => {
      const prompt = prompts[index]
      if (!prompt || prompt.entityId !== row.entityId || row.width !== geometry.width || row.height !== geometry.height || !row.bboxHalfOpenPixels || row.foregroundPixels <= 0) {
        throw new MediaError(
          'source-segmentation-invalid-mask',
          'wallpaper-segmentation',
          false,
          'A local Python L0 object mask is empty, missing or uses different source dimensions.',
          'Keep the original and inspect the segmentation evidence.',
        )
      }
      const maskBytes = await readFile(row.maskPath)
      const [left, top, right, bottom] = row.bboxHalfOpenPixels
      return {
        entityId: row.entityId,
        width: row.width,
        height: row.height,
        left,
        top,
        right,
        bottom,
        foregroundPixels: row.foregroundPixels,
        segmentMs: row.segmentMs,
        maskPixelsSha256: row.maskPixelsSha256,
        score: row.score,
        encoderCacheHit: row.encoderCacheHit,
        prompt,
        bytes: maskBytes,
        rect: {
          x: left / row.width,
          y: top / row.height,
          width: (right - left) / row.width,
          height: (bottom - top) / row.height,
        },
      }
    }))
    return {
      loadMs: result.loadMs,
      imageMs: result.imageMs,
      totalMs: result.totalMs,
      confidenceMaps: undefined,
      modelSha256: result.modelSha256,
      runtimeVersion: result.runtimeVersion,
      masks,
    }
  } catch (error) {
    signal.throwIfAborted()
    if (error instanceof MediaError) throw error
    throw new MediaError(
      'source-segmentation-unavailable',
      'wallpaper-segmentation',
      false,
      'Local Python EfficientViT-SAM-L0 segmentation did not complete.',
      'Inspect the pinned L0 weights, Python runtime and saved task; no model-coordinate fallback was performed.',
      { modelOutput: null, issues: [error instanceof Error ? error.message : String(error)] },
    )
  } finally {
    await rm(workDir, { recursive: true, force: true })
  }
}
