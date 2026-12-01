/** Strict source-pixel placement checks and historical preview compatibility. */
import type { CuratorDomain } from '../domain/curator.ts'
import { contentDigest } from '../domain/repository.ts'
import { CuratorError } from '../shared/errors.ts'
import type { CropTestRect } from '../shared/crop-test.ts'
import type { DomainActor, ImageVersion, RunRecord } from '../shared/model.ts'
import { wallpaperAttemptReview, wallpaperSettingsSchema, wallpaperVerdict, type WallpaperItem, type WallpaperPlan, type WallpaperSettings } from '../shared/wallpaper.ts'
import { wallpaperSubjectBounds, type wallpaperGeometry } from '../shared/wallpaper-geometry.ts'
import { cropEvidenceStrips, cropSafety } from './crop-test-geometry.ts'
import { specOf } from './runtime.ts'
import type { WallpaperPreparationPriorCrop } from './wallpaper-preparation.ts'
import { wallpaperRunState } from './wallpaper-state.ts'

type Geometry = ReturnType<typeof wallpaperGeometry>
type Size = Pick<ImageVersion['geometry'], 'width' | 'height'>
type Frame = Pick<Geometry, 'left' | 'top' | 'width' | 'height'>

function comparableState(domain: CuratorDomain, run: RunRecord, settings: WallpaperSettings) {
  const template = wallpaperSettingsSchema.parse(specOf(run).fixed.wallpaper)
  if (template.width === settings.width && template.height === settings.height && contentDigest(template.safe) === contentDigest(settings.safe)) {
    return wallpaperRunState(domain, run)
  }
}

function authorizedHistoricalImage(domain: CuratorDomain, id: string, actor: DomainActor): ImageVersion | undefined {
  try { return domain.authorizedImage(id, actor).image }
  catch (error) {
    if (error instanceof CuratorError && (error.code === 'owner-denied' || error.code === 'reference-unavailable')) return
    throw error
  }
}

/** @param geometry Positioned source, including the rounded rendered size. @param settings Batch template. @param regions Confirmed complete source regions. @returns Failed coverage or canvas requirements. */
export function preparationPlacementChecks(geometry: Geometry, settings: WallpaperSettings, regions: WallpaperPlan['regions']): string[] {
  const { safe } = settings
  const precision = 1e-7
  return regions.flatMap(region => {
    if (region.role === 'anchor') return []
    const width = region.rect.width * geometry.width, height = region.rect.height * geometry.height
    const left = geometry.left + region.rect.x * geometry.width, top = geometry.top + region.rect.y * geometry.height
    const right = left + width, bottom = top + height
    if (left < -precision || top < -precision || right > settings.width + precision || bottom > settings.height + precision) {
      return [`source-clipped:${region.name}`]
    }
    if (settings.compositionPolicy) {
      const bounds = wallpaperSubjectBounds(settings, region.safetyClass)
      return left + precision >= bounds.left && top + precision >= bounds.top && right - precision <= bounds.right && bottom - precision <= bounds.bottom
        ? [] : [`safe-area-coverage:${region.name}`]
    }
    const intersectionWidth = Math.max(0, Math.min(right, safe.left + safe.width) - Math.max(left, safe.left))
    const intersectionHeight = Math.max(0, Math.min(bottom, safe.top + safe.height) - Math.max(top, safe.top))
    const minimum = region.role === 'critical' || region.safetyClass === 'automobile' ? 1 : 0.97
    return intersectionWidth / width * (intersectionHeight / height) + precision >= minimum ? [] : [`safe-area-coverage:${region.name}`]
  })
}

/** @param source Original source size. @param geometry Host placement after scaling and clipping. @returns The retained source rectangle requiring discard checks, if the canvas trims the source. */
export function preparationVisibleSource(source: Size, geometry: Geometry): CropTestRect | undefined {
  const { target } = geometry
  if (target.width === geometry.width && target.height === geometry.height) return undefined
  const left = Math.ceil((target.left - geometry.left) * source.width / geometry.width)
  const top = Math.ceil((target.top - geometry.top) * source.height / geometry.height)
  const right = Math.floor((target.left + target.width - geometry.left) * source.width / geometry.width)
  const bottom = Math.floor((target.top + target.height - geometry.top) * source.height / geometry.height)
  return { left, top, width: right - left, height: bottom - top }
}

/** @param source Orientation-corrected original size. @param frame Source image placed in output pixels. @param safe Output safety rectangle. @returns Original pixels fully inside the safety rectangle. */
export function preparationSafetySource(source: Size, frame: Frame, safe: WallpaperSettings['safe']): CropTestRect {
  const left = Math.max(0, Math.ceil((safe.left - frame.left) * source.width / frame.width))
  const top = Math.max(0, Math.ceil((safe.top - frame.top) * source.height / frame.height))
  const right = Math.min(source.width, Math.floor((safe.left + safe.width - frame.left) * source.width / frame.width))
  const bottom = Math.min(source.height, Math.floor((safe.top + safe.height - frame.top) * source.height / frame.height))
  return { left, top, width: right - left, height: bottom - top }
}

/** @param domain Profile-owned repository. @param runs Completed profile runs. @param actor Profile reader. @param source Current original. @param settings Current crop template. @returns A same-pixel crop witness for bounded visual calibration before expansion, when already verified. */
export function historicalPreparationCrop(domain: CuratorDomain, runs: readonly RunRecord[], actor: DomainActor, source: ImageVersion, settings: WallpaperSettings): WallpaperPreparationPriorCrop | undefined {
  for (const run of runs) {
    if (specOf(run).fixed.cropTest === undefined) continue
    const state = comparableState(domain, run, settings)
    if (!state) continue
    for (const item of state.items) {
      const test = item.cropTest
      if (test?.phase !== 'ready' || !test.crop || !test.previewId || !test.checked?.subjectRegions.length) continue
      const preview = authorizedHistoricalImage(domain, test.previewId, actor)
      if (!preview || preview.parentImageVersionId !== item.originalId || preview.processing?.sourceDigest !== source.blob.digest
        || preview.geometry.width !== test.crop.width || preview.geometry.height !== test.crop.height) continue
      const regionChecks = cropSafety(source.geometry, settings, test.crop, test.checked.subjectRegions)
      const checkedEdges = new Set(test.checked.edges?.filter(edge => edge.result === 'clear').map(edge => edge.id))
      if (regionChecks.every(region => region.insideCrop && region.retained + 1e-7 >= region.minimum)
        && cropEvidenceStrips(source.geometry, test.crop).every(edge => checkedEdges.has(edge.id))) {
        return { crop: test.crop, subjectRegions: test.checked.subjectRegions, runId: run.id, previewId: preview.id }
      }
    }
  }
}

/** @param domain Profile-owned repository. @param runs Older wallpaper runs visible to this worker. @param actor Profile actor. @param source Current original. @param settings Current fixed template. @param attempt Current matching placement and saved layout assets. @returns The exact compatible historical artifact and original receipt. */
export function reusablePreparationPreview(domain: CuratorDomain, runs: readonly RunRecord[], actor: DomainActor, source: ImageVersion, settings: WallpaperSettings, attempt: WallpaperItem['attempts'][number]) {
  if (!attempt.maskId || !attempt.canvasId) return undefined
  const maskDigest = domain.require('imageVersion', attempt.maskId).blob.digest
  const canvasDigest = domain.require('imageVersion', attempt.canvasId).blob.digest
  for (const run of runs) {
    const state = comparableState(domain, run, settings)
    if (!state) continue
    for (const item of state.items) {
      const original = item.originalId && domain.repository.get('imageVersion', item.originalId)
      if (!original || original.blob.digest !== source.blob.digest) continue
      for (const previous of item.attempts.toReversed()) {
        const review = wallpaperAttemptReview(previous)
        const candidateId = previous.expansionPreview?.kind === 'expansion' ? previous.expansionPreview.imageVersionId
          : previous.outputId && review && wallpaperVerdict(review) === 'pass' ? previous.outputId : undefined
        if (!candidateId || !previous.generation || !previous.generationInput || !['wallpaper-edit-input-v6', 'wallpaper-edit-input-v8', 'wallpaper-edit-input-v9', 'wallpaper-edit-input-v10'].includes(previous.generationInput.version) || !previous.maskId || !previous.canvasId) continue
        if (domain.repository.get('imageVersion', previous.maskId)?.blob.digest !== maskDigest || domain.repository.get('imageVersion', previous.canvasId)?.blob.digest !== canvasDigest) continue
        const image = authorizedHistoricalImage(domain, candidateId, actor)
        if (!image || image.parentImageVersionId !== original.id || image.geometry.width !== settings.width || image.geometry.height !== settings.height || image.processing?.sourceDigest !== source.blob.digest) continue
        return { image, runId: run.id, generationId: previous.generation.taskId }
      }
    }
  }
}
