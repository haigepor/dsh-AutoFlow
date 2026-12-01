/** Persist bounded, reproducible model views while retaining full-size pixels for wallpaper rendering. */
import { createHash } from 'node:crypto'
import sharp from 'sharp'
import type { AssetFiles, StructuredVisionProvider, VisionImage, VisionInput } from '../media/index.ts'
import { MediaError } from '../media/index.ts'
import type { BlobRef } from '../media/assets.ts'

/** @param coordinates Source-coordinate protocol. @param archived Keep the instructions that match the older endpoint schema. @returns Crop-local measurement instructions and optional diagnostic-grid guidance. */
export function wallpaperSourceCoordinateInstructions(coordinates: NonNullable<VisionInput['wallpaperCoordinates']>, archived = false): string {
  const visible = 'Measure the last visible connected endpoint only as a fraction within the bound crop: 0 is its left/top edge and 1 its right/bottom edge. cropBoundary uses that local axis. The Host maps coordinates. sourceFrameEdges distinguishes real original-frame edges from internal crop boundaries. Normal occlusion ends at the visible contact; visible pixels touching a real original-frame edge are measured at 0 or 1. Use unknown with obstacle only for unreadable pixels, ambiguous ownership or an internal crop that omits the visible endpoint; name the part and concrete obstacle. Do not measure hidden anatomy or invent pixels outside the original.'
  const previous = 'Measure coordinate only as a fraction within the bound crop: 0 is its left/top edge and 1 its right/bottom edge. cropBoundary uses that same local axis. Do not calculate source pixels, global fractions or placement. The Host performs all transforms. sourceFrameEdges lists which edges of each image are real original-frame edges; other image edges are crop boundaries. The original is an identity/connection reference, not a coordinate frame for these measurements. Preserve unknown when an endpoint is hidden or outside the supplied crop.'
  return (archived ? previous : visible) + (coordinates === 'crop-local-grid-v2' ? ' Detail views have cyan 0.1-spaced coordinate guides and numeric ticks along the top/left. These guides are diagnostic overlays, not source objects. Read the actual endpoint against these ticks: 0.2 means 20%, while 0.02 means 2%. Keep the same image dimensions and crop-local frame; the unmarked original remains the identity and pixel reference.' : '')
}

/** Prepare all wallpaper review inputs under the existing vision and preview limits.
 * @param input Canonical image identities, verified source pixels and frozen task instructions.
 * @param files Private content-addressed file owner.
 * @param provider Selected route and its image limits.
 * @param maxDimension Preview dimension frozen in the owning task.
 * @param signal Task cancellation.
 * @param persistDetail Registers each derived view under its original asset before it can reach the model.
 * @returns Request containing saved model-view bytes and explicit original-to-view geometry.
 */
export async function wallpaperVisionInput(input: VisionInput, files: AssetFiles, provider: StructuredVisionProvider, maxDimension: number, signal: AbortSignal, persistDetail?: (sourceId: string, blob: BlobRef, geometry: { width: number; height: number }, rect: { x: number; y: number; width: number; height: number }, viewKind: 'wallpaper-detail-view-v1' | 'wallpaper-detail-grid-v2') => Promise<string>) {
  if (input.images.length + (input.detailRegions?.length ?? 0) > provider.config.maxImages) throw new MediaError('vision-detail-unavailable', 'wallpaper-vision', false, 'The required subject detail view cannot fit this vision route.', 'Use a route with enough image slots for the original, final and subject detail views.')
  const images: VisionImage[] = [], representations = []
  const identicalImageAliases: Record<string, string> = {}
  let totalBytes = 0
  const append = (image: VisionImage, byteLength: number) => {
    const same = input.deduplicateImages && images.find(prior => prior.digest === image.digest)
    if (same) { identicalImageAliases[image.imageVersionId] = same.imageVersionId; return }
    totalBytes += byteLength
    if (totalBytes > provider.config.maxImageBytes) throw new MediaError('vision-image-too-large', 'wallpaper-vision', false, 'The saved wallpaper model views exceed the configured vision byte limit.', 'Reduce previewMaxDimension or increase the route image limit before starting a new task.')
    images.push(image)
  }
  for (const image of input.images) {
    signal.throwIfAborted()
    if (!image.bytes || createHash('sha256').update(image.bytes).digest('hex') !== image.digest) throw new MediaError('vision-image-digest-mismatch', 'wallpaper-vision', false, 'The wallpaper source does not match its saved digest.', 'Restore the saved source before continuing.')
    const source = sharp(image.bytes, { limitInputPixels: files.limits.maxPixels }), geometry = await source.metadata()
    const view = await source.resize({ width: maxDimension, height: maxDimension, fit: 'inside', withoutEnlargement: true }).webp({ lossless: true }).toBuffer({ resolveWithObject: true })
    const stored = await files.importBytes(view.data, 'image/webp', signal)
    append({ imageVersionId: image.imageVersionId, role: image.role, bytes: view.data, mime: stored.originalBlob.mime, digest: stored.originalBlob.digest, storedImage: { storageRef: stored.originalBlob.storageRef, byteLength: stored.originalBlob.byteLength } }, view.data.length)
    representations.push({ imageVersionId: image.imageVersionId, sourceDigest: image.digest, sourceWidth: geometry.width, sourceHeight: geometry.height, viewWidth: view.info.width, viewHeight: view.info.height, encoding: 'image/webp', processorVersion: `${files.processorVersion}/wallpaper-model-view-v1` })
  }
  for (const detail of input.detailRegions ?? []) {
    signal.throwIfAborted()
    if (!persistDetail || images.length >= provider.config.maxImages) throw new MediaError('vision-detail-unavailable', 'wallpaper-vision', false, 'The required subject detail view cannot fit this vision route.', 'Use a route with enough image slots for the original, final and subject detail views.')
    const source = input.images.find(image => image.imageVersionId === detail.imageVersionId)
    if (!source?.bytes) throw new MediaError('vision-detail-unavailable', 'wallpaper-vision', false, 'The subject detail view has no verified local source.', 'Restore the saved full-size source before review.')
    const metadata = await sharp(source.bytes, { limitInputPixels: files.limits.maxPixels }).metadata()
    const width = metadata.width!, height = metadata.height!, left = Math.floor(detail.rect.x * width), top = Math.floor(detail.rect.y * height)
    const crop = { left, top, width: Math.min(width, Math.ceil((detail.rect.x + detail.rect.width) * width)) - left, height: Math.min(height, Math.ceil((detail.rect.y + detail.rect.height) * height)) - top }
    let view = await sharp(source.bytes, { limitInputPixels: files.limits.maxPixels }).extract(crop).resize({ width: maxDimension, height: maxDimension, fit: 'inside', withoutEnlargement: true }).webp({ lossless: true }).toBuffer({ resolveWithObject: true })
    if (input.wallpaperCoordinates === 'crop-local-grid-v2') {
      const width = view.info.width, height = view.info.height
      const ticks = Array.from({ length: 9 }, (_, index) => {
        const fraction = (index + 1) / 10, x = fraction * (width - 1), y = fraction * (height - 1)
        return `<path d="M${x} 0V${height}M0 ${y}H${width}" fill="none" stroke="#00ffff" stroke-opacity="0.3" stroke-width="1" stroke-dasharray="3 5"/><g fill="white" stroke="black" stroke-width="3" paint-order="stroke" font-family="sans-serif" font-size="14"><text x="${x + 2}" y="15">${fraction.toFixed(1)}</text><text x="2" y="${y - 2}">${fraction.toFixed(1)}</text></g>`
      }).join('')
      view = await sharp(view.data).composite([{ input: Buffer.from(`<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">${ticks}</svg>`) }]).webp({ lossless: true }).toBuffer({ resolveWithObject: true })
    }
    const stored = await files.importBytes(view.data, 'image/webp', signal)
    const sourceRect = { x: crop.left / width, y: crop.top / height, width: crop.width / width, height: crop.height / height }
    const viewKind = input.wallpaperCoordinates === 'crop-local-grid-v2' ? 'wallpaper-detail-grid-v2' : 'wallpaper-detail-view-v1'
    const imageVersionId = await persistDetail(source.imageVersionId, stored.originalBlob, { width: view.info.width, height: view.info.height }, sourceRect, viewKind)
    append({ imageVersionId, role: `${source.role}-detail-only`, bytes: view.data, mime: 'image/webp', digest: stored.originalBlob.digest, storedImage: { storageRef: stored.originalBlob.storageRef, byteLength: stored.originalBlob.byteLength } }, view.data.length)
    representations.push({ imageVersionId, sourceImageVersionId: source.imageVersionId, sourceDigest: source.digest, sourceWidth: width, sourceHeight: height, sourceRect, viewWidth: view.info.width, viewHeight: view.info.height, encoding: 'image/webp', processorVersion: `${files.processorVersion}/${viewKind}` })
  }
  signal.throwIfAborted()
  const usage = typeof input.usage === 'object' && input.usage !== null && !Array.isArray(input.usage) ? input.usage : { context: input.usage }
  const coordinateInstructions = input.wallpaperPrompt?.version === 'wallpaper-action-part-measure-v1'
    ? 'Each source/output rect is normalized only to its own bound cropImageVersionId. Both local images show the same frozen entity scope. Never copy whole-frame or planning coordinates into a local rectangle. The Host maps each rectangle through its saved sourceRect; complete images identify the entity only.'
    : input.wallpaperCoordinates !== undefined
    ? wallpaperSourceCoordinateInstructions(input.wallpaperCoordinates, true)
    : (input.wallpaperPrompt?.version === 'wallpaper-review-source-v4' || input.wallpaperPrompt?.version === 'wallpaper-segmentation-review-v1' || input.wallpaperPrompt?.version === 'wallpaper-segmentation-review-v2' || input.wallpaperPrompt?.version === 'wallpaper-segmentation-review-v3') && 'layoutCoordinates' in usage
    ? 'Every region uses normalized coordinates of the canonical complete frame identified by its imageVersionId. Review actualLayout regions refer to the complete actual-wallpaper, never to the original or a crop. Safety bounds use complete output coordinates from layoutCoordinates. Model views retain the entire frame. Detail-only images are crops of sourceRect in their identified parent frame; map local coordinates through sourceRect. The separately labelled wallpaper-layout-only safety guide is diagnostic and is not generated content.'
    : 'Regions use normalized EXIF-oriented source coordinates. Placement scale uses sourceWidth/sourceHeight, never the reduced model-view dimensions. Model views are resized representations; rendering uses the saved full-size original. Detail-only images are crops of sourceRect, not independent whole frames; map local coordinates through sourceRect and use the canonical whole frame for subject extent.'
  return { ...input, images, usage: { ...usage, imageRepresentations: representations, coordinateInstructions,
    ...(Object.keys(identicalImageAliases).length ? { identicalImageAliases } : {}) } }
}
