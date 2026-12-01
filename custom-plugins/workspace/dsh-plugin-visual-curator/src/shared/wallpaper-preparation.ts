/** Persisted source evidence and model submissions for a preparation preview. */
import { z } from 'zod'
import { cropTestBindingSchema, cropTestProposalSchema, cropTestRectSchema } from './crop-test.ts'
import { wallpaperObservedSourceIntentSchema, wallpaperSourceMediumSchema } from './wallpaper-source-intent.ts'
import { wallpaperPreparationRoleSkillsSchema, wallpaperPreparationRoleSkillsV2, wallpaperPreparationExpansionSkillV3, wallpaperPreparationCropSkillV3 } from './wallpaper-preparation-role-skills.ts'

const text = z.string().trim().min(1).max(1200)
const entityId = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/)
const normalizedRect = z.strictObject({
  x: z.number().min(0).max(1), y: z.number().min(0).max(1),
  width: z.number().positive().max(1), height: z.number().positive().max(1),
}).refine(rect => rect.x + rect.width <= 1 && rect.y + rect.height <= 1, 'Rect must stay inside the oriented original.')
const entity = z.strictObject({
  entityId, name: text, role: z.enum(['primary', 'critical-part', 'supporting']),
  safetyClass: z.enum(['general', 'automobile']), rect: normalizedRect,
  evidence: text, sourceIntent: wallpaperObservedSourceIntentSchema,
})

/** Native batch root and its vision worker. Older batches reserve distinct IDs for the two roles. */
export const wallpaperPreparationBindingSchema = cropTestBindingSchema.omit({ kind: true }).extend({
  title: z.string().min(1), cropSessionId: z.string().uuid(), expansionSessionId: z.string().uuid(),
})
export type WallpaperPreparationBinding = z.infer<typeof wallpaperPreparationBindingSchema>

/** Original-image observations usable by both crop and expansion. */
export const wallpaperPreparationObservationSchema = z.strictObject({
  mode: z.enum(['single', 'group', 'scene', 'abstract', 'uncertain']),
  subject: text, evidence: text, sourceMedium: wallpaperSourceMediumSchema,
  objectRoles: z.array(entity).max(24), uncertainties: z.array(text).max(16),
}).superRefine((data, ctx) => {
  if (new Set(data.objectRoles.map(row => row.entityId)).size !== data.objectRoles.length) {
    ctx.addIssue({ code: 'custom', path: ['objectRoles'], message: 'Use a distinct entityId for every object.' })
  }
  if ((data.mode === 'single' || data.mode === 'group') && !data.objectRoles.some(row => row.role === 'primary')) {
    ctx.addIssue({ code: 'custom', path: ['objectRoles'], message: 'Identify the main subject in a single or group composition.' })
  }
  if (data.objectRoles.some(row => row.safetyClass === 'automobile' && row.role === 'supporting')) {
    ctx.addIssue({ code: 'custom', path: ['objectRoles'], message: 'A vehicle receiving automobile safety cannot be a supporting prop.' })
  }
})
export type WallpaperPreparationObservation = z.infer<typeof wallpaperPreparationObservationSchema>

const finding = z.strictObject({
  id: z.string().min(1).max(64), result: z.enum(['clear', 'contains-subject', 'unknown']),
  entityId: entityId.optional(), part: text.optional(),
  rect: normalizedRect.optional().describe('Corrected complete source outline for a named entity visible in this strip. Original-frame clear can correct an underestimated box without claiming a source cutoff; discard clear cannot contain a correction.'),
}).superRefine((value, ctx) => {
  if (value.result !== 'clear' && !value.part) ctx.addIssue({ code: 'custom', path: ['part'], message: 'Name the visible part or uncertainty.' })
  if (value.rect && (!value.entityId || !value.part || value.result === 'unknown' || value.result === 'clear' && !value.id.startsWith('original-'))) {
    ctx.addIssue({ code: 'custom', path: ['rect'], message: 'A corrected rectangle must belong to a named subject found in the strip.' })
  }
})

/** One decision per requested original-frame or discard strip. */
export const wallpaperPreparationEdgesSchema = z.strictObject({ findings: z.array(finding).min(1).max(8), summary: text })
export type WallpaperPreparationEdge = z.infer<typeof finding>
export type WallpaperPreparationEdges = z.infer<typeof wallpaperPreparationEdgesSchema>

/** The expansion worker adds the observed background facts only. */
export const wallpaperPreparationExpansionSchema = z.strictObject({
  backgroundBrief: z.strictObject({ version: z.literal('background-only-v1'), setting: text, light: text, palette: text, texture: text, perspective: text }),
  summary: text,
})
export type WallpaperPreparationExpansion = z.infer<typeof wallpaperPreparationExpansionSchema>

/** Phases shown on preparation canvases. Pixel publication follows a successful decision. */
export const wallpaperPreparationPhaseSchema = z.enum([
  'queued', 'observing', 'checking', 'cropping', 'planning-expansion',
  'waiting-generation', 'crop-ready', 'expansion-ready', 'source-clipped', 'needs-evidence', 'failed',
])
const cropCheck = z.strictObject({ crop: cropTestRectSchema, findings: z.array(finding).max(4), summary: text })
const preparationReceipt = z.strictObject({
  requestId: z.string().min(1), childSessionId: z.string().uuid(), callId: z.string().min(1),
  turn: z.number().int().nonnegative(), stage: z.enum(['observation', 'edges', 'expansion']),
})
const priorCrop = z.strictObject({
  runId: z.string().min(1), previewId: z.string().min(1), crop: cropTestRectSchema,
  subjectRegions: cropTestProposalSchema.options[0].shape.subjectRegions,
})

/** Previously published crop and source observations, already matched to the new input and template. */
export type WallpaperPreparationPriorCrop = z.infer<typeof priorCrop>

const calibrationInstructions = z.strictObject({
  version: z.literal('wallpaper-preparation-calibration-v1'), text: z.string().min(1),
})
const criticalSafetyInstructions = z.strictObject({
  version: z.enum(['wallpaper-preparation-critical-safety-v1', 'wallpaper-preparation-critical-safety-v2']), text: z.string().min(1),
})

/** Inspect original pixels outside the projected safety area of the final placement. */
export const wallpaperPreparationCriticalSafetyInstructions = criticalSafetyInstructions.parse({
  version: 'wallpaper-preparation-critical-safety-v1',
  text: [
    '附件 1 是完整原图，随后是真实原图裁片。每个 safe- 裁片的全部像素都处于最终方案安全区之外。',
    '只找本轮列出的汽车和关键部位。顺着走向追到实际尾尖、爪尖、保险杠或链条末端。看到这些部位的任何真实像素就写 contains-subject，无法核实写 unknown，并给出列明的 entityId 和实际部位。',
    '只看到未列出的主体本体、陪衬、阴影或背景时写 clear 和裁片 ID。不要增删裁片 ID，每个列出的 ID 恰好返回一次。',
  ].join('\n'),
})

/** Current source strips apply the same category limits as the final layout. */
export const wallpaperPreparationCriticalSafetyInstructionsV2 = criticalSafetyInstructions.parse({
  version: 'wallpaper-preparation-critical-safety-v2',
  text: '附件1为完整原图，safe-裁片为本轮声明的安全参考线外真实原图像素。safe-top检查全部列出的主角和关键部位；safe-left、safe-right、safe-bottom只检查汽车及汽车关键部位。出现本方向须严格保护实体的真实像素填contains-subject并给entityId与实际部位；证据不足填unknown。非车在左右下越出参考线是允许的，不因它填contains-subject，但真实画布内保留另有完整检查。其余明确只有陪衬或背景填clear，每个给定裁片ID恰好一次，不增删ID或补造主体。',
})

/** Frozen when a same-source prior and current observation disagree about feasibility. */
export const wallpaperPreparationCalibrationInstructions = calibrationInstructions.parse({
  version: 'wallpaper-preparation-calibration-v1',
  text: [
    '请在唯一附件的完整原图上独立重新测量主体和关键部位四边。按实际可见外缘标定完整原图归一化 rect，背景、暗影和光晕不要并入主体框。',
    '已有裁剪范围和框只能作为定位线索。即使测量结果与历史裁剪冲突，也如实填写，不要为复用历史方案照抄坐标。',
    '原先的主体实体 ID、role 和 safetyClass 保持一一对应。用 evidence 简述重新核对的真实边缘，轮廓看不清时用 sourceIntent.visibility=uncertain。',
  ].join('\n'),
})

/** Same-source evidence saved before it influences placement or a provider operation. */
export const wallpaperPreparationItemSchema = z.strictObject({
  version: z.literal('wallpaper-preparation-v1'), revision: z.number().int().positive(),
  sourceImageVersionId: z.string().min(1), sourceDigest: z.string().min(1),
  phase: wallpaperPreparationPhaseSchema, requestId: z.string().min(1).optional(), summary: text.optional(),
  observation: wallpaperPreparationObservationSchema.optional(), originalEdges: z.array(finding).max(4),
  cropChecks: z.array(cropCheck).max(3), crop: cropTestRectSchema.optional(),
  calibration: z.strictObject({
    prior: priorCrop, originalObservation: wallpaperPreparationObservationSchema,
    instructions: calibrationInstructions, completed: z.boolean(),
  }).optional(),
  criticalSafetyCheck: z.strictObject({
    safeSourceRect: cropTestRectSchema, evidenceDigest: z.string().min(1), findings: z.array(finding).max(4),
    instructions: criticalSafetyInstructions, summary: text,
  }).optional(),
  placementCheck: cropCheck.optional(),
  expansion: wallpaperPreparationExpansionSchema.optional(), receipts: z.array(preparationReceipt),
  previewId: z.string().min(1).optional(),
  historicalPreview: z.strictObject({ runId: z.string().min(1), imageVersionId: z.string().min(1), generationId: z.string().min(1).optional() }).optional(),
})
export type WallpaperPreparationItem = z.infer<typeof wallpaperPreparationItemSchema>

/** Each accepted run pins the full prompt and Skill text used by its native workers. */
export const wallpaperPreparationInstructionsSchema = z.strictObject({
  version: z.enum(['wallpaper-preparation-instructions-v1', 'wallpaper-preparation-instructions-v2', 'wallpaper-preparation-instructions-v3', 'wallpaper-preparation-instructions-v4']), skill: z.string().min(1),
  roleSkills: wallpaperPreparationRoleSkillsSchema.optional(),
  observation: z.string().min(1), edges: z.string().min(1), expansion: z.string().min(1),
}).refine(value => !['wallpaper-preparation-instructions-v3', 'wallpaper-preparation-instructions-v4'].includes(value.version) || value.roleSkills !== undefined, 'V3 instructions require frozen role Skills.')

/** Default preparation guidance for new batches. */
export const wallpaperPreparationInstructions = wallpaperPreparationInstructionsSchema.parse({
  version: 'wallpaper-preparation-instructions-v4',
  roleSkills: { ...wallpaperPreparationRoleSkillsV2, crop: wallpaperPreparationCropSkillV3, expansion: wallpaperPreparationExpansionSkillV3 },
  skill: '仅处理本轮给定原图和证据。用当前会话提供的提交工具记录观察，等待工具确认。字段不存在时保留不确定性。裁剪和扩图的取景、坐标与发布由程序验算。',
  observation: [
    '附件为方向校正后的完整原图。对每个独立主角和不可替代的关键部位分配稳定 entityId；本轮先量像素，不选择裁剪、扩图或成品摆位。',
    '每个实体先逐边查左、上、右、下最外端，再写包围完整可见轮廓的 rect。动物比较双耳、尾尖、每只可见脚和脚掌；杯具沿杯身追到杯梗、透明底座最下沿，并包含吸管和相连蝴蝶结；汽车包含前后保险杠、后视镜与车轮；植物包含相连的最外叶尖和细枝。evidence 简述四边实际对应的部位，不能只写“完整可见”。',
    'rect 以完整原图为基准：x=左端所在列/原图宽，y=顶端所在行/原图高，width=右端比例-x，height=底端比例-y。不要将右端、底端的绝对比例写成 width、height，也不要用目标画布或安全区尺寸归一化。提交前检查四边落回实际部位，透明杯底与反光交界不清时保留 uncertain，不用杯身底部代替。',
    '区分独立主体、动作关键部位和陪衬，排除倒影、阴影和无关背景。记录实际遮挡与原图出画线索，别用猜测补齐未拍到的结构。',
    '保留实体的外观与相互关系。主体或关键部位的可见轮廓无法确认时，用 sourceIntent.visibility 的 uncertain 标出该实体。其它原图观察的不确定性写 uncertainties。本轮只提交原图观察。',
  ].join('\n'),
  edges: [
    '逐一检查表中指定的边和真实裁片。仅返回表中明确列出的裁片 ID，每条裁片恰好一项；id 原样复制，不按实体拆项或自行拼接 ID。同一裁片有多个部位时，在同一项 part 或 summary 中列明，entityId 与 rect 对应本项需修正的实体。漏算部位的 rect 写进对应的裁片结果，以完整原图为基准。不要新增区域 ID。',
    'original- 边只在主角或不可替代的关键部位实际跨出原图画框时写 contains-subject，临近边缘但仍完整写 clear。discard- 带覆盖将移除的每个像素，要核对主角和关键部位是否落在带内。',
    'original- 裁片中看见完整但被初框漏算的耳尖、脚掌、尾毛、杯底或保险杠时，result 仍按是否真正跨出画框判断；未出框可填 clear，同时必须给出该实体 entityId、实际 part 和修正后的完整原图 rect。不要只在 summary 中写出更外侧端点，却保留较小的旧框。discard- 的 clear 表示整条移除带没有保护对象，不能同时附带主体框修正。',
    '裁片左上角不是完整原图原点；rect 仍使用完整原图坐标，依据本轮给定的裁片像素位置换算。顺着脚、尾巴、杯梗、链条或保险杠追到真正末端。先确认部件归属，再检查整条裁片；不能因旧框未覆盖该部位就写 clear。新旧测量有冲突时如实描述，不为保留原裁剪窗忽略外侧像素。',
    '边缘只出现 supporting 的陪衬、普通背景或阴影时写 clear。发现主角或关键部位写部位和对应 entityId；若是新发现的关键部位，写部位即可。原框漏算真实可见边缘时，用 rect 补全同一实体。只在主角或关键部位无法核实时写 unknown。',
  ].join('\n'),
  expansion: [
    '继续使用同一完整原图和已核实的原图主体证据。只描述原画框边界需要向外延续的背景；backgroundBrief 的 setting、light、palette、texture、perspective 各用一句简洁观察，不要求重新布光或整图调色。',
    '不根据原图与目标的长宽比判断扩图幅度或是否需要扩图；程序按安全区选择摆位与空白范围。背景描述不能覆盖已确认的裁剪或摆位。',
    '按原图已有内容延续背景。不要改写主体、原有文字、部位或经确认的框，也不要要求生成原图中不存在的前景。',
    '说明原画框处真实相接的地面、台面、窗框、墙面或地平线如何连续，避免接缝、边框、重复纹理和复制物件。保留全组主体的相对大小、遮挡和位置关系，不分别移动或变形。只提交背景观察，不提交新框或生成结果的合格判断。',
  ].join('\n'),
})
