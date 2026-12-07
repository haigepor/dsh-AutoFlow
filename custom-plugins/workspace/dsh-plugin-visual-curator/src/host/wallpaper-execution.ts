/** Project actual vision receipts without exposing image bytes or model credentials. */
import * as z from 'zod'
import { jsonSchema, type RecordOf } from '../shared/model.ts'
import type { WallpaperItem } from '../shared/wallpaper.ts'
import { wallpaperExecutionRecordSchema, type WallpaperExecutionRecord } from '../shared/wallpaper-execution.ts'

const bundleSchema = z.object({ operation: z.string(), model: z.string(), promptVersion: z.string(), requestId: z.string().optional(), images: z.array(z.object({ imageVersionId: z.string() })) })
const savedSchema = z.object({ bundle: bundleSchema, output: jsonSchema.optional(), error: jsonSchema.optional(), metadata: jsonSchema.optional() })
const reservedSchema = bundleSchema.extend({ metadata: jsonSchema.optional() })
const errorSchema = wallpaperExecutionRecordSchema.shape.error.unwrap().strip()
const metadataSchema = wallpaperExecutionRecordSchema.shape.metadata.unwrap().extend({ timing: z.object({ elapsedMs: z.number().finite().nonnegative() }).optional() }).strip().transform(({ timing, ...metadata }) => ({ ...metadata, ...(metadata.elapsedMs === undefined && timing ? { elapsedMs: timing.elapsedMs } : {}) }))
const summarySchema = z.object({ subject: z.string().optional(), summary: z.string().optional(), evidence: z.string().optional() })

/** @param requests Current immutable request records. @param runId Authorized task. @param items Selected image window. @returns Actual model results belonging to that window, in request order. */
export function wallpaperExecutionRecords(requests: readonly RecordOf<'request'>[], runId: string, items: readonly WallpaperItem[]): WallpaperExecutionRecord[] {
  return requests.filter(record => record.runId === runId).flatMap<WallpaperExecutionRecord>(record => {
    const saved = record.state !== 'reserved' ? savedSchema.safeParse(record.data).data : undefined
    const reserved = record.state === 'reserved' ? reservedSchema.safeParse(record.data).data : undefined
    const bundle = saved?.bundle ?? reserved
    // The repository also stores non-vision requests; only vision descriptors have this image list.
    if (!bundle || !bundle.operation.startsWith('wallpaper-')) return []
    const owner = items.find(item => bundle.images.some(image => image.imageVersionId === item.imageVersionId || image.imageVersionId === item.originalId || item.attempts.some(attempt => [attempt.canvasId, attempt.layoutAnalysisId, attempt.generatedImageId, attempt.outputId, attempt.analysisId].includes(image.imageVersionId))))
    if (!owner) return []
    const output = record.state === 'committed' ? saved?.output : undefined
    const summary = summarySchema.safeParse(output).data
    const error = errorSchema.safeParse(saved?.error).data
    const metadata = metadataSchema.safeParse(saved?.metadata ?? reserved?.metadata).data
    const stage = bundle.operation.includes('review') ? 'reviewing' : /generation-brief|background|expansion/u.test(bundle.promptVersion) ? 'rendering' : 'planning'
    return [{ id: record.id, imageVersionId: owner.imageVersionId, createdAt: record.createdAt, stage,
      state: record.state, model: bundle.model, promptVersion: bundle.promptVersion,
      ...(bundle.requestId ? { requestId: bundle.requestId } : {}),
      ...(summary?.summary || summary?.subject || summary?.evidence ? { summary: summary.summary ?? summary.subject ?? summary.evidence } : {}),
      ...(output === undefined ? {} : { output }), ...(error ? { error } : {}),
      ...(metadata && Object.keys(metadata).length ? { metadata } : {}) }]
  }).sort((left, right) => left.createdAt.localeCompare(right.createdAt))
}
