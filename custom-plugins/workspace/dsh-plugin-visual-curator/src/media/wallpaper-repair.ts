/** Authorized edits open defective regions without unlocking healthy source pixels by default. */
import sharp from 'sharp'
import type { WallpaperItem, WallpaperPlan, WallpaperSettings } from '../shared/wallpaper.ts'
import { wallpaperAttemptReview } from '../shared/wallpaper.ts'
import { wallpaperGenerativeRepair, wallpaperReviewNeedsSubjectEdit } from '../shared/wallpaper-policy.ts'
import { wallpaperSourceContinuationTargets, wallpaperSourceExtensionEdges } from '../shared/wallpaper-geometry.ts'

/** @param plan Frozen source facts or historical truncation observations. @param settings Frozen repair authorization. @returns Whether confirmed damage or an admitted peripheral foliage cut needs generated repair; historical tasks retain their text and edge detection. */
export function wallpaperSourceRepairNeeded(plan: WallpaperPlan, settings: WallpaperSettings): boolean {
  if (!wallpaperGenerativeRepair(settings)) return false
  if (settings.sourceIntentPolicy) return !!plan.objectRoles?.some(object => object.role !== 'supporting' && object.sourceIntent?.framing === 'whole' && object.sourceIntent.visibility === 'damaged')
    || wallpaperSourceExtensionEdges(plan, settings, settings.sourceIntentPolicy).length > 0
  return plan.truncations.length > 0 || wallpaperSourceExtensionEdges(plan, settings).length > 0
}

/** @param mask Existing saved full-canvas edit mask. @param plan Source placement. @param settings Frozen task policy. @param attempts Retained independent defects. @param source Original dimensions. @param clockBackgroundNeedsEdit Measured first-pass defect under an explicitly configured clock policy. @returns An alpha mask opening authorized repair targets; supporting strips preserve frozen subject and critical regions, and conservative tasks keep their mask. */
export async function wallpaperRepairMask(mask: Buffer<ArrayBuffer>, plan: WallpaperPlan, settings: WallpaperSettings, attempts: WallpaperItem['attempts'], source: { width: number; height: number }, clockBackgroundNeedsEdit = false): Promise<Buffer<ArrayBuffer>> {
  const repair = wallpaperGenerativeRepair(settings)
  if (!repair && settings.processing?.supportingContinuation !== 'interior-structure-v2') return mask
  const review = wallpaperAttemptReview(attempts.findLast(attempt => wallpaperAttemptReview(attempt)))
  const subjectDefect = repair && wallpaperReviewNeedsSubjectEdit(review)
  const edgeTargets = wallpaperSourceContinuationTargets(plan, settings, source, settings.sourceIntentPolicy).filter(target => target.disposition === 'interior')
  const readabilityDefect = repair && !!settings.processing?.clockContrast && (clockBackgroundNeedsEdit || review?.checks.readability.result !== undefined && review.checks.readability.result !== 'satisfied')
  if (!subjectDefect && !readabilityDefect && !edgeTargets.length) return mask
  const width = Math.round(source.width * plan.placement.scale), height = Math.round(source.height * plan.placement.scale)
  const regions = review && 'actualLayout' in review ? review.actualLayout.regions.map(region => ({ left: region.rect.x * settings.width, top: region.rect.y * settings.height, width: region.rect.width * settings.width, height: region.rect.height * settings.height })) : plan.regions.map(region => ({ left: plan.placement.left + region.rect.x * width, top: plan.placement.top + region.rect.y * height, width: region.rect.width * width, height: region.rect.height * height }))
  const targets = subjectDefect ? regions : []
  const { data, info } = await sharp(mask).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  const margin = settings.sourceFrameRepair?.marginPixels ?? 0
  const protectedRegions = plan.regions.filter(region => region.role === 'subject' || region.role === 'critical').map(region => ({
    entityId: region.entityId,
    left: plan.placement.left + Math.floor(region.rect.x * width), top: plan.placement.top + Math.floor(region.rect.y * height),
    right: plan.placement.left + Math.ceil((region.rect.x + region.rect.width) * width), bottom: plan.placement.top + Math.ceil((region.rect.y + region.rect.height) * height),
  }))
  for (const target of edgeTargets) {
    const edge = target.edge
    const left = Math.max(0, plan.placement.left), top = Math.max(0, plan.placement.top)
    const right = Math.min(info.width, plan.placement.left + width), bottom = Math.min(info.height, plan.placement.top + height)
    const rect = target.rect
    const objectLeft = rect ? plan.placement.left + Math.floor(rect.x * width) : left
    const objectTop = rect ? plan.placement.top + Math.floor(rect.y * height) : top
    const objectRight = rect ? plan.placement.left + Math.ceil((rect.x + rect.width) * width) : right
    const objectBottom = rect ? plan.placement.top + Math.ceil((rect.y + rect.height) * height) : bottom
    const x0 = edge === 'right' ? Math.max(left, right - margin) : edge === 'top' || edge === 'bottom' ? Math.max(left, objectLeft - margin) : left
    const y0 = edge === 'bottom' ? Math.max(top, bottom - margin) : edge === 'left' || edge === 'right' ? Math.max(top, objectTop - margin) : top
    const x1 = edge === 'left' ? Math.min(right, left + margin) : edge === 'top' || edge === 'bottom' ? Math.min(right, objectRight + margin) : right
    const y1 = edge === 'top' ? Math.min(bottom, top + margin) : edge === 'left' || edge === 'right' ? Math.min(bottom, objectBottom + margin) : bottom
    const supporting = settings.processing?.supportingContinuation !== undefined && plan.objectRoles?.some(object => object.entityId === target.entityId && object.role === 'supporting')
    const foliage = plan.placement.adaptedSourceEdges?.some(edge => edge.entityId === target.entityId && edge.edge === target.edge && edge.detail === 'foliage-tip')
    const focus = foliage ? plan.objectRoles?.find(object => object.entityId === target.entityId)?.sourceIntent?.layoutFocus : undefined
    const core = focus ? { left: plan.placement.left + Math.floor(focus.x * width), top: plan.placement.top + Math.floor(focus.y * height),
      right: plan.placement.left + Math.ceil((focus.x + focus.width) * width), bottom: plan.placement.top + Math.ceil((focus.y + focus.height) * height) } : undefined
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      if (supporting && protectedRegions.some(region => x >= region.left && x < region.right && y >= region.top && y < region.bottom)) continue
      if (foliage && (protectedRegions.some(region => region.entityId !== target.entityId && x >= region.left && x < region.right && y >= region.top && y < region.bottom)
        || core && x >= core.left && x < core.right && y >= core.top && y < core.bottom)) continue
      data[(y * info.width + x) * info.channels + info.channels - 1] = 0
    }
  }
  for (const target of targets) {
    const left = Math.max(0, Math.floor(target.left - target.width * 0.05)), top = Math.max(0, Math.floor(target.top - target.height * 0.05))
    const right = Math.min(info.width, Math.ceil(target.left + target.width * 1.05)), bottom = Math.min(info.height, Math.ceil(target.top + target.height * 1.05))
    for (let y = top; y < bottom; y++) for (let x = left; x < right; x++) data[(y * info.width + x) * info.channels + info.channels - 1] = 0
  }
  if (readabilityDefect) {
    const left = Math.floor(info.width * 0.2), right = Math.ceil(info.width * 0.8), bottom = Math.min(info.height, Math.ceil(settings.safe.top * info.height / settings.height))
    for (let y = 0; y < bottom; y++) for (let x = left; x < right; x++) data[(y * info.width + x) * info.channels + info.channels - 1] = 0
  }
  return sharp(data, { raw: info }).png().toBuffer()
}
