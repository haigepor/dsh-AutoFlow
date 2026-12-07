/** Review actual preview pixels with an independent inspection of the space outside the safe area. */
import * as z from 'zod'
import sharp from 'sharp'
import type { VisionImage, VisionInput } from '../media/vision.ts'
import { wallpaperPositionedSeamRegions } from '../media/wallpaper-render.ts'
import { CuratorError } from '../shared/errors.ts'
import { normalizedRectSchema, type PixelRect } from '../shared/model.ts'
import { wallpaperLayoutCoordinates, wallpaperPracticalRegionBoundary } from '../shared/wallpaper-geometry.ts'
import { wallpaperPracticalAcceptance } from '../shared/wallpaper-policy.ts'
import { previewQualityReviewResultSchema, type PreviewQualityReviewResult } from '../shared/wallpaper-preview-review.ts'
import type { WallpaperPlan, WallpaperSettings } from '../shared/wallpaper.ts'

const note = z.string().trim().min(1).max(240)
const edges = ['left', 'right', 'top', 'bottom'] as const
const partKinds = ['tail', 'paws', 'front-bumper', 'rear-bumper', 'other'] as const
const subjectKind = z.enum(['automobile', 'animal', 'other'])
const visualStatus = z.enum(['pass', 'fail', 'unknown'])
const visualCheck = z.strictObject({ status: visualStatus, reason: note })
const positioning = z.discriminatedUnion('status', [
  z.strictObject({ status: z.literal('located'), rect: normalizedRectSchema }),
  z.strictObject({ status: z.enum(['missing', 'unknown']) }),
])
const partCheck = z.discriminatedUnion('status', [
  z.strictObject({ status: z.literal('intact'), kind: z.enum(partKinds), name: note, reason: note, rect: normalizedRectSchema }),
  z.strictObject({ status: z.enum(['not-visible-in-source', 'damaged', 'unknown']), kind: z.enum(partKinds), name: note, reason: note }),
])
const subjectCheck = z.strictObject({ entityId: note, name: note, kind: subjectKind, position: positioning, preservation: visualCheck, parts: z.array(partCheck).max(16) })
const strip = z.strictObject({ cropImageVersionId: note, edge: z.enum(edges), reason: note })
const stripCheck = z.discriminatedUnion('status', [
  strip.extend({ status: z.enum(['clear', 'ordinary-subject', 'unknown']) }),
  strip.extend({ status: z.literal('protected-part'), name: note, point: z.strictObject({ x: z.number().min(0).max(1), y: z.number().min(0).max(1) }) }),
])
const qualityObservation = z.strictObject({
  sourceImageVersionId: note, outputImageVersionId: note, sourceContent: z.enum(['subjects', 'background-only', 'unknown']),
  subjects: z.array(subjectCheck).max(12),
  strips: z.array(stripCheck).max(edges.length),
  seam: visualCheck.extend({ rect: normalizedRectSchema.optional() }),
  quality: visualCheck,
}).superRefine((review, ctx) => {
  if (review.sourceContent === 'subjects' && !review.subjects.length) ctx.addIssue({ code: 'custom', path: ['subjects'], message: 'Review each main subject seen in the original.' })
  if (review.sourceContent === 'background-only' && review.subjects.length) ctx.addIssue({ code: 'custom', path: ['sourceContent'], message: 'A source containing subject rows is not background-only.' })
  if (review.seam.status === 'fail' && !review.seam.rect) ctx.addIssue({ code: 'custom', path: ['seam', 'rect'], message: 'Locate the actual seam in the complete candidate.' })
  const ids = new Set<string>()
  for (const [index, subject] of review.subjects.entries()) {
    if (ids.has(subject.entityId)) ctx.addIssue({ code: 'custom', path: ['subjects', index, 'entityId'], message: 'Report each original subject once.' })
    ids.add(subject.entityId)
    const required = subject.kind === 'automobile' ? ['front-bumper', 'rear-bumper'] : subject.kind === 'animal' ? ['tail', 'paws'] : []
    for (const part of required) if (!subject.parts.some(row => row.kind === part)) ctx.addIssue({ code: 'custom', path: ['subjects', index, 'parts'], message: `Include the ${part} check, even if it is not visible in the original.` })
  }
})

type Observation = z.infer<typeof qualityObservation>
type Target = { edge: typeof edges[number]; rect: z.infer<typeof normalizedRectSchema>; line: number }
type Binding = Target & { cropImageVersionId: string }
type Check = PreviewQualityReviewResult['checks'][number]

/** Instructions for review of immutable source and preview pixels. */
export const wallpaperPreviewReviewPrompt = {
  version: 'wallpaper-review-source-v4',
  text: [
    '执行扩图预览的独立质量复审。wallpaper-original 是冻结原图，actual-wallpaper 是实际预览。先从原图识别主体，再在预览图内测量实际完整轮廓。旧规划和计划框仅用于识别同一实体，不能用其坐标替代实拍。用冻结的实体 ID 和非空名称。',
    'subjects 报告原图每个主体。position.rect 用实际预览的全图归一化坐标。给汽车标记 automobile，包含两端保险杠、外伸车件和车轮。动物标记 animal，检查所有可见耳尖、尾尖和脚爪，包含抬起的后脚及逆光下真实毛边。parts 内动物必须分别给 tail 和 paws，车必须分别给 front-bumper 和 rear-bumper。检查原图能看到的全部爪，paws.rect 取其整体紧框。其他可见关键附属结构用 other。只在原图确实看不到该部位时填 not-visible-in-source。原图可见而成品裁断、消失、变形或少了一只脚时填 damaged，无法辨认才填 unknown。排除地面倒影、阴影及不相连的场景道具。',
    'strips 是实际预览在安全线外的长条原生像素。按声明顺序逐条扫描整条，特别沿右边看伸出的后脚和白色爪尖，不能只盯尾巴。还能在框外看见关键部位或汽车任何部分，就填 protected-part 并给出该裁片内确实在线外的像素点 point。边缘取整可能带进一窄条安全区，按每条声明的 lineInCrop 判定。只有普通非关键主体像素在线外时填 ordinary-subject；确认没有主体像素才填 clear。看不清、无法确认像素归属时填 unknown。',
    'seam 单独检查旧背景与新增区域的接续，留意直线截断、光线景深断层、纹理复制和黏贴接边。天然轮廓、影子、道路和竹竿边缘不算拼缝。确认有接缝时给预览全图 rect；看不清填 unknown。quality 检查实际图的畸变、重影和明显细节损失。无需给总体通过结论，按实际像素逐项填 JSON。',
  ].join('\n'),
} as const

function safetyStrips(settings: WallpaperSettings): Target[] {
  const { left, right, top, bottom } = wallpaperLayoutCoordinates(settings).protectedNormalized
  const strips: Target[] = [
    { edge: 'left', line: left, rect: { x: 0, y: 0, width: left, height: 1 } },
    { edge: 'right', line: right, rect: { x: right, y: 0, width: 1 - right, height: 1 } },
    { edge: 'top', line: top, rect: { x: 0, y: 0, width: 1, height: top } },
    { edge: 'bottom', line: bottom, rect: { x: 0, y: bottom, width: 1, height: 1 - bottom } },
  ]
  return strips.filter(target => target.rect.width > 0 && target.rect.height > 0)
}

function stripBindings(prepared: VisionInput, candidateId: string, targets: readonly Target[]): Binding[] {
  const representations = z.object({ imageRepresentations: z.array(z.object({
    imageVersionId: z.string(), sourceImageVersionId: z.string().optional(), sourceRect: normalizedRectSchema.optional(),
  })) }).parse(prepared.usage).imageRepresentations.filter(view => view.sourceImageVersionId === candidateId)
  return targets.map((target, index) => {
    const view = representations[index]
    if (!view?.sourceRect) throw new CuratorError('reference-unavailable', 'wallpaper-preview-review', 'The actual-image boundary crop is unavailable.')
    return { ...target, rect: view.sourceRect, cropImageVersionId: view.imageVersionId }
  })
}

function coverage(rect: z.infer<typeof normalizedRectSchema>, settings: WallpaperSettings) {
  const safe = wallpaperLayoutCoordinates(settings).protectedNormalized
  const available = Math.max(0, Math.min(rect.x + rect.width, safe.right) - Math.max(rect.x, safe.left))
    * Math.max(0, Math.min(rect.y + rect.height, safe.bottom) - Math.max(rect.y, safe.top))
  return Math.min(1, available / (rect.width * rect.height))
}

function boundary(rect: z.infer<typeof normalizedRectSchema>, settings: WallpaperSettings, isCritical: boolean, isCar = false) {
  const actual = coverage(rect, settings), minimum = settings.compositionPolicy ? isCar ? 1 : 0 : isCritical || isCar ? 1 : Math.max(0.97, wallpaperPracticalAcceptance(settings)?.minimumCoreInsideRatio ?? 0.97)
  const hard = wallpaperPracticalRegionBoundary({ name: '', role: isCritical ? 'critical' : 'subject', safetyClass: isCar ? 'automobile' : 'general',
    left: rect.x * settings.width, top: rect.y * settings.height, width: rect.width * settings.width, height: rect.height * settings.height }, settings)?.hard.length
  return { actual, minimum, pass: hard === undefined ? actual + Number.EPSILON * 4 >= minimum : hard === 0 && actual + Number.EPSILON * 4 >= minimum }
}

function checksForObservation(review: Observation, bindings: readonly Binding[], settings: WallpaperSettings, seamCandidates: number, identicalCrop: boolean): Check[] {
  const checks: Check[] = []
  if (review.sourceContent === 'unknown') checks.push({ kind: 'subject', name: '原图主体', status: 'unknown', reason: '无法确认原图主体，暂不能评估保留率。' })
  for (const subject of review.subjects) {
    const name = subject.name
    if (subject.position.status === 'located') {
      const rect = subject.position.rect
      const { actual, minimum, pass } = boundary(rect, settings, false, subject.kind === 'automobile')
      checks.push({ kind: 'subject', name, rect, coverage: actual, status: pass ? 'pass' : 'fail',
        reason: settings.compositionPolicy && subject.kind !== 'automobile' ? `安全区覆盖率仅供构图参考：${(100 * actual).toFixed(2)}%；已按顶部硬线和真实画布边界检查完整轮廓。` : `实际轮廓框的安全区覆盖率 ${(100 * actual).toFixed(2)}%，要求 ${(100 * minimum).toFixed(0)}%。` })
    } else checks.push({ kind: 'subject', name, status: subject.position.status === 'missing' ? 'fail' : 'unknown', reason: subject.preservation.reason })
    checks.push({ kind: 'quality', name, ...subject.preservation })
    for (const part of subject.parts) {
      if (part.status === 'intact') {
        const { actual, pass } = boundary(part.rect, settings, true, subject.kind === 'automobile')
        checks.push({ kind: 'critical', name: part.name, rect: part.rect, coverage: actual, status: pass ? 'pass' : 'fail',
          reason: settings.compositionPolicy && subject.kind !== 'automobile' ? `${part.reason}；关键部位按顶部硬线和真实画布边界检查。` : `${part.reason}；安全区覆盖率 ${(100 * actual).toFixed(2)}%，要求 100%。` })
      } else checks.push({ kind: 'critical', name: part.name, status: part.status === 'damaged' ? 'fail' : part.status === 'unknown' ? 'unknown' : 'pass', reason: part.reason })
    }
  }
  for (const [index, binding] of bindings.entries()) {
    const result = review.strips[index]
    if (result?.status === 'protected-part') {
      const horizontal = binding.edge === 'left' || binding.edge === 'right'
      const projected = horizontal ? binding.rect.x + result.point.x * binding.rect.width : binding.rect.y + result.point.y * binding.rect.height
      const leading = binding.edge === 'left' || binding.edge === 'top'
      const outside = (projected - binding.line) * (leading ? -1 : 1)
      const pixels = outside * (horizontal ? settings.width : settings.height)
      checks.push({ kind: 'critical', name: result.name, status: outside > 0 ? 'fail' : 'unknown',
        reason: outside > 0 ? `${result.reason}；裁片证据点超出安全线 ${pixels.toFixed(1)} px。` : '局部证据点未落在声明的安全线外，需人工确认。' })
    } else {
      checks.push({ kind: 'critical', name: `安全线外 · ${{ left: '左', right: '右', top: '上', bottom: '下' }[binding.edge]}`, status: !result || result.status === 'unknown' ? 'unknown' : 'pass',
        reason: result?.reason ?? '缺少实际预览裁片复核。' })
    }
  }
  const seam = review.seam
  checks.push({ kind: 'seam', name: '拼接痕迹',
    ...(identicalCrop && seam.status !== 'fail' ? { status: 'pass' as const, reason: '实际预览与原图对应裁剪逐像素一致，裁剪未引入拼缝。' }
      : seamCandidates && seam.status === 'pass' ? { status: 'unknown' as const, reason: `像素筛查发现 ${seamCandidates} 处疑似接缝，需要检查实际局部。` } : seam) })
  checks.push({ kind: 'quality', name: '预览质量', ...review.quality })
  return checks
}

type PreviewReviewInput = {
  original: VisionImage
  candidate: VisionImage
  kind: 'crop' | 'expansion'
  settings: WallpaperSettings
  plan?: WallpaperPlan | undefined
  placedSource?: { left: number; top: number; width: number; height: number } | undefined
  sourceCrop?: PixelRect | undefined
  signal: AbortSignal
  requestId: string
  ask: <T>(input: VisionInput, schema: z.ZodType<T> | ((prepared: VisionInput) => z.ZodType<T>)) => Promise<T>
}

/** Review a saved image pair without taking asset-producing actions.
 * @param input Saved original, actual preview and the request transport that retains model evidence.
 * @returns Program verdict and safety, retention and seam evidence.
 */
export async function reviewWallpaperPreview(input: PreviewReviewInput): Promise<PreviewQualityReviewResult> {
  input.signal.throwIfAborted()
  const { original, candidate, settings, plan } = input
  if (!original.bytes || !candidate.bytes) throw new CuratorError('reference-unavailable', 'wallpaper-preview-review', 'Both saved images must have verified local pixels.')
  const targets = safetyStrips(settings)
  const frozen = plan?.objectRoles?.filter(role => role.role === 'primary').map(({ entityId, name, safetyClass }) => ({ entityId, name, safetyClass })) ?? []
  const seamCandidates = input.kind === 'expansion' && input.placedSource
    ? await wallpaperPositionedSeamRegions(candidate.bytes, input.placedSource, settings, undefined, 'positioned-edge-v4')
    : []
  const sourceCrop = input.kind === 'crop' ? input.sourceCrop : undefined
  const identicalCrop = sourceCrop && await (async () => {
    const { x, y, width, height } = sourceCrop
    const actual = await sharp(candidate.bytes).ensureAlpha().toColourspace('srgb').raw().toBuffer({ resolveWithObject: true })
    if (actual.info.width !== width || actual.info.height !== height) return false
    const cropped = await sharp(original.bytes).extract({ left: x, top: y, width, height }).ensureAlpha().toColourspace('srgb').raw().toBuffer()
    return actual.data.equals(cropped)
  })()
  input.signal.throwIfAborted()
  let bindings: Binding[] = []
  const observation = await input.ask({
    requestId: input.requestId, taskBrief: '只复审这对已保存图像的主体安全、关键部位完整性、拼接痕迹和可见质量。', rules: [],
    images: [{ ...original, role: 'wallpaper-original' }, { ...candidate, role: 'actual-wallpaper' }],
    wallpaperPrompt: settings.compositionPolicy ? { ...wallpaperPreviewReviewPrompt, text: `${wallpaperPreviewReviewPrompt.text}\n本任务使用category-aware-v1：非汽车主体与关键部位顶部不得越过安全线，左右和底部只检查真实画布完整保留，不能因越出安全区参考线否决。strips的左右下区域只把汽车真实像素记protected-part；非车及其爪、尾等可见结构记ordinary-subject，但实际裁断、缺失或变形仍报告damaged。顶部区域的任一主角或关键部位均记protected-part。` } : wallpaperPreviewReviewPrompt, wallpaperReviewProtocol: 'practical-v2',
    detailRegions: targets.map(({ rect }) => ({ imageVersionId: candidate.imageVersionId, rect })),
    usage: { layoutCoordinates: wallpaperLayoutCoordinates(settings), frozenSubjects: frozen,
      seamCandidates, safetyStripEdges: targets.map(target => target.edge) },
  }, prepared => {
    bindings = stripBindings(prepared, candidate.imageVersionId, targets)
    const descriptions = bindings.map(({ cropImageVersionId, edge, rect, line }) => {
      const horizontal = edge === 'left' || edge === 'right'
      return { cropImageVersionId, edge, lineInCrop: (line - (horizontal ? rect.x : rect.y)) / (horizontal ? rect.width : rect.height) }
    })
    return qualityObservation.safeExtend({
      sourceImageVersionId: z.literal(original.imageVersionId), outputImageVersionId: z.literal(candidate.imageVersionId),
      strips: z.array(stripCheck).length(bindings.length).describe(JSON.stringify(descriptions)),
    }).superRefine((review, ctx) => {
      for (const [index, binding] of bindings.entries()) {
        const row = review.strips[index]
        if (row && (row.cropImageVersionId !== binding.cropImageVersionId || row.edge !== binding.edge)) ctx.addIssue({ code: 'custom', path: ['strips', index], message: 'Return the attached image ID and safety edge in order.' })
      }
      for (const subject of frozen) {
        const observed = review.subjects.find(row => row.entityId === subject.entityId)
        if (!observed || subject.safetyClass === 'automobile' && observed.kind !== 'automobile')
          ctx.addIssue({ code: 'custom', path: ['subjects'], message: `Preserve source subject ${subject.entityId} and its automobile classification where applicable.` })
      }
    })
  })
  input.signal.throwIfAborted()
  const checks = checksForObservation(observation, bindings, settings, seamCandidates.length, identicalCrop === true)
  const verdict = checks.some(check => check.status === 'fail') ? 'reject' : checks.some(check => check.status === 'unknown') ? 'needs-review' : 'pass'
  return previewQualityReviewResultSchema.parse({ verdict, checks })
}
