/** Schema, coordinate mapping, zero-overlap rules and local Python EfficientViT-SAM-L0 bridge regressions. */
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'
import sharp from 'sharp'
import { wallpaperMaskConflicts, wallpaperMaskPointChecks } from '../src/host/wallpaper-mask-repair.ts'
import { computeEntityBoxAndRoi, normalizedPointToSourcePixel, preflightPythonL0Segmentation, resolvePythonSegmentationModuleRoot, type PythonL0SegmentationPolicy } from '../src/media/python-l0.ts'
import { segmentWallpaperSource } from '../src/media/segmentation.ts'
import { MediaError } from '../src/media/errors.ts'
import { sourceSegmentationEvidenceSchema, sourceSegmentationPolicySchema, sourceStructureV2Schema } from '../src/shared/segmentation.ts'
import { resolveWallpaperProcessing } from '../src/shared/wallpaper-policy.ts'

const isolatedRoot = 'D:\\project\\deepseek-harness\\output\\visual-curator-find-preview-20261124\\segmentation-isolated-20261125'
const localPython = `${isolatedRoot}\\venv\\Scripts\\python.exe`
const localEncoder = `${isolatedRoot}\\models\\l0_encoder.onnx`
const localDecoder = `${isolatedRoot}\\models\\l0_decoder.onnx`
const localDllDir = `${isolatedRoot}\\venv`
const encoderSha256 = '7a37ebd16e65c31253416e33897e7e6b07699127765d538e99ecbfaa3ad1e727'
const decoderSha256 = '053e72c5703736a8a8a92482c9990c4a26dde9dcb7ff26b05843cf0bc433f42f'

const samplePolicyInput = {
  version: 'python-efficientvit-sam-l0-v1' as const,
  pythonExecutable: localPython,
  encoderPath: localEncoder,
  encoderSha256,
  decoderPath: localDecoder,
  decoderSha256,
  windowsDllDirectory: localDllDir,
}

test('python L0 policy enforces strict zero-overlap defaults and direct-crop focused audit without changing unconfigured defaults', () => {
  const parsed = sourceSegmentationPolicySchema.parse(samplePolicyInput)
  assert.equal(parsed.version, 'python-efficientvit-sam-l0-v1')
  assert.equal(parsed.maximumUnexplainedOverlapRatio, 0)
  assert.equal(parsed.threads, 4)

  const defaultProcessing = resolveWallpaperProcessing(undefined, 'native', 'direct-crop-v1')
  assert.equal(defaultProcessing.sourceSegmentation, undefined)

  const configured = resolveWallpaperProcessing({ sourceSegmentation: samplePolicyInput }, 'native', 'direct-crop-v1').sourceSegmentation
  assert.equal(configured?.version, 'python-efficientvit-sam-l0-v1')
  assert.equal(configured?.auditView?.version, 'focused-v1')
  assert.equal(configured?.auditView?.frameContactTolerancePixels, 1)

  // Strict zero overlap catches even a single opaque shared pixel.
  const structure = sourceStructureV2Schema.parse({ version: 'entity-structure-v2', parts: [{ partId: 'a-body', entityId: 'a', name: 'A' }, { partId: 'b-body', entityId: 'b', name: 'B' }], relations: [] })
  const masks = [{ entityId: 'a', pixels: Uint8Array.from([255, 255, 255, 0]) }, { entityId: 'b', pixels: Uint8Array.from([0, 0, 255, 255]) }]
  const conflicts = wallpaperMaskConflicts(masks, 2, 2, parsed.maximumUnexplainedOverlapRatio, structure)
  assert.equal(conflicts.length, 1)
  assert.equal(conflicts[0]?.intersectionPixels, 1)
})

test('sourceSegmentationEvidenceSchema binds python-l0-v1 runtimeVersion and rejects mismatched runtime versions', () => {
  const prompt = { entityId: 'object', positive: [{ x: 0.5, y: 0.5 }], negative: [{ x: 0.05, y: 0.05 }] }
  const mask = {
    entityId: 'object', maskId: 'mask-0', overlayId: 'overlay-0', rect: { x: 0.2, y: 0.2, width: 0.6, height: 0.6 },
    foregroundPixels: 100, segmentMs: 12, maskPixelsSha256: '0'.repeat(64), score: 0.94, encoderCacheHit: false,
    pointChecks: { missingPositive: [], selectedNegative: [] },
  }
  const base = {
    version: 'python-efficientvit-sam-l0-v1' as const,
    sourceImageVersionId: 'source',
    sourceDigest: 'digest',
    identityDigest: 'identity',
    identityVersion: 'semantic-parts-v1' as const,
    modelSha256: '1'.repeat(64),
    runtimeVersion: 'python-l0-v1' as const,
    structure: { version: 'entity-structure-v2' as const, parts: [{ partId: 'body', entityId: 'object', name: 'Body' }], relations: [] },
    prompts: [prompt],
    rounds: [{ round: 0, requestId: 'req:python-l0', changedEntityIds: ['object'], prompts: [prompt], masks: [mask] }],
    loadMs: 50, imageMs: 20, totalMs: 82,
    masks: [mask],
  }
  assert.equal(sourceSegmentationEvidenceSchema.safeParse(base).success, true)
  assert.equal(sourceSegmentationEvidenceSchema.safeParse({ ...base, runtimeVersion: '1.2.3' }).success, false)
})

test('normalized-to-pixel mapping matches wallpaperMaskPointChecks and ROI encloses all prompt pixels', () => {
  assert.deepEqual(normalizedPointToSourcePixel({ x: 0, y: 0 }, 100, 80), [0, 0])
  assert.deepEqual(normalizedPointToSourcePixel({ x: 1, y: 1 }, 100, 80), [99, 79])
  assert.deepEqual(normalizedPointToSourcePixel({ x: 0.739, y: 0.51 }, 100, 80), [73, 40])
  const pixels = new Uint8Array(100 * 80)
  pixels[40 * 100 + 73] = 255
  assert.deepEqual(wallpaperMaskPointChecks(pixels, 100, 80, { entityId: 'a', positive: [{ x: 0.739, y: 0.51 }], negative: [{ x: 0, y: 0 }] }), { missingPositive: [], selectedNegative: [] })

  const { box, roi } = computeEntityBoxAndRoi({ x: 0.25, y: 0.25, width: 0.5, height: 0.5 }, [[30, 40]], [[10, 10]], 100, 100, 0.15)
  assert.deepEqual(box, [25, 25, 75, 75])
  assert.ok(roi[0] <= 10 && roi[1] <= 10 && roi[2] >= 75 && roi[3] >= 75)
  assert.ok(roi[0] >= 0 && roi[1] >= 0 && roi[2] <= 100 && roi[3] <= 100)
  assert.ok(resolvePythonSegmentationModuleRoot().endsWith(resolve('python', 'visual-segmentation').split(/[\\/]/).slice(-2).join('\\')) || existsSync(resolvePythonSegmentationModuleRoot()))
})

test('python L0 preflight and synthetic segmentation run end-to-end when local pinned weights exist', {
  skip: !(existsSync(localPython) && existsSync(localEncoder) && existsSync(localDecoder)),
  timeout: 60_000,
}, async () => {
  const policy = sourceSegmentationPolicySchema.parse(samplePolicyInput) as PythonL0SegmentationPolicy
  const preflight = await preflightPythonL0Segmentation(policy, new AbortController().signal)
  assert.equal(preflight.status, 'ok')
  assert.equal(preflight.runtimeVersion, 'python-l0-v1')

  // Wrong SHA-256 must fail loud with source-segmentation-model-mismatch.
  await assert.rejects(
    () => preflightPythonL0Segmentation({ ...policy, encoderSha256: '0'.repeat(64) }, new AbortController().signal),
    (error: unknown) => error instanceof MediaError && error.code === 'source-segmentation-model-mismatch',
  )

  // Synthetic 160x160 image with a distinct bright centered square (no real user photos or remote models).
  const square = await sharp({ create: { width: 64, height: 64, channels: 3, background: { r: 230, g: 45, b: 45 } } }).png().toBuffer()
  const synthetic = await sharp({ create: { width: 160, height: 160, channels: 3, background: { r: 24, g: 40, b: 64 } } })
    .composite([{ input: square, left: 48, top: 48 }])
    .png()
    .toBuffer()

  const output = await segmentWallpaperSource(
    synthetic,
    [{ entityId: 'red-square', positive: [{ x: 0.5, y: 0.5 }], negative: [{ x: 0.08, y: 0.08 }, { x: 0.92, y: 0.92 }] }],
    policy,
    new AbortController().signal,
    { boxes: new Map([['red-square', { x: 44 / 160, y: 44 / 160, width: 72 / 160, height: 72 / 160 }]]) },
  )

  assert.equal(output.runtimeVersion, 'python-l0-v1')
  assert.equal(output.masks.length, 1)
  const mask = output.masks[0]!
  assert.equal(mask.entityId, 'red-square')
  assert.equal(mask.width, 160)
  assert.equal(mask.height, 160)
  assert.ok(mask.foregroundPixels > 2000 && mask.foregroundPixels < 8000, `Unexpected foreground pixel count: ${mask.foregroundPixels}`)
  assert.ok(mask.maskPixelsSha256 && /^[0-9a-f]{64}$/.test(mask.maskPixelsSha256))
  assert.ok(mask.left >= 40 && mask.left <= 56 && mask.top >= 40 && mask.top <= 56)
  assert.ok(mask.right >= 104 && mask.right <= 120 && mask.bottom >= 104 && mask.bottom <= 120)
})
