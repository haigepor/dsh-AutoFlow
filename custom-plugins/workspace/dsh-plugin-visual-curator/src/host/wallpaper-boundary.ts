/** Measure small peripheral details against the frozen wallpaper safety policy. */
import { wallpaperEnclosingRect, wallpaperGeometry, wallpaperProtectedBounds, wallpaperObjectProtectionRegions, wallpaperPracticalRegionBoundary } from '../shared/wallpaper-geometry.ts'
import { wallpaperDailyAcceptance, wallpaperExpansionReview, wallpaperProcessingSchema, wallpaperGenerativeRepair, wallpaperPracticalAcceptance, wallpaperUsesLocalSourceExtrema } from '../shared/wallpaper-policy.ts'
import type { WallpaperPlan, WallpaperSettings } from '../shared/wallpaper.ts'
import type { z } from 'zod'
import type { WallpaperSourceLayout } from '../shared/wallpaper-geometry.ts'
import { wallpaperSourceReviewV4Schema } from '../shared/wallpaper.ts'

type ActualLayout = z.infer<typeof wallpaperSourceReviewV4Schema>['actualLayout']
type ActualRegion = ActualLayout['regions'][number]
type Rect = ActualRegion['rect']

/** @param layout Measured candidate regions. @param settings Frozen canvas and practical safety policy. @param sourceLayout The expected candidate geometry. @returns Candidate crops crossing a disputed safety line, in the full output coordinate system. */
export function wallpaperBorderlineReviewRegions(layout: ActualLayout, settings: WallpaperSettings, sourceLayout?: WallpaperSourceLayout) {
  const bounds = wallpaperProtectedBounds(settings)
  const lines = { left: bounds.critical.left, right: bounds.critical.right, top: bounds.top, bottom: bounds.critical.bottom }
  const { width, height } = settings
  return layout.regions.flatMap(region => {
    if (region.scope !== 'core') return []
    const rect = sourceLayout && !wallpaperUsesLocalSourceExtrema(sourceLayout) && !sourceLayout.reviewWholeSubjects && !wallpaperExpansionReview(settings) && region.role === 'subject' && region.safetyClass !== 'automobile' ? region.layoutFocus ?? region.rect : region.rect
    const { borderline } = wallpaperPracticalRegionBoundary({ ...region, left: rect.x * width, top: rect.y * height, width: rect.width * width, height: rect.height * height }, settings) ?? {}
    if (!borderline) return []
    const { edge, overflowPixels } = borderline
    const padding = 2 * overflowPixels + (settings.processing?.layoutInsetPixels ?? 0)
    const vertical = edge === 'left' || edge === 'right'
    const x = Math.max(0, (vertical ? lines[edge] - padding : rect.x * width - padding) / width)
    const y = Math.max(0, (vertical ? rect.y * height - padding : lines[edge] - padding) / height)
    const right = Math.min(1, (vertical ? lines[edge] + padding : (rect.x + rect.width) * width + padding) / width)
    const bottom = Math.min(1, (vertical ? (rect.y + rect.height) * height + padding : lines[edge] + padding) / height)
    return [{ ...borderline, name: region.name, entityId: region.entityId, rect: { x, y, width: right - x, height: bottom - y } }]
  }).sort((first, second) => first.insideRatio - second.insideRatio)
}

type DailyAcceptance = NonNullable<ReturnType<typeof wallpaperDailyAcceptance>>

/** Independent boundary verification for daily-crop outputs, fully separated from OPPO rules.
 * @param layout Model-observed regions on the final output canvas.
 * @param mode Observed subject mode.
 * @param settings Frozen output canvas and daily-v1 policy.
 * @param daily Resolved daily-v1 acceptance parameters.
 * @param visualReviewClean Whether visual review confirmed no major content, seam, style or clarity defects.
 * @returns Blocking failures and non-blocking warnings for daily cropping only.
 */
function wallpaperDailyActualBoundary(layout: ActualLayout, mode: WallpaperPlan['mode'], settings: WallpaperSettings, daily: DailyAcceptance, visualReviewClean: boolean): { hard: string[]; warnings: string[] } {
  const bounds = wallpaperProtectedBounds(settings)
  const precision = Number.EPSILON * Math.max(settings.width, settings.height) * 4
  const coreRegions = layout.regions.filter(region => region.scope === 'core')
  const peripheralRegions = layout.regions.filter(region => region.scope === 'peripheral')
  const warnings: string[] = []
  const isFullBleedBottomTerrain = (rect: Rect) => rect.width >= 0.85 && rect.y + rect.height >= 0.95 && rect.height <= 0.45
  const nonTerrainCore = coreRegions.filter(region => !isFullBleedBottomTerrain(region.rect))
  const effectiveCore = nonTerrainCore.length > 0 ? coreRegions.filter(region => {
    if (!isFullBleedBottomTerrain(region.rect)) return true
    warnings.push(`daily-terrain-ignored:${region.name}`)
    return false
  }) : coreRegions
  const geometry = wallpaperGeometry(settings, {
    version: 1, imageVersionId: layout.imageVersionId, mode, subject: 'Actual output', evidence: 'Actual output',
    priorities: [], anchors: [], truncations: [], uncertainties: [],
    regions: effectiveCore, placement: { scale: 1, left: 0, top: 0 }, reason: 'Actual daily output coordinates',
  }, settings)
  const hard = [...geometry.checks]
  warnings.push(...geometry.warnings)
  if (visualReviewClean && hard.length) {
    const regionMetrics = (region: ActualRegion) => {
      const left = region.rect.x * settings.width, top = region.rect.y * settings.height
      const width = region.rect.width * settings.width, height = region.rect.height * settings.height
      const right = left + width, bottom = top + height
      const areaRatio = (width * height) / (settings.width * settings.height)
      const insideWidth = Math.max(0, Math.min(right, bounds.critical.right) - Math.max(left, bounds.critical.left))
      const insideHeight = Math.max(0, Math.min(bottom, bounds.critical.bottom) - Math.max(top, bounds.top))
      const insideRatio = width * height > 0 ? (insideWidth * insideHeight) / (width * height) : 1
      return {
        left, top, right, bottom, areaRatio, insideRatio,
        clipped: left < -precision || top < -precision || right > settings.width + precision || bottom > settings.height + precision,
        topOverflow: Math.max(0, bounds.top - top),
        leftOverflow: Math.max(0, bounds.critical.left - left),
        rightOverflow: Math.max(0, right - bounds.critical.right),
        bottomOverflow: Math.max(0, bottom - bounds.critical.bottom),
      }
    }
    const reviewTopSlack = Math.min(96, Math.round(bounds.top * 0.1))
    const coreMetrics = effectiveCore.map(region => ({ region, metrics: regionMetrics(region) }))
    const hasCleanFocalSubject = coreMetrics.some(({ metrics }) =>
      !metrics.clipped && metrics.areaRatio < 0.25 && metrics.topOverflow <= reviewTopSlack + precision && metrics.insideRatio + 1e-6 >= Math.max(0.8, daily.minimumCoreInsideRatio - 0.1))
    const byName = new Map<string, ActualRegion[]>()
    for (const region of effectiveCore) {
      const list = byName.get(region.name) ?? []
      list.push(region)
      byName.set(region.name, list)
    }
    const withinDailyReviewTolerance = (region: ActualRegion) => {
      const metrics = regionMetrics(region)
      if (metrics.clipped) return false
      if (hasCleanFocalSubject && metrics.areaRatio >= 0.25) {
        return metrics.top >= Math.round(bounds.top * 0.65) && metrics.insideRatio >= 0.6
      }
      return metrics.topOverflow <= reviewTopSlack + precision
        && metrics.leftOverflow <= daily.sideOverflowPixels * 2 + precision
        && metrics.rightOverflow <= daily.sideOverflowPixels * 2 + precision
        && metrics.bottomOverflow <= daily.bottomOverflowPixels * 2 + precision
        && metrics.insideRatio + 1e-6 >= Math.max(0.78, daily.minimumCoreInsideRatio - 0.1)
    }
    const retained: string[] = []
    for (const check of hard) {
      const colon = check.indexOf(':')
      const prefix = colon > 0 ? check.slice(0, colon) : ''
      const name = colon > 0 ? check.slice(colon + 1) : ''
      if ((prefix === 'safe-top-overlap' || prefix === 'subject-overflow') && name) {
        const matching = byName.get(name) ?? []
        if (matching.length > 0 && matching.every(withinDailyReviewTolerance)) {
          warnings.push(`daily-review-margin:${name}`)
          continue
        }
      }
      retained.push(check)
    }
    hard.splice(0, hard.length, ...retained)
  }
  for (const region of peripheralRegions) {
    const left = region.rect.x * settings.width, top = region.rect.y * settings.height
    const right = (region.rect.x + region.rect.width) * settings.width, bottom = (region.rect.y + region.rect.height) * settings.height
    if (left < bounds.critical.left || top < bounds.top || right > bounds.critical.right || bottom > bounds.critical.bottom) {
      warnings.push(`peripheral-outside:${region.name}`)
    }
  }
  if (hard.length) warnings.length = 0
  return { hard: [...new Set(hard)], warnings: [...new Set(warnings)] }
}

/** @param layout Independently observed final-pixel regions. @param mode Observed subject mode. @param settings Frozen output and tolerance. @param sourceLayout New-task output focus and size targets; omission retains historical complete-region checks. @param preservedActionParts Parts with explicit successful framing, appearance and relationship checks. @param visualReviewClean Whether independent visual inspection already verified correspondence and found no major content defects; softens borderline VLM box-noise into warnings while keeping hard safety bounds strict. @param highFidelityAlignment Whether pixel-level alignment confirms the protected source region stayed intact (correlation >= 0.95), preventing VLM box jitter from hard-rejecting preserved action parts. @returns Hard geometry failures and measured nonblocking warnings. */
export function wallpaperActualBoundary(layout: ActualLayout, mode: WallpaperPlan['mode'], settings: WallpaperSettings, sourceLayout?: WallpaperSourceLayout, preservedActionParts?: ReadonlySet<string>, visualReviewClean = false, highFidelityAlignment = false) {
  const daily = wallpaperDailyAcceptance(settings)
  if (daily) return wallpaperDailyActualBoundary(layout, mode, settings, daily, visualReviewClean)
  const visible = settings.processing?.subjectSafety?.version === 'fixed-safe-v1' ? layout.regions : layout.regions.filter(region => region.scope === 'core')
  const expansion = wallpaperExpansionReview(settings)
  const completeOutline = wallpaperUsesLocalSourceExtrema(sourceLayout)
  const focus = sourceLayout && !completeOutline ? visible.map(region => region.role === 'subject' && region.safetyClass !== 'automobile' && region.layoutFocus ? { ...region, rect: region.layoutFocus } : region) : visible
  const core = settings.processing?.subjectSafety?.version === 'fixed-safe-v1' || expansion || sourceLayout?.reviewWholeSubjects ? visible : focus
  const protectedCore = wallpaperGenerativeRepair(settings) ? wallpaperObjectProtectionRegions({ mode, regions: core }, settings) : core
  const geometry = wallpaperGeometry(settings, { version: 1, imageVersionId: layout.imageVersionId, mode, subject: 'Actual output', evidence: 'Actual output', priorities: [], anchors: [], truncations: [], uncertainties: [], regions: protectedCore, placement: { scale: 1, left: 0, top: 0 }, reason: 'Actual output coordinates' }, settings, sourceLayout, focus)
  const hard = [...geometry.checks], warnings = [...geometry.warnings]
  const bounds = wallpaperProtectedBounds(settings), policy = wallpaperProcessingSchema.parse(settings.processing ?? {}), practical = wallpaperPracticalAcceptance(settings)
  const topJitterTolerance = visualReviewClean && practical?.version === 'practical-v2' && settings.compositionPolicy && settings.processing?.subjectSafety?.version !== 'fixed-safe-v1'
    ? Math.min(24, settings.topBuffer)
    : 0
  if (topJitterTolerance > 0 && hard.length) {
    const retained: string[] = []
    for (const check of hard) {
      if (check.startsWith('safe-top-overlap:')) {
        const name = check.slice('safe-top-overlap:'.length)
        const matching = core.filter(region => region.name === name && region.safetyClass !== 'automobile')
        if (matching.length > 0 && matching.every(region => bounds.top - region.rect.y * settings.height <= topJitterTolerance)) {
          warnings.push(check)
          continue
        }
      }
      retained.push(check)
    }
    hard.splice(0, hard.length, ...retained)
  }
  for (const { entityId, name, role, edge } of sourceLayout?.expectedFrameContacts ?? []) {
    const actual = visible.find(region => region.entityId === entityId && region.role === role)
    if (!actual) continue
    const { x, y, width, height } = actual.rect
    const distance = { left: x * settings.width, right: (1 - x - width) * settings.width, top: y * settings.height, bottom: (1 - y - height) * settings.height }[edge]
    // Model coordinates are estimates; tolerate realistic VLM edge jitter while keeping large frame loss blocking.
    const baseTolerance = policy.layoutInsetPixels ?? 0
    const hardTolerance = Math.max(baseTolerance, visualReviewClean ? 72 : 48)
    const plannedSubject = sourceLayout?.expectedSubjects?.find(subject => subject.entityId === entityId)
    const plannedRect = plannedSubject?.wholeRect ?? plannedSubject?.rect
    const plannedDistance = plannedRect
      ? { left: plannedRect.x * settings.width, right: (1 - plannedRect.x - plannedRect.width) * settings.width, top: plannedRect.y * settings.height, bottom: (1 - plannedRect.y - plannedRect.height) * settings.height }[edge]
      : 0
    const plannedAllowance = plannedDistance > 0 ? plannedDistance + (visualReviewClean ? 36 : 24) : hardTolerance
    const effectiveHardTolerance = Math.min(160, Math.max(hardTolerance, plannedAllowance))
    if (distance > effectiveHardTolerance) hard.push(`source-frame-lost:${edge}:${name}`)
    else if (distance > baseTolerance) warnings.push(`source-frame-lost:${edge}:${name}`)
  }
  if (sourceLayout?.reviewWholeSubjects && practical?.version !== 'practical-v2') for (const region of geometry.regions) {
    if (region.left < bounds.critical.left || region.top < bounds.top ||
        region.left + region.width > bounds.critical.right || region.top + region.height > bounds.critical.bottom) hard.push(`critical-outside:${region.name}`)
  }
  if (sourceLayout?.alignment === 'subject-fill-v1') {
    const driftX = settings.safe.width * sourceLayout.fill.maximumCenterDrift
    const driftY = (bounds.critical.bottom - bounds.top) * sourceLayout.fill.maximumCenterDrift
    const addDrift = (x: number, y: number, finding: string, advisory = false) => {
      const multiplier = expansion?.centerDriftMultiplier ?? 1
      if (!advisory && (Math.abs(x) > driftX * multiplier || Math.abs(y) > driftY * multiplier)) hard.push(finding)
      else if (Math.abs(x) > driftX || Math.abs(y) > driftY) warnings.push(finding)
    }
    const planned = sourceLayout.expectedSubjects ?? []
    const centerRegions = expansion ? focus : core
    const observed = planned.flatMap(expected => {
      const region = centerRegions.find(region => region.role === 'subject' && region.entityId === expected.entityId)
      return region ? [region.rect] : []
    })
    const targetGroup = wallpaperEnclosingRect(planned.map(expected => expected.rect))
    const actualGroup = observed.length === planned.length ? wallpaperEnclosingRect(observed) : undefined
    if (targetGroup && actualGroup) {
      const x = (actualGroup.x + actualGroup.width / 2 - targetGroup.x - targetGroup.width / 2) * settings.width
      const y = (actualGroup.y + actualGroup.height / 2 - targetGroup.y - targetGroup.height / 2) * settings.height
      addDrift(x, y, `subject-center-drift:${Math.round(x)},${Math.round(y)}`, expansion?.version === 'expansion-first-v2')
    }
    const relative = sourceLayout.fill.relativeLayout
    if (relative) {
      const span = (rect: Rect) => Math.max(rect.width * settings.width, rect.height * settings.height)
      const diagonal = (rect: Rect) => Math.hypot(rect.width * settings.width, rect.height * settings.height)
      // A small change in the angle of a thin part can double its axis-aligned short edge.
      const slender = (rect: Rect) => Math.min(rect.width * settings.width, rect.height * settings.height) <= span(rect) / 5
      const aspectRetention = (actual: Rect, expected: Rect) => {
        const xScale = actual.width / expected.width, yScale = actual.height / expected.height
        return Math.min(xScale, yScale) / Math.max(xScale, yScale)
      }
      const center = (rect: Rect) => ({ x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 })
      const aspectHard = visualReviewClean ? Math.min(relative.minimumWholeAspectRatio, 0.5) : relative.minimumWholeAspectRatio
      const relativeScaleHard = visualReviewClean ? Math.min(relative.minimumRelativeScaleRatio, 0.62) : relative.minimumRelativeScaleRatio
      const actionPartScaleHard = visualReviewClean ? Math.min(relative.minimumRelativeScaleRatio, 0.65) : relative.minimumRelativeScaleRatio
      const matches = planned.flatMap(expected => {
        const actual = visible.find(region => region.role === 'subject' && region.entityId === expected.entityId)
        if (!actual) return []
        if (expected.wholeRect) {
          const retention = aspectRetention(actual.rect, expected.wholeRect)
          const fullBleedScene = mode === 'scene' && (
            expected.wholeRect.width >= 0.95
            || expected.wholeRect.height >= 0.95
            || (sourceLayout.expectedFrameContacts?.some(contact => contact.entityId === expected.entityId) ?? false)
          )
          if (retention < aspectHard && !(fullBleedScene && visualReviewClean)) hard.push(`subject-aspect-changed:${actual.name}`)
          else if (retention < relative.minimumWholeAspectRatio) warnings.push(`subject-aspect-changed:${actual.name}`)
        }
        const target = expected.focus ?? expected.rect
        const measured = completeOutline || actual.safetyClass === 'automobile' ? actual.rect : actual.layoutFocus ?? actual.rect
        return [{ name: actual.name, sourceCenter: center(target), actualCenter: center(measured), scale: span(measured) / span(target) }]
      })
      for (const [index, first] of matches.entries()) for (const second of matches.slice(index + 1)) {
        const pair = `${first.name} · ${second.name}`
        const pairScaleRatio = Math.min(first.scale, second.scale) / Math.max(first.scale, second.scale)
        const softPairScale = visualReviewClean && highFidelityAlignment && pairScaleRatio >= 0.45
        if (pairScaleRatio < relativeScaleHard && !softPairScale) hard.push(`subject-relative-scale:${pair}`)
        else if (pairScaleRatio < relative.minimumRelativeScaleRatio) warnings.push(`subject-relative-scale:${pair}`)
        // Compare displacement after removing common scale and also against 1:1 spacing so occlusion-shortened height boxes in seated/overlapping portraits do not amplify intact horizontal spacing into false drift.
        const groupScale = (first.scale + second.scale) / 2
        const dxActual = second.actualCenter.x - first.actualCenter.x
        const dyActual = second.actualCenter.y - first.actualCenter.y
        const dxSource = second.sourceCenter.x - first.sourceCenter.x
        const dySource = second.sourceCenter.y - first.sourceCenter.y
        const scaledX = dxActual - dxSource * groupScale
        const scaledY = dyActual - dySource * groupScale
        const x = Math.abs(dxActual - dxSource) < Math.abs(scaledX) ? dxActual - dxSource : scaledX
        const y = Math.abs(dyActual - dySource) < Math.abs(scaledY) ? dyActual - dySource : scaledY
        // Frozen focus-rectangle reviews retain their configured relative-position tolerance.
        const pairDriftX = driftX * (expansion?.centerDriftMultiplier ?? 1) * (visualReviewClean && completeOutline ? 1.5 : 1)
        const pairDriftY = driftY * (expansion?.centerDriftMultiplier ?? 1) * (visualReviewClean && completeOutline ? 1.5 : 1)
        const exceededPairDrift = Math.abs(x * settings.width) > pairDriftX || Math.abs(y * settings.height) > pairDriftY
        const softPairDrift = visualReviewClean && highFidelityAlignment
          && Math.abs(x * settings.width) <= pairDriftX * 2
          && Math.abs(y * settings.height) <= pairDriftY * 2
        if (exceededPairDrift && !softPairDrift) hard.push(`subject-relative-position:${pair}`)
        else if (Math.abs(x * settings.width) > driftX || Math.abs(y * settings.height) > driftY) warnings.push(`subject-relative-position:${pair}`)
      }
      // A preserved part may follow the accepted group shrinkage. A smaller group member cannot set the scale for the others.
      const subjectScale = matches.length && matches.length === planned.length && matches.every(match => match.scale >= sourceLayout.minimumSubjectScaleRatio)
        ? Math.min(1, Math.max(...matches.map(match => match.scale)))
        : 1
      for (const expected of sourceLayout.expectedActionParts ?? []) {
        const actual = visible.find(region => region.role === 'critical' && region.entityId === expected.entityId)
        if (!actual) { hard.push(`missing-action-part:${expected.name}`); continue }
        const preserved = preservedActionParts?.has(expected.entityId)
        const extent = preserved ? diagonal : span
        const scale = preserved ? subjectScale : 1
        const partRatio = extent(actual.rect) / (extent(expected.rect) * scale)
        const partHard = preserved ? actionPartScaleHard : relative.minimumRelativeScaleRatio
        const softActionJitter = visualReviewClean && preserved && highFidelityAlignment && partRatio >= 0.45
        if (partRatio < partHard && !softActionJitter) hard.push(`action-part-too-small:${expected.name}`)
        else if (partRatio < relative.minimumRelativeScaleRatio) warnings.push(`action-part-too-small:${expected.name}`)
        else if (preserved && !(slender(expected.rect) && slender(actual.rect))) {
          const partAspect = aspectRetention(actual.rect, expected.rect)
          if (partAspect < aspectHard) hard.push(`subject-aspect-changed:${expected.name}`)
          else if (partAspect < relative.minimumWholeAspectRatio) warnings.push(`subject-aspect-changed:${expected.name}`)
        }
      }
    }
  }
  const canvasArea = settings.width * settings.height
  let outsideTotal = 0
  for (const region of layout.regions.filter(region => region.scope === 'peripheral')) {
    const left = region.rect.x * settings.width, top = region.rect.y * settings.height
    const right = (region.rect.x + region.rect.width) * settings.width, bottom = (region.rect.y + region.rect.height) * settings.height
    if (region.role !== 'subject') hard.push(`peripheral-critical:${region.name}`)
    if (settings.processing?.subjectSafety?.version === 'fixed-safe-v1' || practical?.version === 'practical-v2' && region.safetyClass === 'automobile') {
      const automobile = wallpaperPracticalRegionBoundary({ ...region, left, top, width: right - left, height: bottom - top }, settings)
      if (automobile) { hard.push(...automobile.hard); warnings.push(...automobile.warnings) }
      continue
    }
    if (!practical && top < bounds.clockBottom) hard.push(`${settings.processing?.clockContrast ? 'clock-overlap' : 'safe-top-overlap'}:${region.name}`)
    else if (!practical && top < bounds.top) hard.push(`top-buffer-overlap:${region.name}`)
    const area = (right - left) * (bottom - top)
    const insideWidth = Math.max(0, Math.min(right, bounds.critical.right) - Math.max(left, bounds.critical.left))
    const insideHeight = Math.max(0, Math.min(bottom, bounds.critical.bottom) - Math.max(top, bounds.top))
    const outside = Math.max(0, area - insideWidth * insideHeight)
    outsideTotal += outside
    if (!practical && outside > canvasArea * policy.maxPeripheralOutsideAreaRatio) hard.push(`peripheral-overflow:${region.name}`)
    else if (outside > 0) warnings.push(`peripheral-outside:${region.name}`)
  }
  if (outsideTotal > canvasArea * policy.maxTotalOutsideAreaRatio) (practical ? warnings : hard).push('peripheral-total-overflow')
  if (hard.length) warnings.length = 0
  return { hard: [...new Set(hard)], warnings }
}
