/** Native task adapter for crop and preparation evidence with actual tool receipts. */
import { createHash } from 'node:crypto'
import * as z from 'zod'
import type { ImageMediaType } from '@deepseek-ai/dsh-attachment'
import { CuratorError } from '../shared/errors.ts'
import type { Json } from '../shared/model.ts'
import type { WallpaperLiveModel } from '../shared/wallpaper.ts'
import type { VisionImage, VisionRequestDescriptor } from '../media/vision.ts'
import type { WallpaperBatchAgentBinding, WallpaperBatchAgents } from './native-wallpaper-batch-agent.ts'
import { wallpaperInspectionToolSchema } from './wallpaper-inspection-tool-schema.ts'
import type { WorkContext } from './runtime.ts'

const receiptSchema = z.object({ childSessionId: z.string().uuid(), commitCallId: z.string().min(1), turn: z.number().int().nonnegative() })

/** @param ctx Current budget owner. @param agents Native batch coordinator. @param binding Frozen batch identity. @param task Exact pixels and submission requirements. @returns Validated evidence and the actual native tool receipt. */
export async function wallpaperBatchEvidence<T>(ctx: Pick<WorkContext, 'spec' | 'signal'> & { ledger: Pick<WorkContext['ledger'], 'reserve'> }, agents: WallpaperBatchAgents, binding: WallpaperBatchAgentBinding, task: {
  requestId: string; imageVersionId: string; imageIndex?: number; stage: WallpaperLiveModel['stage']; label: string; prompt: string;
  images: readonly { name: string; mime: ImageMediaType; bytes: Uint8Array }[];
  schema: z.ZodType<T>; validate?: (value: T) => void; onRequest?: () => Promise<void>;
}): Promise<{ proposal: T; childSessionId: string; callId: string; turn: number }> {
  const images: VisionImage[] = task.images.map((image, index) => ({
    imageVersionId: `${task.requestId}:image:${index + 1}`, digest: createHash('sha256').update(image.bytes).digest('hex'),
    mime: image.mime, role: image.name, bytes: image.bytes,
  }))
  const descriptor: VisionRequestDescriptor = {
    requestId: task.requestId, operation: 'wallpaper-plan', model: binding.model, provider: binding.provider,
    schemaVersion: 1, promptVersion: 'visual-curator-v1', declaredModelVersion: null, replayLimitation: null,
    instructions: task.prompt, inputText: JSON.stringify({ imageVersionId: task.imageVersionId,
      images: images.map(({ imageVersionId, role }) => ({ imageVersionId, role })) }),
    images: images.map(({ imageVersionId, digest, mime, role }) => ({ imageVersionId, digest, mime, role })),
    maxOutputTokens: 0, temperature: ctx.spec.config.limits.visionTemperature,
  }
  let receipt: z.infer<typeof receiptSchema> | undefined
  const submissionSchema = z.strictObject({ proposal: task.schema })
  const output = await agents.ask(binding, {
    descriptor, images, outputSchema: wallpaperInspectionToolSchema(submissionSchema), imageVersionId: task.imageVersionId,
    ...(task.imageIndex !== undefined ? { imageIndex: task.imageIndex } : {}), stage: task.stage, label: task.label,
    validateOutput(value) { const parsed = submissionSchema.parse(value); task.validate?.(parsed.proposal) },
  }, ctx.signal, async (metadata: Json) => {
    const saved = receiptSchema.safeParse(metadata)
    if (saved.success) receipt = saved.data
  }, undefined, async () => {
    await ctx.ledger.reserve('vision')
    await task.onRequest?.()
  })
  if (!receipt) throw new CuratorError('vision-invalid-output', 'wallpaper-batch', 'The evidence has no committed native tool receipt.')
  return { proposal: submissionSchema.parse(output).proposal, childSessionId: receipt.childSessionId, callId: receipt.commitCallId, turn: receipt.turn }
}
