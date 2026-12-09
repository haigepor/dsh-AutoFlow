/** Focal-plane 1:1 (100% original pixel) crop extraction for sourcing clarity inspection. */
import sharp from 'sharp'

/** Pixel crop box on the full-resolution original image. */
export interface ClarityPixelRect {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

/** Normalized crop box on the full-resolution original image. */
export interface ClarityNormalizedRect {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

/** One unresized 100% crop patch with objective pixel sharpness statistics. */
export interface SourcingClarityCrop {
  readonly label: 'primary-focus' | 'secondary-detail'
  readonly bytes: Buffer
  readonly mime: 'image/jpeg'
  readonly width: number
  readonly height: number
  readonly pixelRect: ClarityPixelRect
  readonly rect: ClarityNormalizedRect
  readonly denoisedGradientMean: number
  readonly strongEdgeRatio: number
  readonly noiseRatio: number
}

/** Measured raw pixel span of the focal subject when anchored from a subject bounding box. */
export interface SourcingSubjectResolution {
  readonly width: number
  readonly height: number
  readonly minRecommendedLongSide: number
  readonly tooSmallForDetail: boolean
}

/** Result of extracting 100% original-pixel clarity inspection crops. */
export interface SourcingClarityExtraction {
  readonly originalWidth: number
  readonly originalHeight: number
  readonly minShortSide: number
  readonly belowRecommendedResolution: boolean
  readonly cropSource: 'subject-anchored' | 'gradient-fallback'
  readonly subjectResolution?: SourcingSubjectResolution
  readonly crops: readonly SourcingClarityCrop[]
}

/** Configurable bounds for 100% clarity crop extraction. */
export interface SourcingClarityOptions {
  readonly cropSize: number
  readonly minShortSide: number
  readonly minSourceDimensionForCrop?: number
  readonly minSubjectLongSide?: number
  readonly focalBox?: ClarityNormalizedRect
  readonly maxPixels?: number
}

interface CandidateWindow {
  readonly left: number
  readonly top: number
  readonly size: number
  readonly cx: number
  readonly cy: number
  readonly score: number
  readonly weight: number
}

interface BorderStats {
  readonly r: number
  readonly g: number
  readonly b: number
}

function roundMetric(value: number): number {
  return Math.round(value * 100) / 100
}

function roundNorm(value: number): number {
  return Math.round(Math.max(0, Math.min(1, value)) * 10000) / 10000
}

function clampFocalBox(box: ClarityNormalizedRect): ClarityNormalizedRect | undefined {
  const x = Math.max(0, Math.min(0.99, box.x))
  const y = Math.max(0, Math.min(0.99, box.y))
  const width = Math.max(0, Math.min(1 - x, box.width))
  const height = Math.max(0, Math.min(1 - y, box.height))
  if (width < 0.01 || height < 0.01) return undefined
  return { x, y, width, height }
}

function windowGradientScore(data: Uint8Array, imgW: number, left: number, top: number, sizeW: number, sizeH: number): number {
  const xEnd = left + sizeW - 1
  const yEnd = top + sizeH - 1
  let sum = 0
  let count = 0
  for (let y = top + 1; y < yEnd; y++) {
    const rowUp = (y - 1) * imgW
    const row = y * imgW
    const rowDown = (y + 1) * imgW
    for (let x = left + 1; x < xEnd; x++) {
      const gx = -data[rowUp + x - 1]! + data[rowUp + x + 1]! - 2 * data[row + x - 1]! + 2 * data[row + x + 1]! - data[rowDown + x - 1]! + data[rowDown + x + 1]!
      const gy = -data[rowUp + x - 1]! - 2 * data[rowUp + x]! - data[rowUp + x + 1]! + data[rowDown + x - 1]! + 2 * data[rowDown + x]! + data[rowDown + x + 1]!
      sum += Math.hypot(gx, gy)
      count++
    }
  }
  return count > 0 ? sum / count : 0
}

function estimateBorderBackground(rgb: Uint8Array, w: number, h: number): BorderStats {
  const bandX = Math.max(1, Math.floor(w * 0.08))
  const bandY = Math.max(1, Math.floor(h * 0.08))
  let rSum = 0, gSum = 0, bSum = 0, count = 0
  for (let y = 0; y < h; y += 2) {
    for (let x = 0; x < w; x += 2) {
      if (y >= bandY && y < h - bandY && x >= bandX && x < w - bandX) continue
      const off = (y * w + x) * 3
      rSum += rgb[off]!; gSum += rgb[off + 1]!; bSum += rgb[off + 2]!
      count++
    }
  }
  if (count === 0) return { r: 128, g: 128, b: 128 }
  return { r: rSum / count, g: gSum / count, b: bSum / count }
}

function windowSaliencyScore(rgb: Uint8Array, w: number, left: number, top: number, size: number, border: BorderStats): number {
  const xEnd = left + size
  const yEnd = top + size
  let diffSum = 0
  let count = 0
  for (let y = top; y < yEnd; y += 2) {
    for (let x = left; x < xEnd; x += 2) {
      const off = (y * w + x) * 3
      const dr = rgb[off]! - border.r
      const dg = rgb[off + 1]! - border.g
      const db = rgb[off + 2]! - border.b
      diffSum += Math.hypot(dr, dg, db)
      count++
    }
  }
  return count > 0 ? diffSum / count : 0
}

async function measureRawCropSharpness(cropBytes: Buffer): Promise<{ denoisedGradientMean: number; strongEdgeRatio: number; noiseRatio: number }> {
  const [rawBuf, smoothBuf] = await Promise.all([
    sharp(cropBytes).greyscale().raw().toBuffer({ resolveWithObject: true }),
    sharp(cropBytes).greyscale().blur(0.8).raw().toBuffer({ resolveWithObject: true }),
  ])
  const { data: raw, info } = rawBuf
  const { data: smooth } = smoothBuf
  const W = info.width
  const H = info.height
  let rawLapSq = 0
  let smoothLapSq = 0
  let gradSum = 0
  let strongEdges = 0
  let n = 0
  for (let y = 1; y < H - 1; y++) {
    const up = (y - 1) * W
    const mid = y * W
    const dn = (y + 1) * W
    for (let x = 1; x < W - 1; x++) {
      const rLap = -4 * raw[mid + x]! + raw[mid + x - 1]! + raw[mid + x + 1]! + raw[up + x]! + raw[dn + x]!
      const sLap = -4 * smooth[mid + x]! + smooth[mid + x - 1]! + smooth[mid + x + 1]! + smooth[up + x]! + smooth[dn + x]!
      const gx = -smooth[up + x - 1]! + smooth[up + x + 1]! - 2 * smooth[mid + x - 1]! + 2 * smooth[mid + x + 1]! - smooth[dn + x - 1]! + smooth[dn + x + 1]!
      const gy = -smooth[up + x - 1]! - 2 * smooth[up + x]! - smooth[up + x + 1]! + smooth[dn + x - 1]! + 2 * smooth[dn + x]! + smooth[dn + x + 1]!
      const mag = Math.hypot(gx, gy)
      rawLapSq += rLap * rLap
      smoothLapSq += sLap * sLap
      gradSum += mag
      if (mag > 36) strongEdges++
      n++
    }
  }
  if (n === 0) return { denoisedGradientMean: 0, strongEdgeRatio: 0, noiseRatio: 1 }
  const rawEnergy = rawLapSq / n
  const smoothEnergy = Math.max(1, smoothLapSq / n)
  return {
    denoisedGradientMean: roundMetric(gradSum / n),
    strongEdgeRatio: roundMetric((strongEdges / n) * 100),
    noiseRatio: roundMetric(Math.sqrt(rawEnergy / smoothEnergy)),
  }
}

function selectAnchoredWindows(scanData: Uint8Array, sw: number, sh: number, winSize: number, focalBox: ClarityNormalizedRect, originalWidth: number, originalHeight: number, cropSize: number): { label: SourcingClarityCrop['label']; cx: number; cy: number }[] {
  const subjectW = focalBox.width * originalWidth
  const subjectH = focalBox.height * originalHeight
  const centerCx = focalBox.x + focalBox.width / 2
  const centerCy = focalBox.y + focalBox.height / 2

  // Small/distant subject fits completely inside one 1:1 crop: center directly on the subject and avoid unrelated background crops.
  if (subjectW <= cropSize * 0.9 && subjectH <= cropSize * 0.9) {
    return [{ label: 'primary-focus', cx: centerCx, cy: centerCy }]
  }

  // Sample candidate points strictly inside the subject bounding box on a fine grid.
  const scanWin = Math.max(12, Math.min(winSize, Math.round(Math.min(focalBox.width * sw, focalBox.height * sh) * 0.65)))
  const boxLeft = Math.max(0, Math.floor(focalBox.x * sw))
  const boxTop = Math.max(0, Math.floor(focalBox.y * sh))
  const boxRight = Math.min(sw, Math.ceil((focalBox.x + focalBox.width) * sw))
  const boxBottom = Math.min(sh, Math.ceil((focalBox.y + focalBox.height) * sh))
  const effW = Math.max(4, Math.min(scanWin, boxRight - boxLeft))
  const effH = Math.max(4, Math.min(scanWin, boxBottom - boxTop))
  const spanX = Math.max(0, boxRight - boxLeft - effW)
  const spanY = Math.max(0, boxBottom - boxTop - effH)

  const grid = 4
  const points: CandidateWindow[] = []
  for (let iy = 0; iy < grid; iy++) {
    const top = boxTop + (grid > 1 ? Math.round((spanY * iy) / (grid - 1)) : 0)
    for (let ix = 0; ix < grid; ix++) {
      const left = boxLeft + (grid > 1 ? Math.round((spanX * ix) / (grid - 1)) : 0)
      const cx = (left + effW / 2) / sw
      const cy = (top + effH / 2) / sh
      const relY = (cy - focalBox.y) / focalBox.height
      // Prefer head/face/upper-torso region (~30-45% from top of subject box) for primary focus.
      const headBias = Math.max(0.55, 1 - Math.abs(relY - 0.32) * 0.75)
      const score = windowGradientScore(scanData, sw, left, top, effW, effH)
      points.push({ left, top, size: Math.min(effW, effH), cx, cy, score, weight: headBias })
    }
  }

  points.sort((a, b) => (b.score * b.weight) - (a.score * a.weight))
  const primary = points[0]!
  const minSep = Math.max(0.08, Math.min(0.22, Math.hypot(focalBox.width, focalBox.height) * 0.32))
  // Pick a distinct secondary detail patch inside the same subject box (e.g. clothing weave, hands, or gear).
  const secondary = [...points]
    .sort((a, b) => b.score - a.score)
    .find(point => Math.hypot(point.cx - primary.cx, point.cy - primary.cy) >= minSep)

  return secondary
    ? [{ label: 'primary-focus', cx: primary.cx, cy: primary.cy }, { label: 'secondary-detail', cx: secondary.cx, cy: secondary.cy }]
    : [{ label: 'primary-focus', cx: primary.cx, cy: primary.cy }]
}

function selectFallbackWindows(scanData: Uint8Array, rgbData: Uint8Array, sw: number, sh: number, winSize: number): { label: SourcingClarityCrop['label']; cx: number; cy: number }[] {
  const border = estimateBorderBackground(rgbData, sw, sh)
  const marginX = Math.floor(sw * 0.08)
  const marginY = Math.floor(sh * 0.08)
  const spanX = Math.max(0, sw - winSize - marginX * 2)
  const spanY = Math.max(0, sh - winSize - marginY * 2)
  const steps = 5
  const candidates: CandidateWindow[] = []
  for (let iy = 0; iy < steps; iy++) {
    const top = marginY + (steps > 1 ? Math.round((spanY * iy) / (steps - 1)) : 0)
    for (let ix = 0; ix < steps; ix++) {
      const left = marginX + (steps > 1 ? Math.round((spanX * ix) / (steps - 1)) : 0)
      const cx = (left + winSize / 2) / sw
      const cy = (top + winSize / 2) / sh
      const grad = windowGradientScore(scanData, sw, left, top, winSize, winSize)
      const saliency = windowSaliencyScore(rgbData, sw, left, top, winSize, border)
      // Favor upper-to-middle subject zone and heavily downweight the bottom ground/snow/foliage strip (cy > 0.72).
      const dist = Math.hypot((cx - 0.5) * 0.9, (cy - 0.38) * 1.25)
      const groundPenalty = cy > 0.72 ? 0.38 : cy > 0.64 ? 0.68 : 1
      const spatialWeight = Math.max(0.35, 1 - dist * 0.55) * groundPenalty
      const saliencyBoost = 1 + Math.min(1.8, saliency / 75)
      candidates.push({ left, top, size: winSize, cx, cy, score: grad * saliencyBoost, weight: spatialWeight })
    }
  }

  candidates.sort((a, b) => (b.score * b.weight) - (a.score * a.weight))
  const primary = candidates[0]!
  const minSeparation = Math.max(0.18, (winSize / Math.min(sw, sh)) * 0.85)
  const secondary = candidates.find(window => Math.hypot(window.cx - primary.cx, window.cy - primary.cy) >= minSeparation)

  return secondary
    ? [{ label: 'primary-focus', cx: primary.cx, cy: primary.cy }, { label: 'secondary-detail', cx: secondary.cx, cy: secondary.cy }]
    : [{ label: 'primary-focus', cx: primary.cx, cy: primary.cy }]
}

/** Extract up to two unresized 100% original-pixel crops locked onto the focal subject of a full-resolution image.
 * @param bytes Full-resolution original raster bytes.
 * @param options Crop window size, resolution thresholds and optional normalized focal subject box.
 * @returns Resolution metadata and unresized 1:1 JPEG crops for visual clarity verification.
 */
export async function extractSourcingClarityCrops(bytes: Uint8Array, options: SourcingClarityOptions): Promise<SourcingClarityExtraction> {
  const limitInputPixels = options.maxPixels ?? 80_000_000
  const meta = await sharp(bytes, { limitInputPixels }).autoOrient().metadata()
  const originalWidth = meta.width ?? 0
  const originalHeight = meta.height ?? 0
  const minSourceDimensionForCrop = options.minSourceDimensionForCrop ?? 256
  const minSubjectLongSide = options.minSubjectLongSide ?? 420
  const shortSide = Math.min(originalWidth, originalHeight)
  const belowRecommendedResolution = shortSide > 0 && shortSide < options.minShortSide
  const anchored = options.focalBox ? clampFocalBox(options.focalBox) : undefined
  const subjectResolution: SourcingSubjectResolution | undefined = anchored && originalWidth > 0 && originalHeight > 0
    ? (() => {
        const width = Math.round(anchored.width * originalWidth)
        const height = Math.round(anchored.height * originalHeight)
        return {
          width,
          height,
          minRecommendedLongSide: minSubjectLongSide,
          tooSmallForDetail: Math.max(width, height) < minSubjectLongSide,
        }
      })()
    : undefined

  if (originalWidth < minSourceDimensionForCrop || originalHeight < minSourceDimensionForCrop || (originalWidth <= options.cropSize && originalHeight <= options.cropSize)) {
    return {
      originalWidth,
      originalHeight,
      minShortSide: options.minShortSide,
      belowRecommendedResolution,
      cropSource: anchored ? 'subject-anchored' : 'gradient-fallback',
      ...(subjectResolution ? { subjectResolution } : {}),
      crops: [],
    }
  }

  const cropSize = Math.max(64, Math.min(options.cropSize, originalWidth, originalHeight))
  // Downscale to a bounded scan map for fast focal-plane scanning, suppressing high-ISO noise before gradient scoring.
  const scanMax = 640
  const [scanBuf, rgbBuf] = await Promise.all([
    sharp(bytes, { limitInputPixels })
      .autoOrient()
      .resize({ width: scanMax, height: scanMax, fit: 'inside', withoutEnlargement: true })
      .greyscale()
      .blur(1.1)
      .raw()
      .toBuffer({ resolveWithObject: true }),
    anchored
      ? Promise.resolve(undefined)
      : sharp(bytes, { limitInputPixels })
          .autoOrient()
          .resize({ width: scanMax, height: scanMax, fit: 'inside', withoutEnlargement: true })
          .removeAlpha()
          .toColourspace('srgb')
          .raw()
          .toBuffer({ resolveWithObject: true }),
  ])

  const sw = scanBuf.info.width
  const sh = scanBuf.info.height
  const scaleX = originalWidth / sw
  const scaleY = originalHeight / sh
  const winSize = Math.max(16, Math.min(sw - 2, sh - 2, Math.round(cropSize / Math.max(scaleX, scaleY))))

  const selected = anchored
    ? selectAnchoredWindows(scanBuf.data, sw, sh, winSize, anchored, originalWidth, originalHeight, cropSize)
    : selectFallbackWindows(scanBuf.data, rgbBuf!.data, sw, sh, winSize)

  const crops: SourcingClarityCrop[] = []
  for (const item of selected) {
    const left = Math.max(0, Math.min(originalWidth - cropSize, Math.round(item.cx * originalWidth - cropSize / 2)))
    const top = Math.max(0, Math.min(originalHeight - cropSize, Math.round(item.cy * originalHeight - cropSize / 2)))
    const cropBytes = await sharp(bytes, { limitInputPixels })
      .autoOrient()
      .extract({ left, top, width: cropSize, height: cropSize })
      .jpeg({ quality: 92 })
      .toBuffer()
    const metrics = await measureRawCropSharpness(cropBytes)
    crops.push({
      label: item.label,
      bytes: cropBytes,
      mime: 'image/jpeg',
      width: cropSize,
      height: cropSize,
      pixelRect: { x: left, y: top, width: cropSize, height: cropSize },
      rect: {
        x: roundNorm(left / originalWidth),
        y: roundNorm(top / originalHeight),
        width: roundNorm(cropSize / originalWidth),
        height: roundNorm(cropSize / originalHeight),
      },
      ...metrics,
    })
  }

  return {
    originalWidth,
    originalHeight,
    minShortSide: options.minShortSide,
    belowRecommendedResolution,
    cropSource: anchored ? 'subject-anchored' : 'gradient-fallback',
    ...(subjectResolution ? { subjectResolution } : {}),
    crops,
  }
}
