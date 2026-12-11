/** Shared clock drawing, white-glyph contrast, and overexposed white-sky tone analysis on clean wallpapers. */
import sharp from 'sharp'
import type { z } from 'zod'
import type { WallpaperSettings } from '../shared/wallpaper.ts'
import type { wallpaperClockContrastPolicySchema, wallpaperClockContrastSchema, wallpaperClockSkyTonePolicySchema } from '../shared/wallpaper-policy.ts'

/** Inferred scene lighting palette sampled from non-overexposed pixels to keep sky recoloring natural. */
export type ClockSkySceneTone = 'warm-golden' | 'cool-coastal' | 'natural-daylight' | 'soft-neutral'

/** Measured overexposed white-sky conflict and scene color temperature evidence in the lock-screen clock zone. */
export interface ClockWhiteSkyMeasurement {
  readonly contrast: z.infer<typeof wallpaperClockContrastSchema>
  readonly whiteSkyFraction: number
  readonly meanLuminance: number
  readonly sceneTone: ClockSkySceneTone
  readonly nonBrightSceneFraction: number
  readonly triggered: boolean
}

const OUTDOOR_SKY_HINT = /天空|白天空|过曝|云层|白云|蓝天|日落|夕阳|黄昏|暮色|逆光|阳光|晴空|阴天|海面|海边|海岸|沙滩|山峰|山坡|草地|田野|树林|户外|sky|cloud|sunset|sunrise|sunlight|backlit|outdoor|horizon|overcast|golden hour|ocean|beach|mountain|meadow|field/i
const INDOOR_WALL_HINT = /白墙|墙面|室内|客厅|卧室|书房|房间|棚拍|纯白背景|白底|幕布|天花板|white wall|indoor|interior|room|studio|plain white|white backdrop|ceiling/i

/** @param settings Frozen canvas dimensions. @param controls Include bottom lock-screen controls in the simulation. @returns The same clock glyphs for simulation and pixel inspection. */
export function wallpaperClockSvg(settings: Pick<WallpaperSettings, 'width' | 'height'>, controls = true): Buffer {
  const { width, height } = settings
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><g fill="white" font-family="Arial,sans-serif" text-anchor="middle"><text x="${width / 2}" y="550" font-size="80">12 / 09</text><text x="${width / 2}" y="970" font-size="430">09:40</text></g>${controls ? `<g fill="white" fill-opacity=".8"><circle cx="150" cy="${height - 155}" r="60"/><circle cx="${width - 150}" cy="${height - 155}" r="60"/><rect x="${width / 2 - 190}" y="${height - 65}" width="380" height="18" rx="9"/></g>` : ''}</svg>`)
}

function srgbLinear(value: number): number {
  const s = value / 255
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
}

/** Measure background contrast at opaque date/time glyph interiors, excluding antialiased edges and bottom controls.
 * @param bytes Actual opaque final pixels. @param imageVersionId Immutable output identity. @param settings Frozen canvas dimensions. @param policy Frozen minimum contrast and readable coverage.
 * @returns Recorded pixel evidence; a passing measurement does not replace visual acceptance.
 */
export async function wallpaperClockContrast(bytes: Uint8Array, imageVersionId: string, settings: Pick<WallpaperSettings, 'width' | 'height'>, policy: z.infer<typeof wallpaperClockContrastPolicySchema>): Promise<z.infer<typeof wallpaperClockContrastSchema>> {
  const mask = await sharp(wallpaperClockSvg(settings, false)).ensureAlpha().extractChannel('alpha').raw().toBuffer()
  const { data, info } = await sharp(bytes).toColourspace('srgb').removeAlpha().raw().toBuffer({ resolveWithObject: true })
  let glyphPixels = 0, readablePixels = 0, minimumMeasuredRatio = 21
  for (let i = 0; i < mask.length; i++) {
    if (mask[i] !== 255) continue
    const p = i * info.channels
    const luminance = 0.2126 * srgbLinear(data[p]!) + 0.7152 * srgbLinear(data[p + 1]!) + 0.0722 * srgbLinear(data[p + 2]!)
    const ratio = 1.05 / (luminance + 0.05)
    minimumMeasuredRatio = Math.min(minimumMeasuredRatio, ratio); glyphPixels++
    if (ratio >= policy.minimumRatio) readablePixels++
  }
  return { ...policy, imageVersionId, glyphPixels, readablePixels, readableFraction: readablePixels / glyphPixels, minimumMeasuredRatio }
}

/** Measure whether the lock-screen clock zone sits on an overexposed near-white sky and infer the photo's natural scene tone.
 * @param bytes Canvas pixels rendered to `settings.width × settings.height` (opaque or flattened).
 * @param imageVersionId Source or canvas identity for recorded contrast evidence.
 * @param settings Frozen canvas dimensions.
 * @param policy Natural sky-recoloring thresholds.
 * @param semanticContext Optional planning/background text hints used to exclude indoor white walls and pure solid test canvases.
 * @returns Pixel-measured white-sky evidence, inferred scene tone, and whether sky recoloring should trigger.
 */
export async function measureClockWhiteSky(
  bytes: Uint8Array,
  imageVersionId: string,
  settings: Pick<WallpaperSettings, 'width' | 'height'>,
  policy: z.infer<typeof wallpaperClockSkyTonePolicySchema>,
  semanticContext = '',
): Promise<ClockWhiteSkyMeasurement> {
  const contrast = await wallpaperClockContrast(bytes, imageVersionId, settings, {
    version: 'white-clock-v1',
    minimumRatio: policy.minimumRatio,
    minimumReadableFraction: policy.minimumReadableFraction,
  })
  const sampleWidth = 180
  const sampleHeight = Math.max(1, Math.round(sampleWidth * settings.height / settings.width))
  const { data, info } = await sharp(bytes)
    .resize(sampleWidth, sampleHeight, { fit: 'fill' })
    .toColourspace('srgb')
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true })

  // Clock zone: x in [18%, 82%], y in [12%, 34%].
  const x0 = Math.floor(info.width * 0.18), x1 = Math.ceil(info.width * 0.82)
  const y0 = Math.floor(info.height * 0.12), y1 = Math.ceil(info.height * 0.34)
  let clockPixels = 0, whiteSkyPixels = 0, lumSum = 0
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const p = (y * info.width + x) * info.channels
      const r = data[p]! / 255, g = data[p + 1]! / 255, b = data[p + 2]! / 255
      const lum = 0.2126 * srgbLinear(data[p]!) + 0.7152 * srgbLinear(data[p + 1]!) + 0.0722 * srgbLinear(data[p + 2]!)
      const chroma = Math.max(r, g, b) - Math.min(r, g, b)
      clockPixels++
      lumSum += lum
      if (lum >= policy.whiteSkyMinLuminance && chroma <= policy.whiteSkyMaxChroma) whiteSkyPixels++
    }
  }

  // Sample non-overexposed pixels in the lower 55% of the frame to infer overall lighting warmth & palette.
  const sceneY0 = Math.floor(info.height * 0.45)
  let scenePixels = 0, nonBrightPixels = 0
  let sumR = 0, sumG = 0, sumB = 0, chromaSum = 0
  for (let y = sceneY0; y < info.height; y++) {
    for (let x = 0; x < info.width; x++) {
      const p = (y * info.width + x) * info.channels
      const r = data[p]! / 255, g = data[p + 1]! / 255, b = data[p + 2]! / 255
      const lum = 0.2126 * srgbLinear(data[p]!) + 0.7152 * srgbLinear(data[p + 1]!) + 0.0722 * srgbLinear(data[p + 2]!)
      const chroma = Math.max(r, g, b) - Math.min(r, g, b)
      scenePixels++
      // Ignore neutral gray outpaint placeholder (128,128,128) and blown-out highlights.
      const isPlaceholder = Math.abs(data[p]! - 128) <= 2 && Math.abs(data[p + 1]! - 128) <= 2 && Math.abs(data[p + 2]! - 128) <= 2
      if (!isPlaceholder && lum < 0.75) {
        nonBrightPixels++
        sumR += r; sumG += g; sumB += b; chromaSum += chroma
      }
    }
  }

  const whiteSkyFraction = clockPixels > 0 ? whiteSkyPixels / clockPixels : 0
  const meanLuminance = clockPixels > 0 ? lumSum / clockPixels : 0
  const nonBrightSceneFraction = scenePixels > 0 ? nonBrightPixels / scenePixels : 0

  let sceneTone: ClockSkySceneTone = 'soft-neutral'
  if (nonBrightPixels > 0) {
    const avgR = sumR / nonBrightPixels
    const avgG = sumG / nonBrightPixels
    const avgB = sumB / nonBrightPixels
    const avgChroma = chromaSum / nonBrightPixels
    const warmth = avgR - avgB
    if (warmth >= 0.075 && avgR > avgG * 0.96) sceneTone = 'warm-golden'
    else if (warmth <= -0.055) sceneTone = 'cool-coastal'
    else if (avgChroma >= 0.08) sceneTone = 'natural-daylight'
  }

  const pixelConflict = whiteSkyFraction >= policy.whiteSkyFractionThreshold
    && contrast.readableFraction < policy.minimumReadableFraction
  const outdoorHint = OUTDOOR_SKY_HINT.test(semanticContext)
  const indoorWall = INDOOR_WALL_HINT.test(semanticContext)
  const hasRealForeground = nonBrightSceneFraction >= 0.2 && meanLuminance >= policy.whiteSkyMinLuminance
  const triggered = pixelConflict && !indoorWall && (outdoorHint || hasRealForeground)

  return { contrast, whiteSkyFraction, meanLuminance, sceneTone, nonBrightSceneFraction, triggered }
}

/** Build a style-matched, anti-artificial sky recoloring prompt instruction when the clock zone sits on an overexposed white sky.
 * @param measurement Pixel-measured white-sky conflict and inferred scene warmth.
 * @param policy Active soft natural sky-recoloring thresholds.
 * @param skyOnlyEdit True when the photo needed no outpainting and only the white sky needs natural recoloring.
 * @returns Concrete prompt instruction matching the photo's real light direction and color palette.
 */
export function buildClockWhiteSkyInstruction(
  measurement: ClockWhiteSkyMeasurement,
  policy: z.infer<typeof wallpaperClockSkyTonePolicySchema>,
  skyOnlyEdit = false,
): string {
  const toneGuidance = measurement.sceneTone === 'warm-golden'
    ? '顺应原图暖金逆光方向与低饱和胶片影调，将顶部过曝纯白天空自然过渡为柔和的暖金暮霞 / 蜜桃琥珀日落天色（靠近光源一侧保留柔和暖亮光晕，顶部时钟区自然沉静略深）；严禁改成冷蓝色假天空'
    : measurement.sceneTone === 'cool-coastal'
      ? '顺应原图冷调自然光方向与通透影调，将顶部过曝纯白天空自然过渡为柔和低饱和的淡钴蓝 / 雾蓝晴空与轻柔自然云层（顶部略沉静以衬托白字）；严禁高饱和夸张蓝天'
      : measurement.sceneTone === 'natural-daylight'
        ? '顺应原图日光方向与自然写实色温，将顶部过曝纯白天空自然过渡为柔和低饱和的晴朗浅雾蓝 / 暖灰柔云天色（顶部略沉静以衬托白字）；严禁夸张夕阳或色温割裂'
        : '顺应原图柔和中性光色与自然影调，将顶部过曝纯白天空自然过渡为柔和低饱和的淡雾蓝灰 / 柔云天色（顶部略沉静以衬托白字）；严禁高饱和假天空'
  const scope = skyOnlyEdit
    ? '本次原图构图与主体无需扩图或移动，严格保持原图人物、发丝、姿态、前景地物与光线完全不变，仅对顶部过曝纯白天空做自然调色过渡。'
    : '在完成外围背景自然延展的同时，一并将顶部过曝纯白天空平滑调色过渡，使原图天空与新延展天空浑然一体。'
  return `【时钟区白天空自然调色】系统将在画面宽度约25%–75%、高度约15%–31%叠加白色锁屏日期与时间，当前该区域过曝近白占比达${Math.round(measurement.whiteSkyFraction * 100)}%，会与白字冲突。${scope}${toneGuidance}，使白色时钟文字达到至少${policy.minimumRatio}:1的自然可读对比。保留原图逆光发丝光晕、空气透视与真实摄影颗粒；严禁在画面顶部叠加黑色/深灰渐变暗角、矩形压暗块或生硬贴片云，不得压暗或改变主体肤色与前景曝光，且壁纸本身绝不绘制任何日期、时间或界面。`
}
