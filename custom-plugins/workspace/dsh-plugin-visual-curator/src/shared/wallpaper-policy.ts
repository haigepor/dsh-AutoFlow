import { sourceSegmentationPolicySchema, nativeWallpaperAgentControlsSchema } from './segmentation.ts'
/** Task-frozen processing effort and measured peripheral overflow. */
import * as z from 'zod'
import type { WallpaperReview, WallpaperSettings } from './wallpaper.ts'

/** @param policy Frozen source intent. @returns Whether planning verifies source edges and protects the complete visible subjects. */
export function wallpaperUsesLocalSourceExtrema(policy: WallpaperSettings['sourceIntentPolicy']): boolean {
  return policy?.alignment === 'subject-fill-v1' && policy.wholeSubjectSafety === 'extrema-v3'
}

/** Pixel evidence for the white date and time; it can reject but never qualify an image by itself. */
export const wallpaperClockContrastPolicySchema = z.strictObject({ version: z.literal('white-clock-v1').default('white-clock-v1'), minimumRatio: z.number().min(1).max(21).default(3), minimumReadableFraction: z.number().gt(0).max(1).default(0.9) })
/** Soft natural sky-recoloring policy when an overexposed white sky collides with white lock-screen clock glyphs. */
export const wallpaperClockSkyTonePolicySchema = z.strictObject({
  version: z.literal('natural-sky-v1').default('natural-sky-v1'),
  minimumRatio: z.number().min(1).max(21).default(2.3),
  minimumReadableFraction: z.number().gt(0).max(1).default(0.85),
  whiteSkyFractionThreshold: z.number().gt(0).max(1).default(0.45),
  whiteSkyMinLuminance: z.number().min(0.4).max(1).default(0.76),
  whiteSkyMaxChroma: z.number().min(0.02).max(0.6).default(0.18),
})
/** Saved contrast of actual opaque output pixels under the shared clock glyphs. */
export const wallpaperClockContrastSchema = wallpaperClockContrastPolicySchema.extend({ imageVersionId: z.string().min(1), glyphPixels: z.number().int().positive(), readablePixels: z.number().int().nonnegative(), readableFraction: z.number().min(0).max(1), minimumMeasuredRatio: z.number().min(1).max(21) })

/** Frozen authorization distinguishes conservative work from declared generated subject completion. */
export const wallpaperRepairPolicySchema = z.strictObject({
  version: z.literal('subject-repair-v1').default('subject-repair-v1'),
  mode: z.enum(['preserve', 'repair-when-needed']).default('repair-when-needed'),
  maxRepeatedDefects: z.number().int().min(1).max(3).default(2),
})

/** @param settings Frozen task settings; absent policy retains historical source preservation. @returns Whether subject editing is authorized, independently of final qualification. */
export function wallpaperGenerativeRepair(settings: { repairPolicy?: z.infer<typeof wallpaperRepairPolicySchema> | undefined }): boolean {
  return settings.repairPolicy?.mode === 'repair-when-needed'
}

/** @param review Independent candidate evidence. @returns Whether visible subject content needs editing, rather than only whole-canvas placement or configured clock background correction. */
export function wallpaperReviewNeedsSubjectEdit(review: WallpaperReview | undefined): boolean {
  if (!review) return false
  if ('preservationRepairTarget' in review && review.preservationRepairTarget === 'background') return false
  const failed = Object.entries(review.checks).some(([key, check]) => ['subject', 'clarity', 'composition', 'style'].includes(key) && check.result === 'violated')
  if (!failed) return false
  if ('modelIssues' in review && review.subjectIntegrity.output.extent === 'complete' && review.sourceCorrespondence.result === 'satisfied'
    && review.checks.clarity.result === 'satisfied' && review.checks.style.result === 'satisfied' && review.checks.background.result === 'satisfied'
    && review.modelIssues.length > 0 && review.modelIssues.every(issue => issue.kind === 'layout' || issue.kind === 'readability')) return false
  return true
}

/** @param review Full-frame findings. @returns Whether a layout-only failure needs one independent boundary measurement before its coordinates can move the candidate. */
export function wallpaperBoundaryReviewNeeded(review: WallpaperReview): boolean {
  return 'reviewVersion' in review && review.reviewVersion === 'wallpaper-review-source-v4' && !review.criticalDetail && review.subjectIntegrity.output.extent === 'complete' && review.sourceCorrespondence.result === 'satisfied'
    && !wallpaperReviewNeedsSubjectEdit(review) && review.checks.background.result === 'satisfied'
    && review.modelIssues.every(issue => issue.kind === 'layout' || issue.kind === 'readability')
    && (review.layoutChecks.length > 0 || review.checks.protection.result !== 'satisfied')
}

/** Shared instructions apply to planning, generation, routing and independent acceptance. */
export const wallpaperRepairInstructions = `本任务采用usage.settings.repairPolicy（生成请求中为taskPolicy）的冻结策略。repair-when-needed允许针对实际缺陷补画、修改或重构主体，必要时重新生成完整画布；健康部分尽量保留，正常图优先裁剪与保守扩图。保持任务要求、主要对象类型、场景、画风、颜色、合理结构和共同主体；明确身份、文字、标识要求必须保留，不臆造为真实信息。新增细节是生成修复，不是恢复原图真实信息。原图截断或模糊事实照实记录，不能冒称原图完整；授权修复的成品按实际像素独立检查完整性、合理连接、构图、主体安全区、清晰度与背景自然程度。修复范围内必要的结构变化不单独构成原图对应失败，无缺陷内容的无故改变仍失败。原图明确采用肖像特写、半身或局部取景时，按该构图本应呈现的可见主体范围评估完整性；未入镜的腿部或背面不算损坏，不为凑全身而补画。本应入镜的头顶、手指等意外切断仍须如实记录并修复。以原图构图和任务要求为依据，不能把严重车辆缺失或其他真正断缺改称特写来豁免。普通背景、自然景深、无关且本来不可读的小字、正常遮挡与风格柔边不是缺陷。技术错误按技术恢复，不当作图片质量问题。所有预算与累计次数照常生效。
规划、提示词和复审使用同一分类：先确定任务要展示的视觉主角，再确定主角自身不可替代的组成部分，剩余物体按陪衬保留。容纳、接触、承托或靠近主角不是升级为critical-part的充分理由；独立容器、碗、盘、托盘或底座只有自身也是任务主题，或其明确局部确属主角不可缺少的结构时才受硬保护。以食物为主题时，食物是primary，盛放食物的普通碗盘默认supporting；以器皿为主题时器皿本身可以是primary。不得把“保留完整外观”误解为“必须全部进入内侧安全区”。太阳能板、舱段及必要连接等主体自身结构仍不能降为陪衬。确实不承载身份或关键结构的细线末端可单独标外围。
首次规划确定objectRoles身份、角色及regions保护范围，后续生成、复审和返工沿用；只独立观察实际坐标与质量，不能因承托关系、改写描述或安全区是否通过而升级或降级同一实体。usage.objectPolicy提供冻结清单。陪衬越过内侧安全区本身只作提示，不得因此将protection、composition、subject、sourceRepair或sourceCorrespondence判为失败；在相关已通过检查的reason中说明即可，不放入阻塞issues。只有冻结主角/必要结构的位置不合格，或存在具体可见的结构、保真、清晰度、风格、背景等质量缺陷才允许返工。unknown表示证据不足，不能当作已确认缺陷要求重新生图。
整组按Host规划等比缩小和平移、增加四周留白是明确允许的适配，不等于取景或保真损失。对比先抵消这次整体变换，再核查组内相对尺度、位置、遮挡、连接和材质；只有偏离本轮定位画布、单件独立移动或比例失真才失败。纯安全区位置问题只记protection的layout问题，不派生主体破损、构图内容改变或修复越权。阻塞issue提供evidence：kind明确区分safe-area-overflow、frame-truncation和具体内容缺陷，entityIds引用冻结实体，imageVersionId为完整成品ID，outputRect定位真实可见问题；保真与修复比较另给sourceRect。safe-area-overflow只用于冻结主角或必要结构的protection，不得用于subject、composition、sourceRepair或sourceCorrespondence。画框截断与内安全区越界严格分开；无法定位或证明缺陷时记unknown，不以越界文案替代内容证据。
原图有意画框截断不等于损坏。按原图摆放后，逐件区分旧裁切边是否进入成品内部：内部断口须依据可见轴线、材质、透视和光线，合理生成成品视角下应当可见的连续外形，允许在授权区域重画必要的邻接部分；不要用限定“短距离”的浅弧、平切或悬空边假装已经补全。补画是可信的新生成细节，不宣称恢复了原图未记录的真实像素；不得借此新增产品、品牌、额外盘格或未知背面。仍在最终画框外的原有局部取景与正常遮挡可以保留，无须为陪衬进入内侧安全区而缩小核心主体。没有足够可见依据的关键结构保留unknown。`

const nearBoundaryRecheckSchema = z.strictObject({
  minimumInsideRatio: z.number().min(0.9).max(0.97).default(0.93),
  maximumSafeAxisRatio: z.number().positive().max(0.1).default(0.03),
  maximumOutputShortSideRatio: z.number().positive().max(0.1).default(40 / 1845),
})

const expansionReviewSchema = z.strictObject({
  version: z.enum(['expansion-first-v1', 'expansion-first-v2']).default('expansion-first-v2'),
  minimumPlannedScaleRatio: z.number().gt(0).max(1).default(0.8),
  centerDriftMultiplier: z.number().min(1).max(3).default(1.5),
})

/** Frozen safety acceptance keeps historical exact bounds separate from approximate subject placement. */
export const wallpaperAcceptanceSchema = z.discriminatedUnion('version', [
  z.strictObject({ version: z.literal('strict-v1') }),
  z.strictObject({ version: z.literal('practical-v1'), minimumCoreInsideRatio: z.number().gt(0).max(1).default(0.9), minimumCoreSafeAreaRatio: z.number().min(0).max(1).default(0.08), maximumCoreEdgeOverflowRatio: z.number().min(0).max(1).default(0.15), coordinateTolerancePixels: z.number().int().min(0).max(256).default(24), maximumAutomaticCorrections: z.number().int().min(0).max(3).default(1) }),
  z.strictObject({ version: z.literal('practical-v2'), minimumCoreInsideRatio: z.number().min(0.97).max(1).default(0.97), minimumCoreSafeAreaRatio: z.number().min(0).max(1).default(0.08), maximumAutomaticCorrections: z.number().int().min(0).max(3).default(1), nearBoundaryRecheck: nearBoundaryRecheckSchema.optional(), expansionReview: expansionReviewSchema.optional() }),
  z.strictObject({ version: z.literal('daily-v1'), minimumCoreInsideRatio: z.number().min(0.8).max(1).default(0.9), sideOverflowPixels: z.number().int().min(0).max(258).default(66), bottomOverflowPixels: z.number().int().min(0).max(562).default(84), maximumAutomaticCorrections: z.number().int().min(0).max(3).default(1) }),
])

/** Balanced full-frame review escalates at most one unresolved native-detail request. */
/** New review tasks freeze their effective controls and local request limits. */
export const wallpaperReviewBudgetSchema = z.strictObject({
  version: z.literal('bounded-review-v1'), reasoningEffort: z.enum(['low', 'medium', 'high']).optional(),
  maxTokens: z.number().int().positive().optional(), maxMs: z.number().int().positive().default(360000),
  maxSilenceMs: z.number().int().positive().default(120000), maxReasoningChars: z.number().int().positive().optional().describe("Historical field, retained for reading only; reasoning characters are not restricted."),
})

export const wallpaperProcessingSchema = z.strictObject({
  version: z.literal('balanced-v1').default('balanced-v1'),
  reasoningEffort: z.enum(['low', 'medium', 'high']).default('medium'),
  criticalReasoningEffort: z.literal('high').default('high'),
  sourceSelectionReasoningEffort: z.enum(['low', 'medium', 'high']).optional(),
  sourceInspectionReasoningEffort: z.enum(['low', 'medium', 'high']).optional(),
  nativeEvidenceFormatRetries: z.number().int().min(0).max(2).optional(),
  sourceInspectionExecution: z.enum(['direct-v1', 'native-subagents-v1']).optional(),
  sourceInspectionConcurrency: z.number().int().min(1).max(4).optional(),
  sourceInspectionGrouping: z.enum(['balanced-workers-v1', 'capacity-only-v2']).optional(),
  sourceInspection: z.strictObject({ version: z.enum(['risk-guided-v1', 'risk-guided-v2']), edgeMarginPixels: z.number().int().min(0).max(512).default(96) }).optional(),
  sourceSegmentation: sourceSegmentationPolicySchema.optional(),
  subjectSafety: z.strictObject({ version: z.literal('fixed-safe-v1'), coordinateTolerancePixels: z.number().min(0).max(4).default(1) }).optional(),
  reviewBudget: wallpaperReviewBudgetSchema.optional(),
  nativeAgentControls: nativeWallpaperAgentControlsSchema.optional(),
  sourceInspectionCoordinates: z.enum(['crop-local-v1', 'crop-local-grid-v2']).optional(),
  sourceInspectionCoverage: z.literal('full-strips-v1').optional(),
  sourceEdgeEvidenceReuse: z.enum(['confirmed-outline-v1', 'confirmed-sides-v2']).optional(),
  supportingContinuation: z.enum(['interior-structure-v1', 'interior-structure-v2']).optional(),
  acceptance: wallpaperAcceptanceSchema.optional(),
  layoutInsetPixels: z.number().int().min(0).max(256).optional(),
  sourcePreservation: z.boolean().optional(),
  reviewStages: z.enum(['final-only-v1', 'native-and-final-v1']).optional(),
  detailReview: z.literal('disabled-v1').optional(),
  clockContrast: wallpaperClockContrastPolicySchema.optional(),
  clockSkyTone: wallpaperClockSkyTonePolicySchema.optional(),
  maxCanvasAspectCropRatio: z.number().min(0).max(0.1).default(0.04),
  sourceSeam: z.strictObject({ blendPixels: z.number().int().min(1).max(256).default(64), segmentPixels: z.number().int().min(32).max(512).default(256), minimumCrossMean: z.number().min(0).max(255).default(18), minimumRelative: z.number().min(1).max(20).default(4) }).prefault({}),
  maxPeripheralOutsideAreaRatio: z.number().min(0).max(0.02).default(0.005),
  maxTotalOutsideAreaRatio: z.number().min(0).max(0.04).default(0.012),
})

/** Read the frozen practical policy without upgrading historical task settings.
 * @param settings Parsed task settings, including an optional saved processing policy.
 * @returns The saved practical generation, or absence for strict and historical unversioned settings.
 */
export function wallpaperPracticalAcceptance(settings: { processing?: z.infer<typeof wallpaperProcessingSchema> | undefined }) {
  const acceptance = settings.processing?.acceptance
  return acceptance?.version === 'practical-v1' || acceptance?.version === 'practical-v2' ? acceptance : undefined
}

/** Read the frozen daily-crop acceptance policy without upgrading OPPO or historical settings.
 * @param settings Parsed task settings, including an optional saved processing policy.
 * @returns The saved daily-crop policy when this task uses the lightweight daily pipeline.
 */
export function wallpaperDailyAcceptance(settings: { processing?: z.infer<typeof wallpaperProcessingSchema> | undefined }) {
  const acceptance = settings.processing?.acceptance
  return acceptance?.version === 'daily-v1' ? acceptance : undefined
}

/** @param settings Frozen processing settings. @returns The expansion review options if this task opted in. */
export function wallpaperExpansionReview(settings: Parameters<typeof wallpaperPracticalAcceptance>[0]) {
  const acceptance = wallpaperPracticalAcceptance(settings)
  return acceptance?.version === 'practical-v2' ? acceptance.expansionReview : undefined
}

/** Resolve current admission or explicitly requested continuation defaults without introducing a clock contrast requirement.
 * @param configured Current deployment processing choices. @param visionBackend The native backend uses isolated inspection subagents; omission retains direct dispatch. @param admission Direct-crop defaults apply only at an explicitly identified new admission. @returns Validated current policy, including an explicitly configured historical clock rule when present.
 */
export function resolveWallpaperProcessing(configured?: z.input<typeof wallpaperProcessingSchema>, visionBackend?: 'native' | 'compatible', admission?: 'direct-crop-v1'): z.output<typeof wallpaperProcessingSchema> {
  const acceptance = configured?.acceptance
  const current = acceptance?.version === 'practical-v1'
    ? { version: 'practical-v2', minimumCoreInsideRatio: Math.max(0.97, acceptance.minimumCoreInsideRatio ?? 0.97), minimumCoreSafeAreaRatio: acceptance.minimumCoreSafeAreaRatio, maximumAutomaticCorrections: acceptance.maximumAutomaticCorrections }
    : acceptance ?? { version: 'practical-v2' }
  const { maxReasoningChars: _legacyReasoningChars, ...configuredReviewBudget } = configured?.reviewBudget ?? { version: 'bounded-review-v1' as const }
  const directReviewBudget = { maxMs: 600000, maxSilenceMs: 120000, reasoningEffort: 'low' as const, ...configuredReviewBudget }
  return wallpaperProcessingSchema.parse({ layoutInsetPixels: 24, reviewStages: 'final-only-v1', detailReview: 'disabled-v1', sourceSelectionReasoningEffort: 'low', sourceInspectionReasoningEffort: 'low', nativeEvidenceFormatRetries: 2, sourceInspectionConcurrency: 3, sourceInspectionGrouping: 'capacity-only-v2', sourceInspection: { version: 'risk-guided-v2', edgeMarginPixels: 96 }, sourceInspectionCoordinates: 'crop-local-v1', sourceEdgeEvidenceReuse: 'confirmed-sides-v2', supportingContinuation: 'interior-structure-v2',
    nativeAgentControls: { coordination: { maxTokens: 4096, temperature: 0, reasoningEffort: 'low' }, operation: { maxTokens: 1024, temperature: 0, reasoningEffort: 'low' } },
    sourceInspectionExecution: visionBackend === 'native' ? 'native-subagents-v1' : 'direct-v1', ...configured,
    ...(admission === 'direct-crop-v1' && configured?.sourceSegmentation?.version === 'mediapipe-interactive-v3' ? { sourceSegmentation: { ownership: 'confidence-seeds-v2', ...configured.sourceSegmentation, auditView: { version: 'focused-v1', frameContactTolerancePixels: 1, ...configured.sourceSegmentation.auditView } } } : {}),
    ...(admission === 'direct-crop-v1' && configured?.sourceSegmentation?.version === 'python-efficientvit-sam-l0-v1' ? { sourceSegmentation: { ...configured.sourceSegmentation, auditView: { version: 'focused-v1', frameContactTolerancePixels: 1, ...configured.sourceSegmentation.auditView } } } : {}),
    ...(admission === 'direct-crop-v1' ? { ...(configured?.subjectSafety ? { subjectSafety: configured.subjectSafety } : {}), clockSkyTone: configured?.clockSkyTone ?? wallpaperClockSkyTonePolicySchema.parse({}), reviewBudget: directReviewBudget } : configured?.reviewBudget ? { reviewBudget: configuredReviewBudget } : {}),
    acceptance: current.version === 'practical-v2' ? { expansionReview: {}, ...current } : current, sourcePreservation: false })
}

/** Frozen whole-image instructions for source-risk routing before any local measurement. */
export const wallpaperSourceRiskPrompt = {
  version: 'wallpaper-source-risk-v1',
  text: '先整体观察这张完整原图，再按既有协议提交唯一主角或自然主角组合、相连关键结构、普通陪衬、各自可见范围和真实原图取景。框住完整可见实体，保守包含耳尖、脚掌、尾巴、杯脚及保险杠，不追求逐像素分割。只有影响主角、关键结构、顶部或真实画布完整性的具体不确定项才列入全局uncertainties；普通陪衬的原图裁边记录在该物件sourceEdges与sourceIntent中，不升级为主角损伤。明确可见的画框裁切记frame-cropped；framing不确定只表示取景意图，不能据此要求再量陪衬或阻止背景扩图。陪衬断口进入新画布内部时，按已见轴线、材质、透视和场景关系自然衔接，保留健康细节且不改变主角。不自行增加决策、局部放大复审或第二轮全图识别；Host将依据完整原图观察与几何风险分派必要端点核验。',
} as const
