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

/** Result of extracting 100% original-pixel clarity inspection crops. */
export interface SourcingClarityExtraction {
  readonly originalWidth: number
  readonly originalHeight: number
  readonly minShortSide: number
  readonly belowRecommendedResolution: boolean
  readonly crops: readonly SourcingClarityCrop[]
}

/** Configurable bounds for 100% clarity crop extraction. */
export interface SourcingClarityOptions {
  readonly cropSize: number
  readonly minShortSide: number
  readonly minSourceDimensionForCrop?: number
  readonly maxPixels?: number
}

interface CandidateWindow {
  readonly left: number
  readonly top: number
  readonly size: number
  readonly cx: number
  readonly cy: number
  readonly score: number
  readonly centerWeight: number
}

function roundMetric(value: number): number {
  return Math.round(value * 100) / 100
}

function roundNorm(value: number): number {
  return Math.round(Math.max(0, Math.min(1, value)) * 10000) / 10000
}

function windowGradientScore(data: Uint8Array, imgW: number, left: number, top: number, size: number): number {
  const xEnd = left + size - 1
  const yEnd = top + size - 1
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

/** Extract up to two unresized 100% original-pixel crops locked onto the focal plane of a full-resolution image.
 * @param bytes Full-resolution original raster bytes.
 * @param options Crop window size and resolution threshold configuration.
 * @returns Resolution metadata and unresized 1:1 JPEG crops for visual clarity verification.
 */
export async function extractSourcingClarityCrops(bytes: Uint8Array, options: SourcingClarityOptions): Promise<SourcingClarityExtraction> {
  const limitInputPixels = options.maxPixels ?? 80_000_000
  const meta = await sharp(bytes, { limitInputPixels }).autoOrient().metadata()
  const originalWidth = meta.width ?? 0
  const originalHeight = meta.height ?? 0
  const minSourceDimensionForCrop = options.minSourceDimensionForCrop ?? 256
  const shortSide = Math.min(originalWidth, originalHeight)
  const belowRecommendedResolution = shortSide > 0 && shortSide < options.minShortSide
  if (originalWidth < minSourceDimensionForCrop || originalHeight < minSourceDimensionForCrop || (originalWidth <= options.cropSize && originalHeight <= options.cropSize)) {
    return { originalWidth, originalHeight, minShortSide: options.minShortSide, belowRecommendedResolution, crops: [] }
  }

  const cropSize = Math.max(64, Math.min(options.cropSize, originalWidth, originalHeight))
  // Downscale to a bounded luminance map for fast focal-plane scanning, suppressing high-ISO noise before gradient scoring.
  const scanMax = 960
  const { data: scanData, info: scanInfo } = await sharp(bytes, { limitInputPixels })
    .autoOrient()
    .resize({ width: scanMax, height: scanMax, fit: 'inside', withoutEnlargement: true })
    .greyscale()
    .blur(0.8)
    .raw()
    .toBuffer({ resolveWithObject: true })

  const sw = scanInfo.width
  const sh = scanInfo.height
  const scaleX = originalWidth / sw
  const scaleY = originalHeight / sh
  const winSize = Math.max(16, Math.min(sw - 2, sh - 2, Math.round(cropSize / Math.max(scaleX, scaleY))))

  // Scan the central subject zone (avoiding outer 8% border artifacts) on a 5x5 grid.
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
      // Slight preference toward upper-middle subject area (where faces and primary details usually sit).
      const dist = Math.hypot(cx - 0.5, (cy - 0.44) * 1.1)
      const centerWeight = Math.max(0.7, 1 - dist * 0.45)
      const score = windowGradientScore(scanData, sw, left, top, winSize)
      candidates.push({ left, top, size: winSize, cx, cy, score, centerWeight })
    }
  }

  candidates.sort((a, b) => (b.score * b.centerWeight) - (a.score * a.centerWeight))
  const primary = candidates[0]!
  // Pick a spatially distinct secondary detail patch so a single foreground twig cannot mask an out-of-focus subject.
  const minSeparation = Math.max(0.18, (winSize / Math.min(sw, sh)) * 0.85)
  const secondary = candidates.find(window => Math.hypot(window.cx - primary.cx, window.cy - primary.cy) >= minSeparation)

  const selected: readonly { label: SourcingClarityCrop['label']; window: CandidateWindow }[] = secondary
    ? [{ label: 'primary-focus', window: primary }, { label: 'secondary-detail', window: secondary }]
    : [{ label: 'primary-focus', window: primary }]

  const crops: SourcingClarityCrop[] = []
  for (const item of selected) {
    const left = Math.max(0, Math.min(originalWidth - cropSize, Math.round(item.window.cx * originalWidth - cropSize / 2)))
    const top = Math.max(0, Math.min(originalHeight - cropSize, Math.round(item.window.cy * originalHeight - cropSize / 2)))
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
    crops,
  }
}
