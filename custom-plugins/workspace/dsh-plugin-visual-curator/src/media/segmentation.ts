/** Backend-neutral source segmentation dispatcher routing by frozen policy version. */
import type { z } from 'zod'
import type { sourceSegmentationPolicySchema, sourceSegmentationPromptsSchema } from '../shared/segmentation.ts'
import type { NormalizedRect } from '../shared/wallpaper-validation-diagnostics.ts'
import { segmentWallpaperSource as segmentWithMediapipe } from './mediapipe.ts'
import { segmentWallpaperSourcePythonL0 } from './python-l0.ts'

/** Optional context provided by the workflow when invoking a box-aware local segmenter. */
export interface SourceSegmentationOptions {
  /** Normalized source bounding boxes per entityId for box-prompted backends such as EfficientViT-SAM-L0. */
  boxes?: ReadonlyMap<string, NormalizedRect>
}

/** Unified local candidate mask returned by any registered segmentation backend. */
export interface SegmentedEntityMask {
  entityId: string
  width: number
  height: number
  left: number
  top: number
  right: number
  bottom: number
  foregroundPixels: number
  segmentMs: number
  maskPixelsSha256?: string
  score?: number
  encoderCacheHit?: boolean
  prompt: z.infer<typeof sourceSegmentationPromptsSchema>[number]
  bytes: Buffer
  rect: NormalizedRect
}

/** Unified result returned by any local segmentation backend without implying semantic acceptance. */
export interface SourceSegmentationOutput {
  loadMs: number
  imageMs: number
  totalMs: number
  confidenceMaps: { entityId: string; confidence: Float32Array }[] | undefined
  modelSha256: string
  runtimeVersion: '1.2.3' | 'python-l0-v1'
  masks: SegmentedEntityMask[]
}

/** Dispatch local source segmentation to the frozen MediaPipe or Python EfficientViT-SAM-L0 backend.
 * @param bytes Immutable EXIF-oriented original pixels.
 * @param prompts Frozen positive and exclusion prompt points per declared entity.
 * @param policy Frozen segmentation policy selecting the backend and runtime limits.
 * @param signal Owning workflow cancellation signal.
 * @param options Optional per-entity bounding boxes for box-aware backends.
 * @returns Original-size candidate masks and measured runtime metrics.
 */
export async function segmentWallpaperSource(
  bytes: Uint8Array,
  prompts: z.infer<typeof sourceSegmentationPromptsSchema>,
  policy: z.infer<typeof sourceSegmentationPolicySchema>,
  signal: AbortSignal,
  options?: SourceSegmentationOptions,
): Promise<SourceSegmentationOutput> {
  if (policy.version === 'python-efficientvit-sam-l0-v1') {
    return await segmentWallpaperSourcePythonL0(bytes, prompts, options?.boxes, policy, signal)
  }
  return await segmentWithMediapipe(bytes, prompts, policy, signal)
}
