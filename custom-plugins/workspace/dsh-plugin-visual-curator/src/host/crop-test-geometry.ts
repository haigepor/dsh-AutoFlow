/** Pixel geometry for source-only crop testing. */
import type { CropTestProposal, CropTestRect } from '../shared/crop-test.ts'
import type { WallpaperSettings } from '../shared/wallpaper.ts'
import { wallpaperSubjectBounds } from '../shared/wallpaper-geometry.ts'

type Size = { width: number; height: number }
type Regions = CropTestProposal['subjectRegions']
type Subject = { name: string; left: number; top: number; right: number; bottom: number; minimum: number; safetyClass?: 'general' | 'automobile' | undefined }

/** Reduced ratio of the fixed 1845 × 3280 wallpaper template. */
export const cropTestAspect = { width: 9, height: 16 }
/** @param source Oriented original. @returns The largest exact-ratio integer width that fits. */
export const maximumCropWidth = (source: Size) => Math.min(Math.floor(source.width / cropTestAspect.width), Math.floor(source.height / cropTestAspect.height)) * cropTestAspect.width
const cropHeight = (width: number) => width / cropTestAspect.width * cropTestAspect.height
const tolerance = 1e-7
const pixels = (source: Size, regions: Regions): Subject[] => regions.map(({ name, rect, role, safetyClass }) => ({
  name, safetyClass,
  left: rect.x * source.width, top: rect.y * source.height,
  right: (rect.x + rect.width) * source.width, bottom: (rect.y + rect.height) * source.height,
  minimum: role === 'critical' || safetyClass === 'automobile' ? 1 : 0.97,
}))

/** @param source Oriented original. @param proposal Model coordinates in source pixels. @returns The exact extraction window when it fits. */
export function cropTestRect(source: Size, proposal: Extract<CropTestProposal, { kind: 'crop' }>): CropTestRect | undefined {
  const { left, top, width } = proposal, height = cropHeight(width)
  if (width % cropTestAspect.width || left + width > source.width || top + height > source.height) return
  return { left, top, width, height }
}

function overlap(left: number, right: number, start: number, end: number): number {
  return Math.max(0, Math.min(right, end) - Math.max(left, start)) / (right - left)
}

/** @param source Oriented original. @param settings Frozen wallpaper template. @param crop Exact source window. @param regions Model observations. @returns Per-subject crop containment and retained safe-area fraction. */
export function cropSafety(source: Size, settings: WallpaperSettings, crop: CropTestRect, regions: Regions) {
  const scale = crop.width / settings.width, left = crop.left + settings.safe.left * scale,
    top = crop.top + settings.safe.top * scale, right = left + settings.safe.width * scale, bottom = top + settings.safe.height * scale
  return pixels(source, regions).map(subject => {
    const bounds = wallpaperSubjectBounds(settings, subject.safetyClass)
    return {
    name: subject.name,
    minimum: settings.compositionPolicy ? 1 : subject.minimum,
    retained: settings.compositionPolicy
      ? overlap(subject.left, subject.right, crop.left + bounds.left * scale, crop.left + bounds.right * scale)
        * overlap(subject.top, subject.bottom, crop.top + bounds.top * scale, crop.top + bounds.bottom * scale)
      : overlap(subject.left, subject.right, left, right) * overlap(subject.top, subject.bottom, top, bottom),
    insideCrop: subject.left >= crop.left - tolerance && subject.top >= crop.top - tolerance
      && subject.right <= crop.left + crop.width + tolerance && subject.bottom <= crop.top + crop.height + tolerance,
    }
  })
}

/** @param source Oriented original. @param settings Frozen wallpaper template. @param regions Model observations. @returns The largest exact-ratio integer crop satisfying every retained area requirement, if one exists. */
export function findSafeWallpaperCrop(source: Size, settings: WallpaperSettings, regions: Regions): CropTestRect | undefined {
  const subjects = pixels(source, regions)
  if (settings.compositionPolicy) {
    for (let width = maximumCropWidth(source); width >= cropTestAspect.width; width -= cropTestAspect.width) {
      const height = cropHeight(width), scale = width / settings.width
      let left = 0, right = source.width - width, top = 0, bottom = source.height - height
      for (const subject of subjects) {
        const bounds = wallpaperSubjectBounds(settings, subject.safetyClass)
        left = Math.max(left, subject.right - bounds.right * scale)
        right = Math.min(right, subject.left - bounds.left * scale)
        top = Math.max(top, subject.bottom - bounds.bottom * scale)
        bottom = Math.min(bottom, subject.top - bounds.top * scale)
      }
      const x = Math.max(0, Math.ceil(left - tolerance)), y = Math.max(0, Math.ceil(top - tolerance))
      if (x > Math.floor(right + tolerance) || y > Math.floor(bottom + tolerance)) continue
      const crop = { left: x, top: y, width, height }
      if (cropSafety(source, settings, crop, regions).every(subject => subject.insideCrop && subject.retained + tolerance >= subject.minimum)) return crop
    }
    return undefined
  }
  for (let width = maximumCropWidth(source); width >= cropTestAspect.width; width -= cropTestAspect.width) {
    const height = cropHeight(width), scale = width / settings.width
    const leftPad = settings.safe.left * scale, topPad = settings.safe.top * scale
    const safeWidth = settings.safe.width * scale, safeHeight = settings.safe.height * scale
    let left = 0, right = source.width - width, top = 0, bottom = source.height - height
    for (const subject of subjects) {
      const subjectWidth = subject.right - subject.left, subjectHeight = subject.bottom - subject.top
      const maximumRetained = Math.min(1, safeWidth / subjectWidth) * Math.min(1, safeHeight / subjectHeight)
      if (maximumRetained + tolerance < subject.minimum) { right = -1; break }
      const minimum = subject.minimum - tolerance
      const neededWidth = subjectWidth * minimum, neededHeight = subjectHeight * minimum
      left = Math.max(left, subject.right - width, subject.left + neededWidth - leftPad - safeWidth)
      right = Math.min(right, subject.left, subject.right - neededWidth - leftPad)
      top = Math.max(top, subject.bottom - height, subject.top + neededHeight - topPad - safeHeight)
      bottom = Math.min(bottom, subject.top, subject.bottom - neededHeight - topPad)
    }
    if (Math.ceil(top - tolerance) > Math.floor(bottom + tolerance)) continue
    const rightmost = Math.floor(right + tolerance)
    for (let x = Math.ceil(left - tolerance); x <= rightmost; x++) {
      const safeLeft = x + leftPad
      let minimumTop = top, maximumTop = bottom
      for (const subject of subjects) {
        const horizontal = overlap(subject.left, subject.right, safeLeft, safeLeft + safeWidth)
        const subjectHeight = subject.bottom - subject.top
        const requiredHeight = subjectHeight * ((subject.minimum - tolerance) / horizontal)
        if (requiredHeight > Math.min(subjectHeight, safeHeight) + tolerance) { maximumTop = -1; break }
        minimumTop = Math.max(minimumTop, subject.top + requiredHeight - topPad - safeHeight)
        maximumTop = Math.min(maximumTop, subject.bottom - requiredHeight - topPad)
      }
      const firstTop = Math.ceil(minimumTop - tolerance), lastTop = Math.floor(maximumTop + tolerance)
      if (firstTop > lastTop) continue
      // The overlap constraints are intervals. Check an interior row as well when rounding leaves a marginal first row.
      for (let y = firstTop; y <= Math.min(firstTop + 1, lastTop); y++) {
        const crop = { left: x, top: y, width, height }
        if (cropSafety(source, settings, crop, regions).every(region => region.insideCrop && region.retained + tolerance >= region.minimum)) return crop
      }
    }
  }
  return undefined
}

/** @param source Oriented original. @param settings Frozen wallpaper template. @param regions Model observations. @returns Whether an exact-ratio crop satisfies every retained area requirement. */
export function cropCanFit(source: Size, settings: WallpaperSettings, regions: Regions): boolean {
  return findSafeWallpaperCrop(source, settings, regions) !== undefined
}

/** @param source Oriented original. @param crop Optional model window. @returns The removed pixels and separate original-frame evidence. */
export function cropEvidenceStrips(source: Size, crop?: CropTestRect) {
  const strips: { id: string; rect: CropTestRect }[] = []
  const add = (id: string, left: number, top: number, width: number, height: number) => {
    if (width > 0 && height > 0) strips.push({ id, rect: { left, top, width, height } })
  }
  if (crop) {
    add('discard-top', 0, 0, source.width, crop.top)
    add('discard-bottom', 0, crop.top + crop.height, source.width, source.height - crop.top - crop.height)
    add('discard-left', 0, crop.top, crop.left, crop.height)
    add('discard-right', crop.left + crop.width, crop.top, source.width - crop.left - crop.width, crop.height)
  }
  const edgeWidth = Math.ceil(source.width * 0.06), edgeHeight = Math.ceil(source.height * 0.06)
  add('original-top', 0, 0, source.width, edgeHeight)
  add('original-bottom', 0, source.height - edgeHeight, source.width, edgeHeight)
  add('original-left', 0, 0, edgeWidth, source.height)
  add('original-right', source.width - edgeWidth, 0, edgeWidth, source.height)
  return strips
}
