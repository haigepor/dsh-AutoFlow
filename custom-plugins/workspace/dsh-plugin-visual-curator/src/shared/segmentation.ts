/** Experimental object masks supply measured source pixels without changing historical planning policies. */
import * as z from 'zod'
import { normalizedRectSchema } from './model.ts'

const point = z.strictObject({ x: z.number().min(0).max(1), y: z.number().min(0).max(1) })

/** New tasks freeze these instructions with their local-mask policy. */
export const wallpaperSegmentationPrompts = {
  plan: { version: 'wallpaper-segmentation-plan-v1' as const, text: '只识别原图静物的视觉焦点与完整物体，固定实体身份、主次、原有可见范围和关系。按物理身份与功能结构定义实体，不按颜色、材质、纹理或图像连通块拆分；固有部件属于所属整体。独立物体不会因接触、承托、盛装或相互遮挡而合并。多个共同主角各保留实体ID，通过focalSubject组成构图组，不混成一个实体。同一实体被遮挡分开的可见部分仍属于同一ID，只分割实际可见像素，不推测遮挡背后。为每个完整主角与独立关键部件选择分布于其可见部分的正提示点，负提示只放在不属于该实体的邻物或背景；不能把同一实体的其他部件作为负提示。细长、低对比或无法辨认的归属须记录uncertainties，不能省略。focalSubject.entityIds仅且完整列出所有primary；whole或uncertain取景不填写layoutFocus，partial或close-up才提供可见核心。rect仅为粗略身份范围，不逐边量端点。不要计算裁剪、画布、安全区、缩放、摆位或输出尺寸，Host用经独立审核的本地掩码计算几何量。只提交简短结构化事实。人物、动物、车辆及无法确认主体的图填unsupported和uncertain，本实验不处理这些类别。' },
  audit: { version: 'wallpaper-segmentation-audit-v1' as const, text: '独立核对原图静物与对应青色掩码。须涵盖该实体全部可见部件，排除单列陪衬，不凭掩码本身认定正确。缺部件填missing-parts，误并他物填wrong-entity，无法判定或出现人物动物车辆填uncertain。只审核覆盖与身份，不重新猜坐标，不讨论裁剪和安全区。用一句具体像素理由提交。' },
  review: { version: 'wallpaper-segmentation-review-v1' as const, text: '对照原图，独立审核actual-wallpaper最终交付图。只在整张成品坐标中量每个冻结主角及关键部件的真实可见外缘，不能照抄规划框。原图尺寸已有独立审核的原生掩码，本次不重复量原图。保留每个冻结实体及其全部可见固有部件、相互关系、遮挡、原有取景、媒介与材质；只允许usage.sourceEdgeContinuation授权的非关键外缘自然补全。明显主体损坏、重复、拼接或严重模糊才填major；轻微软化与审美差异填minor；疑点填uncertainties，不用再次生图取得通过。陪衬、地面和背景出现不自然断口或贴块，也记录定位明确的collage-seam；正常阴影、木板线和原图遮挡不是拼接。sourcePreservation与sourceStyle分别用真实像素证据判断。Host用实测范围计算安全区与相对尺寸，不执行超分；普通尺寸适配不改善细节。' },
}

/** Instructions persisted by the accepting task, never silently refreshed during recovery. */
const legacyPromptBundle = z.strictObject({
  plan: z.strictObject({ version: z.literal('wallpaper-segmentation-plan-v1'), text: z.string().min(1) }),
  audit: z.strictObject({ version: z.literal('wallpaper-segmentation-audit-v1'), text: z.string().min(1) }),
  review: z.strictObject({ version: z.literal('wallpaper-segmentation-review-v1'), text: z.string().min(1) }),
})

/** Current semantic and mask-review instructions; legacy bundles remain unchanged. */
export const wallpaperSegmentationPromptsV2 = {
  plan: { version: 'wallpaper-segmentation-plan-v2' as const, text: wallpaperSegmentationPrompts.plan.text + ' sourceStructure记录每个实体全部可见固有部件，每个部件有唯一partId、所属entityId、名称和本体内部seed，该seed必须同时列入所属实体positive。颜色、材质与遮挡后的连通片不独立成为实体。独立物体保留各自ID；接触、承托、盛装和遮挡在relations明确记录，独立关键对象以required-by指向主角。一个构图组沿用focalSubject.entityIds，不创建融合实体。正点覆盖各部件，负点不得落在同一实体部件上。无法确定部件归属时保留uncertainties，不猜归属或省略。' },
  audit: { version: 'wallpaper-segmentation-audit-v2' as const, text: '对照原图、冻结实体/部件/关系与青色掩码，逐项审核本次changedEntityIds。独立物体的接触不等于同一身份；遮挡造成的不连通不等于部件缺失。检查全部可见部件与轮廓，不能用提示点覆盖或内部掩码分数代替像素证据。accepted时correction=null；漏选missing-parts、混选wrong-entity或uncertain时，仅能在真实可辨的争议区域给出correction：完整原图归一化roi和新增positive/negative点。点须位于roi内，负点不能指向同一实体的固有部件。不能定位可靠修正点或实体归属本身矛盾时correction=null并说明。已通过实体只作邻接关系参考，不重复测量，不更名、不改主次、不生图、不讨论安全区。简短提交具体可见证据。' },
  review: { ...wallpaperSegmentationPrompts.review, version: 'wallpaper-segmentation-review-v2' as const },
}

/** Point proposals remain revisable measurements; semantic parts carry no coordinates. */
export const wallpaperSegmentationPromptsV3 = {
  plan: { version: 'wallpaper-segmentation-plan-v3' as const, text: wallpaperSegmentationPrompts.plan.text + ' sourceStructure使用entity-structure-v2，仅记录所有可见固有部件的partId、entityId和name；不在部件重复写seed。部件数量与每轮采样点数量分开，不能为八个提示点删除第九个部件。segmentationPrompts每个实体选1至8个分布在本体可见像素内部的positive及明确外部negative；这些点是待验证测量，不是实体身份或人工真值。共同主角沿用focalSubject，接触、遮挡和盛装保留独立身份。仅当原图确实显示透明透视或反射叠加时才记录transparent-through关系及具体evidence。优先识别完整物理或功能整体：植物的花、叶、枝干，器物本体与固有把手或线缆属于同一实体，不能把鲜明部位拆成主角后把相连结构降为普通陪衬。自然组合内真正独立的物体各保留ID并共用focalSubject；每个实体必须含自己的全部可见结构。单列supporting必须是独立陪衬，而非其他主角的固有部分。' },
  audit: { version: 'wallpaper-segmentation-audit-v3' as const, text: '对照原图与本轮变更实体的原色轮廓/正负点标注，先逐点核验所属实体，再检查全部可见部件与轮廓。点自洽不证明归属。usage.conflicts为实际掩码的跨实体重叠，未获透明透视/反射授权的冲突实体禁止accepted。wrong-entity、missing-parts或uncertain须在能定位时给出原图归一化roi及修正positive/negative；旧正点落在他物上时，把该点列入negative并补正确positive，以替换错误测量。部件身份不变，点坐标可修正。accepted时correction=null。只审auditEntityIds所列的变更或尚待验证实体，复用已通过邻物；不能确定归属或点位时说明证据缺口。每个reason限一句，不重复整个场景。' },
  review: { version: 'wallpaper-segmentation-review-v3' as const, text: wallpaperSegmentationPrompts.review.text + ' 每项只提交结果、实际成品位置和一句像素证据；仅对实际缺陷列defects，不重复全景描述或逐项复述规则。源图掩码是候选测量，不是人工真值；发现实体归属矛盾应记录具体不确定项。固定硬安全区与构图参考线以usage中的冻结策略为准。' },
}

/** New admissions select one complete version; recovery reads its saved bundle. */
export const wallpaperSegmentationPromptsSchema = z.union([legacyPromptBundle, z.strictObject({
  plan: z.strictObject({ version: z.literal('wallpaper-segmentation-plan-v2'), text: z.string().min(1) }),
  audit: z.strictObject({ version: z.literal('wallpaper-segmentation-audit-v2'), text: z.string().min(1) }),
  review: z.strictObject({ version: z.literal('wallpaper-segmentation-review-v2'), text: z.string().min(1) }),
}), z.strictObject({
  plan: z.strictObject({ version: z.literal('wallpaper-segmentation-plan-v3'), text: z.string().min(1) }),
  audit: z.strictObject({ version: z.literal('wallpaper-segmentation-audit-v3'), text: z.string().min(1) }),
  review: z.strictObject({ version: z.literal('wallpaper-segmentation-review-v3'), text: z.string().min(1) }),
})])

const focusedAuditViewSchema = z.strictObject({
  version: z.literal('focused-v1'),
  frameContactTolerancePixels: z.number().int().min(0).max(4).optional(),
  entitiesPerRequest: z.number().int().min(1).max(4).default(2),
  maxDimension: z.number().int().min(512).max(2048).default(960),
  pointRadiusPixels: z.number().int().min(8).max(128).default(48),
})
const repairBudgetSchema = z.strictObject({
  maxRounds: z.number().int().min(0).max(2).default(1),
  maxMs: z.number().int().min(1000).max(300000).default(120000),
})
const sha256Hex = z.string().regex(/^[0-9a-f]{64}$/)
const localPolicy = z.strictObject({
  version: z.literal('mediapipe-interactive-v1'), browserChannel: z.enum(['chrome', 'msedge', 'chromium']).default('chrome'),
  executablePath: z.string().min(1).optional(), timeoutMs: z.number().int().min(1000).max(300000).default(60000),
  threshold: z.number().positive().max(1).default(0.5), maxPixels: z.number().int().positive().default(8000000),
})
const pythonL0Policy = z.strictObject({
  version: z.literal('python-efficientvit-sam-l0-v1'),
  pythonExecutable: z.string().min(1),
  moduleRoot: z.string().min(1).optional(),
  encoderPath: z.string().min(1),
  encoderSha256: sha256Hex,
  decoderPath: z.string().min(1),
  decoderSha256: sha256Hex,
  windowsDllDirectory: z.string().min(1).optional(),
  threads: z.number().int().min(1).max(32).default(4),
  timeoutMs: z.number().int().min(1000).max(300000).default(120000),
  maxPixels: z.number().int().positive().default(8000000),
  roiPaddingRatio: z.number().min(0).max(1).default(0.15),
  repair: repairBudgetSchema.prefault({}),
  maximumUnexplainedOverlapRatio: z.number().min(0).max(1).default(0),
  auditView: focusedAuditViewSchema.optional(),
})
/** Explicit new-task policy; v1 never acquires repair defaults during recovery. */
export const sourceSegmentationPolicySchema = z.discriminatedUnion('version', [localPolicy, localPolicy.extend({
  version: z.literal('mediapipe-interactive-v2'), repair: repairBudgetSchema.prefault({}),
}), localPolicy.extend({
  version: z.literal('mediapipe-interactive-v3'), repair: repairBudgetSchema.prefault({}),
  maximumUnexplainedOverlapRatio: z.number().positive().max(1).default(0.15),
  ownership: z.enum(['exclusive-confidence-v1', 'confidence-seeds-v2']).optional(),
  auditView: focusedAuditViewSchema.optional(),
}), pythonL0Policy])

/** Source segmentation policy generation selector. */
export type SourceSegmentationVersion = z.infer<typeof sourceSegmentationPolicySchema>['version']

/** @param version Frozen segmentation policy generation. @returns Whether the policy uses entity-structure-v2, focused audit views and v3 prompt bundles. */
export function isSourceSegmentationV3Like(version: SourceSegmentationVersion): boolean {
  return version === 'mediapipe-interactive-v3' || version === 'python-efficientvit-sam-l0-v1'
}

/** Visible integral parts belong to one entity; focalSubject remains the sole composition-group owner. */
export const sourceStructureSchema = z.strictObject({
  version: z.literal('entity-structure-v1'),
  parts: z.array(z.strictObject({ partId: z.string().min(1), entityId: z.string().min(1), name: z.string().min(1).max(160), seed: point })).min(1).max(96),
  relations: z.array(z.strictObject({ fromEntityId: z.string().min(1), toEntityId: z.string().min(1), kind: z.enum(['touches', 'supports', 'contains', 'occludes', 'required-by']) })).max(48),
})

/** Semantic ownership is independent of provisional prompt coordinates. */
export const sourceStructureV2Schema = z.strictObject({
  version: z.literal('entity-structure-v2'),
  parts: z.array(sourceStructureSchema.shape.parts.element.omit({ seed: true })).min(1).max(96),
  relations: z.array(z.union([sourceStructureSchema.shape.relations.element, z.strictObject({ fromEntityId: z.string().min(1), toEntityId: z.string().min(1), kind: z.literal('transparent-through'), evidence: z.string().min(1).max(300) })])).max(48),
})
/** Persist each graph generation without rewriting earlier measured seed facts. */
export const sourceStructureEvidenceSchema = z.union([sourceStructureSchema, sourceStructureV2Schema])

/** Source ownership can identify an existing instance, background, or an unresolved pixel. */
export const sourceMaskPointOwnerSchema = z.discriminatedUnion('kind', [z.strictObject({ kind: z.literal('entity'), entityId: z.string() }), z.strictObject({ kind: z.literal('background') }), z.strictObject({ kind: z.literal('uncertain') })])

/** A local correction cannot rename entities or revise their frozen semantic relationships. */
export const sourceMaskAuditEntitySchema = z.strictObject({
  entityId: z.string(), result: z.enum(['accepted', 'uncertain', 'wrong-entity', 'missing-parts']), reason: z.string().min(1).max(1200),
  correction: z.strictObject({ roi: normalizedRectSchema, positive: z.array(point).max(8), negative: z.array(point).max(8) }).nullable(),
  pixelEvidence: z.array(z.strictObject({ point, kind: z.enum(['missing-part', 'wrong-entity', 'leakage']), sampleId: z.string().optional(), owner: sourceMaskPointOwnerSchema.optional() })).max(8).optional(),
})

/** Observed source ownership is separate from a candidate mask selecting the pixel; old receipts omit owner. */
export const sourceMaskPointCheckSchema = z.strictObject({
  pointId: z.string(), result: z.enum(['inside', 'outside', 'uncertain']),
  owner: sourceMaskPointOwnerSchema.optional(),
})

/** Separate request controls for coordination and operation agents, frozen only at admission. */
export const nativeWallpaperAgentControlsSchema = z.strictObject({
  coordination: z.strictObject({ maxTokens: z.number().int().positive(), temperature: z.number().min(0).max(2), reasoningEffort: z.enum(['low', 'medium', 'high']) }),
  operation: z.strictObject({ maxTokens: z.number().int().positive(), temperature: z.number().min(0).max(2), reasoningEffort: z.enum(['low', 'medium', 'high']) }),
})

/** Model-selected interior and exclusion pixels, independently bound to each frozen entity ID. */
export const sourceSegmentationPromptsSchema = z.array(z.strictObject({
  entityId: z.string().min(1), positive: z.array(point).min(1).max(8), negative: z.array(point).min(1).max(8),
})).min(1).max(16)

const maskEvidence = z.strictObject({ entityId: z.string(), maskId: z.string(), candidateMaskId: z.string().optional(), overlayId: z.string(), rect: normalizedRectSchema,
  foregroundPixels: z.number().int().positive(), segmentMs: z.number().nonnegative(),
  maskPixelsSha256: sha256Hex.optional(), score: z.number().finite().optional(), encoderCacheHit: z.boolean().optional(),
  pointChecks: z.strictObject({ missingPositive: z.array(point), selectedNegative: z.array(point) }).optional() })

/** Saved masks and every immutable correction round are bound to one original and semantic identity. */
export const sourceSegmentationEvidenceSchema = z.strictObject({
  version: z.enum(['mediapipe-interactive-v1', 'mediapipe-interactive-v2', 'mediapipe-interactive-v3', 'python-efficientvit-sam-l0-v1']), sourceImageVersionId: z.string(), sourceDigest: z.string(),
  identityDigest: z.string(), identityVersion: z.literal('semantic-parts-v1').optional(), modelSha256: z.string(), runtimeVersion: z.enum(['1.2.3', 'python-l0-v1']), prompts: sourceSegmentationPromptsSchema,
  structure: sourceStructureEvidenceSchema.optional(),
  repair: z.strictObject({ startedAt: z.number(), deadlineAt: z.number(), stop: z.enum(['pending', 'complete', 'round-limit', 'time-limit', 'no-correction', 'pixel-conflict']) }).optional(),
  rounds: z.array(z.strictObject({ round: z.number().int().min(0).max(2), requestId: z.string(), changedEntityIds: z.array(z.string()), auditEntityIds: z.array(z.string()).optional(),
    prompts: sourceSegmentationPromptsSchema, masks: z.array(maskEvidence),
    audit: z.strictObject({ requestId: z.string(), requestIds: z.array(z.string()).min(1), entities: z.array(sourceMaskAuditEntitySchema), pointChecks: z.array(sourceMaskPointCheckSchema).optional() }).optional(),
  })).optional(),
  loadMs: z.number().nonnegative(), imageMs: z.number().nonnegative(), totalMs: z.number().nonnegative(), masks: z.array(maskEvidence),
  review: z.strictObject({ requestId: z.string(), entities: z.array(z.strictObject({ entityId: z.string(),
    result: z.enum(['accepted', 'uncertain', 'wrong-entity', 'missing-parts']), reason: z.string().min(1).max(1200) })) }).optional(),
}).superRefine((value, context) => {
  const expectedRuntime = value.version === 'python-efficientvit-sam-l0-v1' ? 'python-l0-v1' : '1.2.3'
  if (value.runtimeVersion !== expectedRuntime) context.addIssue({ code: 'custom', path: ['runtimeVersion'], message: `Version ${value.version} requires runtimeVersion ${expectedRuntime}.` })
  if (value.version === 'mediapipe-interactive-v1') return
  const v3Like = isSourceSegmentationV3Like(value.version)
  if (!value.structure || !value.rounds?.length) { context.addIssue({ code: 'custom', message: 'Versioned segmentation requires frozen part ownership and an original mask round.' }); return }
  if (v3Like && value.structure.version !== 'entity-structure-v2') context.addIssue({ code: 'custom', path: ['structure'], message: 'Version 3 and Python L0 retain semantic ownership independently of prompt coordinates.' })
  const latest = new Map<string, z.infer<typeof maskEvidence>>()
  for (const [index, round] of value.rounds.entries()) {
    const ids = round.changedEntityIds
    const exact = (actual: string[]) => actual.length === ids.length && new Set(actual).size === ids.length && actual.every(id => ids.includes(id))
    if (round.round !== index || !ids.length || new Set(ids).size !== ids.length || !exact(round.masks.map(mask => mask.entityId)) || !exact(round.prompts.map(prompt => prompt.entityId)) || round.masks.some(mask => !mask.pointChecks)) context.addIssue({ code: 'custom', path: ['rounds', index], message: 'Each round records exactly its changed entities, prompts and checked pixels.' })
    const audited = round.auditEntityIds ?? ids
    if (new Set(audited).size !== audited.length || ids.some(id => !audited.includes(id)) || audited.some(id => !ids.includes(id) && (!latest.has(id) || !v3Like || !value.rounds?.[index - 1]?.audit?.entities.some(entity => entity.entityId === id && entity.result !== 'accepted')))) context.addIssue({ code: 'custom', path: ['rounds', index, 'auditEntityIds'], message: 'Recheck only changed or previously unaccepted entities; reuse their unchanged masks.' })
    if (round.audit && (round.audit.entities.length !== audited.length || new Set(round.audit.entities.map(entity => entity.entityId)).size !== audited.length || round.audit.entities.some(entity => !audited.includes(entity.entityId)))) context.addIssue({ code: 'custom', path: ['rounds', index, 'audit'], message: 'Audit exactly this round’s changed masks.' })
    if (index > 0) {
      const prior = value.rounds[index - 1]
      if (!prior?.audit || ids.some(id => !latest.has(id) || !prior.audit?.entities.some(entity => entity.entityId === id && entity.result !== 'accepted'))) context.addIssue({ code: 'custom', path: ['rounds', index], message: 'Only a previously failed entity may change; accepted masks remain immutable.' })
    }
    for (const mask of round.masks) latest.set(mask.entityId, mask)
  }
  if (latest.size !== value.masks.length || value.masks.some(mask => latest.get(mask.entityId)?.maskId !== mask.maskId || latest.get(mask.entityId)?.overlayId !== mask.overlayId)) context.addIssue({ code: 'custom', path: ['masks'], message: 'Current masks must reference the latest saved evidence for each original entity.' })
  if (value.repair?.stop === 'complete' && (!value.review || value.review.entities.length !== latest.size || value.review.entities.some(entity => entity.result !== 'accepted') || !value.rounds.at(-1)?.audit)) context.addIssue({ code: 'custom', path: ['repair'], message: 'A completed correction still needs independent acceptance of every current entity.' })
})
