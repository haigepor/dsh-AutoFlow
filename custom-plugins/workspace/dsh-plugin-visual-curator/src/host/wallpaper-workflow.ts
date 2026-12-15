import { assertHumanApproval, type HumanApprovalReceipt } from './agent-operations.ts'
import { wallpaperSegmentationAuditSchema, wallpaperMaskRepairPrompts, wallpaperMaskPointChecks, wallpaperMaskResolveAuditSamples, wallpaperMaskAuditPixelContradictions, wallpaperMaskConflicts, wallpaperMaskDiagnostic, wallpaperMaskOwnership, wallpaperMaskPointId, wallpaperMaskCorrectionBounds, wallpaperMaskFrameGaps, wallpaperMaskMeasuredRoles, wallpaperMaskIdentityDigest, wallpaperMaskFramingEdges } from './wallpaper-mask-repair.ts'
import { wallpaperMaskAuditViews } from './wallpaper-mask-audit-views.ts'
import { wallpaperRequestBudget } from './wallpaper-request-budget.ts'
import { wallpaperActionPartMeasurementTargets, wallpaperActionPartMeasurementSchema, wallpaperActionPartMeasurementInstruction, applyWallpaperActionPartMeasurements } from './wallpaper-action-part-measurement.ts'
import { segmentWallpaperSource } from '../media/segmentation.ts'
import { isSourceSegmentationV3Like, wallpaperSegmentationPrompts, wallpaperSegmentationPromptsV2, wallpaperSegmentationPromptsV3, wallpaperSegmentationPromptsSchema, sourceMaskAuditEntitySchema, sourceStructureEvidenceSchema } from '../shared/segmentation.ts'
import { wallpaperSegmentationPlanSchema, wallpaperSegmentationObservation } from './wallpaper-segmentation.ts'
import { espcnWeightsDigest as legacyEspcnWeightsDigest } from '../shared/clarity.ts'
/** Profile-owned wallpaper batches freeze qualified sources and persist every layout, edit receipt and review. */
import { wallpaperBoundaryReviewPrompt } from '../shared/wallpaper-repair-prompts.ts'
import * as z from 'zod'
import { createHash } from 'node:crypto'
import sharp from 'sharp'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { ImageGenerationHandle, ImageGenerationId, ImageGenerationTask, ImageGenerationTaskId, LlmRuntime } from '@deepseek-ai/dsh-llm'
import { isAttachmentError, type AttachmentStore, type ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import type { CuratorDomain } from '../domain/curator.ts'
import { contentDigest } from '../domain/repository.ts'
import type { AssetFiles, BlobRef, StructuredVisionProvider, VisionImage, VisionInput, HttpClient, ImageSourceProvider } from '../media/index.ts'
import { MediaError } from '../media/index.ts'
import { bindWallpaperDecisionEvidence, executeWallpaperDecision, wallpaperDecisionApproved, wallpaperDecisionReplan } from './wallpaper-decision.ts'
import { wallpaperDecisionSettingsSchema } from '../shared/wallpaper-decision.ts'
import { wallpaperCanvasReviewPromptV4 } from '../shared/wallpaper-edit-prompts.ts'
import { wallpaperSourceRiskPrompt, resolveWallpaperProcessing, wallpaperDailyAcceptance, wallpaperExpansionReview, wallpaperPracticalAcceptance, wallpaperProcessingSchema, wallpaperRepairPolicySchema, wallpaperGenerativeRepair, wallpaperRepairInstructions, wallpaperReviewNeedsSubjectEdit, wallpaperUsesLocalSourceExtrema } from '../shared/wallpaper-policy.ts'
import { wallpaperPromptPreparationPolicySchema, wallpaperGenerationBriefOutputSchema, wallpaperGenerationBriefPrompt } from '../shared/wallpaper-generation-brief.ts'
import { dailyWallpaperPrompts, wallpaperPlanDetailPrompt } from '../shared/wallpaper-prompts.ts'
import { wallpaperPlanningSourceSchema } from '../shared/direct-crop.ts'
import { requiresSourcingReview } from './direct-crop.ts'
import { sourcingNotesSchema, type SourcingNotes } from '../shared/sourcing.ts'
import { streamingIntakeSchema } from '../shared/direct-crop.ts'
import { sourcingImageManifestKey } from './sourcing.ts'
import { retainWallpaperRegions, retainWallpaperObjectRoles, wallpaperCanReinspectPlan, wallpaperPlanConcerns, wallpaperPlanDetailRect, wallpaperPlanDetailOutputSchema, resolveWallpaperPlanDetail } from '../shared/wallpaper-detail.ts'
import { wallpaperVisionInput, wallpaperSourceCoordinateInstructions } from './wallpaper-vision.ts'
import { wallpaperExecutionRecords } from './wallpaper-execution.ts'
import { createPreviewLookup } from './projection.ts'
import { findWallpaperResponse } from './wallpaper-requests.ts'
import { reviewWallpaperPreview } from './wallpaper-preview-review.ts'
import { applyWallpaperClockContrast, applyWallpaperNoClockRequirement, applyWallpaperSourceSeams, applyWallpaperStableFrameReview, wallpaperSubjectRejection, applyWallpaperSourceReview, wallpaperCriticalReviewTargets, wallpaperCriticalReviewFocus, wallpaperCriticalReviewHistory, applyWallpaperCriticalDetail, wallpaperBoundaryReviewNeeded, applyWallpaperBoundaryDetail, wallpaperSafetyReviewRegions, wallpaperSafetyCropReviewInstruction, wallpaperSafetyCropEvidenceSchema, wallpaperPlacementReviewRegions, wallpaperPlacementCropReviewInstruction, wallpaperRedrawPlacementCrop } from './wallpaper-review.ts'
import { claritySettingsSchema } from '../shared/clarity.ts'
import { backgroundResolutionSettingsSchema, legacyRealEsrganWeightsDigest } from '../shared/background-resolution.ts'
import { wallpaperFramingObservationSchema, wallpaperUnconfirmedSourceEdges } from '../shared/wallpaper.ts'
import { renderWallpaper, renderCompleteWallpaper, wallpaperGeometry, wallpaperOverlays, wallpaperGeneratedFrameSeams, wallpaperFramingAnnotation, wallpaperPositionedSeamRegions, wallpaperSameFullFrame } from '../media/wallpaper-render.ts'
import { wallpaperStackedSubjects, wallpaperFrameSafetyConflict, WallpaperFramingConflictError } from '../shared/wallpaper-geometry.ts'
import { wallpaperFramingInspectionSchema, applyWallpaperFramingInspection, wallpaperFramingDetailRects, wallpaperUnverifiedFramingEdges, wallpaperVerifiedPeripheralEdges, wallpaperFramingCropCoverage } from '../shared/wallpaper-framing.ts'
import { wallpaperAppearanceReferences, wallpaperGenerationReferences, wallpaperPositionedGenerationReferences, wallpaperGenerationPrompt, wallpaperSourceContinuationInstructions, wallpaperPositionedCanvasInstructions, wallpaperCompleteCanvasPrompt, wallpaperOriginalScenePrompt, wallpaperStackedGroupGuide, wallpaperTextureCanvasPrompt, wallpaperUsesFullFrameTexture } from '../media/wallpaper-generation.ts'
import { buildClockWhiteSkyInstruction, measureClockWhiteSky, wallpaperClockContrast, type ClockWhiteSkyMeasurement } from '../media/wallpaper-clock.ts'
import { wallpaperRepairMask, wallpaperSourceRepairNeeded } from '../media/wallpaper-repair.ts'
import { wallpaperPreservationPlanSchema, wallpaperPreservationObservation } from '../shared/wallpaper-preservation.ts'
import { wallpaperGenerationAlignment } from '../media/wallpaper-alignment.ts'
import { wallpaperNativeDetails } from '../media/vision.ts'
import { applyWallpaperConcurrency, wallpaperAttemptReview, wallpaperCanProcessNative, wallpaperHasBackgroundAnchors, wallpaperSubjectRepairAuthorized } from '../shared/wallpaper.ts'
import { hiddenTaskIds } from './task-history.ts'
import { legacyManualInspection, savedBoundaryEvidence, wallpaperSearchRunId, wallpaperBatch, wallpaperAcceptsWork, wallpaperCanvasState, wallpaperRunState, wallpaperExpansionPreviewCount } from './wallpaper-state.ts'
import { WallpaperDownloads } from './wallpaper-downloads.ts'
import { wallpaperModelFollowResponse } from './wallpaper-model-follow.ts'
import { wallpaperPeripheralFrameReviewInstructions, wallpaperCoreMeasurementInstructions, wallpaperPrimaryMeasurementInstructions, wallpaperMeasuredSubjectInstructions, wallpaperSourceReplanSchema, wallpaperSourceReplanPrompt, wallpaperSourceFramingPrompt, wallpaperSourceFramingMaxDetails, wallpaperPeripheralFramingInspectionInstructions } from '../shared/wallpaper-source-intent.ts'
import { wallpaperCategoryCompositionSkill, wallpaperFocalSubjectCompositionSkill, wallpaperFocalContextCompositionSkill, wallpaperEntityEdgeScopeSkill, wallpaperPreparationRoleSkillsSchema } from '../shared/wallpaper-preparation-role-skills.ts'
import { wallpaperPracticalInstructions, wallpaperPromptBundle, sourceFaithfulWallpaperPrompts, completeCanvasWallpaperPrompts, wallpaperCategoryExpansionPreviewPrompt, wallpaperIdentityExpansionPreviewPrompt, wallpaperSupportingExpansionPreviewPrompt, wallpaperExpansionPreviewPrompt, wallpaperCanvasProtocol } from '../shared/wallpaper-prompts.ts'
import { wallpaperPlanningObservation, type WallpaperLiveModel } from '../shared/wallpaper.ts'
import { wallpaperSourceFocusRequired, wallpaperCompositionEligible, wallpaperDisplayState, applyWallpaperRecoveryLimits, wallpaperEditingRetry, wallpaperGenerationRetry, wallpaperPendingDecision, wallpaperWorkImage, wallpaperImageWorkStatus, wallpaperPromptBundleSchema, wallpaperSettingsSchema, wallpaperPlanSchema, wallpaperObservationPlanSchema, wallpaperRepairObservationPlanSchema, wallpaperRoleObservationOutputSchema, wallpaperReviewOutputSchema, wallpaperStoredReviewSchema, wallpaperStoredSourceReviewV4Schema, wallpaperCompositionModeSchema, wallpaperGenerationInputSchema, wallpaperStateSchema, wallpaperProgress, wallpaperDownloadProgress, wallpaperReviewReworkAvailable, wallpaperRepairWithoutProgress, wallpaperReviewNeedsEvidence, wallpaperReworkCount, wallpaperStartSchema, wallpaperVerdict, wallpaperBackgroundReview, wallpaperSourceRestricted, wallpaperFailedStep, type WallpaperSettings, type WallpaperPlan, type WallpaperItem, type WallpaperExperience, type WallpaperState, type WallpaperView } from '../shared/wallpaper.ts'
import { wallpaperContentEditCount, wallpaperTechnicalGenerationRetry, wallpaperGenerationOutcomeUnknown, wallpaperGenerationRetryAvailable, wallpaperGenerationUnsent } from '../shared/wallpaper.ts'
import type { WallpaperPreparationChatView } from '../shared/wallpaper.ts'
import { blobRefSchema, imageVersionSchema, assessmentSchema, selectionSchema, type CuratorRecord, type DomainActor, type ImageVersion, type Json, type RunRecord } from '../shared/model.ts'
import { CuratorError } from '../shared/errors.ts'
import { cropTestBindingSchema } from '../shared/crop-test.ts'
import { wallpaperPreparationBindingSchema } from '../shared/wallpaper-preparation.ts'
import type { WallpaperPreparations } from './wallpaper-preparation.ts'
import type { WallpaperPreparationSessions } from './native-wallpaper-preparation-session.ts'
import { wallpaperInspectionBindingSchema, type WallpaperInspectionSessions } from './native-wallpaper-inspection.ts'
import { wallpaperBatchAgentBindingSchema, type WallpaperBatchAgents } from './native-wallpaper-batch-agent.ts'
import { wallpaperConfirmedFrameConflict } from './wallpaper-confirmed-frame-conflict.ts'
import { wallpaperInspectionToolSchema, visualEvidenceToolSchema } from './wallpaper-inspection-tool-schema.ts'
import { historicalPreparationCrop, preparationPlacementChecks, preparationSafetySource, preparationVisibleSource, reusablePreparationPreview } from './wallpaper-preparation-placement.ts'
import { saveExactWallpaperCrop, type CropTests } from './crop-test.ts'
import type { CropTestSessions } from './native-crop-test-session.ts'
import { resolveCurrentConfig, withWallpaperBatchVisionBudget, type CuratorConfig } from './config.ts'
import { runAggregateId, RunEngine, dataOf, executionSchema, specOf, toJson, safeFailure, type Worker, type WorkContext, type ExecutionSpec } from './runtime.ts'
import { originalRequestBounds, requestBounds, sourceIdentity, visionBounds } from './providers.ts'
import { wallpaperMeasuredSourceLayout, wallpaperReusableCalibratedSourceMeasurements, wallpaperReviewCopiedActualLayout, wallpaperSourceMeasurementSchema, wallpaperSourceMeasurementTargets, wallpaperSourceRectContained, type WallpaperSourceMeasurementContext } from './wallpaper-source-measurement.ts'
import { wallpaperActualBoundary, wallpaperBorderlineReviewRegions } from './wallpaper-boundary.ts'
import { applyWallpaperSourceEdges, applyWallpaperSourceOutline, wallpaperSourceEdgeBatches, wallpaperSourceOutlineTargets, wallpaperSourceRiskTargets, wallpaperSourceCropBoundaryPrompt, wallpaperSourceCropBoundaryPromptV2, wallpaperSourceEdgeCheck, wallpaperSourceEdgeEvidence, wallpaperSourceEdgeTargets, wallpaperSourceExtremaPrompt, wallpaperSourceExtremaPromptV2, decodeWallpaperBoundSourceEdges } from './wallpaper-source-edges.ts'
import { wallpaperCalibrationReusableEndpoints, wallpaperFramingConfirmedKeepContacts, wallpaperFramingReusableSourceEndpoints, wallpaperReusableSourceEdgeEvidence, wallpaperConfirmedSourceSides, wallpaperReusableSourceEndpoints, wallpaperReusableSourceSideEvidence, type WallpaperConfirmedSourceSide, type WallpaperSourceEdgeEvidenceSource } from './wallpaper-source-evidence-reuse.ts'
import { wallpaperSupportingStructureHold } from './wallpaper-supporting-structure.ts'
import { wallpaperPracticalReviewOutputSchema, wallpaperPracticalReviewSchema, wallpaperRequiresFoliage, type WallpaperPracticalReview } from '../shared/wallpaper-practical.ts'
import { fitDailyWallpaperPlacement, wallpaperProtectedBounds, fitWallpaperPlacement, wallpaperLayoutRegions, wallpaperObjectProtectionRegions, wallpaperModelPlan, wallpaperLayoutCoordinates, wallpaperPositionedLayout, wallpaperSourceContinuationContext, wallpaperSourceContinuationReviewRegions, wallpaperSourceFrameContacts, type WallpaperSourceLayout } from '../shared/wallpaper-geometry.ts'

/** Existing native capabilities and domain storage are the only dispatch and persistence owners. */
export interface WallpaperDependencies {
  domain: CuratorDomain; files: AssetFiles; engine: RunEngine; config(): CuratorConfig
  cropTests?: CropTests
  wallpaperPreparations?: WallpaperPreparations
  preparationSessions?(): WallpaperPreparationSessions | undefined
  cropTestSessions?(): CropTestSessions | undefined
  inspectionSessions?(): WallpaperInspectionSessions | undefined
  batchAgents?(): WallpaperBatchAgents | undefined
  vision(config: CuratorConfig): Promise<StructuredVisionProvider>
  source(config: CuratorConfig): Promise<ImageSourceProvider>; media(config: CuratorConfig): HttpClient
  llm?: LlmRuntime; attachments?: AttachmentStore
  approved?(run: RunRecord, imageVersionId: string): Promise<void>
  skill(): { id: string; content: string }
}

const pending = (item: WallpaperItem) => ['queued', 'downloading', 'planning', 'rendering', 'reviewing'].includes(item.status)
function generationImageUsable(task: ImageGenerationTask): boolean {
  return task.state === 'succeeded' && task.images.length > 0 && (!task.error || task.error.code === 'image-partial-result')
}
function recordUnsentGeneration(item: WallpaperItem, attempt: WallpaperItem['attempts'][number], code: string) {
  attempt.generationFailure = { outcome: 'cancelled', code, transientRejection: false }
  if (attempt.editReserved) {
    item.edits = Math.max(0, item.edits - 1)
    attempt.editReserved = false
  }
}
function canContinueWallpaperItem(item: WallpaperItem, settings: WallpaperSettings, technicalLimit: number): boolean {
  if (pending(item)) return true
  if (item.status !== 'technical-failed' || wallpaperSourceRestricted(item)) return false
  const attempt = item.attempts.at(-1)
  if (!attempt?.generation || attempt.outputId || attempt.generatedImageId) return true
  if (wallpaperGenerationOutcomeUnknown(item)) return false
  const unsent = wallpaperGenerationUnsent(attempt.generationFailure?.code ?? item.errorCode)
  if (unsent || attempt.generationFailure?.outcome === 'failed' || attempt.generationFailure?.outcome === 'cancelled') {
    return wallpaperGenerationRetryAvailable(item, settings, technicalLimit, unsent)
  }
  return true
}
const originalRetrySchema = z.strictObject({ imageVersionId: z.string() })
const imageRetrySchema = originalRetrySchema.extend({ revision: z.number().int().positive().optional(), step: z.enum(['planning', 'rendering', 'reviewing']), receiptOnly: z.literal(true).optional() })
const retryIntentSchema = z.strictObject({
  runId: z.string(), operationId: z.string(), imageVersionId: z.string(), itemDigest: z.string(),
  action: z.union([z.strictObject({ retryImage: imageRetrySchema }), z.strictObject({ retryOriginal: originalRetrySchema })]), errorCode: z.string().optional(),
})
const retryQueueSchema = z.array(retryIntentSchema)
type RetryIntent = z.infer<typeof retryIntentSchema>
const retryQueuePrefix = 'wallpaper-retries:'
const handleSchema = z.object({ id: z.string(), provider: z.string(), model: z.string(), taskId: z.string() })
const textureReviewInstruction = '本次任务按原图的配色、材质、笔触和图案关系生成连续满版图案。检查整幅纹理、图案关系和画面连续性，尤其留意内嵌矩形、灰底占位和纹理断开。'
const adaptedFramingGuideInstruction = 'wallpaper-layout-only展示同一张actual-wallpaper的完整画面，只加安全线、中心线和区域色罩。使用这两张同坐标图逐边核对主体，不沿用规划坐标。人物量到发顶、面部、参与动作的双手和可见指尖，乐器量到琴头最远端、弦轴及琴弓两端。若这些像素越过线，框按真实边缘继续量到线外，不把边界贴在安全线上。原图只用于核对实际保留的主体身份、动作、风格与结构。'
function observesSourceHands(version: z.infer<typeof wallpaperPromptBundleSchema>['plan']['version']) {
  return version === 'wallpaper-plan-v11' || version === 'wallpaper-plan-v12' || version === 'wallpaper-plan-v13' || version === 'wallpaper-plan-v14' || version === 'wallpaper-plan-v15' || version === 'wallpaper-plan-v16' || version === 'wallpaper-plan-v17'
}

type BoundaryReview = z.infer<typeof wallpaperStoredSourceReviewV4Schema>
type BorderlineRegion = ReturnType<typeof wallpaperBorderlineReviewRegions>[number]

function withBorderlineReviewDetails(input: VisionInput, review: BoundaryReview, settings: WallpaperSettings, sourceLayout: WallpaperSourceLayout | undefined, provider: StructuredVisionProvider, candidates = wallpaperBorderlineReviewRegions(review.actualLayout, settings, sourceLayout)) {
  if (!input.wallpaperPrompt || !provider.config.supportsMultiImage) return input
  const maxImages = provider.config.maxImages
  const withoutGuide = input.images.filter(image => image.role !== 'wallpaper-layout-only')
  const selected = candidates.slice(0, Math.max(0, maxImages - withoutGuide.length))
  if (!selected.length) return input
  return {
    ...input,
    images: input.images.length + selected.length <= maxImages ? input.images : withoutGuide,
    detailRegions: selected.map(({ rect }) => ({ imageVersionId: review.actualLayout.imageVersionId, rect })),
    wallpaperPrompt: { ...input.wallpaperPrompt, text: `${input.wallpaperPrompt.text}\n使用边界局部图核对边缘，borderlineRegions列出候选主体、边和原画布中的局部坐标；所有actualLayout坐标仍以完整成品为准。核心框紧贴主要可见体量，单独标出细吸管、柔边等不影响身份、姿态或必要结构的细小外伸。主体缺失、截断或重要结构越线必须据实报告。实图不足以判断时保留疑点。` },
    usage: toJson({ ...typeof input.usage === 'object' && input.usage !== null ? input.usage : {}, borderlineRegions: selected }),
  }
}

function sameBorderlineSubject(first: BorderlineRegion, second: { entityId?: string | undefined; name: string }) {
  return first.entityId ? first.entityId === second.entityId : first.name === second.name
}

function applyFocusedBorderlineObservation<T extends WallpaperPracticalReview>(confirmed: T, detail: WallpaperPracticalReview, targets: readonly BorderlineRegion[], sourceLayout: WallpaperSourceLayout | undefined): T | undefined {
  if (detail.mode === 'uncertain' || detail.uncertainties.length || detail.defects.some(defect => defect.severity === 'major' && defect.kind !== 'layout')
    || detail.protocol === 'practical-v2' && detail.sourcePreservation.some(row => targets.some(target => target.entityId === row.entityId)
      && (row.framing.result !== 'satisfied' || row.appearance.result !== 'satisfied' || row.relationships.result !== 'satisfied'))) return undefined
  type Extrema = Extract<WallpaperPracticalReview, { protocol: 'practical-v2' }>['actualLayout']['regions'][number]['extrema']
  type Region = BoundaryReview['actualLayout']['regions'][number] & { extrema?: Extrema }
  const observed: readonly Region[] = detail.actualLayout.regions, prior: readonly Region[] = confirmed.actualLayout.regions
  const measured = new Map<BorderlineRegion, Pick<Region, 'rect' | 'layoutFocus' | 'extrema'>>()
  for (const target of targets) {
    const regions = observed.filter(region => region.scope === 'core' && region.role === 'subject' && sameBorderlineSubject(target, region))
    const [region] = regions
    if (!region || regions.length !== 1) return undefined
    const layoutFocus = region.layoutFocus
    if (!layoutFocus && prior.some(region => region.scope === 'core' && region.role === 'subject' && region.layoutFocus && sameBorderlineSubject(target, region))) return undefined
    const rect = sourceLayout && !sourceLayout.reviewWholeSubjects && layoutFocus ? layoutFocus : region.rect
    const vertical = target.edge === 'left' || target.edge === 'right'
    const edge = target.edge === 'left' ? rect.x : target.edge === 'right' ? rect.x + rect.width : target.edge === 'top' ? rect.y : rect.y + rect.height
    const start = vertical ? target.rect.x : target.rect.y
    const end = start + (vertical ? target.rect.width : target.rect.height)
    const crossStart = vertical ? target.rect.y : target.rect.x
    const crossEnd = crossStart + (vertical ? target.rect.height : target.rect.width)
    if (edge < start || edge > end || (vertical ? rect.y : rect.x) >= crossEnd || (vertical ? rect.y + rect.height : rect.x + rect.width) <= crossStart) return undefined
    measured.set(target, { rect: region.rect, extrema: region.extrema, ...(layoutFocus ? { layoutFocus } : {}) })
  }
  const update = <R extends Region>(region: R): R => {
    if (region.scope !== 'core' || region.role !== 'subject') return region
    const target = targets.find(target => sameBorderlineSubject(target, region))
    const measurement = target && measured.get(target)
    return measurement ? { ...region, ...measurement } : region
  }
  return { ...confirmed, actualLayout: { regions: confirmed.actualLayout.regions.map(update) } }
}

function holdUnconfirmedBoundary(review: BoundaryReview, reason: string): BoundaryReview {
  return { ...review, checks: { ...review.checks, protection: { result: 'unknown', reason } },
    issues: [{ kind: 'unknown', check: 'protection', code: 'other', reason }, ...review.issues.slice(0, 31)],
    ...(review.practicalReview ? { practicalReview: { ...review.practicalReview, uncertainties: [reason, ...review.practicalReview.uncertainties.slice(0, 3)] } } : {}),
  }
}

function sourceLayoutFor(plan: WallpaperPlan, source: { width: number; height: number }, settings: WallpaperSettings, comparePlacement = true): WallpaperSourceLayout | undefined {
  const policy = settings.sourceIntentPolicy
  if (!policy) return undefined
  const reference = wallpaperModelPlan(plan)
  const geometry = wallpaperGeometry(source, reference, settings, policy)
  const frame = { ...policy, ...(geometry.reviewWholeSubjects ? { reviewWholeSubjects: true as const } : {}), expectedFrameContacts: wallpaperSourceFrameContacts(plan, policy) }
  if (!comparePlacement) return frame
  const focusRegions = geometry.reviewWholeSubjects && !wallpaperUsesLocalSourceExtrema(policy) ? wallpaperLayoutRegions(reference, policy) : []
  const normalized = (region: (typeof geometry.regions)[number]) => ({ x: region.left / settings.width, y: region.top / settings.height, width: region.width / settings.width, height: region.height / settings.height })
  const positioned = (rect: WallpaperPlan['regions'][number]['rect']) => ({ x: (geometry.left + rect.x * geometry.width) / settings.width, y: (geometry.top + rect.y * geometry.height) / settings.height,
    width: rect.width * geometry.width / settings.width, height: rect.height * geometry.height / settings.height })
  const expectedSubjects = geometry.regions.flatMap(region => {
    if (region.role !== 'subject' || !region.entityId) return []
    const focus = focusRegions.find(candidate => candidate.entityId === region.entityId && candidate.role === 'subject')?.rect
    const observed = plan.objectRoles?.find(object => object.entityId === region.entityId)
    return [{ entityId: region.entityId, rect: normalized(region),
      ...(policy.alignment === 'subject-fill-v1' && policy.wholeSubjectSafety && observed && wallpaperRequiresFoliage(observed) ? { attachedFoliage: true as const } : {}),
      ...(observed?.sourceIntent?.visibleAccessoryExtent ? { hasAccessory: true as const } : {}),
      ...(observed?.sourceIntent?.framing === 'whole' && observed.sourceIntent.visibility === 'visible' ? { wholeRect: positioned(observed.rect) } : {}),
      ...(focus ? { focus: positioned(focus) } : {}) }]
  })
  const expectedActionParts = geometry.regions.flatMap(region => region.role === 'critical' && region.entityId && plan.actionPartIds?.includes(region.entityId)
    ? [{ entityId: region.entityId, name: region.name, rect: normalized(region) }] : [])
  const stacked = policy.alignment === 'subject-fill-v1' && policy.wholeSubjectSafety && wallpaperExpansionReview(settings)?.version === 'expansion-first-v2' && wallpaperStackedSubjects(plan, plan.regions)
  return { ...frame, ...(stacked ? { stackedSubjects: true as const } : {}), expectedSubjects, expectedActionParts }
}

function currentReviewReference(plan: WallpaperPlan, source: { width: number; height: number }, settings: WallpaperSettings): WallpaperPlan {
  return wallpaperPlanSchema.parse({ ...plan, placement: fitWallpaperPlacement(source, plan, settings, 'subject-first-v2', [],
    settings.sourceIntentPolicy, plan.placement.adaptedSourceEdges) })
}

function displayReasoningDeltas() {
  const opening = '<signature>', closing = '</signature>'
  let phase: 'opening' | 'signature' | 'separator' | 'reasoning' = 'opening'
  let pending = ''
  return (chunk: string): string => {
    if (phase === 'reasoning') return chunk
    let text = pending + chunk
    pending = ''
    if (phase === 'opening') {
      if (text.length < opening.length && opening.startsWith(text)) { pending = text; return '' }
      if (!text.startsWith(opening)) { phase = 'reasoning'; return text }
      phase = 'signature'
      text = text.slice(opening.length)
    }
    if (phase === 'signature') {
      const end = text.indexOf(closing)
      if (end < 0) {
        // Only the possible start of a closing tag needs to survive the next delta.
        const tail = text.slice(1 - closing.length)
        const marker = tail.lastIndexOf('<')
        if (marker >= 0 && closing.startsWith(tail.slice(marker))) pending = tail.slice(marker)
        return ''
      }
      phase = 'separator'
      text = text.slice(end + closing.length)
    }
    const displayed = text.replace(/^(?:\r?\n)*/, '')
    if (displayed === '' || displayed === '\r') { pending = displayed; return '' }
    phase = 'reasoning'
    return displayed
  }
}

/**
 * @param run Saved task.
 * @returns Whether its discriminator selects the wallpaper worker.
 */
export function isWallpaperRun(run: RunRecord): boolean { return ['wallpaper-v1', 'wallpaper-direct-v1'].includes(String(specOf(run).input.workflow)) }

/** @param run Saved wallpaper batch. @param source Optional upstream search task holding the same frozen notes. @returns Composition guidance frozen into the batch plus every note appended by live sourcing intake, or `undefined` when no image carries guidance. */
function mergedSourcingNotes(run: RunRecord, source?: RunRecord): SourcingNotes | undefined {
  const intake = streamingIntakeSchema.optional().parse(dataOf(run).checkpoint.streamingIntake)
  const merged = {
    ...sourcingNotesSchema.optional().parse(source ? specOf(source).fixed.sourcingNotes : undefined),
    ...sourcingNotesSchema.optional().parse(specOf(run).fixed.sourcingNotes),
    ...intake?.sourcingNotes,
  }
  return Object.keys(merged).length ? sourcingNotesSchema.parse(merged) : undefined
}

/** Fixed-step batch execution, independent of whether its canvas is open. */
export class WallpaperWorkflows {
  private admissions: Promise<void> = Promise.resolve()
  private readonly downloads = new WallpaperDownloads()
  private readonly liveModels = new Map<string, WallpaperLiveModel>()
  private readonly liveModelListeners = new Map<string, Set<(activity: WallpaperLiveModel | undefined) => void>>()
  private readonly intakeWaiters = new Map<string, Set<() => void>>()
  constructor(private readonly deps: WallpaperDependencies) {}

  /** Wake a batch worker that is waiting for more streaming originals.
   * @param runId Batch identity; a batch with no waiting worker needs no signal.
   */
  notifyIntake(runId: string): void {
    const waiters = this.intakeWaiters.get(runId)
    if (!waiters) return
    this.intakeWaiters.delete(runId)
    for (const wake of waiters) wake()
  }

  /** Wait until a streaming batch receives another original or its execution settles.
   * @param runId Batch identity.
   * @param signal Batch execution lifetime.
   * @returns Completion after the next intake notification, abort or the polling interval.
   */
  private waitForIntake(runId: string, signal: AbortSignal): Promise<void> {
    signal.throwIfAborted()
    return new Promise((resolve, reject) => {
      const waiters = this.intakeWaiters.get(runId) ?? new Set<() => void>()
      const settle = () => { cleanup(); resolve() }
      const abort = () => { cleanup(); reject(signal.reason) }
      const timer = setTimeout(settle, this.deps.config().limits.pollIntervalMs)
      const cleanup = () => {
        clearTimeout(timer)
        waiters.delete(settle)
        if (!waiters.size && this.intakeWaiters.get(runId) === waiters) this.intakeWaiters.delete(runId)
        signal.removeEventListener('abort', abort)
      }
      waiters.add(settle)
      this.intakeWaiters.set(runId, waiters)
      signal.addEventListener('abort', abort, { once: true })
    })
  }

  private admit<T>(operation: () => Promise<T>): Promise<T> {
    const work = this.admissions.then(operation)
    this.admissions = work.then(() => {}, () => {})
    return work
  }


  /** Read one authorized page without granting another Session or dispatching work.
   * @param sourceRunId Qualified source batch.
   * @param actor Authenticated profile owner.
   * @param offset First image index.
   * @param size Page bound.
   * @param token Existing source-Session resource grant.
   * @param requestedRunId Optional exact wallpaper task; it must belong to the requested source.
   * @param execution Whether to include saved vision receipts for the selected image window.
   * @returns Current or explicitly selected task page, or no accepted wallpaper task.
   */
  read(sourceRunId: string, actor: DomainActor, offset: number, size: number, token?: string, requestedRunId?: string, execution = false): WallpaperView | null {
    return this.deps.domain.repository.readSnapshot(() => this.readPage(sourceRunId, actor, offset, size, token, requestedRunId, execution))
  }

  /** @param sourceRunId Source batch. @param actor Original agent reader. @param offset First image. @param size Page bound. @param token Optional resource grant; omission adds no grant. @param requestedRunId Exact task; omission follows the newest accessible continuation. @param execution Whether to include saved execution receipts. @returns Same-profile library or own-Session wallpaper page. */
  readForAgent(sourceRunId: string, actor: DomainActor, offset: number, size: number, token?: string, requestedRunId?: string, execution = false): WallpaperView | null {
    if (actor.kind !== 'agent' || !actor.sessionId || actor.profileId !== this.deps.domain.profileId) throw new CuratorError('owner-denied', 'wallpaper-read', 'Agent reads require their authenticated profile and Session.')
    return this.deps.domain.repository.readSnapshot(() => this.readPage(sourceRunId, actor, offset, size, token, requestedRunId, execution, true))
  }

  /** Read the saved per-image outcomes used by the batch's native Chat disclosure.
   * @param runId The preparation batch, which is its own source.
   * @param sessionId Lead or specialist conversation bound to this batch.
   * @param actor The authorized profile reader.
   * @returns Lightweight progress with no asset or provider lookups.
   */
  readPreparationChat(runId: string, sessionId: string, actor: DomainActor): WallpaperPreparationChatView | null {
    return this.deps.domain.repository.readSnapshot(() => {
      const task = this.readRun(runId, actor, runId)
      if (!task) return null
      const { run } = task
      const binding = wallpaperPreparationBindingSchema.optional().parse(specOf(run).fixed.wallpaperPreparation)
      if (!binding || ![binding.sessionId, binding.cropSessionId, binding.expansionSessionId].some(id => id === sessionId)) return null
      const { status, state } = wallpaperCanvasState(this.deps.domain, run)
      return { status, items: state.items.flatMap((item, index) => {
        const evidence = item.preparation
        if (!evidence) return []
        const attempt = item.attempts.at(-1)
        const observation = evidence.observation
        return [{
          sourceImageVersionId: evidence.sourceImageVersionId,
          revision: evidence.revision,
          number: index + 1,
          phase: evidence.phase,
          requestId: evidence.receipts.some(receipt => receipt.requestId === evidence.requestId) ? undefined : evidence.requestId,
          previewId: evidence.previewId,
          safeAreaImageVersionId: attempt?.layoutAnalysisId,
          generationPending: !!attempt?.generationOperation && !attempt.generatedImageId && !attempt.generationFailure,
          reused: !!evidence.historicalPreview,
          subjects: observation && observation.mode !== 'uncertain'
            ? observation.objectRoles.filter(object => object.role === 'primary').map(object => object.name) : [],
          status: item.status,
          reason: item.reason,
        }]
      }) }
    })
  }

  /** Read provider status for accepted generations awaiting local processing.
   * @param items Authorized image page returned by read. @param signal Read lifetime.
   * @returns Current provider states indexed by the saved generation operation.
   */
  async generationReceipts(items: readonly WallpaperItem[], signal: AbortSignal): Promise<NonNullable<WallpaperView['generationReceipts']>> {
    const awaiting = items.flatMap(item => {
      const attempt = item.attempts.at(-1)
      return attempt?.generation && !attempt.outputId ? [{ saved: attempt.generation, generated: !!attempt.generatedImageId }] : []
    })
    const llm = this.deps.llm
    return Object.fromEntries(await Promise.all(awaiting.map(async ({ saved, generated }) => {
      if (generated) return [saved.id, 'succeeded'] as const
      if (!llm) return [saved.id, 'unavailable'] as const
      try {
        const task = await llm.getImageGeneration({ ...saved, id: brandString<ImageGenerationId>(saved.id), taskId: brandString<ImageGenerationTaskId>(saved.taskId) }, { waitMs: 0, signal })
        return [saved.id, task.state] as const
      } catch (error) {
        // A receipt lookup failure should leave the authorized image page visible.
        signal.throwIfAborted()
        return [saved.id, 'unavailable'] as const
      }
    })))
  }

  private readRun(sourceRunId: string, actor: DomainActor, requestedRunId?: string, profileRead = false) {
    const source = this.deps.domain.require('run', sourceRunId)
    const accessible = (run: RunRecord) => run.profileId === actor.profileId && (run.owner.kind === 'profile' || run.owner.sessionId === actor.sessionId)
    const get = (id: string) => profileRead ? this.deps.engine.getProfileRead(id, actor) : this.deps.engine.get(id, actor)
    if (profileRead) get(sourceRunId)
    else this.deps.engine.get(sourceRunId, { ...actor, ...(source.owner.kind === 'session' ? { sessionId: source.owner.sessionId } : {}) })
    const selected = requestedRunId ? get(requestedRunId) : this.deps.domain.repository.find('run', run => isWallpaperRun(run) && (!profileRead || accessible(run)) && (specOf(run).input.sourceRunId === sourceRunId || wallpaperSearchRunId(run) === sourceRunId))
    const run = selected && (requestedRunId ? selected : profileRead ? wallpaperBatch(this.deps.domain, selected).runs.find(accessible) : wallpaperBatch(this.deps.domain, selected).current)
    if (!run) return null
    if (!isWallpaperRun(run) || specOf(run).input.sourceRunId !== sourceRunId && wallpaperSearchRunId(run) !== sourceRunId) throw new CuratorError('owner-denied', 'wallpaper-read', 'This wallpaper task does not belong to the requested source batch.')
    get(run.id)
    return { source, run }
  }

  /** @param sourceRunId Source batch already checked for Session access. @param input Exact image and active model request from a canvas read. @param actor Authenticated workspace reader. @param signal Request and profile lifetime. @returns The model request's visible text over SSE. */
  followModel(sourceRunId: string, input: { runId: string; imageVersionId: string; requestId: string }, actor: DomainActor, signal: AbortSignal): Response {
    const task = this.readRun(sourceRunId, actor, input.runId)
    if (!task || !wallpaperRunState(this.deps.domain, task.run).items.some(item => item.imageVersionId === input.imageVersionId)) {
      throw new CuratorError('owner-denied', 'wallpaper-model-follow', 'The selected image does not belong to this wallpaper task.')
    }
    const key = `${task.run.id}:${input.imageVersionId}`, activity = this.liveModels.get(key)
    const source = activity?.source
    if (source?.kind === 'native' || activity && activity.requestId !== input.requestId) {
      throw new CuratorError('owner-denied', 'wallpaper-model-follow', 'The selected request no longer owns the model output for this image.')
    }
    return wallpaperModelFollowResponse(source?.reasoning, receive => {
      const listeners = this.liveModelListeners.get(key) ?? new Set<(next: WallpaperLiveModel | undefined) => void>()
      const listener = (next: WallpaperLiveModel | undefined) => receive(next?.requestId === input.requestId && next.source.kind === 'vision' ? next.source.reasoning : undefined)
      listeners.add(listener)
      this.liveModelListeners.set(key, listeners)
      return () => { listeners.delete(listener); if (!listeners.size) this.liveModelListeners.delete(key) }
    }, signal)
  }

  private setLiveModel(key: string, activity: WallpaperLiveModel | undefined): void {
    if (activity) this.liveModels.set(key, activity)
    else this.liveModels.delete(key)
    const listeners = this.liveModelListeners.get(key)
    if (listeners) for (const listener of listeners) listener(activity)
  }

  private readPage(sourceRunId: string, actor: DomainActor, offset: number, size: number, token?: string, requestedRunId?: string, execution = false, profileRead = false): WallpaperView | null {
    const task = this.readRun(sourceRunId, actor, requestedRunId, profileRead)
    if (!task) return null
    const { source, run } = task
    const get = (id: string) => profileRead ? this.deps.engine.getProfileRead(id, actor) : this.deps.engine.get(id, actor)
    const spec = specOf(run), canvas = wallpaperCanvasState(this.deps.domain, run), saved = wallpaperDisplayState(canvas.state), items = saved.items.slice(offset, offset + size), resources: Record<string, string> = {}, previewResources: Record<string, string> = {}, artifactTimes: Record<string, string> = {}
    if (profileRead && canvas.legacy) for (const related of canvas.legacy.values()) get(related.id)
    const sessionView = (key: 'cropTest' | 'expansionSession') => {
      const binding = cropTestBindingSchema.optional().parse(spec.fixed[key])
      return binding && { sessionId: binding.sessionId, workspaceId: binding.workspaceId, provider: binding.provider, model: binding.model }
    }
    const cropTest = sessionView('cropTest'), expansionSession = sessionView('expansionSession')
    const preparationSession = wallpaperPreparationBindingSchema.optional().parse(spec.fixed.wallpaperPreparation)
    const sourceImages: WallpaperView['sourceImages'] = {}, artifactDimensions: NonNullable<WallpaperView['artifactDimensions']> = {}
    const previewFor = createPreviewLookup(this.deps.domain.repository)
    for (const item of items) {
      if (!item.detailInspection && !item.framingConflict && spec.input.continuationKind === 'detail' && spec.input.inspectedImageId === item.imageVersionId) {
        const inspection = legacyManualInspection(this.deps.domain, run, item)
        if (inspection) item.detailInspection = inspection
      }
      const ids = [item.originalId, item.framingConflict?.analysisId, item.framingConflict?.inspection?.analysisId, ...(item.framingConflict?.inspection?.detailIds ?? []), ...item.attempts.flatMap(attempt => [attempt.canvasId, attempt.opaqueCanvasId, attempt.layoutAnalysisId, attempt.analysisId, attempt.simulationId, attempt.outputId, attempt.generatedImageId, attempt.postResolutionReview?.imageVersionId, attempt.postResolutionReview?.analysisId, attempt.postResolutionReview?.simulationId, attempt.nativeReviewCandidate?.nativeId, attempt.nativeReviewCandidate?.previewId, attempt.nativeReviewCandidate?.simulationId, attempt.preResolutionReview?.nativeId, attempt.preResolutionReview?.previewId, attempt.preResolutionReview?.simulationId, attempt.clarity?.originalOutputId, attempt.clarity?.enhancedOutputId, attempt.backgroundResolution?.originalId, attempt.backgroundResolution?.enhancedId])]
      ids.push(item.cropTest?.previewId, item.preparation?.previewId)
      if (item.preparation) ids.push(item.attempts.at(-1)?.maskId)
      ids.push(item.previewReview?.candidateId)
      ids.push(item.attempts.at(-1)?.expansionPreview?.imageVersionId)
      for (const id of ids) if (id) {
        resources[id] = `/api/visual-curator/resource?${new URLSearchParams({ imageVersionId: id, ...(token ? { sessionToken: token } : {}) })}`
        const image = profileRead ? this.deps.domain.authorizedImage(id, actor).image : this.deps.domain.require('imageVersion', id), preview = this.deps.domain.repository.get('imageVersion', `${id}:preview`)
        artifactTimes[id] = image.createdAt
        artifactDimensions[id] = { width: image.geometry.width, height: image.geometry.height }
        if (preview?.assetId === image.assetId) previewResources[id] = `/api/visual-curator/resource?${new URLSearchParams({ imageVersionId: preview.id, ...(token ? { sessionToken: token } : {}) })}`
        else previewResources[id] = `/api/visual-curator/resource?${new URLSearchParams({ imageVersionId: id, preview: 'thumbnail', ...(token ? { sessionToken: token } : {}) })}`
      }
      if (item.originalId) {
        const original = profileRead ? this.deps.domain.authorizedImage(item.originalId, actor).image : this.deps.domain.require('imageVersion', item.originalId)
        const preview = previewFor(original, run.id, false)
        const previewId = preview?.assetId === original.assetId ? preview.id : original.id
        sourceImages[original.id] = { width: original.geometry.width, height: original.geometry.height, previewPath: `/api/visual-curator/resource?${new URLSearchParams({ imageVersionId: previewId, ...(previewId === original.id ? { preview: 'thumbnail' } : {}), ...(token ? { sessionToken: token } : {}) })}` }
      }
    }
    const liveModel = items.flatMap(item => {
      const request = this.liveModels.get(`${run.id}:${item.imageVersionId}`)
      return request ? [[item.imageVersionId, request] as const] : []
    })
    const workImageVersionId = wallpaperWorkImage(spec.input)
    const requestsFor = (runId: string) => {
      if (profileRead) get(runId)
      return this.deps.domain.repository.listIn(runAggregateId(this.deps.domain.repository, runId), 'request')
    }
    const planningOrigin = execution && spec.input.planningSource !== undefined ? wallpaperPlanningSourceSchema.parse(spec.input.planningSource) : undefined
    const completionOrigins = execution && spec.fixed.previewCompletion === true ? z.array(z.object({ runId: z.string() })).parse(spec.input.candidateSources).map(selection => {
      const parent = get(selection.runId), parentInput = specOf(parent).input
      return parentInput.planningSource === undefined ? parent.id : wallpaperPlanningSourceSchema.parse(parentInput.planningSource).runId
    }) : []
    const executionRecords = execution ? [
      ...[...new Set(completionOrigins)].flatMap(origin => wallpaperExecutionRecords(requestsFor(origin), origin, items)
        .filter(record => record.stage === 'planning').map(record => ({ ...record, reusedFromRunId: origin }))),
      ...(planningOrigin?.layoutPolicy === 'current' ? wallpaperExecutionRecords(requestsFor(get(planningOrigin.runId).id), planningOrigin.runId, items)
        .filter(record => record.stage === 'planning').map(record => ({ ...record, reusedFromRunId: planningOrigin.runId })) : []),
      ...wallpaperExecutionRecords(requestsFor(run.id), run.id, items),
    ] : undefined
    const imageRetries = requestedRunId || canvas.status === 'cancelled' ? {} : Object.fromEntries(this.retryQueue(source.id)
      .filter(entry => entry.errorCode || !this.deps.domain.repository.get('run', (profileRead ? this.deps.engine.operationRunIdForProfile(actor.profileId, entry.operationId) : this.deps.engine.operationRunId(entry.operationId, actor))))
      .map(entry => [entry.imageVersionId, entry.errorCode ? { status: 'failed' as const, code: entry.errorCode } : { status: 'queued' as const }]))
    const settings = wallpaperSettingsSchema.parse(spec.fixed.wallpaper), generationRetryLimit = spec.config.limits.maxRetryAttempts
    const savedTiming = z.object({ presentationUpdatedAt: z.iso.datetime() }).safeParse(this.deps.domain.repository.manifest(`run:${run.id}`)?.state)
    const timing = { startedAt: run.createdAt, ...(savedTiming.success ? { savedAt: savedTiming.data.presentationUpdatedAt } : {}) }
    const inspectionSession = wallpaperInspectionBindingSchema.optional().parse(dataOf(run).checkpoint.sourceInspectionBinding)
    const batchSession = wallpaperBatchAgentBindingSchema.optional().parse(spec.fixed.wallpaperBatchAgent)
    const sourcingNotes = mergedSourcingNotes(run, source)
    return { ...(sourcingNotes ? { sourcingNotes } : {}), ...(batchSession ? { batchSession } : {}), ...(inspectionSession ? { inspectionSession: { sessionId: inspectionSession.parentSessionId } } : {}), timing, runId: run.id, sourceRunId: source.id, status: canvas.status, ...(spec.fixed.expansionTest === true ? { expansionTest: true as const, previewReady: wallpaperExpansionPreviewCount(this.deps.domain, saved) } : {}), ...(spec.fixed.previewQualityReview === true ? { previewQualityReview: true as const } : {}), ...(spec.fixed.previewCompletion === true ? { previewCompletion: true as const } : {}), ...(cropTest ? { cropTest } : {}), ...(expansionSession ? { expansionSession } : {}), ...(preparationSession ? { preparationPreview: true as const, preparationSession: { sessionId: preparationSession.sessionId, cropSessionId: preparationSession.cropSessionId, expansionSessionId: preparationSession.expansionSessionId } } : {}), ...(workImageVersionId ? { workImageVersionId } : {}), imageRetries, settings, generationRetryLimit, ...(executionRecords ? { executionRecords } : {}), ...(liveModel.length ? { liveModel: Object.fromEntries(liveModel) } : {}), state: { ...saved, items }, resources, previewResources, artifactTimes, sourceImages, artifactDimensions,
      itemIndex: saved.items.map(item => {
        const repository = this.deps.domain.repository
        const image = repository.get('imageVersion', item.originalId ?? item.imageVersionId)
        const candidate = image ? previewFor(image, run.id, false) : undefined
        const preview = candidate && candidate.assetId === image?.assetId ? repository.get('imageVersion', candidate.id) : undefined
        const sourceImage = repository.get('imageVersion', item.imageVersionId)
        const thumbnail = preview ?? (sourceImage?.blob.remoteSource ? sourceImage : image)
        return { imageVersionId: item.imageVersionId, status: item.status, ...(item.failedStep ? { failedStep: item.failedStep } : {}), planned: !!item.attempts.at(-1) && !item.attempts.at(-1)!.checks.length && item.attempts.at(-1)!.plan.mode !== 'uncertain', canContinue: canContinueWallpaperItem(item, settings, generationRetryLimit), ...(thumbnail ? { previewPath: `/api/visual-curator/resource?${new URLSearchParams({ imageVersionId: thumbnail.id, ...(thumbnail.blob.remoteSource || thumbnail.versionKind !== 'preview' ? { preview: 'thumbnail' } : {}), ...(token ? { sessionToken: token } : {}) })}` } : {}) }
      }),
      downloads: Object.fromEntries(saved.items.map(item => [item.imageVersionId, wallpaperDownloadProgress(item, wallpaperImageWorkStatus({ status: canvas.status, workImageVersionId }, item.imageVersionId), this.downloads.read(run.id, item.imageVersionId))])),
      total: saved.items.length, offset, warnings: dataOf(run).warnings, ...(dataOf(run).error ? { errorCode: dataOf(run).error!.code, errorStage: dataOf(run).error!.stage } : {}), counts: wallpaperProgress(saved, workImageVersionId, canvas.status) }
  }

  private requireSettledGeneration(canvas: ReturnType<typeof wallpaperCanvasState>): void {
    if (canvas.legacy && canvas.state.items.some(item => {
      const attempt = item.attempts.at(-1)
      return wallpaperGenerationOutcomeUnknown(item) || !!attempt?.generationOperation && !attempt.generatedImageId && !attempt.outputId && !attempt.generationFailure
    })) throw new CuratorError('constraint-conflict', 'wallpaper-continue', 'Check the saved generation receipt before continuing. The existing generation is still unresolved.')
  }

  /** Build a new plan revision while preserving the source batch and previous artifacts.
   * @param raw Paused task, image and replacement plan.
   * @param actor Authenticated owner.
   * @returns Newly accepted task receipt.
   */
  replan(raw: unknown, actor: DomainActor): Promise<{ runId: string }> {
    return this.admit(() => this.replanNow(raw, actor))
  }
  private async replanNow(raw: unknown, actor: DomainActor) {
    const input = z.strictObject({ runId: z.string(), imageVersionId: z.string(), plan: wallpaperPlanSchema, operationId: z.string(), backgroundPolicy: z.literal('current').optional() }).parse(raw)
    const old = this.deps.engine.get(input.runId, actor)
    if (specOf(old).input.workflow !== 'wallpaper-direct-v1') throw new CuratorError('constraint-conflict', 'wallpaper-replan', 'Choose a direct crop task to update its plan.')
    if (specOf(old).fixed.wallpaperPreparation !== undefined || specOf(old).fixed.expansionTest === true || specOf(old).fixed.previewQualityReview === true) throw new CuratorError('constraint-conflict', 'wallpaper-replan', 'Start a new preview batch to evaluate a different plan.')
    if (specOf(old).fixed.cropTest !== undefined) throw new CuratorError('constraint-conflict', 'wallpaper-replan', 'Retry the crop test in its original Session.')
    const request = { continuationKind: 'replan', continuationOf: old.id, replacementImageId: input.imageVersionId, replacementPlanDigest: contentDigest(input.plan), ...(input.backgroundPolicy ? { backgroundPolicy: input.backgroundPolicy } : {}) }
    const accepted = this.continuationReceipt(input.operationId, request, actor)
    if (accepted) return accepted
    if (['created', 'running', 'pausing', 'cancelling'].includes(old.status)) throw new CuratorError('constraint-conflict', 'wallpaper-replan', 'Pause the wallpaper task before changing a plan.')
    if (!wallpaperAcceptsWork(this.deps.domain, old)) throw new CuratorError('constraint-conflict', 'wallpaper-replan', 'Use the current unfinished batch; cancelled or removed batches retain read-only results.')
    const canvas = wallpaperCanvasState(this.deps.domain, old)
    if (canvas.status === 'cancelled') throw new CuratorError('constraint-conflict', 'wallpaper-replan', 'A cancelled batch retains its saved results.')
    this.requireSettledGeneration(canvas)
    const state = canvas.state, item = state.items.find(row => row.imageVersionId === input.imageVersionId)
    if (!item?.originalId || input.plan.imageVersionId !== item.originalId) throw new CuratorError('invalid-input', 'wallpaper-replan', 'The plan does not describe this source image.')
    const adaptedSourceEdges = input.plan.placement.adaptedSourceEdges
    const previousPlan = item.attempts.at(-1)?.plan
    if (adaptedSourceEdges && (!previousPlan?.placement.adaptedSourceEdges ||
      contentDigest({ adaptedSourceEdges, roles: input.plan.objectRoles }) !== contentDigest({ adaptedSourceEdges: previousPlan.placement.adaptedSourceEdges, roles: previousPlan.objectRoles }))) {
      throw new CuratorError('constraint-conflict', 'wallpaper-replan', 'Source-edge adaptations require a saved inspection of the same source entities.')
    }
    const spec = specOf(old), settings = wallpaperSettingsSchema.parse(spec.fixed.wallpaper)
    delete settings.clarity; delete settings.backgroundResolution
    const inspectCrop = settings.sourceIntentPolicy?.alignment === 'subject-fill-v1' && !!settings.sourceIntentPolicy.boundaryInspection
    if (wallpaperUnconfirmedSourceEdges(item.attempts.at(-1)).length && (!inspectCrop || contentDigest(previousPlan) === request.replacementPlanDigest)) {
      throw new CuratorError('constraint-conflict', 'wallpaper-replan', 'Remeasure the pending original edges before applying the same plan.')
    }
    // Explicit owner corrections add one validated revision; automatic replans and cumulative image edits keep their frozen limits.
    const image = this.deps.domain.require('imageVersion', item.originalId)
    const geometry = wallpaperGeometry(image.geometry, input.plan, settings, settings.sourceIntentPolicy)
    if (geometry.checks.length) throw new CuratorError('constraint-conflict', 'wallpaper-replan', 'Correct the protected annotations and keep them below the clock area and inside the safety template before applying this plan.')
    const prompts = wallpaperPromptBundleSchema.parse(spec.fixed.prompts)
    const pendingEdges = settings.sourceIntentPolicy?.alignment === 'subject-fill-v1' && settings.sourceIntentPolicy.outlineVerification === 'native-crops-v1'
      ? wallpaperSourceOutlineTargets(input.plan, (prompts.sourceOutline?.version === 'wallpaper-source-outline-visible-v2' || (prompts.sourceOutline?.version === 'wallpaper-source-outline-visible-v3' || (prompts.sourceOutline?.version === 'wallpaper-source-outline-visible-v4' || prompts.sourceOutline?.version === 'wallpaper-source-outline-visible-v5')))) : inspectCrop ? wallpaperSourceEdgeTargets(input.plan, geometry, settings, undefined, spec.fixed.sourceEdgeContext === 'whole-entity-v1') : []
    const next = structuredClone(state), edited = next.items.find(row => row.imageVersionId === input.imageVersionId)!
    const currentOutpaint = spec.input.workflow === 'wallpaper-direct-v1' ? sourceFaithfulWallpaperPrompts(settings).outpaint : input.backgroundPolicy ? wallpaperPromptBundle().outpaint : undefined
    const currentMode = edited.attempts.at(-1)?.compositionMode
    const compositionMode = currentOutpaint ? currentMode === 'generated-canvas-v1' || currentMode === 'generated-canvas-protected-v2' ? currentMode : 'protected-context-v2' : currentMode
    edited.attempts.push({ revision: (edited.attempts.at(-1)?.revision ?? 0) + 1, createdAt: new Date().toISOString(), plan: input.plan,
      checks: pendingEdges.map(wallpaperSourceEdgeCheck), ...(pendingEdges.length ? { pendingSourceEdges: pendingEdges } : {}), needsOutpaint: geometry.needsOutpaint, ...(compositionMode ? { compositionMode } : {}), retryFrom: 'planning', retryTarget: 'planning' })
    edited.status = pendingEdges.length ? 'planning' : 'rendering'; delete edited.reason; delete edited.errorCode; delete edited.failedStep
    const normalized = { ...spec.input, operationId: input.operationId, ...request }, fixed = { ...spec.fixed, wallpaper: toJson(settings), initialWallpaperState: toJson(next), ...(currentOutpaint ? { prompts: toJson({ ...prompts, outpaint: currentOutpaint }), promptDigest: contentDigest({ ...prompts, outpaint: currentOutpaint }) } : {}) }
    const nextSpec = executionSchema.parse({ ...spec, input: normalized, fixed, specDigest: contentDigest({ kind: spec.kind, config: spec.config, input: normalized, fixed }) })
    return { runId: (await this.deps.engine.create(nextSpec, actor, this.worker(), input.operationId)).id }
  }

  private state(run: RunRecord): WallpaperState { return wallpaperRunState(this.deps.domain, run) }

  private retryQueue(sourceRunId: string): RetryIntent[] {
    return retryQueueSchema.parse(this.deps.domain.repository.manifest(retryQueuePrefix + sourceRunId)?.state ?? [])
  }

  private async saveRetryQueue(sourceRunId: string, queue: RetryIntent[]): Promise<void> {
    const aggregateId = retryQueuePrefix + sourceRunId, revision = this.deps.domain.repository.manifest(aggregateId)?.revision ?? 0
    await this.deps.domain.repository.commit({ aggregateId, expectedRevision: revision, operationId: `${aggregateId}:${revision + 1}`, request: queue, records: [], state: toJson(queue) })
  }

  /** Start one recorded retry after the current snapshot settles and releases the execution slot.
   * @param run A saved snapshot from this batch.
   * @param signal Lifetime of the profile writer.
   * @returns Completion after admitting the next retry or recording its failure.
   */
  async settled(run: RunRecord, signal: AbortSignal): Promise<void> {
    if (specOf(run).input.workflow !== 'wallpaper-direct-v1') return
    const sourceRunId = String(specOf(run).input.sourceRunId)
    await this.admit(async () => {
      let queue = this.retryQueue(sourceRunId)
      for (const entry of queue) {
        if (signal.aborted) return
        if (entry.errorCode) continue
        const current = wallpaperBatch(this.deps.domain, run).current
        if (current.status === 'cancelled') { await this.saveRetryQueue(sourceRunId, []); return }
        if (!['completed', 'failed'].includes(current.status) || !wallpaperAcceptsWork(this.deps.domain, current)) return
        const actor: DomainActor = { kind: 'human', id: 'profile-owner', profileId: current.profileId, ...(current.owner.kind === 'session' ? { sessionId: current.owner.sessionId } : {}) }
        const target = this.state(current).items.find(item => item.imageVersionId === entry.imageVersionId)
        const receipt = this.deps.domain.repository.get('run', this.deps.engine.operationRunId(entry.operationId, actor))
        if ((receipt && specOf(receipt).input.retryQueuedFrom === entry.runId) || !target || target.status === 'passed' || target.status === 'cancelled') {
          queue = queue.filter(item => item !== entry)
          await this.saveRetryQueue(sourceRunId, queue)
          continue
        }
        if (entry.itemDigest !== contentDigest(target)) {
          entry.errorCode = 'revision-conflict'
          await this.saveRetryQueue(sourceRunId, queue)
          continue
        }
        try {
          const result = await this.continueNow({ ...entry.action, runId: current.id, operationId: entry.operationId }, actor, { fromRunId: entry.runId, signal })
          if (result.receiptState === 'outcome-unknown') {
            queue = queue.filter(item => item !== entry)
            await this.saveRetryQueue(sourceRunId, queue)
            continue
          }
        } catch (error) {
          if (signal.aborted) return
          entry.errorCode = safeFailure(error).code
          await this.saveRetryQueue(sourceRunId, queue)
          continue
        }
        await this.saveRetryQueue(sourceRunId, queue.filter(item => item !== entry))
        return
      }
    })
  }

  /** @param signal Lifetime of the profile writer. @returns Restored retry admissions after storage reopens. Paused batches keep their requests until resumed. */
  async recoverRetries(signal: AbortSignal): Promise<void> {
    for (const saved of this.deps.domain.repository.manifests(retryQueuePrefix)) {
      const entry = retryQueueSchema.parse(saved.state).find(item => !item.errorCode)
      if (!entry) continue
      const run = this.deps.domain.require('run', entry.runId)
      if (specOf(run).input.workflow === 'wallpaper-direct-v1') await this.settled(run, signal)
    }
  }

  private imageRetryTarget(state: WallpaperState, request: z.infer<typeof imageRetrySchema>) {
    const item = state.items.find(row => row.imageVersionId === request.imageVersionId), prior = item?.attempts.at(-1)
    const step = item && (wallpaperFailedStep(item) ?? (!prior ? 'planning' : !prior.outputId ? 'rendering' : 'reviewing'))
    const pendingEdges = step === 'planning' && wallpaperUnconfirmedSourceEdges(prior).length > 0
    if (!item?.originalId || prior?.revision !== request.revision || step !== request.step || !(['queued', 'planning', 'rendering', 'reviewing', 'technical-failed', 'cancelled'].includes(item.status) || item.status === 'needs-review' && (pendingEdges || step === 'rendering' && prior?.generation && !prior.outputId || step === 'reviewing' && (prior?.nativeReviewCandidate || prior?.postResolutionReview)))) throw new CuratorError('constraint-conflict', 'wallpaper-image-retry', 'Choose the latest failed step of this image; refresh before retrying.')
    if (request.receiptOnly && (step !== 'rendering' || !prior?.generation || prior.outputId)) throw new CuratorError('constraint-conflict', 'wallpaper-image-retry', 'Choose a saved generation receipt before checking it.')
    return { item, prior, step }
  }

  private originalRetryTarget(state: WallpaperState, request: z.infer<typeof originalRetrySchema>) {
    const item = state.items.find(row => row.imageVersionId === request.imageVersionId)
    if (!item || item.originalId || !(['queued', 'downloading', 'cancelled'].includes(item.status) || item.status === 'technical-failed' && wallpaperFailedStep(item) === 'downloading')) throw new CuratorError('constraint-conflict', 'wallpaper-original-retry', 'Choose an original acquisition failure with no saved original.')
    return item
  }

  /** Continue unfinished work, recompose a saved generation, or independently review a saved output.
   * @param raw Explicit continuation identity and owning task.
   * @param actor Authenticated owner.
   * @returns The accepted continuation, queued image retry or unchanged unknown receipt.
   */
  continue(raw: unknown, actor: DomainActor): Promise<{ runId: string; queued?: true; receiptState?: 'outcome-unknown' }> {
    return this.admit(() => this.continueNow(raw, actor))
  }
  /** Continue an immediately executable task after formal human approval.
   * @param raw Explicit continuation without deferred image retries. @param actor Original caller. @param receipt Human approval for this profile.
   * @returns Accepted profile-owned continuation; active tasks and deferred retries require a separate owner action.
   */
  continueApproved(raw: unknown, actor: DomainActor, receipt: HumanApprovalReceipt): Promise<{ runId: string; queued?: true; receiptState?: 'outcome-unknown' }> {
    assertHumanApproval(receipt, { actor, profileId: this.deps.domain.profileId })
    return this.admit(() => this.continueNow(raw, actor, undefined, receipt))
  }
  private async continueNow(raw: unknown, actor: DomainActor, queuedRetry?: { fromRunId: string; signal: AbortSignal }, approval?: HumanApprovalReceipt): Promise<{ runId: string; queued?: true; receiptState?: 'outcome-unknown' }> {
    if (approval) assertHumanApproval(approval, { actor, profileId: this.deps.domain.profileId })
    const get = (id: string) => approval ? this.deps.engine.getApproved(id, actor, approval) : this.deps.engine.get(id, actor)
    const create = (spec: ExecutionSpec, operationId: string, predecessor?: string) => approval ? this.deps.engine.createApproved(spec, actor, approval, this.worker(), operationId, predecessor) : this.deps.engine.create(spec, actor, this.worker(), operationId, predecessor)
    const retryQueuedFrom = queuedRetry?.fromRunId
    const input = z.strictObject({ runId: z.string(), operationId: z.string(), imageAction: z.strictObject({ action: z.enum(['cancel', 'replace']), imageVersionId: z.string(), replacementId: z.string().optional() }).refine(value => (value.action === 'replace') === !!value.replacementId, 'Replacement requires one saved original.').optional(), rework: z.strictObject({ imageVersionId: z.string(), revision: z.number().int().positive(), outputId: z.string() }).optional(), review: z.strictObject({ outputId: z.string() }).optional(), practical: z.literal('current').optional(), completeCanvas: z.literal('current').optional(), recheckAll: z.enum(['current', 'unresolved']).optional(), retryOriginal: originalRetrySchema.optional(), retryImage: imageRetrySchema.optional(), reinspect: z.strictObject({ imageVersionId: z.string() }).optional(), decision: z.strictObject({ imageVersionId: z.string() }).optional(), recompose: z.strictObject({ imageVersionId: z.string(), revision: z.number().int().positive(), mode: wallpaperCompositionModeSchema.optional(), reviewPolicy: z.literal('current').optional(), backgroundResolution: z.literal('current').optional() }).optional(), replanCurrent: z.strictObject({ scope: z.enum(['image', 'unresolved']), imageVersionId: z.string().optional() }).refine(value => (value.scope === 'image') === !!value.imageVersionId, 'Select one image or all unresolved images.').optional() }).refine(value => [value.imageAction, value.rework, value.review, value.practical, value.completeCanvas, value.recheckAll, value.recompose, value.reinspect, value.retryOriginal, value.retryImage, value.decision, value.replanCurrent].filter(Boolean).length <= 1, 'Choose one continuation action.').parse(raw), old = get(input.runId)
    if (approval && (['created', 'running', 'pausing', 'cancelling'].includes(old.status) || input.retryImage || input.retryOriginal)) throw new CuratorError('constraint-conflict', 'wallpaper-continue', 'Wait for the batch to stop before continuing. Deferred image retries require the profile owner.')
    const request = { continuationKind: input.imageAction ? 'image-action' : input.rework ? 'rework' : input.decision ? 'decision' : input.review ? 'review' : input.reinspect ? 'detail' : input.recompose ? 'recompose' : input.replanCurrent ? 'replan-current' : 'continue', continuationOf: old.id, ...(retryQueuedFrom ? { retryQueuedFrom } : {}), ...(input.practical ? { practical: 'current' } : {}), ...(input.completeCanvas ? { completeCanvas: 'current' } : {}), ...(input.recheckAll ? { recheckAll: input.recheckAll, reviewPolicy: 'current' } : {}), ...(input.imageAction ? { imageAction: input.imageAction.action, actionImageVersionId: input.imageAction.replacementId ?? input.imageAction.imageVersionId, previousImageVersionId: input.imageAction.imageVersionId } : {}), ...(input.rework ? { reworkedImageId: input.rework.imageVersionId, reworkedRevision: String(input.rework.revision), reworkedOutputId: input.rework.outputId } : {}), ...(input.decision ? { decidedImageId: input.decision.imageVersionId } : {}), ...(input.retryImage ? { retryImageId: input.retryImage.imageVersionId, retryImageStep: input.retryImage.step, retryImageRevision: String(input.retryImage.revision ?? 0), ...(input.retryImage.receiptOnly ? { retryImageReceiptOnly: 'true' } : {}) } : {}), ...(input.retryOriginal ? { retryOriginalImageId: input.retryOriginal.imageVersionId } : {}), ...(input.reinspect ? { inspectedImageId: input.reinspect.imageVersionId } : {}), ...(input.replanCurrent ? { replanCurrentScope: input.replanCurrent.scope, ...(input.replanCurrent.imageVersionId ? { replanCurrentImageId: input.replanCurrent.imageVersionId } : {}) } : {}), ...(input.review ? { reviewedOutputId: input.review.outputId, reviewPolicy: 'current' } : input.recompose ? { recomposedImageId: input.recompose.imageVersionId, recomposedRevision: String(input.recompose.revision), recomposedMode: input.recompose.mode ?? 'source-edge-v1', reviewPolicy: input.recompose.reviewPolicy ?? 'saved', ...(input.recompose.backgroundResolution ? { backgroundResolutionPolicy: input.recompose.backgroundResolution } : {}) } : {}) }
    const accepted = this.continuationReceipt(input.operationId, request, actor, approval)
    if (accepted) return accepted
    if (!isWallpaperRun(old)) throw new CuratorError('invalid-input', 'wallpaper-continue', 'Choose a wallpaper task.')
    const cropTestSpec = specOf(old)
    if (cropTestSpec.input.workflow !== 'wallpaper-direct-v1') throw new CuratorError('constraint-conflict', 'wallpaper', 'This historical wallpaper task is read-only. Start a direct crop batch to process its originals.')
    if (input.imageAction?.action === 'replace' && requiresSourcingReview(this.deps.domain, old, approval ? get : undefined)) throw new CuratorError('constraint-conflict', 'wallpaper-image-action', 'Send another reviewed original from sourcing to create a new batch.')
    if (cropTestSpec.fixed.wallpaperPreparation !== undefined || cropTestSpec.fixed.expansionTest === true) throw new CuratorError('constraint-conflict', 'wallpaper-continue', 'Preparation previews end before qualification. Resume an interrupted preview from its batch.')
    if (cropTestSpec.fixed.previewQualityReview === true) throw new CuratorError('constraint-conflict', 'wallpaper-continue', 'A preview quality review ends at the saved verdict.')
    if (cropTestSpec.fixed.cropTest !== undefined) {
      const retry = input.retryImage, state = this.state(old), item = state.items.find(row => row.imageVersionId === retry?.imageVersionId)
      if (!retry || retry.step !== 'planning' || retry.receiptOnly || !wallpaperAcceptsWork(this.deps.domain, old) || old.status !== 'completed'
        || !item?.cropTest || item.cropTest.revision !== retry.revision || !['needs-evidence', 'needs-expansion', 'source-clipped', 'failed'].includes(item.cropTest.phase)) {
        throw new CuratorError('constraint-conflict', 'crop-test-retry', 'Refresh the finished crop test and retry one image that needs attention.')
      }
      item.status = 'queued'; delete item.failedStep
      item.cropTest = { revision: item.cropTest.revision + 1, phase: 'queued' }
      const task = { kind: cropTestSpec.kind, config: cropTestSpec.config,
        input: { ...cropTestSpec.input, ...request, operationId: input.operationId }, fixed: { ...cropTestSpec.fixed, initialWallpaperState: toJson(state) } }
      return { runId: (await create(executionSchema.parse({ ...task, specDigest: contentDigest(task) }), input.operationId)).id }
    }
    const sourceRunId = String(specOf(old).input.sourceRunId)
    const retry = input.retryImage ?? input.retryOriginal
    const action = input.retryImage ? { retryImage: input.retryImage } : input.retryOriginal ? { retryOriginal: input.retryOriginal } : undefined
    const queue = retry ? this.retryQueue(sourceRunId) : []
    const previous = queue.find(entry => entry.operationId === input.operationId)
    if (previous && !retryQueuedFrom) {
      if (previous.runId !== old.id || contentDigest(previous.action) !== contentDigest(action)) throw new CuratorError('operation-conflict', 'wallpaper-image-retry', 'The operation ID belongs to another image retry.')
      return { runId: old.id, queued: true as const }
    }
    if (!wallpaperAcceptsWork(this.deps.domain, old) && !(input.practical && old.status === 'cancelled' && wallpaperBatch(this.deps.domain, old).current.id === old.id && !hiddenTaskIds(this.deps.domain.repository).has(String(specOf(old).input.sourceRunId)))) throw new CuratorError('constraint-conflict', 'wallpaper-continue', 'Use the current unfinished batch; cancelled or removed batches retain read-only results.')
    const queued = !retryQueuedFrom && retry && queue.find(entry => !entry.errorCode && entry.imageVersionId === retry.imageVersionId)
    if (queued) {
      if (contentDigest(queued.action) !== contentDigest(action)) throw new CuratorError('constraint-conflict', 'wallpaper-image-retry', 'This image already has a queued retry.')
      return { runId: old.id, queued: true as const }
    }
    const canvas = wallpaperCanvasState(this.deps.domain, old)
    if (approval && canvas.legacy) for (const related of canvas.legacy.values()) get(related.id)
    if (canvas.legacy && canvas.status === 'cancelled') throw new CuratorError('constraint-conflict', 'wallpaper-continue', 'A cancelled batch retains its saved results.')
    if (!input.review && !input.recheckAll && !input.retryImage?.receiptOnly) this.requireSettledGeneration(canvas)
    const spec = specOf(old), settings = wallpaperSettingsSchema.parse(spec.fixed.wallpaper), state = canvas.state, recoveredPlanRequests: Record<string, string> = {}
    let observedReceipt: ImageGenerationTask | undefined
    if (input.retryImage?.receiptOnly) {
      const saved = this.imageRetryTarget(state, input.retryImage).prior?.generation
      if (!saved || !this.deps.llm) throw new CuratorError('capability-unavailable', 'wallpaper-image-retry', 'The saved image receipt cannot be checked with the current image service.')
      observedReceipt = await this.deps.llm.getImageGeneration({ ...saved, id: brandString<ImageGenerationId>(saved.id), taskId: brandString<ImageGenerationTaskId>(saved.taskId) }, { waitMs: 0 })
      if (observedReceipt.state === 'outcome-unknown') return { runId: old.id, receiptState: observedReceipt.state }
    }
    if (['created', 'running', 'pausing', 'cancelling'].includes(old.status)) {
      if (!retry || !action || old.status === 'pausing' || old.status === 'cancelling') throw new CuratorError('constraint-conflict', 'wallpaper-continue', 'Pause or finish the current wallpaper task first.')
      const item = input.retryImage ? this.imageRetryTarget(state, input.retryImage).item : this.originalRetryTarget(state, retry)
      const workImageVersionId = wallpaperWorkImage(spec.input)
      const parked = workImageVersionId && workImageVersionId !== item.imageVersionId && pending(item)
      if (!parked && item.status !== 'technical-failed' && !(item.status === 'needs-review' && input.retryImage?.receiptOnly)) throw new CuratorError('constraint-conflict', 'wallpaper-image-retry', 'Only a stopped image can be queued while this batch is running.')
      await this.saveRetryQueue(sourceRunId, [...queue.filter(entry => entry.imageVersionId !== item.imageVersionId), { runId: old.id, operationId: input.operationId, imageVersionId: item.imageVersionId, itemDigest: contentDigest(item), action }])
      return { runId: old.id, queued: true as const }
    }
    let framingReinspection = false
    if (input.imageAction) {
      const target = state.items.findIndex(item => item.imageVersionId === input.imageAction!.imageVersionId)
      const item = state.items[target]
      if (!item) throw new CuratorError('constraint-conflict', 'wallpaper-image-action', 'Refresh before changing the selected image.')
      const newer = this.deps.domain.repository.some('run', run => isWallpaperRun(run) && run.createdAt > old.createdAt && specOf(run).input.sourceRunId === state.sourceRunId && run.profileId === old.profileId && contentDigest(run.owner) === contentDigest(old.owner))
      if (newer) throw new CuratorError('constraint-conflict', 'wallpaper-image-action', 'This batch has a newer continuation. Refresh before changing the selected image.')
      if (input.imageAction.action === 'cancel') {
        if (item.status === 'passed') throw new CuratorError('constraint-conflict', 'wallpaper-image-action', 'A qualified image has no unfinished processing to cancel.')
        item.status = 'cancelled'; item.reason = 'cancelled-by-owner'; delete item.errorCode; delete item.failedStep
      } else {
        const replacement = this.deps.domain.authorizedImage(input.imageAction.replacementId!, actor)
        if (this.deps.domain.repository.manifest(sourcingImageManifestKey(replacement.image.id))) {
          throw new CuratorError('constraint-conflict', 'wallpaper-image-action', 'Send another reviewed original from sourcing to create a new batch.')
        }
        const priorDigests = new Set<string>(), visited = new Set<string>()
        let ancestor = old
        while (!visited.has(ancestor.id)) {
          visited.add(ancestor.id)
          for (const previous of this.state(ancestor).items) priorDigests.add(this.deps.domain.authorizedImage(previous.originalId ?? previous.imageVersionId, actor).image.blob.digest)
          const parentId = specOf(ancestor).input.continuationOf
          if (typeof parentId !== 'string') break
          ancestor = get(parentId)
        }
        if (replacement.image.versionKind !== 'normalized' || !replacement.asset.originalBlob || replacement.asset.source.kind !== 'local-import') throw new CuratorError('constraint-conflict', 'wallpaper-image-action', 'Choose a saved local original for replacement.')
        if (priorDigests.has(replacement.image.blob.digest) || state.items.some(row => row.imageVersionId !== item.imageVersionId && row.imageVersionId === replacement.image.id)) throw new CuratorError('constraint-conflict', 'wallpaper-image-action', 'Choose a different original not previously used in this batch; saved pixels cannot reset the existing image budget.')
        state.items[target] = { imageVersionId: replacement.image.id, originalId: replacement.image.id, familyId: replacement.asset.familyId, status: 'queued', edits: 0, attempts: [], replacementOf: { imageVersionId: item.imageVersionId, errorCode: 'owner-replaced', reason: 'The profile owner selected a different original; previous versions and spent edits remain in the predecessor run.' } }
      }
    }
    applyWallpaperConcurrency(settings); delete settings.clarity; delete settings.backgroundResolution
    const dailyTask = !!wallpaperDailyAcceptance(settings)
    const reviewWithCurrentRules = input.review || input.recheckAll || input.recompose?.reviewPolicy === 'current'
    if (spec.input.workflow === 'wallpaper-direct-v1') {
      if (reviewWithCurrentRules && !dailyTask) settings.processing = resolveWallpaperProcessing(this.deps.config().wallpaper.processing, this.deps.config().vision.backend, spec.input.workflow === 'wallpaper-direct-v1' ? 'direct-crop-v1' : undefined)
      if (!dailyTask && settings.sourceIntentPolicy?.alignment === 'subject-fill-v1') {
        if (reviewWithCurrentRules && spec.fixed.completeCanvasPolicy === 'provider-canvas-v1' && settings.processing?.acceptance?.version === 'practical-v2') {
          settings.sourceIntentPolicy.wholeSubjectSafety = 'extrema-v3'
          settings.sourceIntentPolicy.boundaryInspection = 'projected-crop-v1'
        }
        else if (input.review || input.recheckAll || input.rework || input.reinspect) settings.sourceIntentPolicy.wholeSubjectSafety ??= 'extrema-v1'
      }
    }
    const genericContinue = !input.imageAction && !input.rework && !input.decision && !input.review && !input.practical && !input.completeCanvas && !input.recheckAll && !input.recompose && !input.reinspect && !input.retryOriginal && !input.retryImage && !input.replanCurrent
    const repairCompletionPolicy = spec.fixed.previewCompletion === true && spec.fixed.directPolicy === undefined
    if (input.rework || genericContinue) {
      // Upgrade the previous default for an owner-requested continuation; keep explicit zero budgets and all spent attempts.
      applyWallpaperRecoveryLimits(settings)
      if (input.rework) {
        const target = input.rework, item = state.items.find(row => row.imageVersionId === target.imageVersionId), attempt = item?.attempts.at(-1)
        if (!item || !attempt || attempt.revision !== target.revision || attempt.outputId !== target.outputId || !['needs-review', 'rejected', 'cancelled'].includes(item.status) || !wallpaperReviewReworkAvailable(item, settings)) {
          throw new CuratorError('constraint-conflict', 'wallpaper-rework', 'Choose the current rejected output with complete source evidence and remaining rework capacity.')
        }
        item.status = 'planning'; delete item.reason; delete item.failedStep; delete item.errorCode
      } else for (const item of state.items) {
        const attempt = item.attempts.at(-1)
        if (wallpaperPracticalAcceptance(settings) && item.status === 'needs-review' && item.originalId && attempt && attempt.checks.length && !attempt.checks.some(check => check.startsWith('source-extremum-unconfirmed:')) && !attempt.outputId && !attempt.generation && !attempt.generationOperation && !attempt.plan.uncertainties.length) {
          const source = this.deps.domain.require('imageVersion', item.originalId)
          const adaptations = wallpaperUsesLocalSourceExtrema(settings.sourceIntentPolicy) ? attempt.plan.placement.adaptedSourceEdges : undefined
          const plan = { ...attempt.plan, placement: fitWallpaperPlacement(source.geometry, attempt.plan, settings, 'subject-first-v2', [], settings.sourceIntentPolicy, adaptations) }
          const geometry = wallpaperGeometry(source.geometry, plan, settings, settings.sourceIntentPolicy)
          if (!geometry.checks.length) {
            item.attempts.push({ ...structuredClone(attempt), revision: attempt.revision + 1, createdAt: new Date().toISOString(), plan, checks: [], needsOutpaint: geometry.needsOutpaint, retryFrom: 'planning', retryTarget: 'rendering' })
            item.status = 'rendering'; delete item.reason; delete item.failedStep; delete item.errorCode
          }
        }
        if (wallpaperGenerativeRepair(settings) && item.status === 'needs-review' && item.originalId && attempt && !attempt.generationOperation && !attempt.outputId && !attempt.plan.uncertainties.length && attempt.checks.length === 1 && attempt.checks[0] === 'missing-protected-regions') {
          const regions = wallpaperObjectProtectionRegions(attempt.plan, settings)
          if (regions.length > attempt.plan.regions.length) {
            const source = this.deps.domain.require('imageVersion', item.originalId), observed = { ...attempt.plan, regions }
            const plan = { ...observed, placement: fitWallpaperPlacement(source.geometry, observed, settings, 'subject-first-v2', [], settings.sourceIntentPolicy) }, geometry = wallpaperGeometry(source.geometry, plan, settings, settings.sourceIntentPolicy)
            if (!geometry.checks.length) { attempt.plan = plan; attempt.checks = []; attempt.needsOutpaint = geometry.needsOutpaint; item.status = 'planning'; delete item.reason; delete item.failedStep; delete item.errorCode }
          }
        }
        const ratioRecovery = wallpaperGenerativeRepair(settings) && item.status === 'needs-review' && item.errorCode === 'background-resolution-ratio-mismatch' && !!attempt?.generation && !!attempt.generatedImageId && wallpaperContentEditCount(item) < settings.maxEditsPerImage && wallpaperReworkCount(item) < settings.maxReworks
        if (ratioRecovery || (item.status === 'needs-review' || item.status === 'rejected') && wallpaperReviewReworkAvailable(item, settings)) {
          item.status = 'planning'; delete item.reason; delete item.failedStep; delete item.errorCode
        }
      }
    }
    const planAncestors = [old]
    if (!input.imageAction && !input.rework && !input.recompose && !input.review && !input.retryOriginal && state.items.some(item => item.status === 'technical-failed' && !item.attempts.length && item.originalId && item.failedStep === 'planning')) {
      const seen = new Set([old.id])
      for (let current = old; ;) {
        const parentId = specOf(current).input.continuationOf
        if (typeof parentId !== 'string') break
        const parent = this.deps.domain.repository.get('run', parentId)
        if (!parent || seen.has(parent.id) || !isWallpaperRun(parent) || parent.profileId !== old.profileId || contentDigest(parent.owner) !== contentDigest(old.owner) || specOf(parent).input.sourceRunId !== state.sourceRunId) throw new CuratorError('reference-unavailable', 'wallpaper-continue', 'The saved continuation ancestry does not match this wallpaper source and owner.')
        seen.add(parent.id); planAncestors.push(parent); current = parent
      }
    }
    if (input.decision) {
      const item = state.items.find(row => row.imageVersionId === input.decision!.imageVersionId)
      if (!item?.originalId || !item.attempts.length || !(['needs-review', 'technical-failed'].includes(item.status) || wallpaperPendingDecision(item))) throw new CuratorError('constraint-conflict', 'wallpaper-decision', 'Choose a saved image with an unresolved processing hold.')
      const newer = this.deps.domain.repository.some('run', run => isWallpaperRun(run) && run.createdAt > old.createdAt && specOf(run).input.sourceRunId === state.sourceRunId && run.profileId === old.profileId && contentDigest(run.owner) === contentDigest(old.owner))
      if (newer) throw new CuratorError('constraint-conflict', 'wallpaper-decision', 'This task has a newer continuation. Refresh before requesting a decision.')
      settings.decision = { ...(settings.decision ?? this.deps.config().wallpaper.decision ?? wallpaperDecisionSettingsSchema.parse({})), enabled: true }
      item.status = 'queued'
    }
    if (genericContinue || input.recheckAll) for (const item of state.items) {
      const prior = item.attempts.at(-1)
      if (!prior?.generation || prior.outputId || !['needs-review', 'technical-failed'].includes(item.status) || wallpaperGenerationOutcomeUnknown(item)) continue
      if (prior.generatedImageId) {
        if (item.failedStep === 'reviewing' && ['vision-invalid-output', 'vision-detail-unavailable', 'vision-image-digest-mismatch', 'remote-timeout'].includes(item.errorCode ?? '')) {
          delete prior.reviewReserved
          item.status = 'rendering'; delete item.reason; delete item.errorCode; delete item.failedStep
        }
        continue
      }
      if (!this.deps.llm) throw new CuratorError('capability-unavailable', 'wallpaper-image-retry', 'The saved image receipt cannot be checked with the current image service.')
      const saved = prior.generation
      const task = await this.deps.llm.getImageGeneration({ ...saved, id: brandString<ImageGenerationId>(saved.id), taskId: brandString<ImageGenerationTaskId>(saved.taskId) }, { waitMs: 0 })
      const unsentCode = task.error?.code, unsent = task.state === 'cancelled' && wallpaperGenerationUnsent(unsentCode)
      if (task.state === 'queued' || task.state === 'sent' || generationImageUsable(task)) {
        item.status = 'rendering'; delete item.reason; delete item.errorCode; delete item.failedStep
      } else if ((task.state === 'failed' || task.state === 'cancelled') && wallpaperGenerationRetryAvailable(item, settings, spec.config.limits.maxRetryAttempts, unsent)) {
        if (unsent) recordUnsentGeneration(item, prior, unsentCode)
        const attempt = wallpaperGenerationRetry(prior, new Date().toISOString())
        item.attempts.push(attempt)
        item.status = 'rendering'; delete item.reason; delete item.errorCode; delete item.failedStep
      }
    }
    if (input.retryImage) {
      const { item, prior, step } = this.imageRetryTarget(state, input.retryImage)
      if (step === 'rendering' && prior?.generation && !prior.generatedImageId && !prior.outputId) {
        if (!this.deps.llm) throw new CuratorError('capability-unavailable', 'wallpaper-image-retry', 'The saved image receipt cannot be checked with the current image service.')
        const saved = prior.generation
        const task = observedReceipt ?? await this.deps.llm.getImageGeneration({ ...saved, id: brandString<ImageGenerationId>(saved.id), taskId: brandString<ImageGenerationTaskId>(saved.taskId) }, { waitMs: 0 })
        if (task.state === 'outcome-unknown') return { runId: old.id, receiptState: task.state }
        if (task.state === 'failed' || task.state === 'cancelled') {
          if (input.retryImage.receiptOnly) throw new CuratorError('constraint-conflict', 'wallpaper-image-retry', 'The saved generation has ended. Refresh before requesting another edit.')
          const unsentCode = task.error?.code, unsent = task.state === 'cancelled' && wallpaperGenerationUnsent(unsentCode)
          if (!wallpaperGenerationRetryAvailable(item, settings, spec.config.limits.maxRetryAttempts, unsent)) throw new CuratorError('constraint-conflict', 'wallpaper-image-retry', 'This image has reached its frozen edit, rework or technical retry limit. Keep the saved evidence for manual review.')
          if (unsent) recordUnsentGeneration(item, prior, unsentCode)
          const attempt = wallpaperGenerationRetry(prior, new Date().toISOString())
          item.attempts.push(attempt)
        }
        // The worker resumes with the saved operation identity.
      }
      if (step === 'reviewing' && prior) {
        delete prior.reviewReserved; delete prior.boundaryReview
        if (!prior.preResolutionReview && !prior.postResolutionReview) { delete prior.review; delete prior.reviewedAt }
      }
      if (step === 'reviewing' && prior?.postResolutionReview) {
        delete prior.postResolutionReview
      } else if (step === 'reviewing' && prior?.preResolutionReview) {
        delete prior.outputId; delete prior.analysisId; delete prior.simulationId; delete prior.preResolutionReview; delete prior.review
      }
      item.status = step; delete item.reason; delete item.errorCode; delete item.failedStep
    }
    if (input.retryOriginal) {
      const item = this.originalRetryTarget(state, input.retryOriginal)
      item.status = 'queued'; delete item.reason; delete item.errorCode; delete item.failedStep
      if (item.download) item.download.retrying = false
    }
    if (input.reinspect) {
      const item = state.items.find(row => row.imageVersionId === input.reinspect!.imageVersionId), attempt = item?.attempts.at(-1)
      if (item?.originalId && !attempt && settings.sourceIntentPolicy?.version === 'source-intent-v2' && (item.framingConflict || item.status === 'technical-failed' && item.failedStep === 'planning' && item.errorCode === 'constraint-conflict')) {
        if (!item.framingConflict) {
          for (const requestId of [...dataOf(old).requestIds].reverse()) {
            const record = this.deps.domain.repository.get('request', requestId)
            if (record?.runId !== old.id || record.state !== 'committed') continue
            const saved = z.object({ bundle: z.object({ operation: z.literal('wallpaper-plan'), requestId: z.literal(`${old.id}:${item.imageVersionId}:plan:1`) }), output: wallpaperFramingObservationSchema }).safeParse(record.data)
            if (!saved.success || saved.data.output.imageVersionId !== item.originalId) continue
            try { fitWallpaperPlacement(this.deps.domain.require('imageVersion', item.originalId).geometry, saved.data.output, settings, 'subject-first-v2', [], settings.sourceIntentPolicy) }
            catch (error) { if (!(error instanceof WallpaperFramingConflictError)) throw error; item.framingConflict = { version: 'source-framing-review-v1', observation: saved.data.output, diagnostics: error.diagnostics, resolution: 'blocked' } }
            break
          }
        }
        if (!item.framingConflict) throw new CuratorError('reference-unavailable', 'wallpaper-framing', 'No committed source observation establishes this framing conflict.')
        const inspection = item.framingConflict.inspection
        if (inspection && inspection.status !== 'failed' && inspection.status !== 'queued' && inspection.status !== 'running') throw new CuratorError('source-framing-conflict', 'wallpaper-framing', 'The original boundaries were already inspected. Retain the evidence and choose a wider original; another inspection cannot authorize anatomy changes.')
        if (!settings.decision?.maxDetailRequests) throw new CuratorError('budget-exhausted', 'wallpaper-framing', 'This saved task does not permit a source-detail request.')
        if (inspection) { inspection.status = 'queued'; delete inspection.errorCode }
        item.status = 'queued'; delete item.reason; delete item.errorCode; delete item.failedStep
        framingReinspection = true
        Object.assign(request, { sourceFramingInspection: 'source-only-v1' })
      } else {
        if (!item || !attempt || !wallpaperCanReinspectPlan(item, attempt)) throw new CuratorError('constraint-conflict', 'wallpaper-detail', 'Choose a saved planning hold with unresolved subject evidence before image generation.')
        item.status = 'queued'; delete item.reason; delete item.errorCode; delete item.failedStep
        delete attempt.detailAnalysis; delete item.detailInspection
      }
    }
    let reviewedImageId: string | undefined
    if (input.review) {
      const item = state.items.find(row => row.attempts.some(attempt => attempt.outputId === input.review!.outputId))
      const prior = item?.attempts.findLast(attempt => attempt.outputId === input.review!.outputId)
      if (!item?.originalId || !prior?.outputId || !prior.analysisId || !prior.simulationId || prior.checks.length || new Set([item.originalId, prior.outputId, prior.simulationId]).size !== 3) throw new CuratorError('constraint-conflict', 'wallpaper-review', 'Choose an existing wallpaper output with distinct original and review previews.')
      const reader = { ...actor, ...(typeof spec.fixed.sourceSessionId === 'string' ? { sessionId: spec.fixed.sourceSessionId } : {}) }
      this.deps.domain.authorizedImage(prior.outputId, reader)
      this.deps.domain.authorizedImage(item.originalId, reader)
      const attempt = { ...structuredClone(prior), revision: (item.attempts.at(-1)?.revision ?? 0) + 1, createdAt: new Date().toISOString(), retryFrom: 'reviewing' as const, retryTarget: 'reviewing' as const }
      delete attempt.reviewReserved; delete attempt.boundaryReview; delete attempt.reviewReferencePlan
      if (attempt.postResolutionReview) delete attempt.postResolutionReview
      else {
        delete attempt.review; delete attempt.reviewedAt
        if (attempt.preResolutionReview) {
          if (wallpaperExpansionReview(settings)?.version !== 'expansion-first-v2' || attempt.nativeReviewCandidate?.previewId !== prior.outputId) {
            delete attempt.outputId; delete attempt.analysisId; delete attempt.simulationId
          }
          delete attempt.preResolutionReview
        }
      }
      item.attempts.push(attempt); item.status = 'reviewing'; delete item.errorCode; delete item.reason; delete item.failedStep
      reviewedImageId = item.imageVersionId
    } else if (!input.recompose) state.budgetStopped = false
    if (input.recompose) {
      const item = state.items.find(row => row.imageVersionId === input.recompose!.imageVersionId), prior = item?.attempts.find(row => row.revision === input.recompose!.revision)
      if (!item?.originalId || !prior?.generation || !prior.needsOutpaint || prior.checks.length) throw new CuratorError('constraint-conflict', 'wallpaper-recompose', 'Choose a saved background-generation receipt in a settled batch.')
      if (prior.sourceIntentProof || prior.compositionMode !== 'generated-canvas-v1' || !prior.generationInput || !['wallpaper-edit-input-v4', 'wallpaper-edit-input-v5', 'wallpaper-edit-input-v6', 'wallpaper-edit-input-v7', 'wallpaper-edit-input-v8', 'wallpaper-edit-input-v9', 'wallpaper-edit-input-v10'].includes(prior.generationInput.version) || input.recompose.mode && input.recompose.mode !== 'generated-canvas-v1') throw new CuratorError('constraint-conflict', 'wallpaper-recompose', 'Source and candidate pixel overlays are disabled. Retain the historical file and start a new complete-canvas generation from the original.')
      if (spec.input.workflow !== 'wallpaper-direct-v1') throw new CuratorError('constraint-conflict', 'wallpaper-recompose', 'Standalone canvas review requires a saved direct-original image-generation receipt.')
      const attempt = { ...structuredClone(prior), revision: (item.attempts.at(-1)?.revision ?? 0) + 1, createdAt: new Date().toISOString(), retryFrom: 'reviewing' as const, retryTarget: 'rendering' as const, compositionMode: 'generated-canvas-v1' as const }
      delete attempt.reviewReserved; delete attempt.boundaryReview; delete attempt.reviewReferencePlan
      delete attempt.outputId; delete attempt.review; delete attempt.reviewedAt; delete attempt.analysisId; delete attempt.simulationId; delete attempt.preResolutionReview; delete attempt.postResolutionReview; delete attempt.backgroundResolution; delete attempt.clarity; delete attempt.clarityBaseReview
      item.attempts.push(attempt); item.status = 'rendering'; delete item.errorCode; delete item.reason; delete item.failedStep
    } else if (genericContinue) for (const item of state.items) if (item.status === 'technical-failed' && !wallpaperSourceRestricted(item)) {
      const latest = item.attempts.at(-1)
      if (latest?.generation && !latest.outputId && !latest.generatedImageId && latest.generationReceipt?.state !== 'succeeded') continue
      if (!item.attempts.length && item.originalId && item.failedStep === 'planning') {
        for (const record of planAncestors.flatMap(ancestor => this.deps.domain.repository.listIn(runAggregateId(this.deps.domain.repository, ancestor.id), 'request').filter(record => record.runId === ancestor.id && record.state === 'committed'))) {
          const saved = z.object({ bundle: z.object({ operation: z.literal('wallpaper-plan'), requestId: z.literal(`${record.runId}:${item.imageVersionId}:plan:1`) }), output: wallpaperPlanSchema }).safeParse(record.data)
          if (!saved.success || saved.data.output.imageVersionId !== item.originalId) continue
          try { wallpaperGeometry(this.deps.domain.require('imageVersion', item.originalId).geometry, saved.data.output, settings, settings.sourceIntentPolicy) }
          catch (error) {
            if (!(error instanceof CuratorError && error.code === 'invalid-input' && error.stage === 'wallpaper-layout')) throw error
            item.attempts.push({ revision: 1, plan: saved.data.output, checks: ['source-outside-canvas'], needsOutpaint: false, compositionMode: 'source-edge-v1' })
            recoveredPlanRequests[item.imageVersionId] = record.id
          }
          break
        }
      }
      item.status = 'queued'; delete item.errorCode; delete item.reason; delete item.failedStep
    }
    if (genericContinue && !state.items.some(pending) && state.items.some(item => {
      const attempt = item.attempts.at(-1)
      return item.status === 'technical-failed' && attempt?.generation && !attempt.outputId && !attempt.generatedImageId
    })) return { runId: old.id }
    const savedPlanVersion = wallpaperPromptBundleSchema.parse(spec.fixed.prompts).plan.version
    const currentCanvasPrompts = (wallpaper: WallpaperSettings) => completeCanvasWallpaperPrompts(wallpaper, !!wallpaper.sourceIntentPolicy, observesSourceHands(savedPlanVersion), savedPlanVersion === 'wallpaper-plan-v13' || savedPlanVersion === 'wallpaper-plan-v14' || savedPlanVersion === 'wallpaper-plan-v15' || savedPlanVersion === 'wallpaper-plan-v16' || savedPlanVersion === 'wallpaper-plan-v17')
    if (input.practical) {
      if (spec.input.workflow !== 'wallpaper-direct-v1') throw new CuratorError('constraint-conflict', 'wallpaper-practical-review', 'Choose a direct-original batch for practical re-evaluation.')
      for (const item of state.items) {
        const first = item.attempts.find(attempt => attempt.outputId && wallpaperCompositionEligible(attempt)) ?? item.attempts.at(-1)
        if (first) {
          const attempt = { ...structuredClone(first), revision: (item.attempts.at(-1)?.revision ?? 0) + 1, createdAt: new Date().toISOString(), retryFrom: 'reviewing' as const, retryTarget: 'reviewing' as const }
          delete attempt.review; delete attempt.reviewedAt; delete attempt.preResolutionReview; delete attempt.postResolutionReview; delete attempt.boundaryReview; delete attempt.reviewReserved; delete attempt.analysisId; delete attempt.simulationId
          delete attempt.plan.objectRoles; delete attempt.layoutCorrection
          item.attempts.push(attempt)
        }
        item.status = 'queued'; delete item.reason; delete item.errorCode; delete item.failedStep
      }
    }
    if (input.completeCanvas) {
      if (spec.input.workflow !== 'wallpaper-direct-v1') throw new CuratorError('constraint-conflict', 'wallpaper-complete-canvas', 'Choose a direct-original batch for complete-canvas recovery.')
      for (const item of state.items) {
        const prior = item.attempts.at(-1)
        if (prior?.compositionMode === 'generated-canvas-v1') {
          const attempt = { ...structuredClone(prior), revision: prior.revision + 1, createdAt: new Date().toISOString(), retryFrom: 'reviewing' as const, retryTarget: 'reviewing' as const }
          delete attempt.review; delete attempt.reviewedAt; delete attempt.preResolutionReview; delete attempt.postResolutionReview; delete attempt.boundaryReview; delete attempt.reviewReserved
          item.attempts.push(attempt)
        }
        item.status = 'queued'; delete item.reason; delete item.errorCode; delete item.failedStep
      }
    }
    if (input.recheckAll) {
      if (spec.input.workflow !== 'wallpaper-direct-v1' || spec.fixed.completeCanvasPolicy !== 'provider-canvas-v1') throw new CuratorError('constraint-conflict', 'wallpaper-review', 'Batch recheck requires a current complete-source workflow; older protocols retain their own review actions.')
      for (const item of state.items) {
        if (item.status === 'cancelled' || input.recheckAll === 'unresolved' && item.status === 'passed') continue
        const latest = item.attempts.at(-1)
        if (!latest) continue
        const originalId = item.originalId
        const preferred = item.status !== 'passed' && originalId && wallpaperExpansionReview(settings)?.version === 'expansion-first-v2'
          ? item.attempts.findLast(saved => {
            if (!(saved.outputId || saved.nativeReviewCandidate) || saved.compositionMode !== 'generated-canvas-v1' || saved.checks.length) return false
            const review = wallpaperAttemptReview(saved)
            if (!review || !('reviewVersion' in review) || review.reviewVersion !== 'wallpaper-review-source-v4' || review.modelProtectionCheck.result !== 'satisfied'
              || review.issues.some(issue => issue.kind !== 'layout' || issue.check !== 'protection') || review.practicalReview?.uncertainties.length
              || review.sourceCorrespondence.result !== 'satisfied' || review.sourceRepair.result !== 'satisfied'
              || Object.entries(review.checks).some(([key, check]) => key !== 'protection' && check.result !== 'satisfied')) return false
            const geometry = this.deps.domain.require('imageVersion', originalId).geometry
            let sourceLayout: WallpaperSourceLayout | undefined
            try {
              sourceLayout = settings.sourceIntentPolicy?.alignment === 'subject-fill-v1' && settings.sourceIntentPolicy.boundaryInspection === 'projected-crop-v1'
                ? sourceLayoutFor(currentReviewReference(saved.plan, geometry, settings), geometry, settings)
                : sourceLayoutFor(saved.layoutCorrection?.plan ?? saved.plan, saved.layoutCorrection ? settings : geometry, settings)
            } catch (error) {
              if (!(error instanceof WallpaperFramingConflictError)) throw error
              return false
            }
            const preserved = new Set(review.practicalReview?.sourcePreservation?.filter(row => row.framing.result === 'satisfied' && row.appearance.result === 'satisfied' && row.relationships.result === 'satisfied').map(row => row.entityId))
            return !wallpaperActualBoundary(review.actualLayout, review.subjectIntegrity.mode, settings, sourceLayout, preserved).hard.length
          }) : undefined
        const prior = preferred ?? latest
        const candidate = prior.outputId ?? prior.nativeReviewCandidate?.previewId
        if (!candidate) continue
        if (!item.originalId || prior.compositionMode !== 'generated-canvas-v1' || prior.checks.length) throw new CuratorError('constraint-conflict', 'wallpaper-review', 'Every saved output must retain its complete-source placement before batch recheck.')
        const attempt = { ...structuredClone(prior), outputId: candidate, revision: latest.revision + 1, createdAt: new Date().toISOString(), retryFrom: 'reviewing' as const, retryTarget: 'reviewing' as const }
        if (!(wallpaperExpansionReview(settings) && prior.postResolutionReview?.imageVersionId === candidate && wallpaperCanProcessNative(prior))) {
          delete attempt.review; delete attempt.reviewedAt; delete attempt.preResolutionReview
          if (!prior.outputId) { delete attempt.analysisId; delete attempt.simulationId }
        }
        delete attempt.postResolutionReview; delete attempt.boundaryReview; delete attempt.reviewReserved; delete attempt.reviewReferencePlan
        item.attempts.push(attempt); item.status = 'reviewing'; delete item.errorCode; delete item.reason; delete item.failedStep
      }
    }
    if (input.replanCurrent) {
      // Recover already-passed items that a prior replan-current run falsely downgraded on policy digest mismatch.
      if (spec.input.continuationKind === 'replan-current' && typeof spec.input.continuationOf === 'string') {
        const parentRun = this.deps.domain.repository.get('run', spec.input.continuationOf)
        const parentCheckpoint = parentRun ? dataOf(parentRun).checkpoint.wallpaper : undefined
        const parentState = parentCheckpoint ? wallpaperStateSchema.safeParse(parentCheckpoint) : undefined
        if (parentState?.success) {
          const parentItems = new Map(parentState.data.items.map(row => [row.imageVersionId, row]))
          for (const item of state.items) {
            if (item.status !== 'technical-failed' || item.errorCode !== 'reference-unavailable' || item.failedStep !== 'reviewing') continue
            const prev = parentItems.get(item.imageVersionId)
            const attempt = item.attempts.at(-1), prevAttempt = prev?.attempts.at(-1), review = wallpaperAttemptReview(attempt)
            if (prev?.status !== 'passed' || !attempt?.outputId || prevAttempt?.outputId !== attempt.outputId || !review || wallpaperVerdict(review) !== 'pass') continue
            item.status = 'passed'; delete item.errorCode; delete item.reason; delete item.failedStep
          }
        }
      }
      const targets = input.replanCurrent.scope === 'image'
        ? state.items.filter(row => row.imageVersionId === input.replanCurrent!.imageVersionId)
        : state.items.filter(row => row.status !== 'passed' && row.status !== 'cancelled')
      if (!targets.length) throw new CuratorError('constraint-conflict', 'wallpaper-replan', input.replanCurrent.scope === 'image' ? 'Choose a saved image in this batch to retry.' : 'There are no unresolved images left to retry in this batch.')
      state.budgetStopped = false
      for (const item of targets) {
        delete item.framingConflict
        delete item.detailInspection
        delete item.decisions
        delete item.reason
        delete item.errorCode
        delete item.failedStep
        item.attempts = []
        item.edits = 0
        item.status = 'queued'
        if (item.download) item.download.retrying = false
      }
    }
    if (genericContinue) for (const item of state.items) if (pending(item)) item.status = 'queued'
    // Early preview completions omitted the qualification policy; retain their completed pixel reviews in a new continuation.
    if (genericContinue && repairCompletionPolicy) for (const item of state.items) {
      const attempt = item.attempts.at(-1)
      if (item.status !== 'technical-failed' || item.errorCode !== 'capability-unavailable' || !attempt?.outputId || !attempt.review || wallpaperVerdict(attempt.review) !== 'pass') continue
      item.status = 'reviewing'; delete item.reason; delete item.errorCode; delete item.failedStep
    }
    const normalized = { ...spec.input }
    for (const key of ['imageAction', 'actionImageVersionId', 'previousImageVersionId', 'reworkedImageId', 'reworkedRevision', 'reworkedOutputId', 'decidedImageId', 'retryOriginalImageId', 'retryImageId', 'retryImageStep', 'retryImageRevision', 'retryImageReceiptOnly', 'retryQueuedFrom', 'replacementImageId', 'replacementPlanDigest', 'inspectedImageId', 'sourceFramingInspection', 'replanCurrentScope', 'replanCurrentImageId', 'reviewedImageId', 'reviewedOutputId', 'practical', 'completeCanvas', 'recheckAll', 'recomposedImageId', 'recomposedRevision', 'recomposedMode', 'reviewPolicy', 'backgroundResolutionPolicy']) delete normalized[key]
    Object.assign(normalized, { operationId: input.operationId, ...request, ...(reviewedImageId ? { reviewedImageId } : {}) })
    const fixed: Record<string, Json> = { ...spec.fixed, ...(state.items.some(item => item.attempts.some(attempt => attempt.generationBrief)) ? { reviewOrder: 'generation-before-resolution-v1' } : {}), wallpaper: toJson(settings), initialWallpaperState: toJson(state), ...(dataOf(old).checkpoint.wallpaperReplacementSearch ? { initialReplacementSearch: dataOf(old).checkpoint.wallpaperReplacementSearch } : {}), ...(Object.keys(recoveredPlanRequests).length ? { recoveredPlanRequests } : {}) }
    if (input.practical) {
      settings.processing = resolveWallpaperProcessing({ ...this.deps.config().wallpaper.processing, acceptance: { version: 'practical-v2' } }, this.deps.config().vision.backend, spec.input.workflow === 'wallpaper-direct-v1' ? 'direct-crop-v1' : undefined)
      const currentPrompts = currentCanvasPrompts(settings)
      fixed.prompts = toJson(currentPrompts); fixed.promptDigest = contentDigest(currentPrompts); fixed.wallpaper = toJson(settings)
      fixed.completeCanvasPolicy = 'provider-canvas-v1'; fixed.reviewOrder = 'final-output-only-v1'
      fixed.generationPromptPolicy = toJson({ ...wallpaperPromptPreparationPolicySchema.parse(this.deps.config().vision.wallpaperPromptPreparation ?? {}), enabled: false })
      fixed.directPolicy = toJson({ version: wallpaperGenerativeRepair(settings) ? 'subject-repair-v1' : 'source-faithful-v2', promptDigest: fixed.promptDigest })
      fixed.skill = { id: 'practical-wallpaper-v1', content: wallpaperPracticalInstructions }
      normalized.taskBrief = wallpaperPracticalInstructions
      delete fixed.sourcePipeline; delete fixed.preservedQualityPrompt
    }
    if (input.completeCanvas) {
      settings.processing = resolveWallpaperProcessing(this.deps.config().wallpaper.processing, this.deps.config().vision.backend, spec.input.workflow === 'wallpaper-direct-v1' ? 'direct-crop-v1' : undefined)
      const currentPrompts = currentCanvasPrompts(settings)
      fixed.prompts = toJson(currentPrompts); fixed.promptDigest = contentDigest(currentPrompts); fixed.wallpaper = toJson(settings)
      fixed.completeCanvasPolicy = 'provider-canvas-v1'; fixed.reviewOrder = 'final-output-only-v1'
      fixed.generationPromptPolicy = toJson({ ...wallpaperPromptPreparationPolicySchema.parse(this.deps.config().vision.wallpaperPromptPreparation ?? {}), enabled: false })
      fixed.directPolicy = toJson({ version: wallpaperGenerativeRepair(settings) ? 'subject-repair-v1' : 'source-faithful-v2', promptDigest: fixed.promptDigest })
      delete fixed.sourcePipeline; delete fixed.preservedQualityPrompt
    }
    if (input.decision) fixed.prompts = toJson({ ...wallpaperPromptBundleSchema.parse(spec.fixed.prompts), decision: wallpaperPromptBundleSchema.parse(spec.fixed.prompts).decision ?? wallpaperPromptBundle().decision, detail: wallpaperPlanDetailPrompt })
    if (input.reinspect) {
      if (framingReinspection) {
        const saved = wallpaperPromptBundleSchema.parse(spec.fixed.prompts)
        fixed.prompts = toJson({ ...saved, framing: saved.framing ?? wallpaperSourceFramingPrompt })
      }
      else if (spec.input.workflow === 'wallpaper-direct-v1' && fixed.completeCanvasPolicy !== 'provider-canvas-v1') {
        fixed.completeCanvasPolicy = 'provider-canvas-v1'; fixed.reviewOrder = 'final-output-only-v1'
        fixed.prompts = toJson(currentCanvasPrompts(settings))
        fixed.generationPromptPolicy = toJson({ ...wallpaperPromptPreparationPolicySchema.parse(spec.fixed.generationPromptPolicy ?? {}), enabled: false })
        delete fixed.sourcePipeline; delete fixed.preservedQualityPrompt
      } else if (!wallpaperPromptBundleSchema.parse(fixed.prompts).detail) {
        fixed.prompts = toJson({ ...wallpaperPromptBundleSchema.parse(fixed.prompts), detail: wallpaperPlanDetailPrompt })
      }
    }
    if (genericContinue && wallpaperGenerativeRepair(settings) && !dailyTask) { settings.processing = resolveWallpaperProcessing(this.deps.config().wallpaper.processing, this.deps.config().vision.backend, spec.input.workflow === 'wallpaper-direct-v1' ? 'direct-crop-v1' : undefined); fixed.wallpaper = toJson(settings); fixed.prompts = toJson({ ...(fixed.completeCanvasPolicy === 'provider-canvas-v1' ? currentCanvasPrompts(settings) : sourceFaithfulWallpaperPrompts(settings)), ...((spec.fixed.sourcePipeline === 'preserve-background-v1' || spec.fixed.sourcePipeline === 'preserve-background-v2') ? { plan: wallpaperPromptBundleSchema.parse(spec.fixed.prompts).plan } : {}) }); fixed.promptDigest = contentDigest(fixed.prompts) }
    if (input.review) fixed.prompts = toJson({ ...wallpaperPromptBundleSchema.parse(spec.fixed.prompts), review: dailyTask ? dailyWallpaperPrompts(settings).review : spec.input.workflow === 'wallpaper-direct-v1' ? (fixed.completeCanvasPolicy === 'provider-canvas-v1' ? currentCanvasPrompts(wallpaperSettingsSchema.parse(fixed.wallpaper)) : sourceFaithfulWallpaperPrompts(wallpaperSettingsSchema.parse(fixed.wallpaper))).review : wallpaperPromptBundle().review })
    if (input.recheckAll) fixed.prompts = toJson({ ...wallpaperPromptBundleSchema.parse(fixed.prompts), review: dailyTask ? dailyWallpaperPrompts(settings).review : currentCanvasPrompts(settings).review })
    if ((input.review || input.recheckAll || input.recompose?.reviewPolicy === 'current') && fixed.completeCanvasPolicy === 'provider-canvas-v1' && settings.processing?.acceptance?.version === 'practical-v2') { fixed.criticalBoundaryReview = 'localized-entity-context-v3'; fixed.actionPartMeasurement = 'paired-crops-v1' }
    if (input.recompose?.reviewPolicy === 'current' && fixed.completeCanvasPolicy === 'provider-canvas-v1') fixed.sourceAlignmentReview = 'native-pixels-v1'
    const canvasReview = state.items.some(item => (item.imageVersionId === reviewedImageId || item.imageVersionId === input.recompose?.imageVersionId) && ['generated-canvas-v1'].includes(item.attempts.at(-1)?.compositionMode ?? ''))
    if (!dailyTask && spec.input.workflow === 'wallpaper-direct-v1' && canvasReview && (input.review || input.recompose?.reviewPolicy === 'current')) {
      const currentReview = (fixed.completeCanvasPolicy === 'provider-canvas-v1' ? currentCanvasPrompts(wallpaperSettingsSchema.parse(fixed.wallpaper)) : sourceFaithfulWallpaperPrompts(wallpaperSettingsSchema.parse(fixed.wallpaper))).review
      fixed.prompts = toJson({ ...wallpaperPromptBundleSchema.parse(fixed.prompts), review: settings.sourceIntentPolicy || wallpaperGenerativeRepair(wallpaperSettingsSchema.parse(fixed.wallpaper)) ? currentReview : { version: 'wallpaper-review-source-v4', text: wallpaperCanvasReviewPromptV4 } })
    }
    if (settings.sourceIntentPolicy) fixed.prompts = toJson({ ...wallpaperPromptBundleSchema.parse(fixed.prompts), replan: wallpaperSourceReplanPrompt })
    if (settings.sourceIntentPolicy || input.decision || input.reinspect || input.review || input.recheckAll || input.recompose?.reviewPolicy === 'current') fixed.promptDigest = contentDigest(fixed.prompts)
    if (input.review || input.recompose?.reviewPolicy === 'current') fixed.finalReviewPolicy = 'final-output-v1'
    const current = resolveCurrentConfig(this.deps.config())
    if (input.replanCurrent && dailyTask) {
      const currentPrompts = dailyWallpaperPrompts(settings)
      fixed.prompts = toJson(currentPrompts)
      fixed.promptDigest = contentDigest(currentPrompts)
      fixed.wallpaper = toJson(settings)
      fixed.directPolicy = toJson({ version: 'daily-safe-v1', promptDigest: fixed.promptDigest })
      fixed.completeCanvasPolicy = 'provider-canvas-v1'
      fixed.completeCanvasInputPolicy = 'positioned-master-v1'
      fixed.reviewOrder = 'final-output-only-v1'
      fixed.generationPromptPolicy = toJson({ ...wallpaperPromptPreparationPolicySchema.parse(current.vision.wallpaperPromptPreparation ?? {}), enabled: false })
    } else if (input.replanCurrent) {
      applyWallpaperRecoveryLimits(settings)
      settings.processing = resolveWallpaperProcessing(current.wallpaper.processing, current.vision.backend, 'direct-crop-v1')
      settings.compositionPolicy = current.wallpaper.compositionPolicy ?? { version: 'category-aware-v2', generalFillRatio: 0.92 }
      settings.repairPolicy = current.wallpaper.repairPolicy ?? wallpaperRepairPolicySchema.parse({})
      const existingFill = settings.sourceIntentPolicy?.alignment === 'subject-fill-v1' ? settings.sourceIntentPolicy : undefined
      const currentFill = current.wallpaper.sourceIntentPolicy?.alignment === 'subject-fill-v1' ? current.wallpaper.sourceIntentPolicy : undefined
      settings.sourceIntentPolicy = wallpaperSettingsSchema.shape.sourceIntentPolicy.unwrap().parse({
        version: 'source-intent-v2', alignment: 'subject-fill-v1', ...existingFill,
        wholeSubjectSafety: 'extrema-v3', peripheralFrameAdaptation: 'verified-v4', outlineVerification: 'native-crops-v1', boundaryInspection: 'projected-crop-v1',
        portraitShoulderOutpaint: currentFill?.portraitShoulderOutpaint ?? existingFill?.portraitShoulderOutpaint ?? { maxSingleSideWidthRatio: 0.1, maxTotalWidthRatio: 0.2 },
        fill: { ...existingFill?.fill, relativeLayout: existingFill?.fill.relativeLayout ?? {} },
      })
      const currentPrompts = completeCanvasWallpaperPrompts(settings, true, true, true)
      fixed.prompts = toJson(currentPrompts)
      fixed.promptDigest = contentDigest(currentPrompts)
      fixed.wallpaper = toJson(settings)
      const isExpansionOrPrep = spec.fixed.expansionTest === true || spec.fixed.wallpaperPreparation !== undefined
      fixed.completeCanvasPolicy = 'provider-canvas-v1'
      fixed.reviewOrder = 'final-output-only-v1'
      fixed.completeCanvasInputPolicy = isExpansionOrPrep ? 'sole-original-v1' : 'positioned-master-v1'
      fixed.expansionPreviewPrompt = toJson(settings.compositionPolicy?.version === 'category-aware-v2'
        ? settings.processing?.supportingContinuation !== undefined ? wallpaperSupportingExpansionPreviewPrompt : wallpaperIdentityExpansionPreviewPrompt
        : settings.compositionPolicy ? wallpaperCategoryExpansionPreviewPrompt : wallpaperExpansionPreviewPrompt)
      fixed.nativeSeamScreen = 'positioned-edge-v4'
      fixed.adaptedFramingReviewGuide = 'same-pixels-v1'
      fixed.sourceEdgeContext = 'whole-entity-v1'
      fixed.criticalBoundaryReview = 'localized-entity-context-v3'
      fixed.actionPartMeasurement = 'paired-crops-v1'
      fixed.scenePlacementRule = 'focal-target-v3'
      fixed.redrawPlacementCrop = 'single-core-v1'
      fixed.sourceAlignmentReview = 'native-pixels-v1'
      fixed.generationPromptPolicy = toJson({ ...wallpaperPromptPreparationPolicySchema.parse(current.vision.wallpaperPromptPreparation ?? {}), enabled: false })
      fixed.directPolicy = toJson({ version: wallpaperGenerativeRepair(settings) ? 'subject-repair-v1' : 'source-faithful-v2', promptDigest: fixed.promptDigest })
      fixed.skill = { id: 'practical-wallpaper-v1', content: wallpaperPracticalInstructions }
      normalized.taskBrief = wallpaperPracticalInstructions
      delete fixed.sourcePipeline; delete fixed.preservedQualityPrompt
    }
    let config = input.review || input.replanCurrent ? { ...spec.config, vision: current.vision, limits: { ...spec.config.limits, maxStorageBytes: current.limits.maxStorageBytes, originalDownloadTimeoutMs: current.limits.originalDownloadTimeoutMs, originalDownloadIdleTimeoutMs: current.limits.originalDownloadIdleTimeoutMs } } : input.retryOriginal ? { ...spec.config, limits: { ...spec.config.limits, originalDownloadTimeoutMs: current.limits.originalDownloadTimeoutMs, originalDownloadIdleTimeoutMs: current.limits.originalDownloadIdleTimeoutMs } } : spec.config
    if (genericContinue) config = { ...config, limits: { ...config.limits, maxStorageBytes: current.limits.maxStorageBytes } }
    if (spec.input.workflow === 'wallpaper-direct-v1') {
      const active = state.items.filter(item => pending(item) && (!input.recheckAll || item.attempts.at(-1)?.retryTarget === 'reviewing'))
      config = withWallpaperBatchVisionBudget(config, settings, active.length)
    }
    if ((!input.review && !input.imageAction || input.imageAction?.action === 'replace') && fixed.completeCanvasPolicy !== 'provider-canvas-v1') { fixed.generationPromptPolicy = toJson(wallpaperPromptPreparationPolicySchema.parse(this.deps.config().vision.wallpaperPromptPreparation ?? {})); fixed.generationPrompt = toJson(wallpaperGenerationBriefPrompt) }
    if (repairCompletionPolicy) fixed.directPolicy = toJson({ version: wallpaperGenerativeRepair(settings) ? 'subject-repair-v1' : 'source-faithful-v2', promptDigest: contentDigest(fixed.prompts) })
    const next = executionSchema.parse({ ...spec, config, input: normalized, fixed, specDigest: contentDigest({ kind: spec.kind, config, input: normalized, fixed }) })
    if (retry) {
      queuedRetry?.signal.throwIfAborted()
      // A provider receipt check can outlive a concurrent stop or resume.
      const predecessor = get(old.id)
      if (['created', 'running', 'pausing', 'cancelling'].includes(predecessor.status) || !wallpaperAcceptsWork(this.deps.domain, predecessor)) throw new CuratorError('revision-conflict', 'wallpaper-image-retry', 'The batch changed while preparing this retry. Refresh to its current state.')
    }
    return { runId: (await create(next, input.operationId, input.decision || input.rework ? old.id : undefined)).id }
  }

  private continuationReceipt(operationId: string, request: Record<string, string>, actor: DomainActor, approval?: HumanApprovalReceipt): { runId: string } | undefined {
    const runs = this.deps.domain.repository.list('run')
    const sameOperation = this.deps.domain.repository.get('run', (approval ? this.deps.engine.operationRunIdForProfile(actor.profileId, operationId) : this.deps.engine.operationRunId(operationId, actor)))
      ?? runs.find(run => isWallpaperRun(run) && specOf(run).input.operationId === operationId)
    const accepted = sameOperation ?? runs.find(run => isWallpaperRun(run) && specOf(run).input.continuationOf === request.continuationOf && ['created', 'running', 'pausing', 'paused', 'interrupted', 'cancelling'].includes(run.status))
    if (!accepted) return undefined
    if (approval) this.deps.engine.getApproved(accepted.id, actor, approval)
    else this.deps.engine.get(accepted.id, actor)
    const saved = specOf(accepted).input
    const input = sameOperation && typeof saved.retryQueuedFrom === 'string' && request.retryQueuedFrom === undefined ? { ...saved, continuationOf: saved.retryQueuedFrom } : saved
    if (Object.entries(request).some(([key, value]) => (input[key] ?? (key === 'recomposedMode' ? 'source-edge-v1' : key === 'reviewPolicy' ? 'saved' : undefined)) !== value) || request.retryImageId && request.retryImageReceiptOnly !== input.retryImageReceiptOnly) throw new CuratorError('operation-conflict', 'wallpaper-continue', 'This task already has a different accepted continuation.')
    return { runId: accepted.id }
  }

  /** Resume saved per-image steps; reads and page replay never call this worker.
   * @returns Worker sharing the owning Run's budgets and cancellation.
   */
  worker(): Worker {
    return async ctx => {
      if (ctx.spec.input.workflow !== 'wallpaper-direct-v1') throw new CuratorError('constraint-conflict', 'wallpaper', 'This historical wallpaper task is read-only. Start a direct crop batch to process its originals.')
      const batchBinding = wallpaperBatchAgentBindingSchema.optional().parse(ctx.spec.fixed.wallpaperBatchAgent)
      const batchAgents = batchBinding ? this.deps.batchAgents?.() : undefined
      if (batchBinding && !batchAgents) throw new CuratorError('configuration-required', 'wallpaper-batch', 'The native batch agent is unavailable.')
      const resolveBatchSessionTitle = () => {
        const directMeta = z.object({ name: z.string().min(1) }).safeParse(ctx.spec.fixed.directCrop)
        const prefix = '[裁图]'
        if (directMeta.success && directMeta.data.name.trim()) return `${prefix} ${directMeta.data.name.trim()}`.slice(0, 100)
        return `${prefix} ${String(ctx.spec.input.taskBrief)}`.slice(0, 100)
      }
      if (batchBinding && batchAgents) await batchAgents.ensure(batchBinding, resolveBatchSessionTitle(), ctx.signal, async request => {
        await ctx.ledger.reserve('vision', 0, request.role)
        await ctx.save(ctx.current().stage ?? 'planning', {})
      }, {
        runId: ctx.runId, resumePausedTasks: dataOf(ctx.current()).attempts > 1,
        modelBudget() {
          const budget = ctx.ledger.snapshot()
          return { used: budget.vision, limit: ctx.ledger.visionLimit(), ...(budget.visionByRole ?? { main: 0, child: 0, other: budget.vision }) }
        },
        stopDisposition() {
          const status = ctx.current().status
          return status === 'pausing' || status === 'paused' ? 'paused' : status === 'cancelling' || status === 'cancelled' ? 'cancelled' : 'interrupted'
        },
      })
      try {
      if (ctx.spec.fixed.cropTest !== undefined) {
        if (!this.deps.cropTests) throw new CuratorError('configuration-required', 'crop-test', 'The native crop test is unavailable.')
        return await this.deps.cropTests.run(ctx, batchAgents, batchBinding)
      }
      const preparationBinding = wallpaperPreparationBindingSchema.optional().parse(ctx.spec.fixed.wallpaperPreparation)
      const preparation = preparationBinding && this.deps.wallpaperPreparations
      if (preparationBinding && !preparation) throw new CuratorError('configuration-required', 'wallpaper-plan', 'The wallpaper preparation workflow is unavailable.')
      if (preparationBinding && !batchBinding) {
        const sessions = this.deps.preparationSessions?.()
        if (!preparation || !sessions) throw new CuratorError('configuration-required', 'wallpaper-plan', 'The native wallpaper preparation workflow is unavailable.')
        await sessions.ensure(preparationBinding, ctx.signal)
      }
      const expansionTest = ctx.spec.fixed.expansionTest === true || !!preparation
      const expansionPreviewPrompt = z.strictObject({ version: z.enum(['wallpaper-expansion-preview-placement-v1', 'wallpaper-expansion-preview-placement-v2', 'wallpaper-expansion-preview-placement-v3', 'wallpaper-expansion-preview-placement-v4', 'wallpaper-expansion-preview-placement-v5', 'wallpaper-expansion-preview-placement-v6', 'wallpaper-expansion-preview-placement-v7', 'wallpaper-expansion-preview-placement-v8']), text: z.string().min(1) }).optional().parse(ctx.spec.fixed.expansionPreviewPrompt)
      const wholeSourceContext = ctx.spec.fixed.sourceEdgeContext === 'whole-entity-v1'
      const sourceEdgeScopeSkill = wallpaperPreparationRoleSkillsSchema.shape.crop.optional().parse(ctx.spec.fixed.sourceEdgeScopeSkill)
      const previewQualityReview = ctx.spec.fixed.previewQualityReview === true
      const expansionSession = cropTestBindingSchema.optional().parse(ctx.spec.fixed.expansionSession)
      const native = !batchBinding && expansionSession && this.deps.cropTestSessions?.()
      if (expansionSession && !batchBinding && !native) throw new CuratorError('configuration-required', 'wallpaper-plan', 'The native expansion Session is unavailable.')
      if (expansionSession && native) await native.ensure(expansionSession, ctx.signal)
      const state = this.state(ctx.current()), settings = wallpaperSettingsSchema.parse(ctx.spec.fixed.wallpaper)
      delete settings.clarity; delete settings.backgroundResolution
      const reviewIdentity = { directPolicy: ctx.spec.fixed.directPolicy, recipeId: 'wallpaper-review-source-v1' }
      const taskBrief = String(ctx.spec.input.taskBrief)
      const visualRules: VisionInput['rules'] = []
      const recomposeOnly = ctx.spec.input.continuationKind === 'recompose'
      const decisionOnly = ctx.spec.input.continuationKind === 'decision'
      const recheckSaved = ctx.spec.input.recheckAll === 'current' || ctx.spec.input.recheckAll === 'unresolved'
      const reviewOnly = ctx.spec.input.continuationKind === 'review' || recheckSaved, framingOnly = ctx.spec.input.continuationKind === 'detail' && ctx.spec.input.sourceFramingInspection === 'source-only-v1', detailOnly = ctx.spec.input.continuationKind === 'detail' && !framingOnly
      const { backgroundContextPixels: _context, ...legacySettings } = settings
      const requestSettings = { ...(z.object({ backgroundContextPixels: z.number().optional() }).parse(ctx.spec.fixed.wallpaper).backgroundContextPixels === undefined ? legacySettings : settings), ...(!settings.processing?.clockContrast ? { topBuffer: 0 } : {}) }
      const skill = z.object({ id: z.string(), content: z.string() }).parse(ctx.spec.fixed.skill), prompts = wallpaperPromptBundleSchema.parse(ctx.spec.fixed.prompts)
      const sourceRiskInstructions = z.strictObject({ version: z.literal('wallpaper-source-risk-v1'), text: z.string() }).optional().parse(ctx.spec.fixed.sourceInspectionInstructions)
      const promptPreparation = ctx.spec.fixed.generationPromptPolicy === undefined ? undefined : wallpaperPromptPreparationPolicySchema.parse(ctx.spec.fixed.generationPromptPolicy)
      const completeCanvasPolicy = ctx.spec.fixed.completeCanvasPolicy === 'provider-canvas-v1'
      const practical = !!wallpaperPracticalAcceptance(settings)
      const daily = !!wallpaperDailyAcceptance(settings)
      const expansionReview = wallpaperExpansionReview(settings)
      const extentPolicy = settings.sourceIntentPolicy?.alignment === 'subject-fill-v1' ? settings.sourceIntentPolicy.wholeSubjectSafety : undefined
      const verifySourceEdges = extentPolicy === 'extrema-v3'
      const verifyWholeOutline = settings.sourceIntentPolicy?.alignment === 'subject-fill-v1' && settings.sourceIntentPolicy.outlineVerification === 'native-crops-v1'
      const boundSourceInspection = prompts.sourceOutline?.version === 'wallpaper-source-outline-visible-v5'
      const efficientSourceInspection = prompts.sourceOutline?.version === 'wallpaper-source-outline-visible-v4' || boundSourceInspection
      const sourceInspectionEffort = efficientSourceInspection ? settings.processing?.sourceInspectionReasoningEffort : undefined
      if (efficientSourceInspection && !sourceInspectionEffort) throw new CuratorError('configuration-required', 'wallpaper-plan', 'The saved source-inspection protocol requires its frozen reasoning effort.')
      const inspectCrop = settings.sourceIntentPolicy?.alignment === 'subject-fill-v1' && !!settings.sourceIntentPolicy.boundaryInspection
      const inspectOriginalBorder = settings.sourceIntentPolicy?.alignment === 'subject-fill-v1' && settings.sourceIntentPolicy.boundaryInspection === 'original-edge-v2'
      const measureSubjectEdges = extentPolicy === 'extrema-v2' || verifySourceEdges
      const requireExtrema = extentPolicy === 'extrema-v2' || extentPolicy === 'extrema-v3' ? extentPolicy : !!extentPolicy
      const assessSubjectPresentation = prompts.plan.version === 'wallpaper-plan-v13' || prompts.plan.version === 'wallpaper-plan-v14' || prompts.plan.version === 'wallpaper-plan-v15' || prompts.plan.version === 'wallpaper-plan-v16' || prompts.plan.version === 'wallpaper-plan-v17'
      const requireFocalSubject = prompts.plan.version === 'wallpaper-plan-v16' || prompts.plan.version === 'wallpaper-plan-v17'
      const coreSubjectMeasurements = prompts.plan.version === 'wallpaper-plan-v12' || assessSubjectPresentation
      const savedScenePlacementRule = ctx.spec.fixed.scenePlacementRule
      const scenePlacementRule = savedScenePlacementRule === 'focal-target-v1' || savedScenePlacementRule === 'focal-target-v2' || savedScenePlacementRule === 'focal-target-v3' ? savedScenePlacementRule : undefined
      const peripheralFrameAdaptation = settings.sourceIntentPolicy?.alignment === 'subject-fill-v1' ? settings.sourceIntentPolicy.peripheralFrameAdaptation : undefined
      const observeVisibleAccessoryExtent = coreSubjectMeasurements && (peripheralFrameAdaptation === 'verified-v2' || peripheralFrameAdaptation === 'verified-v3' || peripheralFrameAdaptation === 'verified-v4')
      const observeHandGestures = observesSourceHands(prompts.plan.version)
      const protectActionParts = settings.sourceIntentPolicy?.alignment === 'subject-fill-v1' && !!settings.sourceIntentPolicy.fill.relativeLayout
      const measureReviewSource = prompts.review.sourceMeasurement === 'source-visible-v1'
      const reviewBeforeResolution = ctx.spec.fixed.reviewOrder === 'generation-before-resolution-v1'
      const resizeOnly = ctx.spec.fixed.resolutionPolicy === 'resize-only-v1'
      const maskPrompts = settings.processing?.sourceSegmentation ? wallpaperSegmentationPromptsSchema.parse(ctx.spec.fixed.segmentationPrompts) : undefined
      const finalQualityReview = ctx.spec.fixed.finalReviewPolicy === 'final-output-v1'
      const generationPrompt = promptPreparation?.enabled ? z.strictObject({ version: z.literal('wallpaper-generation-brief-v1'), text: z.string().min(1) }).parse(ctx.spec.fixed.generationPrompt) : undefined
      const { singleCanvas, opaqueCanvas, protectedContext } = wallpaperCanvasProtocol(prompts.outpaint.version)
      const wholeGeneratedCanvas = reviewBeforeResolution && promptPreparation?.version === 'style-brief-v3'
      const compositionMode = 'generated-canvas-v1'
      const placementPolicy = completeCanvasPolicy ? 'subject-first-v2' : wholeGeneratedCanvas ? 'source-preserving-v3' : ['wallpaper-plan-v6', 'wallpaper-plan-v7', 'wallpaper-plan-v8'].includes(prompts.plan.version) ? 'subject-first-v2' : 'crop-first-v1'
      const actor: DomainActor = { kind: 'human', id: 'wallpaper-worker', profileId: this.deps.domain.profileId, ...(typeof ctx.spec.fixed.sourceSessionId === 'string' ? { sessionId: ctx.spec.fixed.sourceSessionId } : {}) }
      let providerPromise: Promise<StructuredVisionProvider> | undefined, stopped: unknown
      let imageRouteReady: Promise<void> | undefined
      let historicalPreviews: RunRecord[] | undefined
      const preparationHistory = () => {
        if (historicalPreviews) return historicalPreviews
        const hidden = hiddenTaskIds(this.deps.domain.repository)
        historicalPreviews = this.deps.domain.repository.list('run')
          .filter(run => run.id !== ctx.runId && run.status === 'completed' && !hidden.has(run.id) && isWallpaperRun(run)).toReversed()
        return historicalPreviews
      }
      const inspectionSessions = !batchBinding && efficientSourceInspection && settings.processing?.sourceInspectionExecution === 'native-subagents-v1' ? this.deps.inspectionSessions?.() : undefined
      const useInspectionSubagents = !batchBinding && efficientSourceInspection && settings.processing?.sourceInspectionExecution === 'native-subagents-v1'
      if (useInspectionSubagents && !inspectionSessions) throw new CuratorError('configuration-required', 'wallpaper-plan', 'The native source-inspection subagent service is unavailable.')
      let inspectionBinding = wallpaperInspectionBindingSchema.optional().parse(dataOf(ctx.current()).checkpoint.sourceInspectionBinding)
      if (inspectionSessions && !inspectionBinding) {
        inspectionBinding = await inspectionSessions.preflight(ctx.spec.config.vision, ctx.signal)
        await ctx.save(ctx.current().stage ?? 'planning', current => ({ checkpoint: { ...current.checkpoint, sourceInspectionBinding: toJson(inspectionBinding) } }))
      }
      try {
      if (inspectionSessions && inspectionBinding) await inspectionSessions.ensure(inspectionBinding, String(ctx.spec.input.taskBrief), ctx.signal)
      const workImageVersionId = wallpaperWorkImage(ctx.spec.input)
      const queued = state.items.filter(item => pending(item) && (!workImageVersionId || item.imageVersionId === workImageVersionId) && (!recheckSaved || item.attempts.at(-1)?.retryTarget === 'reviewing'))
      let liveSourcingNotes = mergedSourcingNotes(ctx.current())
      const framingEndpointReuses = z.record(z.string(), z.json()).parse(dataOf(ctx.current()).checkpoint.wallpaperFramingEndpointReuses ?? {})
      const save = async (records: CuratorRecord[] = []) => {
        const counts = { ...dataOf(ctx.current()).counts, retrievedUnique: state.items.length, finalPassed: state.items.filter(item => item.status === 'passed').length, pending: state.items.filter(pending).length, needsReview: state.items.filter(item => item.status === 'needs-review').length, technicalFailed: state.items.filter(item => item.status === 'technical-failed').length, rejected: state.items.filter(item => item.status === 'rejected').length, cropGenerated: state.items.reduce((n, item) => n + item.attempts.filter(attempt => attempt.outputId).length, 0) }
        await ctx.save(previewQualityReview || state.items.some(item => item.status === 'reviewing') ? 'reviewing' : state.items.some(item => item.status === 'rendering') ? 'cropping' : state.items.some(item => item.status === 'planning') ? 'planning' : 'retrieving', current => ({ checkpoint: { ...current.checkpoint, wallpaper: toJson(state), ...(Object.keys(framingEndpointReuses).length ? { wallpaperFramingEndpointReuses: toJson(framingEndpointReuses) } : {}) }, counts }), records)
      }
      const saveExpansionPreview = async (source: ImageVersion, bytes: Uint8Array, item: WallpaperItem, attempt: WallpaperItem['attempts'][number], kind: 'crop' | 'expansion', holdReason?: string) => {
        const { image, records } = await this.artifact(source, bytes, ctx, 'expansion-preview', item, attempt.revision, kind === 'crop' ? 'crop' : 'composition')
        attempt.expansionPreview = { imageVersionId: image.id, kind }
        item.status = holdReason ? 'needs-review' : 'expansion-ready'
        if (holdReason) { item.reason = holdReason; item.failedStep = 'rendering' }
        if (item.preparation) { item.preparation.phase = holdReason ? 'needs-evidence' : 'expansion-ready'; item.preparation.previewId = image.id }
        await save(records)
      }
      const holdSourceMeasurement = async (item: WallpaperItem, review: NonNullable<WallpaperItem['attempts'][number]['review']>): Promise<boolean> => {
        if (!('practicalReview' in review) || review.practicalReview?.sourceMeasurementStatus !== 'unknown') return false
        item.status = 'needs-review'; item.failedStep = 'reviewing'
        item.reason = review.practicalReview.uncertainties.join('；')
        await save()
        return true
      }
      const runGeneration = async (item: WallpaperItem, attempt: WallpaperItem['attempts'][number], source: ImageVersion, inputVersion: string, start: () => Promise<ImageGenerationTask>) => {
        if (ctx.ledger.admitStage('rendering')) await save()
        if (!batchAgents || !batchBinding) return toJson(await start())
        const attachments = this.deps.attachments
        if (!attachments) throw new CuratorError('capability-unavailable', 'wallpaper-edit', 'The attachment service is unavailable.')
        let settlement = Promise.resolve()
        const capture = (task: ImageGenerationTask) => settlement = settlement.then(async () => {
          if (task.state === 'queued' || task.state === 'sent') return
          attempt.generationReceipt = { state: task.state, imageAttachmentIds: task.images.map(image => image.original.attachmentId), ...(task.error ? { errorCode: task.error.code } : {}) }
          if (generationImageUsable(task) && !attempt.generatedImageId) {
            const generated = task.images[0]!, chunks: Uint8Array[] = []; let size = 0
            for await (const chunk of attachments.readFileStream(generated.original, ctx.signal)) {
              size += chunk.byteLength
              if (size > this.deps.files.limits.maxFileBytes) throw new CuratorError('invalid-input', 'wallpaper-edit', 'The generated original exceeds the configured media bound.')
              chunks.push(chunk)
            }
            const artifact = await this.artifact(source, Buffer.concat(chunks), ctx, 'seed', item, attempt.revision)
            attempt.generatedImageId = artifact.image.id
            await save(artifact.records)
          } else await save()
        })
        try { return await batchAgents.perform(batchBinding, {
          requestId: `${ctx.runId}:${item.imageVersionId}:generate:${attempt.revision}`,
          imageVersionId: item.imageVersionId, imageIndex: state.items.indexOf(item) + 1, stage: 'rendering', label: `图片 ${state.items.indexOf(item) + 1} · 必要扩图`, inputVersion,
          summary: `执行已确认布局的必要背景扩图，沿用冻结原图、主体范围、蒙版、坐标变换和生图操作 ID ${attempt.generationOperation}。保存真实生成回执并等待同一生成完成，不自行更改布局、重新识别或继续后续复审。`,
        }, ctx.signal, async nativeSignal => {
          const llm = this.deps.llm
          if (!llm) throw new CuratorError('capability-unavailable', 'wallpaper-edit', 'The image-generation service is unavailable.')
          let generated = await start()
          attempt.generation = handleSchema.parse(generated)
          await save()
          const signal = AbortSignal.any([ctx.signal, nativeSignal])
          while (generated.state === 'queued' || generated.state === 'sent') {
            signal.throwIfAborted()
            const handle = { ...attempt.generation, id: brandString<ImageGenerationId>(attempt.generation.id), taskId: brandString<ImageGenerationTaskId>(attempt.generation.taskId) }
            generated = await llm.getImageGeneration(handle, { waitMs: Math.min(20_000, ctx.spec.config.limits.requestTimeoutMs), signal })
          }
          await capture(generated)
          return toJson(generated)
        }, undefined, async request => { await ctx.ledger.reserve('vision', 0, request.role); await save() }) }
        catch (error) {
          // Reconcile only the existing provider task, once; never start or wait for another generation.
          if (attempt.generationOperation && !ctx.signal.aborted && !attempt.generationReceipt) {
            const llm = this.deps.llm
            if (!llm) throw error
            const handle = attempt.generation
              ? { ...attempt.generation, id: brandString<ImageGenerationId>(attempt.generation.id), taskId: brandString<ImageGenerationTaskId>(attempt.generation.taskId) }
              : { id: brandString<ImageGenerationId>(attempt.generationOperation), provider: settings.imageProvider, model: settings.imageModel }
            try {
              const task = await llm.getImageGeneration(handle, { waitMs: 0, signal: AbortSignal.timeout(ctx.spec.config.limits.requestTimeoutMs) })
              attempt.generation = handleSchema.parse(task)
              await capture(task)
              await save()
            } catch (receiptError) {
              const receiptFailure = safeFailure(receiptError)
              if (attempt.generation || receiptFailure.code !== 'image-task-not-found') {
                await this.deps.engine.addWarning(ctx.runId, actor, `Generation receipt reconciliation requires attention: ${receiptFailure.code}.`)
              }
            }
          }
          await settlement
          throw error
        }
      }
      const deliverApproved = async (item: WallpaperItem) => {
        if (!this.deps.approved) return
        try { await this.deps.approved(ctx.current(), item.imageVersionId) }
        catch (error) { await this.deps.engine.addWarning(ctx.runId, actor, `Server delivery requires attention: ${safeFailure(error).code}.`) }
      }
      const committed = async <T>(item: WallpaperItem, stage: WallpaperLiveModel['stage'], initialInput: VisionInput, operation: 'wallpaper-plan' | 'wallpaper-review' | 'wallpaper-decision', schema: z.ZodType<T> | ((prepared: VisionInput) => z.ZodType<T>), budget: { freshSchema?: (prepared: VisionInput) => z.ZodType<T>; archivedSchema?: (prepared: VisionInput) => z.ZodType<T>; freshSourceCoordinates?: boolean; reservedVision?: boolean; visionCeiling?: number; progress?: WallpaperLiveModel['progress']; signal?: AbortSignal; onWorker?: (worker: NonNullable<WallpaperLiveModel['workers']>[number]) => void } = {}): Promise<T> => {
        const executeOnce = async (attemptInput: VisionInput): Promise<T> => {
        let input = attemptInput
        const preparationStartedAt = Date.now()
        const reviewBudget = operation === 'wallpaper-review' || input.wallpaperPrompt?.version === 'wallpaper-segmentation-audit-v3' ? settings.processing?.reviewBudget : undefined
        if (reviewBudget) input = { ...input, ...(reviewBudget.reasoningEffort ? { reasoningEffort: reviewBudget.reasoningEffort } : {}), ...(reviewBudget.maxTokens === undefined ? {} : { requestControls: { maxTokens: reviewBudget.maxTokens, temperature: ctx.spec.config.limits.visionTemperature } }) }
        const plan = item.attempts.at(-1)?.plan
        if (maskPrompts && operation === 'wallpaper-review' && /:(?:review|final-review):\d+$/.test(input.requestId) && plan
          && segmentedMeasurements(item, plan, this.deps.domain.require('imageVersion', plan.imageVersionId).blob.digest)) input = { ...input, wallpaperPrompt: maskPrompts.review }
        const wholeOverview = !!sourceRiskInstructions && input.wallpaperPrompt?.version === prompts.plan.version
        if (wholeOverview && input.wallpaperPrompt && sourceRiskInstructions) input = { ...input, wallpaperPrompt: { ...input.wallpaperPrompt, text: `${input.wallpaperPrompt.text}\n${sourceRiskInstructions.text}` } }
        if (!reviewBudget && settings.processing && !input.reasoningEffort) input = { ...input, reasoningEffort: operation === 'wallpaper-plan' && input.detailRegions?.length ? settings.processing.criticalReasoningEffort : settings.processing.reasoningEffort }
        // Resuming a persisted inspection keeps its source-crop identities and can reuse its committed model response.
        const inspectionRequest = operation === 'wallpaper-plan' && state.items.some(item => item.detailInspection?.requestId === input.requestId && item.detailInspection.status === 'running')
        const subagent = inspectionSessions && inspectionBinding && operation === 'wallpaper-plan' && efficientSourceInspection && /^(wallpaper-source-outline|wallpaper-source-framing|wallpaper-source-extrema|wallpaper-source-crop-boundary)/u.test(input.wallpaperPrompt?.version ?? '') ? { sessions: inspectionSessions, binding: inspectionBinding } : undefined
        const useSession = !subagent && (operation === 'wallpaper-plan' || previewQualityReview) && native
        const replayable = !!batchBinding || !!useSession || operation === 'wallpaper-decision' || inspectionRequest || input.wallpaperPrompt?.version === 'wallpaper-source-framing-v1' || input.wallpaperPrompt?.version === 'wallpaper-source-outline-v1' || input.wallpaperPrompt?.version === 'wallpaper-source-outline-v2' || input.wallpaperPrompt?.version === 'wallpaper-source-outline-visible-v2' || input.wallpaperPrompt?.version === 'wallpaper-source-outline-visible-v3' || input.wallpaperPrompt?.version === 'wallpaper-source-outline-visible-v4' || input.wallpaperPrompt?.version === 'wallpaper-source-outline-visible-v5' || input.wallpaperPrompt?.version === 'wallpaper-source-extrema-v1' || input.wallpaperPrompt?.version === 'wallpaper-source-extrema-v2' || input.wallpaperPrompt?.version === 'wallpaper-source-crop-boundary-v1' || input.wallpaperPrompt?.version === 'wallpaper-source-crop-boundary-v2' || input.wallpaperPrompt?.version === 'wallpaper-generation-brief-v1' || (input.requestId.includes(':final-review:') || input.requestId.endsWith(':layout-confirm') || input.requestId.endsWith(':safety-crops'))
        const provider = await (providerPromise ??= this.deps.vision(ctx.spec.config))
        const preparedInput = await wallpaperVisionInput(input, this.deps.files, provider, ctx.spec.config.limits.previewMaxDimension, ctx.signal, async (sourceId, blob, geometry, rect, viewKind) => {
          const parent = this.deps.domain.authorizedImage(sourceId, actor).image
          const id = `wallpaper-detail-${contentDigest({ runId: replayable ? input.requestId : ctx.runId, sourceId, digest: blob.digest, rect }).slice(10)}`
          if (!this.deps.domain.repository.get('imageVersion', id)) {
            const view = imageVersionSchema.parse({ schemaVersion: 1, profileId: parent.profileId, createdAt: new Date().toISOString(), id, kind: 'imageVersion', assetId: parent.assetId, versionKind: 'preview', parentImageVersionId: parent.id, blob,
              geometry: { ...geometry, colorSpace: 'srgb', processorVersion: `${this.deps.files.processorVersion}/${viewKind}` }, processing: { recipeDigest: contentDigest({ kind: viewKind, sourceId, sourceDigest: parent.blob.digest, rect }), processorVersion: `${this.deps.files.processorVersion}/${viewKind}`, sourceDigest: parent.blob.digest, requestedRect: rect, encoding: blob.mime, outputWidth: geometry.width, outputHeight: geometry.height } })
            await save([view])
          }
          return id
        })
        input = preparedInput
        if (practical && operation === 'wallpaper-review') { input = { ...input, wallpaperReviewProtocol: settings.sourceIntentPolicy ? 'practical-v2' : 'practical-v1' } }
        if (operation === 'wallpaper-decision') input = bindWallpaperDecisionEvidence(input)
        const outputSchema = typeof schema === 'function' ? schema(input) : schema
        input = { ...input, wallpaperOutputSchema: outputSchema }
        const describe = (prepared: VisionInput) => {
          const request = provider.describeRequest(prepared, operation, batchAgents && batchBinding ? 'submission-tool-v1' : undefined)
          return toJson(batchBinding ? { ...request, transport: 'native-subagent', nativeCapacity: 'model-configuration', parentSessionId: batchBinding.sessionId } : subagent ? { ...request, transport: 'native-subagent', nativeCapacity: 'model-configuration', parentSessionId: subagent.binding.parentSessionId } : useSession ? { ...request, transport: 'native-session' } : request)
        }
        let descriptor = describe(budget.archivedSchema ? { ...input, wallpaperOutputSchema: budget.archivedSchema(input) } : input)
        const old = findWallpaperResponse(this.deps.domain.repository, ctx.current(), input.requestId, contentDigest(descriptor), replayable)
        if (old) return outputSchema.parse(z.object({ output: z.unknown() }).parse(old.data).output)
        const freshSchema = budget.freshSchema ? budget.freshSchema(input) : outputSchema
        if (budget.freshSchema) {
          input = { ...input, wallpaperOutputSchema: freshSchema, ...(budget.freshSourceCoordinates && input.wallpaperCoordinates ? { usage: { ...preparedInput.usage, coordinateInstructions: wallpaperSourceCoordinateInstructions(input.wallpaperCoordinates) } } : {}) }
          descriptor = describe(input)
          const current = findWallpaperResponse(this.deps.domain.repository, ctx.current(), input.requestId, contentDigest(descriptor), replayable)
          if (current) return outputSchema.parse(z.object({ output: z.unknown() }).parse(current.data).output)
        }
        if (budget.visionCeiling !== undefined && ctx.ledger.snapshot().vision >= budget.visionCeiling) throw new CuratorError('budget-exhausted', 'wallpaper-review', 'No vision calls remain for the local boundary check.')
        // Reserve synchronously before parallel dispatch so local ceilings cannot admit the same last slot twice.
        const reservedVision = !!batchBinding || budget.reservedVision === true || !!budget.onWorker
        if (batchBinding && budget.reservedVision) ctx.ledger.releaseUnusedVision()
        if (!batchBinding && budget.onWorker && !budget.reservedVision) await ctx.ledger.reserve('vision')
        let startedAt: number | undefined
        return await ctx.request('vision', descriptor, async (taskSignal, recordMetadata, previous) => {
          if (ctx.ledger.admitStage(stage)) await save()
          const parentSignal = budget.signal ? AbortSignal.any([taskSignal, budget.signal]) : taskSignal
          parentSignal.throwIfAborted()
          const requestBudget = reviewBudget ? wallpaperRequestBudget(reviewBudget, parentSignal, { deferWallClock: !!(batchAgents && batchBinding) }) : undefined
          const signal = requestBudget?.signal ?? parentSignal
          const retryInput = previous?.code === 'vision-invalid-output' && previous.issues.length ? { ...input, outputRepair: { requestId: previous.requestId, issues: previous.issues } } : input
          const bounds = visionBounds(ctx.spec.config, ctx, signal, recordMetadata)
          const liveKey = `${ctx.runId}:${item.imageVersionId}`
          let current: WallpaperLiveModel | undefined, worker: NonNullable<WallpaperLiveModel['workers']>[number] | undefined
          const nativeReceiptSchema = z.object({ childSessionId: z.string().optional() }).passthrough()
          let nativeReceipt: z.infer<typeof nativeReceiptSchema> | undefined
          let childSessionId: string | undefined, completed = false
          const publish = (requestId: string, source: WallpaperLiveModel['source']) => {
            if (signal.aborted || !budget.onWorker && (preparationBinding || current && this.liveModels.get(liveKey) !== current)) return
            startedAt ??= Date.now()
            if (budget.onWorker && budget.progress && source.kind === 'vision') {
              worker = { requestId, group: budget.progress.current, startedAt, status: 'running', reasoning: source.reasoning, ...(childSessionId ? { sessionId: childSessionId } : {}) }
              budget.onWorker(worker)
              return
            }
            current = { stage, requestId, startedAt, source, ...(budget.progress ? { progress: budget.progress } : {}) }
            this.setLiveModel(liveKey, current)
          }
          const clear = () => {
            if (current && this.liveModels.get(liveKey) === current) this.setLiveModel(liveKey, undefined)
          }
          if (batchAgents && batchBinding) bounds.schemaLocation = 'submission-tool-v1'
          if (batchAgents && batchBinding) bounds.askSession = async (descriptor, images) => {
            const submission = z.strictObject({ proposal: freshSchema })
            const preparedAt = Date.now()
            const output = await batchAgents.ask(batchBinding, {
              descriptor: { ...descriptor, instructions: `${descriptor.instructions}\n本任务提交工具唯一顶层字段是 proposal。将上述完整协议结果写入 proposal，按领取后公布的实际工具字段提交。` },
              images, outputSchema: wallpaperInspectionToolSchema(submission), imageVersionId: input.images.find(image => image.role === 'wallpaper-original')?.imageVersionId ?? item.imageVersionId, imageIndex: state.items.indexOf(item) + 1, stage,
              nativeEvidenceFormatRetries: settings.processing?.nativeEvidenceFormatRetries ?? Math.min(Math.max(ctx.spec.config.limits.maxRetryAttempts, 1), 2),
              ...(sourceRiskInstructions ? { riskSummary: wholeOverview ? '先完整观察原图，确定主角、陪衬、真实取景和具体风险。不要另开全图识别或逐件量陪衬。' : budget.progress ? 'Host已按主体顶部、车辆/关键结构或真实画布边界风险筛选本组端点。只按各自绑定裁片量本组指定边；不同裁片宽度与局部坐标不能直接比较。' : `Host已选择${stage}阶段的实际工作，沿用冻结证据与操作，不额外增加决策或局部复审。` } : {}),
              validateOutput(value) {
                const parsed = submission.parse(value)
                const boundSourceId = images.find(image => image.role === 'wallpaper-original')?.imageVersionId ?? images[0]?.imageVersionId
                if (operation === 'wallpaper-plan' && boundSourceId && typeof parsed.proposal === 'object' && parsed.proposal !== null && 'imageVersionId' in parsed.proposal && parsed.proposal.imageVersionId !== boundSourceId) {
                  throw new MediaError('vision-invalid-output', 'wallpaper-plan', true, 'The submitted imageVersionId does not match the bound source image.', 'Copy the exact bound imageVersionId from the task input and submit again.', { modelOutput: value, issues: [`wallpaper-source-mismatch: expected imageVersionId=${boundSourceId}`] })
                }
              },
              label: `图片 ${state.items.indexOf(item) + 1} · ${wholeOverview ? '全图概览与风险规划' : stage === 'planning' ? '主体与裁剪规划' : stage === 'rendering' ? '扩图规划' : '质量复审'}${budget.progress ? ` · ${budget.progress.current}/${budget.progress.total}` : ''}`,
            }, signal, async metadata => {
              nativeReceipt = nativeReceiptSchema.parse(metadata)
              await recordMetadata(toJson({ ...nativeReceipt, preparation: { startedAt: preparationStartedAt, readyAt: preparedAt, elapsedMs: preparedAt - preparationStartedAt } }))
              childSessionId = nativeReceipt.childSessionId
              publish(descriptor.requestId, { kind: 'native', sessionId: childSessionId ?? batchBinding.sessionId })
              if (worker && childSessionId && budget.onWorker) { worker = { ...worker, sessionId: childSessionId }; budget.onWorker(worker) }
            }, delta => bounds.onOutput?.(delta), async request => { await ctx.ledger.reserve('vision', 0, request.role); await save() }, request => {
              if (request.phase === 'execution') requestBudget?.requestStarted()
            })
            return JSON.stringify(submission.parse(output).proposal)
          }
          if (subagent) bounds.askSession = async (descriptor, images) => JSON.stringify(await subagent.sessions.ask(subagent.binding, {
            descriptor, images, outputSchema: wallpaperInspectionToolSchema(outputSchema),
            label: budget.progress ? `${budget.progress.phase} ${budget.progress.current}/${budget.progress.total}` : 'source-frame-inspection',
          }, signal, async metadata => {
            await recordMetadata(metadata)
            nativeReceipt = nativeReceiptSchema.parse(metadata)
            childSessionId = nativeReceipt.childSessionId
            if (worker && budget.onWorker) { worker = { ...worker, sessionId: childSessionId }; budget.onWorker(worker) }
          }, delta => bounds.onOutput?.(delta)))
          if (!batchBinding && useSession && expansionSession) {
            delete bounds.schemaLocation
            bounds.askSession = async (request, images) => {
            const logicalId = `vc-crop:vision:${ctx.runId}:${contentDigest({ request, ...(previous?.code === 'vision-invalid-output' ? { previous: previous.requestId } : {}) })}`
            const requestId = await useSession.nextRequestId(expansionSession, logicalId, signal)
            const receipt = { transport: 'native-session', sessionId: expansionSession.sessionId, requestId }
            await recordMetadata(toJson(receipt))
            const attachments = images.map(image => {
              if (image.remoteSource) throw new CuratorError('invalid-input', 'wallpaper-plan', 'The expansion Session requires locally saved reference pixels.')
              return { name: image.role, mime: image.mime, bytes: image.bytes }
            })
            publish(requestId, { kind: 'native', sessionId: expansionSession.sessionId })
            const result = await useSession.ask(expansionSession, requestId, `${request.instructions}\n\nThe image attachments follow input.images in the listed order.\n\n${request.inputText}`, attachments, signal, request.reasoningEffort)
            await recordMetadata(toJson({ ...receipt, turn: result.turn }))
            return result.text
          }
          }
          if ((!preparationBinding || budget.onWorker) && (!bounds.askSession || subagent)) {
            const maxChars = ctx.spec.config.limits.maxProcessTextChars
            const displayDelta = displayReasoningDeltas()
            const displayRequestId = previous ? contentDigest({ requestId: retryInput.requestId, retryAfter: previous.requestId }) : retryInput.requestId
            let reasoning = ''
            publish(displayRequestId, { kind: 'vision', reasoning })
            bounds.onOutput = delta => {
              if (!delta.reasoning || signal.aborted) return
              const display = displayDelta(delta.reasoning)
              if (!display) return
              reasoning = (reasoning + display.slice(-maxChars)).slice(-maxChars)
              publish(displayRequestId, { kind: 'vision', reasoning })
            }
          }
          const displayedOutput = bounds.onOutput
          bounds.onOutput = delta => { requestBudget?.observe(delta); displayedOutput?.(delta) }
          signal.addEventListener('abort', clear, { once: true })
          try {
            const result = await provider.wallpaper(retryInput, operation, bounds, freshSchema)
            requestBudget?.close()
            parentSignal.throwIfAborted()
            completed = true
            return result
          } catch (error) {
            if (requestBudget?.failure && !parentSignal.aborted) throw requestBudget.failure
            if ((subagent || batchBinding) && error instanceof MediaError && error.code === 'vision-invalid-output') {
              if (error.diagnostics) await recordMetadata(toJson({ ...nativeReceipt, validation: error.diagnostics }))
              throw new CuratorError('vision-invalid-output', operation, error.safeMessage, { cause: error, suggestedAction: error.suggestedAction })
            }
            throw error
          } finally {
            requestBudget?.close()
            signal.removeEventListener('abort', clear)
            if (worker && budget.onWorker) budget.onWorker({ ...worker, status: completed ? 'completed' : signal.aborted ? 'cancelled' : 'failed', elapsedMs: Date.now() - worker.startedAt })
            clear()
          }
        }, undefined, { reservedVision, delegatedVision: !!batchBinding })
        }
        try {
          return await executeOnce(initialInput)
        } catch (error) {
          const cause = error instanceof CuratorError ? error.cause : error
          const hitMaxTokens = cause instanceof MediaError && cause.code === 'vision-invalid-output'
            && Array.isArray((cause.diagnostics as { issues?: unknown } | undefined)?.issues)
            && (cause.diagnostics as { issues: unknown[] }).issues.includes('MAX_TOKENS')
          const retryableBudget = operation === 'wallpaper-review' && !ctx.signal.aborted && !budget.signal?.aborted
            && !initialInput.requestId.endsWith(':timeout-retry')
            && (hitMaxTokens
              || error instanceof CuratorError && error.code === 'budget-exhausted' && ['review-wall-clock', 'review-stream-idle'].includes(error.stage)
              || error instanceof MediaError && error.code === 'remote-timeout')
          if (!retryableBudget) throw error
          const currentEffort = initialInput.reasoningEffort ?? settings.processing?.reviewBudget?.reasoningEffort ?? ctx.spec.config.vision.reasoningEffort
          const steppedEffort = currentEffort === 'high' ? 'medium' : 'low'
          const retryNote = hitMaxTokens
            ? '上一次复审因思考内容过长达到输出上限被截断。本次请直接观察实际像素、精简思考并立即调用提交工具。'
            : '上一次复审因思考时间过长超时。本次请直接观察实际像素并简洁给出结论，立即调用提交工具，不要反复验算。'
          const retryPrompt = initialInput.wallpaperPrompt
            ? { ...initialInput.wallpaperPrompt, text: `${initialInput.wallpaperPrompt.text}\n${retryNote}` }
            : initialInput.wallpaperPrompt
          return await executeOnce({ ...initialInput, requestId: `${initialInput.requestId}:timeout-retry`, reasoningEffort: steppedEffort, ...(retryPrompt ? { wallpaperPrompt: retryPrompt } : {}) })
        }
      }
      if (previewQualityReview) {
        for (const item of queued) {
          ctx.signal.throwIfAborted()
          const saved = item.previewReview
          if (!saved || !item.originalId) throw new CuratorError('reference-unavailable', 'wallpaper-preview-review', 'The saved preview pair is unavailable.')
          item.status = 'reviewing'
          await save()
          try {
            const read = async (id: string, role: string): Promise<VisionImage> => {
              const { image } = this.deps.domain.authorizedImage(id, actor)
              const bytes = await this.deps.files.read(image.blob, ctx.signal)
              return { imageVersionId: id, digest: image.blob.digest, mime: image.blob.mime, role, bytes }
            }
            saved.result = await reviewWallpaperPreview({
              kind: saved.kind, settings, signal: ctx.signal, requestId: `${ctx.runId}:${saved.candidateId}:preview-review`,
              original: await read(item.originalId, 'wallpaper-original'), candidate: await read(saved.candidateId, 'actual-wallpaper'),
              ...(saved.sourceCrop ? { sourceCrop: saved.sourceCrop } : {}), ...(saved.plan ? { plan: saved.plan } : {}),
              ...(saved.placedSource ? { placedSource: saved.placedSource } : {}),
              ask: (input, schema) => committed(item, 'reviewing', input, 'wallpaper-review', schema),
            })
            item.status = saved.result.verdict === 'pass' ? 'passed' : saved.result.verdict === 'reject' ? 'rejected' : 'needs-review'
          } catch (error) {
            ctx.signal.throwIfAborted()
            const failure = safeFailure(error)
            item.status = failure.code === 'budget-exhausted' ? 'needs-review' : 'technical-failed'
            item.failedStep = 'reviewing'
            item.errorCode = failure.code
            item.reason = failure.safeMessage
          }
          await save()
        }
        return state.items.every(item => item.status === 'passed') ? 'target-met' : 'source-exhausted'
      }
      const savedSafetyMeasurements = (item: WallpaperItem, output: ImageVersion): BoundaryReview[] => item.attempts.slice(0, -1).flatMap(saved => {
        const boundary = saved.boundaryReview
        if (!saved.outputId || boundary?.status !== 'completed' || !boundary.requestId.endsWith(':safety-crops')
          || this.deps.domain.repository.get('imageVersion', saved.outputId)?.blob.digest !== output.blob.digest) return []
        const measured = wallpaperStoredSourceReviewV4Schema.safeParse(wallpaperAttemptReview(saved))
        if (!measured.success || measured.data.actualLayout.imageVersionId !== saved.outputId || measured.data.subjectIntegrity.source.imageVersionId !== item.originalId
          || measured.data.criticalDetail?.requestId !== boundary.requestId) return []
        // Retain actual edge coordinates only while the current safety policy still finds an overflow.
        const { hard } = wallpaperActualBoundary(measured.data.actualLayout, measured.data.subjectIntegrity.mode, settings)
        return hard.some(check => /^(?:clipped|safe-top-overlap|automobile-outside|critical-outside|subject-overflow):/u.test(check)) ? [measured.data] : []
      })
      const pureLayoutFailure = (review: ReturnType<typeof wallpaperAttemptReview>) => review !== undefined && 'reviewVersion' in review && review.reviewVersion === 'wallpaper-review-source-v4'
        && review.layoutChecks.length > 0 && review.modelIssues.length === 0 && !review.practicalReview?.uncertainties.length
      const inspectSafetyBoundary = async (item: WallpaperItem, attempt: WallpaperItem['attempts'][number], initial: BoundaryReview, input: VisionInput, sourceLayout?: WallpaperSourceLayout, nativeReview?: BoundaryReview, corroboratedFrame = false, savedMeasurements: readonly BoundaryReview[] = [], sourceMeasurementContext?: WallpaperSourceMeasurementContext, targetedReworkSafety = false) => {
        if (settings.processing?.detailReview === 'disabled-v1' && !sourceLayout?.expectedFrameContacts?.length && !targetedReworkSafety) return undefined
        const entityContext = ctx.spec.fixed.criticalBoundaryReview === 'localized-entity-context-v2' || ctx.spec.fixed.criticalBoundaryReview === 'localized-entity-context-v3'
        if (!entityContext && ctx.spec.fixed.criticalBoundaryReview !== 'localized-v1' || !settings.processing) return undefined
        if (initial.issues.some(issue => issue.code === 'collage-seam')) return undefined
        const safetyRequest = `${input.requestId}${sourceLayout?.expectedFrameContacts?.length ? ':frame-contacts-v1' : ''}:safety-crops`, placementRequest = `${input.requestId}:placement-crops-v2`
        if (attempt.boundaryReview?.status === 'completed' && (attempt.boundaryReview.requestId === safetyRequest || attempt.boundaryReview.requestId === placementRequest))
          return { review: initial, unavailable: initial.checks.protection.result === 'unknown' }
        const verifyVerticalGroup = (attempt.generationInput?.version === 'wallpaper-edit-input-v7' || sourceLayout?.stackedSubjects === true)
          && (reviewOnly || input.requestId.includes(':final-review:') || initial.layoutChecks.some(check => check.startsWith('subject-overflow:')))
        const safetyTargets = wallpaperSafetyReviewRegions(initial, settings, corroboratedFrame, corroboratedFrame && nativeReview ? [...savedMeasurements, nativeReview] : savedMeasurements, verifyVerticalGroup, sourceLayout, entityContext, targetedReworkSafety)
        const placementTargets = nativeReview && !safetyTargets.length ? wallpaperPlacementReviewRegions(nativeReview, initial, settings, attempt.preResolutionReview?.placementCrop) : []
        const placement = placementTargets.length > 0
        const expected = placement ? placementTargets : safetyTargets
        if (!expected.length) return undefined
        const requestId = placement ? placementRequest : safetyRequest
        const extentOnly = targetedReworkSafety || entityContext || placement || expected.some(target => target.component) || corroboratedFrame || savedMeasurements.length > 0 || verifyVerticalGroup
        const localReview = { settings, sourceLayout, ...(sourceMeasurementContext ? { sourceMeasurementContext } : {}), expected, ...(extentOnly ? { extentOnly: true as const } : {}) }
        const unresolved = () => ({ review: applyWallpaperBoundaryDetail(initial, initial, requestId, { ...localReview, evidence: [] }), unavailable: true })
        const provider = await (providerPromise ??= this.deps.vision(ctx.spec.config))
        if (!provider.config.supportsMultiImage) return unresolved()
        const pendingReviews = state.items.filter(row => row !== item && pending(row)).length
        const visionCeiling = (ctx.ledger.visionLimit() ?? Infinity) - pendingReviews
        const resume = attempt.boundaryReview?.requestId === requestId && attempt.boundaryReview.status === 'pending'
        if (!resume && ctx.ledger.snapshot().vision >= visionCeiling) return unresolved()
        const images = input.images.filter(image => image.role === 'actual-wallpaper' || image.role === 'wallpaper-original')
        const selected = expected.slice(0, Math.max(0, provider.config.maxImages - images.length))
        if (!selected.length) return unresolved()
        attempt.boundaryReview = { requestId, status: 'pending' }; await save()
        const local: VisionInput = { ...input, requestId, images, deduplicateImages: true, reasoningEffort: settings.processing.criticalReasoningEffort,
          wallpaperPrompt: { ...prompts.review, text: (extentOnly ? wallpaperPlacementCropReviewInstruction : `${prompts.review.text}\n${wallpaperSafetyCropReviewInstruction}`) + (entityContext ? ' 完整画布坐标只属于第一张actual-wallpaper；wallpaper-original只核对身份，不提供成品位置。boundaryCrops.point则只属于其绑定actual-wallpaper-detail-only的局部0到1坐标，不能填完整画布坐标。裁片保留整件实体上下文以寻找真实端点，估计框不是测量结果；端点不在裁片或无法辨明仍填unknown。' : '') + (selected.some(target => target.component) ? ' component=attached-foliage 的裁片只找与该植物连接的叶片或花茎：沿枝从花头向外追到最上方叶尖或茎端，含虚化但能辨认的枝叶。排除花瓣、独立的远景植物和光斑。point标在叶或茎本身；只能看见花瓣或连接无法判断应填unknown。' : '') },
          detailRegions: selected.map(({ rect }) => ({ imageVersionId: initial.actualLayout.imageVersionId, rect })),
          usage: toJson({ ...typeof input.usage === 'object' && input.usage !== null ? input.usage : {}, layoutCoordinates: wallpaperLayoutCoordinates(settings),
            borderlineRegions: selected, boundaryReview: { initialLayout: initial.actualLayout, initialChecks: initial.checks } }) }
        const authorizeRepair = wallpaperSubjectRepairAuthorized(attempt, settings)
        let preparedInput: VisionInput | undefined
        try {
          const result = await committed(item, 'reviewing', local, 'wallpaper-review', prepared => {
            preparedInput = prepared
            const boundaryCrops = wallpaperSafetyCropEvidenceSchema(prepared, selected)
            if (extentOnly) return z.strictObject({ boundaryCrops })
            return z.strictObject({
              review: wallpaperReviewOutputSchema(prompts.review.version, prepared.rules.map(rule => rule.ruleId), prepared.images.map(image => image.imageVersionId),
                initial.actualLayout.imageVersionId, attempt.plan.imageVersionId, authorizeRepair, attempt.plan.objectRoles, completeCanvasPolicy && !practical, practical, attempt.plan.mode, !!settings.sourceIntentPolicy, protectActionParts, requireExtrema, measureReviewSource && !sourceMeasurementContext?.verifiedSourceMeasurements),
              boundaryCrops,
            })
          }, { visionCeiling })
          const measured = 'review' in result ? wallpaperStoredSourceReviewV4Schema.parse(applyWallpaperSourceReview(result.review, authorizeRepair, settings, sourceLayout, undefined, sourceMeasurementContext)) : initial
          const review = applyWallpaperBoundaryDetail(initial, measured, requestId, { ...localReview, prepared: preparedInput, evidence: result.boundaryCrops })
          attempt.boundaryReview.status = 'completed'
          return { review, unavailable: review.checks.protection.result === 'unknown' }
        } catch (error) {
          if (!(error instanceof CuratorError && error.code === 'budget-exhausted') && !(error instanceof MediaError && (error.code === 'vision-detail-unavailable' || error.code === 'vision-image-too-large'))) throw error
          delete attempt.boundaryReview
          return unresolved()
        }
      }
      const segmentedMeasurements = (item: WallpaperItem, plan: Pick<WallpaperPlan, 'imageVersionId' | 'objectRoles'>, digest: string): WallpaperSourceMeasurementContext['verifiedSourceMeasurements'] => {
        const saved = item.sourceSegmentation, roles = plan.objectRoles?.filter(object => object.role !== 'supporting')
        if (!saved?.review || saved.sourceImageVersionId !== plan.imageVersionId || saved.sourceDigest !== digest || saved.identityDigest !== wallpaperMaskIdentityDigest(plan.objectRoles, saved.structure, saved.identityVersion)
          || !roles?.length || saved.review.entities.length !== roles.length || saved.review.entities.some(entity => entity.result !== 'accepted')
          || roles.some(object => !saved.masks.some(mask => mask.entityId === object.entityId && contentDigest(mask.rect) === contentDigest(object.rect)))) return undefined
        const reviewRequestId = saved.review.requestId
        const backendLabel = saved.version === 'python-efficientvit-sam-l0-v1' ? 'Python EfficientViT-SAM-L0' : 'MediaPipe'
        return { sourceImageVersionId: plan.imageVersionId, measurements: roles.map(object => ({ entityId: object.entityId, result: 'measured', rect: object.rect,
          reason: `Original-size ${backendLabel} mask independently audited in ${reviewRequestId}.` })) }
      }
      const observeRoles = async (item: WallpaperItem, input: VisionInput, prior?: Pick<WallpaperPlan, 'objectRoles' | 'sourceMedium'>) => {
        if (input.wallpaperPrompt?.version === 'wallpaper-plan-v17' && settings.processing?.sourceSelectionReasoningEffort) input = { ...input, reasoningEffort: settings.processing.sourceSelectionReasoningEffort }
        const sourceInput = input.images.find(image => image.role === 'wallpaper-original')
        if (!sourceInput) throw new CuratorError('reference-unavailable', 'wallpaper-plan', 'The original source view is unavailable.')
        const sourceGeometry = this.deps.domain.require('imageVersion', sourceInput.imageVersionId).geometry
        const schema = wallpaperRoleObservationOutputSchema(prior?.objectRoles, practical, settings.processing?.acceptance?.version === 'practical-v2', !!settings.sourceIntentPolicy, prior?.sourceMedium, protectActionParts, observeHandGestures, observeVisibleAccessoryExtent, assessSubjectPresentation, measureSubjectEdges && !requireFocalSubject, requireFocalSubject, sourceGeometry)
        const configured = settings.processing?.sourceSegmentation
        const frozenMaskPrompts = maskPrompts
        const result = configured && frozenMaskPrompts ? { kind: 'segmentation' as const, policy: configured, prompts: frozenMaskPrompts,
          overview: await committed(item, 'planning', { ...input, wallpaperPrompt: frozenMaskPrompts.plan,
            taskBrief: '仅识别静物实体、原有取景、自然组合与正负提示点；不做安全区或裁剪规划。' + input.taskBrief,
            usage: toJson({ sourceGeometry, ...(prior ? { frozenSourceEntities: prior } : {}) }) },
          'wallpaper-plan', wallpaperSegmentationPlanSchema(sourceInput.imageVersionId, prior?.objectRoles, configured.version, item.sourceSegmentation?.structure, sourceGeometry)) }
          : { kind: 'roles' as const, observation: await committed(item, 'planning', input, 'wallpaper-plan', schema) }
        const observed = wallpaperPlanningObservation(result.kind === 'roles' ? result.observation : wallpaperSegmentationObservation(result.overview))
        if (result.kind === 'roles' || observed.mode === 'uncertain') return observed
        const { policy } = result, segmentationPrompts = result.overview.segmentationPrompts
        const v3Policy = policy.version === 'mediapipe-interactive-v3' || policy.version === 'python-efficientvit-sam-l0-v1' ? policy : undefined
        const pythonL0 = policy.version === 'python-efficientvit-sam-l0-v1'
        const backendTag = pythonL0 ? 'python-l0' : 'mediapipe'
        const original = input.images.find(image => image.imageVersionId === observed.imageVersionId)
        if (!original?.bytes) throw new CuratorError('reference-unavailable', 'wallpaper-segmentation', 'The original pixels for the segmentation task are unavailable.')
        const source = this.deps.domain.authorizedImage(observed.imageVersionId, actor).image
        const structure = 'sourceStructure' in result.overview ? sourceStructureEvidenceSchema.parse(result.overview.sourceStructure) : undefined
        if (ctx.ledger.admitStage('segmentation')) await save()
        const createMasks = async (prompts: typeof segmentationPrompts, signal: AbortSignal, boxOverrides?: ReadonlyMap<string, WallpaperPlan['regions'][number]['rect']>) => {
          const segmentationStartedAt = Date.now()
          const boxes = new Map<string, WallpaperPlan['regions'][number]['rect']>()
          for (const object of observed.objectRoles ?? []) boxes.set(object.entityId, object.rect)
          if (boxOverrides) for (const [entityId, rect] of boxOverrides) boxes.set(entityId, rect)
          const segmented = await segmentWallpaperSource(original.bytes, prompts, policy, signal, { boxes })
          const retained = segmented.confidenceMaps ? await Promise.all((item.sourceSegmentation?.masks ?? []).filter(mask => !prompts.some(prompt => prompt.entityId === mask.entityId)).map(async mask => {
            const image = this.deps.domain.authorizedImage(mask.maskId, actor).image
            return { entityId: mask.entityId, pixels: await sharp(await this.deps.files.read(image.blob, signal)).removeAlpha().greyscale().raw().toBuffer() }
          })) : []
          const owned = segmented.confidenceMaps && structure && policy.version === 'mediapipe-interactive-v3' ? wallpaperMaskOwnership(segmented.confidenceMaps, retained, structure, source.geometry.width, source.geometry.height, policy.threshold, policy.ownership === 'confidence-seeds-v2' ? prompts : undefined) : undefined
          const artifacts: CuratorRecord[] = [], masks: NonNullable<WallpaperItem['sourceSegmentation']>['masks'] = []
          for (const candidate of segmented.masks) {
            const ownership = owned?.find(mask => mask.entityId === candidate.entityId)
            if (ownership?.foregroundPixels === 0) throw new MediaError('source-segmentation-invalid-mask', 'wallpaper-segmentation', false, 'The independent confidence candidates do not assign any visible pixels to a declared entity.', 'Keep its proposed points and inspect their actual source ownership.')
            const candidateArtifact = ownership ? await this.artifact(source, candidate.bytes, ctx, 'mask', item, 1, 'composition', signal) : undefined
            if (candidateArtifact) artifacts.push(...candidateArtifact.records)
            const mask = ownership ? { ...candidate, ...ownership, bytes: await sharp(ownership.pixels, { raw: { width: source.geometry.width, height: source.geometry.height, channels: 1 } }).png().toBuffer() } : candidate
            const pixels = ownership?.pixels ?? await sharp(mask.bytes).removeAlpha().greyscale().raw().toBuffer()
            let overlayBytes: Buffer
            if (v3Policy) overlayBytes = await wallpaperMaskDiagnostic(original.bytes, pixels, source.geometry.width, source.geometry.height, mask.prompt)
            else {
              const alpha = await sharp(mask.bytes).removeAlpha().greyscale().linear(0.35).toBuffer()
              const tint = await sharp({ create: { width: source.geometry.width, height: source.geometry.height, channels: 3, background: '#00c6ff' } }).joinChannel(alpha).png().toBuffer()
              overlayBytes = await sharp(original.bytes).composite([{ input: tint }]).png().toBuffer()
            }
            const storedMask = await this.artifact(source, mask.bytes, ctx, 'mask', item, 1, 'composition', signal), overlay = await this.artifact(source, overlayBytes, ctx, 'analysis', item, 1, 'composition', signal)
            artifacts.push(...storedMask.records, ...overlay.records)
            masks.push({ entityId: mask.entityId, maskId: storedMask.image.id, ...(candidateArtifact ? { candidateMaskId: candidateArtifact.image.id } : {}), overlayId: overlay.image.id, rect: mask.rect, foregroundPixels: mask.foregroundPixels, segmentMs: mask.segmentMs, ...(mask.maskPixelsSha256 ? { maskPixelsSha256: mask.maskPixelsSha256 } : {}), ...(mask.score !== undefined ? { score: mask.score } : {}), ...(mask.encoderCacheHit !== undefined ? { encoderCacheHit: mask.encoderCacheHit } : {}), ...(structure ? { pointChecks: wallpaperMaskPointChecks(pixels, source.geometry.width, source.geometry.height, mask.prompt) } : {}) })
          }
          signal.throwIfAborted()
          return { segmented, artifacts, masks, elapsedMs: Date.now() - segmentationStartedAt }
        }
        const segment = async (signal: AbortSignal) => {
          const { segmented, artifacts, masks, elapsedMs } = await createMasks(segmentationPrompts, signal)
          const roles = observed.objectRoles?.map(object => { const mask = masks.find(mask => mask.entityId === object.entityId); return mask ? { ...object, rect: mask.rect } : object })
          const identityVersion = v3Policy?.auditView?.frameContactTolerancePixels !== undefined ? 'semantic-parts-v1' as const : undefined
          item.sourceSegmentation = { version: policy.version, sourceImageVersionId: source.id, sourceDigest: original.digest, identityDigest: wallpaperMaskIdentityDigest(roles, structure, identityVersion), ...(identityVersion ? { identityVersion } : {}),
            ...(structure ? { structure, rounds: [{ round: 0, requestId: `${input.requestId}:${backendTag}`, changedEntityIds: masks.map(mask => mask.entityId), prompts: segmentationPrompts, masks }] } : {}),
            modelSha256: segmented.modelSha256, runtimeVersion: segmented.runtimeVersion, prompts: segmentationPrompts, loadMs: segmented.loadMs, imageMs: segmented.imageMs, totalMs: elapsedMs, masks }
          await save(artifacts)
          return toJson(item.sourceSegmentation)
        }
        const existingMasks = item.sourceSegmentation
        const reuseLocal = policy.version !== 'mediapipe-interactive-v1' && existingMasks
        if (reuseLocal && (existingMasks.sourceDigest !== original.digest || existingMasks.sourceImageVersionId !== source.id || existingMasks.version !== policy.version || existingMasks.identityDigest !== wallpaperMaskIdentityDigest(observed.objectRoles, structure, existingMasks.identityVersion))) throw new CuratorError('source-protocol-error', 'wallpaper-segmentation', 'Saved masks do not match the frozen source identities and parts.')
        if (!reuseLocal && batchAgents && batchBinding) await batchAgents.perform(batchBinding, {
          requestId: `${input.requestId}:${backendTag}`, imageVersionId: item.imageVersionId, imageIndex: state.items.indexOf(item) + 1,
          inputVersion: contentDigest({ sourceDigest: original.digest, segmentationPrompts, policy }), stage: 'planning', label: `图片 ${state.items.indexOf(item) + 1} · ${pythonL0 ? 'Python L0 本地对象分割' : '本地对象分割'}`,
          summary: pythonL0 ? 'Execute the frozen local Python EfficientViT-SAM-L0 operation once. Preserve its source identity and save mask evidence. Do not call image generation or infer new coordinates.' : 'Execute the frozen local MediaPipe CPU operation once. Preserve its source identity and save mask evidence. Do not call image generation or infer new coordinates.',
        }, ctx.signal, segment, undefined, async request => { await ctx.ledger.reserve('vision', 0, request.role); await save() })
        else if (!reuseLocal) await segment(ctx.signal)
        const segmentation = item.sourceSegmentation
        if (!segmentation) throw new CuratorError('reference-unavailable', 'wallpaper-segmentation', 'The saved local mask receipt is unavailable.')
        if (policy.version !== 'mediapipe-interactive-v1' && structure) {
          const rounds = segmentation.rounds
          if (!rounds?.length) throw new CuratorError('source-protocol-error', 'wallpaper-segmentation', 'Versioned masks have no saved local-operation round.')
          const provider = await (providerPromise ??= this.deps.vision(ctx.spec.config))
          const available = provider.config.supportsMultiImage ? Math.min(provider.config.maxImages, ctx.spec.config.limits.maxReferenceImages) - 1 : 0
          const slots = v3Policy?.auditView ? Math.min(v3Policy.auditView.entitiesPerRequest, available) : available
          if (slots < 1) throw new CuratorError('configuration-required', 'wallpaper-segmentation', 'Mask auditing requires the original and at least one overlay.')
          while (true) {
            const round = rounds.at(-1)
            if (!round) throw new Error('The current mask round is unavailable.')
            const remaining = segmentation.repair ? segmentation.repair.deadlineAt - Date.now() : undefined
            if (remaining !== undefined && remaining <= 0 && !round.audit) { segmentation.repair!.stop = 'time-limit'; await save(); break }
            const signal = remaining === undefined ? ctx.signal : AbortSignal.any([ctx.signal, AbortSignal.timeout(Math.max(1, remaining))])
            let operationSignal = signal
            try {
              if (!round.audit) {
                const conflicts = v3Policy ? wallpaperMaskConflicts(await Promise.all(segmentation.masks.map(async mask => {
                  const image = this.deps.domain.authorizedImage(mask.maskId, actor).image
                  return { entityId: mask.entityId, pixels: await sharp(await this.deps.files.read(image.blob, signal)).removeAlpha().greyscale().raw().toBuffer() }
                })), source.geometry.width, source.geometry.height, v3Policy.maximumUnexplainedOverlapRatio, structure) : []
                const frameGaps = v3Policy?.auditView?.frameContactTolerancePixels !== undefined && observed.objectRoles ? wallpaperMaskFrameGaps(segmentation.masks, observed.objectRoles, source.geometry.width, source.geometry.height, v3Policy.auditView.frameContactTolerancePixels) : []
                signal.throwIfAborted()
                if (round.round > 0 && ((policy.version === 'mediapipe-interactive-v3' && !!policy.ownership) || pythonL0) && conflicts.length) { segmentation.repair!.stop = 'pixel-conflict'; await save(); break }
                const auditIds = v3Policy ? [...new Set([...round.changedEntityIds, ...segmentation.review?.entities.filter(entity => entity.result !== 'accepted').map(entity => entity.entityId) ?? []])] : round.changedEntityIds
                if (v3Policy) round.auditEntityIds = auditIds
                const entities: z.infer<typeof sourceMaskAuditEntitySchema>[] = [], requestIds: string[] = [], checkedPoints: NonNullable<z.infer<ReturnType<typeof wallpaperSegmentationAuditSchema>>['pointChecks']> = []
                const auditBatch = async (offset: number): Promise<{ requestId: string; entities: typeof entities; pointChecks: typeof checkedPoints }> => {
                  const ids = auditIds.slice(offset, offset + slots), selected = segmentation.masks.filter(mask => ids.includes(mask.entityId))
                  const overlays = await Promise.all(selected.map(async mask => {
                    const image = this.deps.domain.authorizedImage(mask.overlayId, actor).image
                    return { imageVersionId: image.id, digest: image.blob.digest, mime: image.blob.mime, bytes: await this.deps.files.read(image.blob, signal), role: 'source-object-mask-overlay' }
                  }))
                  const verifiedPoints = rounds.slice(0, -1).flatMap(previous => previous.prompts.flatMap(prompt => prompt.positive.flatMap(point => previous.audit?.pointChecks?.some(check => check.pointId === wallpaperMaskPointId(prompt.entityId, point) && check.result === 'inside' && check.owner?.kind === 'entity' && check.owner.entityId === prompt.entityId) ? [{ entityId: prompt.entityId, point }] : [])))
                  const focused = v3Policy?.auditView ? await wallpaperMaskAuditViews(original.bytes, source.geometry, await Promise.all(selected.map(async (mask, index) => ({ entityId: mask.entityId, overlay: overlays[index]!.bytes, mask: await this.deps.files.read(this.deps.domain.authorizedImage(mask.maskId, actor).image.blob, signal), rect: mask.rect, positive: segmentation.prompts.find(prompt => prompt.entityId === mask.entityId)!.positive.filter(point => !verifiedPoints.some(prior => prior.entityId === mask.entityId && prior.point.x === point.x && prior.point.y === point.y)) }))), v3Policy.auditView, observed.regions.filter(region => ids.includes(region.entityId ?? '')).map(region => region.rect), frameGaps.filter(gap => ids.includes(gap.entityId))) : undefined
                  const sheets = focused ? await Promise.all([{ bytes: focused.context, role: 'source-mask-audit-context' }, ...(focused.patches ? [{ bytes: focused.patches, role: 'source-positive-pixel-patches' }] : []), ...(focused.contacts ? [{ bytes: focused.contacts, role: 'source-frame-contact-details' }] : [])].map(async sheet => {
                    const artifact = await this.artifact(source, sheet.bytes, ctx, 'analysis', item, round.round + 1, 'composition', signal)
                    await save(artifact.records)
                    return { imageVersionId: artifact.image.id, digest: artifact.image.blob.digest, bytes: sheet.bytes, mime: artifact.image.blob.mime, role: sheet.role }
                  })) : undefined
                  const requestId = `${input.requestId}:mask-audit:${round.round}:${offset / slots}`
                  const audit = await committed(item, 'planning', { requestId, taskBrief: '审核本次变更实体的掩码与全部可见固有部件；保留已通过实体与冻结归属，只为可定位的争议提出局部点修正。', rules: [], images: sheets ? [original, ...sheets] : [original, ...overlays],
                    usage: toJson({ ...(focused ? { sourceImageVersionId: source.id, positivePointPatches: focused.mappings.filter(sample => sample.purpose === 'positive'), maskEvidenceSamples: focused.mappings, sourceFrameContactDetails: focused.contactMappings, verifiedPositivePoints: verifiedPoints.filter(point => ids.includes(point.entityId)), contextSheetSourceRect: focused.sourceRect, contextPanels: focused.contextPanels, auditInstructions: '先依据独立原图与原色point patch判断每个正点的实际owner：entity并写实际entityId、background或uncertain。不能从pointId、预期名称或maskSelected推断归属。owner为预期实体时result=inside，其他实体或背景为outside，无法辨认为uncertain；outside旧正点须在correction.negative精确排除。verifiedPositivePoints仅记录以前已显式确认的同源归属。source-mask-audit-context每行依次为同一sourceRect同一比例的原色、叠加、二值mask；原色格的编号圆圈对应point patch编号，先用编号定位完整实体再看局部，不能只看小块材质猜所属；白色=已选，黑色=未选，深色原物不能凭叠加颜色判漏选。contextPanels.sheetRect是拼图像素，不是原图坐标。point patch成对展示原色和二值mask，青色短线围住真实像素且不覆盖中心；sourcePixel给出原图整数坐标、RGB和实际maskSelected，按floor(point.x*W)、floor(point.y*H)并限到最后像素取样。纠偏坐标必须还原完整原图，不能直接用拼图或裁片坐标。pixelEvidence只从maskEvidenceSamples选择本实体的sampleId，填写kind和原色像素的实际owner，不估算或提交新坐标。positive和boundary标记分别是提议正点与掩码极值相邻探针，boundary并不意味着真实本体边缘。Host按sampleId还原精确原图像素。missing-part的owner必须是当前实体且二值未选，wrong-entity或leakage的owner须为其他实体或background且二值已选；无法确认owner则uncertain并停止纠偏。missing-parts和wrong-entity结论至少给一个可定位的缺陷点，无证据填uncertain。Host会逐像素验证，矛盾将撤销纠偏并转为uncertain，不会自动accepted。声称漏选前核对同位置原色与二值像素；若证据在背景、其他实体或已选像素上，不得据此判missing-parts或提出纠偏；无法定位保持uncertain，不自动通过。source-frame-contact-details是编号对应sourceRect的真实原色边缘细节；frameContactGaps表示取景声明与mask不一致，禁止直接accepted；先核对原图是否确实存在该本体触边，只有可定位的真实漏件才补正点。若声明触边处实际是背景或无法定位，须uncertain且correction=null，保留并标出冻结取景事实的冲突，不把mask拉到声明边界，也不改写原取景事实。原图中不可见的遮挡后部不要求补全；粗框只指导查看，不是裁剪边界。' } : {}), changedEntityIds: round.changedEntityIds.filter(id => ids.includes(id)), auditEntityIds: ids, conflicts, frameContactGaps: frameGaps.filter(gap => ids.includes(gap.entityId)), diagnosticLegend: "cyan=mask contour; Pn=current positive; Nn=current exclusion; points are proposals to verify against original colors", sourceObjects: focused ? observed.objectRoles?.map(({ entityId, name, role, sourceEdges }) => ({ entityId, name, role, sourceEdges })) : observed.objectRoles, sourceStructure: structure, masks: selected, acceptedNeighbors: segmentation.review?.entities.filter(entity => entity.result === 'accepted'), prompts: segmentation.prompts.filter(prompt => ids.includes(prompt.entityId)) }),
                    wallpaperPrompt: result.prompts.audit, ...(settings.processing?.sourceInspectionReasoningEffort ? { reasoningEffort: settings.processing.sourceInspectionReasoningEffort } : {}) }, 'wallpaper-plan', wallpaperSegmentationAuditSchema(ids, structure, conflicts, focused?.points, frameGaps, focused ? result.overview.objectRoles.map(object => object.entityId) : undefined, focused?.mappings), { signal })
                  return { requestId, pointChecks: audit.pointChecks ?? [], entities: await Promise.all(wallpaperMaskResolveAuditSamples(audit.entities, focused ? focused.mappings : []).map(async entity => {
                    if (focused && entity.correction) entity = { ...entity, correction: wallpaperMaskCorrectionBounds(entity.correction) }
                    const mask = selected.find(mask => mask.entityId === entity.entityId)
                    if (entity.pixelEvidence?.length && mask) {
                      const pixels = await sharp(await this.deps.files.read(this.deps.domain.authorizedImage(mask.maskId, actor).image.blob, signal)).removeAlpha().greyscale().raw().toBuffer()
                      const contradictions = wallpaperMaskAuditPixelContradictions(pixels, source.geometry.width, source.geometry.height, entity.pixelEvidence)
                      if (contradictions.length) return { ...entity, result: 'uncertain' as const, correction: null, reason: `The claimed defect contradicts actual binary source pixels: ${contradictions.map(claim => `${claim.kind}@${claim.sourcePixel.x},${claim.sourcePixel.y}=${claim.sourcePixel.selected ? 'selected' : 'unselected'}`).join('; ')}. Retain the original model response in its request receipt; locate supported evidence before correction or acceptance.` }
                    }
                    if (entity.result === 'accepted' && mask?.pointChecks && (mask.pointChecks.missingPositive.length || mask.pointChecks.selectedNegative.length)) return { ...entity, result: 'uncertain' as const, reason: 'The actual mask excludes a frozen positive pixel or includes an exclusion pixel; semantic approval cannot override this disagreement.', correction: null }
                    return entity
                  })) }
                }
                const offsets = Array.from({ length: Math.ceil(auditIds.length / slots) }, (_, index) => index * slots)
                const completed: Awaited<ReturnType<typeof auditBatch>>[] = []
                if (v3Policy?.auditView) {
                  const results = await Promise.allSettled(offsets.map(auditBatch))
                  for (const result of results) { if (result.status === 'rejected') throw result.reason; completed.push(result.value) }
                } else for (const offset of offsets) completed.push(await auditBatch(offset))
                for (const audit of completed) { requestIds.push(audit.requestId); checkedPoints.push(...audit.pointChecks); entities.push(...audit.entities) }
                round.audit = { requestId: requestIds.join(','), requestIds, entities, ...(v3Policy?.auditView ? { pointChecks: checkedPoints } : {}) }
                const retained = segmentation.review?.entities.filter(entity => !auditIds.includes(entity.entityId)) ?? []
                segmentation.review = { requestId: round.audit.requestId, entities: [...retained, ...entities.map(({ entityId, result, reason }) => ({ entityId, result, reason }))] }
                await save()
              }
              if (segmentation.review?.entities.every(entity => entity.result === 'accepted')) { if (segmentation.repair) segmentation.repair.stop = 'complete'; await save(); break }
              if (!segmentation.repair) { const startedAt = Date.now(); segmentation.repair = { startedAt, deadlineAt: startedAt + policy.repair.maxMs, stop: 'pending' }; await save() }
              if (round.round >= policy.repair.maxRounds) { segmentation.repair.stop = 'round-limit'; await save(); break }
              const nextPrompts = wallpaperMaskRepairPrompts(segmentation.prompts, round.audit.entities, segmentation.structure)
              if (!nextPrompts.length) { segmentation.repair.stop = 'no-correction'; await save(); break }
              if (Date.now() >= segmentation.repair.deadlineAt) { segmentation.repair.stop = 'time-limit'; await save(); break }
              const repairSignal = AbortSignal.any([ctx.signal, AbortSignal.timeout(Math.max(1, segmentation.repair.deadlineAt - Date.now()))])
              operationSignal = repairSignal
              const nextRound = round.round + 1, requestId = `${input.requestId}:${backendTag}:repair:${nextRound}`
              const repairBoxes = new Map<string, WallpaperPlan['regions'][number]['rect']>()
              for (const entity of round.audit.entities) {
                if (!entity.correction) continue
                const currentRole = observed.objectRoles?.find(object => object.entityId === entity.entityId)
                if (!currentRole) continue
                const baseRect = currentRole.rect, roi = entity.correction.roi
                const x0 = Math.min(baseRect.x, roi.x), y0 = Math.min(baseRect.y, roi.y)
                const x1 = Math.max(baseRect.x + baseRect.width, roi.x + roi.width), y1 = Math.max(baseRect.y + baseRect.height, roi.y + roi.height)
                repairBoxes.set(entity.entityId, { x: x0, y: y0, width: x1 - x0, height: y1 - y0 })
              }
              const repair = async (signal: AbortSignal) => {
                const { artifacts: records, masks, elapsedMs } = await createMasks(nextPrompts, signal, repairBoxes)
                const ids = masks.map(mask => mask.entityId)
                segmentation.masks = [...segmentation.masks.filter(mask => !ids.includes(mask.entityId)), ...masks]
                segmentation.prompts = segmentation.prompts.map(prompt => nextPrompts.find(next => next.entityId === prompt.entityId) ?? prompt)
                segmentation.totalMs += elapsedMs
                rounds.push({ round: nextRound, requestId, changedEntityIds: ids, prompts: nextPrompts, masks })
                await save(records)
                return toJson({ requestId, changedEntityIds: ids, masks })
              }
              if (batchAgents && batchBinding) await batchAgents.perform(batchBinding, { requestId, imageVersionId: item.imageVersionId, imageIndex: state.items.indexOf(item) + 1,
                inputVersion: contentDigest({ sourceDigest: original.digest, identityDigest: segmentation.identityDigest, nextPrompts, nextRound }), stage: 'planning', label: `图片 ${state.items.indexOf(item) + 1} · 局部掩码修正`,
                summary: 'Execute only the admitted changed-entity mask prompts. Retain accepted masks, original identities and all prior rounds; never generate an image.' }, repairSignal, repair, undefined, async request => { await ctx.ledger.reserve('vision', 0, request.role); await save() })
              else await repair(repairSignal)
            } catch (error) {
              if (!ctx.signal.aborted && operationSignal.aborted && segmentation.repair) { segmentation.repair.stop = 'time-limit'; await save(); break }
              throw error
            }
          }
          const accepted = segmentation.review && segmentation.review.entities.length === segmentation.masks.length && segmentation.review.entities.every(entity => entity.result === 'accepted') && rounds.at(-1)?.audit
          if (!accepted && segmentation.repair?.stop === 'pixel-conflict') return { ...observed, mode: 'uncertain' as const, reason: 'Corrected local masks still claim the same opaque source pixels; the redundant second model audit was not dispatched.' }
          if (!accepted) return { ...observed, mode: 'uncertain' as const, reason: segmentation.review?.entities.filter(entity => entity.result !== 'accepted').map(entity => entity.reason).join('；') || `Local mask verification stopped: ${segmentation.repair?.stop}.` }
          return { ...observed, objectRoles: observed.objectRoles && v3Policy?.auditView?.frameContactTolerancePixels !== undefined ? wallpaperMaskMeasuredRoles(observed.objectRoles, segmentation.masks, source.geometry, v3Policy.auditView.frameContactTolerancePixels) : observed.objectRoles?.map(object => { const mask = segmentation.masks.find(mask => mask.entityId === object.entityId); return mask ? { ...object, rect: mask.rect } : object }),
            regions: observed.regions.map(region => { const mask = segmentation.masks.find(mask => mask.entityId === region.entityId); return mask ? { ...region, rect: mask.rect } : region }) }
        }
        const masks = segmentation.masks, requestId = `${input.requestId}:mask-audit`
        const roles = observed.objectRoles?.map(object => { const mask = masks.find(mask => mask.entityId === object.entityId); return mask ? { ...object, rect: mask.rect } : object })
        const overlays: VisionImage[] = await Promise.all(masks.map(async mask => {
          const image = this.deps.domain.authorizedImage(mask.overlayId, actor).image
          return { imageVersionId: image.id, digest: image.blob.digest, mime: image.blob.mime, bytes: await this.deps.files.read(image.blob, ctx.signal), role: 'source-object-mask-overlay' }
        }))
        const auditSchema = z.strictObject({ entities: z.array(z.strictObject({ entityId: z.string(), result: z.enum(['accepted', 'uncertain', 'wrong-entity', 'missing-parts']), reason: z.string().min(1).max(1200) })).length(masks.length) }).superRefine((value, validation) => {
          if (new Set(value.entities.map(entity => entity.entityId)).size !== masks.length || value.entities.some(entity => !masks.some(mask => mask.entityId === entity.entityId))) validation.addIssue({ code: 'custom', path: ['entities'], message: 'Audit each declared mask entity exactly once.' })
        })
        const audit = await committed(item, 'planning', { requestId, taskBrief: '独立核对每个原图掩码：青色仅为诊断覆盖。必须涵盖本实体全部可见部分并排除独立陪衬；花组须覆盖每朵花及本实体应保留的连接部分，口红须覆盖盖、管身与膏体。缺失部件填missing-parts，误并他物填wrong-entity，无法判定填uncertain。只检查原图像素，不讨论安全区或生成效果，不重新猜坐标。', rules: [], images: [original, ...overlays], usage: toJson({ sourceObjects: observed.objectRoles, masks }), wallpaperPrompt: result.prompts.audit, ...(settings.processing?.sourceInspectionReasoningEffort ? { reasoningEffort: settings.processing.sourceInspectionReasoningEffort } : {}) }, 'wallpaper-plan', auditSchema)
        segmentation.review = { requestId, entities: audit.entities }
        await save()
        if (audit.entities.some(entity => entity.result !== 'accepted')) return { ...observed, mode: 'uncertain' as const, reason: audit.entities.filter(entity => entity.result !== 'accepted').map(entity => entity.reason).join('；') }
        return { ...observed, objectRoles: roles, regions: observed.regions.map(region => { const mask = masks.find(mask => mask.entityId === region.entityId); return mask ? { ...region, rect: mask.rect } : region }) }
      }
      type SourceEdgeTargets = ReturnType<typeof wallpaperSourceEdgeTargets>
      type SourceEdgeEvidence = NonNullable<Parameters<typeof applyWallpaperSourceEdges>[2]>
      const confirmedSourceOutlines = new Map<string, { plan: Parameters<typeof wallpaperReusableSourceEdgeEvidence>[1]; sources: WallpaperSourceEdgeEvidenceSource[] }>()
      const confirmedSourceSides = new Map<string, WallpaperConfirmedSourceSide[]>()
      const measuredSourceOutlines = new Map<string, Parameters<typeof wallpaperFramingReusableSourceEndpoints>[1]>()
      const measureSourceEdges = async (item: WallpaperItem, stage: 'planning' | 'detail', source: ImageVersion, original: VisionImage, plan: Pick<WallpaperPlan, 'objectRoles'>, requestId: string, expected: SourceEdgeTargets, outlinePrompt?: NonNullable<VisionInput['wallpaperPrompt']>, progress?: WallpaperLiveModel['progress'], parallel?: { signal: AbortSignal; onWorker(worker: NonNullable<WallpaperLiveModel['workers']>[number]): void }, precomputedBatch?: ReturnType<typeof wallpaperSourceEdgeBatches>[number]): Promise<SourceEdgeEvidence | undefined> => {
        const outline = outlinePrompt !== undefined
        const provider = await (providerPromise ??= this.deps.vision(ctx.spec.config))
        const slots = provider.config.supportsMultiImage ? provider.config.maxImages - 1 : 0
        if (!slots) return undefined
        const maxDetails = !efficientSourceInspection && (outline || expected.some(target => target.inspection === 'source-outline-v1')) ? Math.min(slots, wallpaperSourceFramingMaxDetails) : slots
        const batch = precomputedBatch ?? wallpaperSourceEdgeBatches(expected, maxDetails, inspectCrop)[0]
        if (!batch) return undefined
        const { targets: selected, rects, cropIndexes } = batch
        const pendingPlans = state.items.filter(row => row !== item && !row.attempts.length && pending(row)).length
        const visionCeiling = (ctx.ledger.visionLimit() ?? Infinity) - pendingPlans
        let bindings: ReturnType<typeof wallpaperSourceEdgeEvidence>['bindings'] = []
        const input: VisionInput = {
          requestId, taskBrief: outline ? '逐条从本次局部像素独立定位完整实体的指定末端。原图只用于核对身份和连接，坐标从绑定裁片量，不参考旧框或安全线。' : expected.some(target => target.inspection === 'source-outline-v1')
            ? '检查拟向内缩小的主体框。cropBoundary 仅是待验证的新边界，请沿该边外侧一直检查到真实原图画框。仍有同一主体的脚掌、杯底、尾梢、保险杠或其他相连部位时量最外端；只有外侧整段确无该主体时才能填 clear，无法确认就填 unknown。'
            : inspectOriginalBorder
            ? '沿指定裁片整条边复核主体。比较同一主体在该边方向伸得最远的可见部位，包括抬起的后脚、爪尖、尾尖和耳尖。用真正最远的部位填 part 和 coordinate，不能用更靠内的尾巴或躯干代替。'
            : 'Measure the specified original subject edges in the attached crops.',
          wallpaperPrompt: outlinePrompt ?? (selected.some(target => target.cropBoundary !== undefined)
            ? boundSourceInspection ? wallpaperSourceCropBoundaryPromptV2 : wallpaperSourceCropBoundaryPrompt
            : boundSourceInspection ? wallpaperSourceExtremaPromptV2 : wallpaperSourceExtremaPrompt), rules: [], images: [original],
          detailRegions: rects.map(rect => ({ imageVersionId: source.id, rect })),
          ...(plan.objectRoles ? { protectedContent: plan.objectRoles.map(object => [
            `entityId=${object.entityId}; role=${object.role}; name=${object.name}`,
            object.evidence,
            ...(object.sourceIntent ? [`framing=${object.sourceIntent.framing}; visibility=${object.sourceIntent.visibility}`,
              ...object.sourceIntent.preserve.map(part => `preserve: ${part}`), ...object.sourceIntent.relationships.map(relationship => `relationship: ${relationship}`)] : []),
          ].join('\n')) } : {}),
          ...(efficientSourceInspection && settings.processing?.sourceInspectionCoordinates ? { wallpaperCoordinates: settings.processing.sourceInspectionCoordinates } : {}),
          ...(sourceInspectionEffort ? { deduplicateImages: true, reasoningEffort: sourceInspectionEffort } : {}),
          ...(!efficientSourceInspection && (prompts.sourceOutline?.version === 'wallpaper-source-outline-v2' || prompts.sourceOutline?.version === 'wallpaper-source-outline-visible-v1' || (prompts.sourceOutline?.version === 'wallpaper-source-outline-visible-v2' || (prompts.sourceOutline?.version === 'wallpaper-source-outline-visible-v3' || (prompts.sourceOutline?.version === 'wallpaper-source-outline-visible-v4' || prompts.sourceOutline?.version === 'wallpaper-source-outline-visible-v5')))) && expected.some(target => target.inspection === 'source-outline-v1') && settings.processing ? { reasoningEffort: settings.processing.reasoningEffort } : {}),
          usage: toJson({ sourceEdgeTargets: selected.map(({ entityId, name, edge }) => ({ entityId, name, edge })) }),
        }
        if (outline && selected.some(target => target.cropBoundary !== undefined)) input.taskBrief += ' 本次为争议边二次复核：若初次坐标明显超出初框或落入邻近物体、托盘、餐盘、瓷碟、花瓶、桌布或相邻堆叠的其他独立主体范围，请对照完整原图严格区分归属，排除非本实体部件，只量当前指定entityId自身最外可见像素。'
        if (wholeSourceContext && !outline) input.taskBrief += ' 本次裁片包含完整估计实体作为连接上下文；先认出同一主体，再沿指定方向量真正可见端点。cropBoundary只区分将被裁掉的区域，不是主体端点；clear仅说明这条边界外没有该主体，不得因存在原图遮挡而补造隐藏部位。'
        if (plan.objectRoles) input.taskBrief += ' protectedContent保留全图规划的实体角色、可见范围和相邻对象身份（含其他同级primary与supporting），不包含旧测量框。只测指定entityId；不可将已单列的supporting背景、承托盘/碟、花瓶或其他独立primary并入当前目标。仍须从当前裁片独立量端点；若像素与实体归属矛盾则返回unknown，不依据文字编造坐标。'
        if (sourceEdgeScopeSkill) input.taskBrief += '\n' + sourceEdgeScopeSkill.content
        const sourceEvidence = (prepared: VisionInput) => {
          const evidence = wallpaperSourceEdgeEvidence(prepared, selected, cropIndexes)
          bindings = evidence.bindings
          return evidence
        }
        try {
          if (boundSourceInspection) {
            const result = await committed(item, stage, input, 'wallpaper-plan', prepared => sourceEvidence(prepared).boundSchema,
              { freshSchema: prepared => sourceEvidence(prepared).freshSchema, archivedSchema: prepared => sourceEvidence(prepared).archivedSchema, freshSourceCoordinates: true, visionCeiling, ...(progress ? { progress } : {}), ...parallel })
            return { bindings, measurements: decodeWallpaperBoundSourceEdges(result, bindings).measurements }
          }
          const result = await committed(item, stage, input, 'wallpaper-plan', prepared => sourceEvidence(prepared).schema,
            { visionCeiling, ...(progress ? { progress } : {}), ...parallel })
          return { bindings, measurements: result.measurements }
        } catch (error) {
          if (!(error instanceof CuratorError && error.code === 'budget-exhausted') && !(error instanceof MediaError && (error.code === 'vision-detail-unavailable' || error.code === 'vision-image-too-large'))) throw error
          return undefined
        }
      }
      const confirmSourceEdges = async (item: WallpaperItem, stage: 'planning' | 'detail', source: ImageVersion, original: VisionImage, plan: WallpaperPlan, requestId: string, expected: SourceEdgeTargets) => {
        if (segmentedMeasurements(item, plan, original.digest)) return { plan, unresolved: [], resolved: expected, stoppedByBudget: false }
        const confirmed = settings.processing?.sourceEdgeEvidenceReuse === 'confirmed-outline-v1' ? confirmedSourceOutlines.get(source.id) : undefined
        const reused = settings.processing?.sourceEdgeEvidenceReuse === 'confirmed-sides-v2'
          ? wallpaperReusableSourceSideEvidence(plan, original.digest, confirmedSourceSides.get(source.id) ?? [], expected)
          : confirmed ? wallpaperReusableSourceEdgeEvidence(plan, confirmed.plan, confirmed.sources, expected) : []
        if (reused.length) {
          const records = reused.map(record => ({ ...record, requestId }))
          item.sourceEdgeEvidenceReuses = [...item.sourceEdgeEvidenceReuses ?? [], ...records.filter(record => !item.sourceEdgeEvidenceReuses?.some(saved => saved.requestId === record.requestId && saved.sourceRequestId === record.sourceRequestId && contentDigest(saved.proof) === contentDigest(record.proof)))]
          await save()
        }
        const remaining = expected.filter(target => !reused.some(({ proof }) => proof.entityId === target.entityId && proof.edge === target.edge && proof.cropBoundary === target.cropBoundary))
        const bindings: SourceEdgeEvidence['bindings'] = [], measurements: SourceEdgeEvidence['measurements'][number][] = []
        const sources: WallpaperSourceEdgeEvidenceSource[] = []
        let stoppedByBudget = false
        if (remaining.length) {
          const provider = await (providerPromise ??= this.deps.vision(ctx.spec.config))
          const slots = provider.config.supportsMultiImage ? provider.config.maxImages - 1 : 0
          const maxDetails = !efficientSourceInspection && remaining.some(target => target.inspection === 'source-outline-v1') ? Math.min(slots, wallpaperSourceFramingMaxDetails) : slots
          stoppedByBudget = slots === 0
          for (const [index, batch] of wallpaperSourceEdgeBatches(remaining, maxDetails, inspectCrop).entries()) {
            ctx.signal.throwIfAborted()
            const batchRequestId = index ? `${requestId}:batch:${index + 1}` : requestId
            const evidence = await measureSourceEdges(item, stage, source, original, plan, batchRequestId, batch.targets, undefined, undefined, undefined, batch)
            if (!evidence) { stoppedByBudget = true; break }
            bindings.push(...evidence.bindings); measurements.push(...evidence.measurements)
            sources.push({ sourceRequestId: batchRequestId, ...evidence })
          }
        }
        const result = applyWallpaperSourceEdges(plan, remaining, { bindings, measurements })
        if (settings.processing?.sourceEdgeEvidenceReuse === 'confirmed-sides-v2' && sources.length && !result.unresolved.length) {
          const sides = wallpaperConfirmedSourceSides(result.plan, original.digest, sources)
          confirmedSourceSides.set(source.id, [...confirmedSourceSides.get(source.id) ?? [], ...sides])
        }
        return { ...result, resolved: [...expected.filter(target => !remaining.includes(target)), ...result.resolved], stoppedByBudget }
      }
      const confirmSourceOutline = async <T extends Omit<WallpaperPlan, 'placement'> & Partial<Pick<WallpaperPlan, 'placement'>>>(item: WallpaperItem, stage: 'planning' | 'detail', source: ImageVersion, original: VisionImage, plan: T, requestId: string, expected = wallpaperSourceOutlineTargets(plan, (prompts.sourceOutline?.version === 'wallpaper-source-outline-visible-v2' || (prompts.sourceOutline?.version === 'wallpaper-source-outline-visible-v3' || (prompts.sourceOutline?.version === 'wallpaper-source-outline-visible-v4' || prompts.sourceOutline?.version === 'wallpaper-source-outline-visible-v5'))), settings.processing?.sourceInspection?.version === 'risk-guided-v2' ? { source: source.geometry, marginPixels: settings.processing.sourceInspection.edgeMarginPixels, ...(settings.processing.sourceInspectionCoverage ? { coverage: settings.processing.sourceInspectionCoverage } : {}) } : undefined), verifiedFraming = plan.placement?.adaptedSourceEdges, scope: 'risk' | 'complete' = 'risk', framing?: { requestId: string; findings: readonly (Parameters<typeof wallpaperFramingReusableSourceEndpoints>[4][number] & { frameEdgeAssessments?: readonly { edge: SourceEdgeTargets[number]['edge']; kind: 'keep-contact' | 'peripheral-adapt' }[] | undefined })[]; crops: Parameters<typeof wallpaperFramingReusableSourceEndpoints>[5] }) => {
        if (segmentedMeasurements(item, { imageVersionId: source.id, objectRoles: plan.objectRoles }, original.digest)) return { plan, unresolved: [], disputes: [], diagnostics: [] as string[], blockingReason: undefined, unreportedFrameEdges: [] as { entityId: string; edge: SourceEdgeTargets[number]['edge'] }[], overreportedFrameEdges: [] as { entityId: string; edge: SourceEdgeTargets[number]['edge'] }[] }
        if (settings.processing?.sourceSegmentation) throw new CuratorError('source-protocol-error', 'wallpaper-segmentation', 'The saved mask audit no longer matches these source entities. Retain the evidence and inspect the entity mapping.')
        const outlinePrompt = prompts.sourceOutline
        if (!outlinePrompt) throw new CuratorError('configuration-required', 'wallpaper-plan', 'The saved task has no frozen source-outline inspection instructions.')
        const riskPolicy = settings.processing?.sourceInspection, riskGuided = riskPolicy !== undefined
        // Native framing receipts establish visible frame cuts whose unseen continuation endpoints cannot be measured.
        if (riskPolicy && verifiedFraming && wallpaperGenerativeRepair(settings) && settings.sourceFrameRepair?.enabled) {
          expected = expected.filter(target => !verifiedFraming.some(edge => edge.entityId === target.entityId && edge.edge === target.edge))
        }
        if (riskGuided && scope === 'risk') {
          try { expected = wallpaperSourceRiskTargets(plan, expected, source.geometry, settings, fitWallpaperPlacement(source.geometry, plan, settings, placementPolicy, [], settings.sourceIntentPolicy, verifiedFraming)) }
          catch (error) { if (!(error instanceof WallpaperFramingConflictError)) throw error }
        }
        const priorMeasured = measuredSourceOutlines.get(source.id)
        const framingReuses = framing && priorMeasured && settings.processing?.sourceEdgeEvidenceReuse === 'confirmed-sides-v2'
          ? wallpaperFramingReusableSourceEndpoints({ imageVersionId: source.id, objectRoles: plan.objectRoles }, priorMeasured, original.digest, expected, framing.findings, framing.crops) : []
        if (framing && framingReuses.length) {
          framingEndpointReuses[framing.requestId] = toJson(framingReuses)
          expected = expected.filter(target => !framingReuses.some(reused => reused.entityId === target.entityId && reused.edge === target.edge))
          await save()
        }
        if (riskPolicy && framing) {
          const confirmedKeepContacts = wallpaperFramingConfirmedKeepContacts(plan.objectRoles, framing.findings)
          if (confirmedKeepContacts.size) {
            expected = expected.filter(target => !confirmedKeepContacts.has(`${target.entityId}:${target.edge}`))
          }
        }
        const provider = await (providerPromise ??= this.deps.vision(ctx.spec.config))
        const slots = provider.config.supportsMultiImage ? provider.config.maxImages - 1 : 0
        const collect = async (targets: SourceEdgeTargets, phase: 'measure' | 'confirm', prompt?: NonNullable<VisionInput['wallpaperPrompt']>) => {
          const collected: SourceEdgeEvidence & { sources: WallpaperSourceEdgeEvidenceSource[]; blockingReason?: string } = { bindings: [], measurements: [], sources: [] }
          const concurrency = batchBinding ? batchBinding.maxActiveSubagents : useInspectionSubagents ? settings.processing?.sourceInspectionConcurrency : 1
          if (useInspectionSubagents && !concurrency) throw new CuratorError('configuration-required', 'wallpaper-plan', 'The saved subagent inspection concurrency is unavailable.')
          const batches = wallpaperSourceEdgeBatches(targets, efficientSourceInspection ? slots : Math.min(slots, wallpaperSourceFramingMaxDetails), inspectCrop,
            efficientSourceInspection && settings.processing?.sourceInspectionGrouping ? { grouping: settings.processing.sourceInspectionGrouping, concurrency: concurrency ?? 1 } : undefined)
          const workers = new Map<number, NonNullable<WallpaperLiveModel['workers']>[number]>()
          const evidenceByGroup = new Map<number, SourceEdgeEvidence>()
          const lifetime = new AbortController(), signal = AbortSignal.any([ctx.signal, lifetime.signal])
          const liveKey = `${ctx.runId}:${item.imageVersionId}`, startedAt = Date.now()
          let cursor = 0, blocked = false, failure: { error: unknown } | undefined
          const update = (worker: NonNullable<WallpaperLiveModel['workers']>[number]) => {
            workers.set(worker.group, worker)
            const ordered = [...workers.values()].sort((a, b) => a.group - b.group)
            this.setLiveModel(liveKey, { stage, requestId, startedAt, source: { kind: 'vision', reasoning: '' },
              progress: { phase: phase === 'measure' ? 'source-outline' : 'source-outline-confirm', current: Math.max(...workers.keys()), total: batches.length }, workers: ordered })
          }
          try {
            await Promise.all(Array.from({ length: batchBinding ? batches.length : Math.min(concurrency ?? 1, batches.length) }, async () => {
              while (!blocked && cursor < batches.length) {
                const index = cursor++, batch = batches[index]
                if (!batch) return
                const progress = { phase: phase === 'measure' ? 'source-outline' as const : 'source-outline-confirm' as const, current: index + 1, total: batches.length }
                try {
                  const evidence = await measureSourceEdges(item, stage, source, original, plan, `${requestId}:${phase}:${index + 1}`, batch.targets, prompt, progress,
                    useInspectionSubagents || batchBinding ? { signal, onWorker: update } : undefined)
                  if (evidence) evidenceByGroup.set(index, evidence)
                  const unknown = efficientSourceInspection && evidence?.measurements.find(row => row.status === 'unknown')
                  if (!evidence || unknown && unknown.status === 'unknown') {
                    collected.blockingReason = unknown && unknown.status === 'unknown' ? unknown.reason : 'source-intent-unconfirmed'
                    blocked = true
                    lifetime.abort(new CuratorError('cancelled', 'wallpaper-plan', 'Source evidence is unresolved; no further inspection groups are admitted.'))
                  }
                } catch (error) {
                  if (blocked && signal.aborted && !ctx.signal.aborted) return
                  failure = { error }; blocked = true; lifetime.abort(error)
                }
              }
            }))
            if (failure) throw failure.error
            ctx.signal.throwIfAborted()
            for (const [index, evidence] of [...evidenceByGroup].sort(([a], [b]) => a - b)) {
              collected.sources.push({ sourceRequestId: `${requestId}:${phase}:${index + 1}`, bindings: evidence.bindings, measurements: evidence.measurements })
              collected.bindings.push(...evidence.bindings)
              collected.measurements = [...collected.measurements, ...evidence.measurements]
            }
            return collected
          } finally {
            if (workers.size) this.setLiveModel(liveKey, undefined)
          }
        }
        const measured = await collect(expected, 'measure', outlinePrompt)
        const result = applyWallpaperSourceOutline(plan, expected, measured, undefined, riskPolicy?.version)
        const corroborated = !measured.blockingReason && result.disputes.length ? await collect(result.disputes, 'confirm', riskPolicy?.version === 'risk-guided-v2' ? outlinePrompt : undefined) : undefined
        const audited = corroborated ? applyWallpaperSourceOutline(plan, expected, measured, corroborated, riskPolicy?.version) : result
        const blockingReason = measured.blockingReason ?? corroborated?.blockingReason ?? (audited.diagnostics.length ? audited.diagnostics.join('；') : undefined)
        const frameContactUnknownPattern = /(?:原图.*(?:真实)?[左右上下]边|画框之外|超出(?:原图)?画框|贴到.*边框|画框截断|落在画框外|out of (?:the )?frame|past the (?:original )?frame|frame[- ]?edge|cropped by the (?:original )?frame)/i
        const unreportedFrameEdges = [...audited.unreportedFrameEdges]
        for (const [index, row] of measured.measurements.entries()) {
          const binding = measured.bindings[index]
          if (!binding || row.status !== 'unknown' || !frameContactUnknownPattern.test(row.reason)) continue
          const horizontal = binding.edge === 'left' || binding.edge === 'right', leading = binding.edge === 'left' || binding.edge === 'top'
          const reachesFrame = leading ? (horizontal ? binding.rect.x : binding.rect.y) === 0 : (horizontal ? binding.rect.x + binding.rect.width : binding.rect.y + binding.rect.height) === 1
          const object = plan.objectRoles?.find(candidate => candidate.entityId === binding.entityId)
          if (reachesFrame && object && object.role === 'primary' && object.safetyClass !== 'automobile' && !object.sourceEdges.includes(binding.edge)
            && !unreportedFrameEdges.some(entry => entry.entityId === binding.entityId && entry.edge === binding.edge)) {
            unreportedFrameEdges.push({ entityId: binding.entityId, edge: binding.edge })
          }
        }
        const measuredSources = [...measured.sources, ...corroborated?.sources ?? []]
        if (settings.processing?.sourceEdgeEvidenceReuse === 'confirmed-sides-v2' && measuredSources.length) measuredSourceOutlines.set(source.id, { plan: structuredClone({ imageVersionId: source.id, objectRoles: audited.plan.objectRoles }), sourceDigest: original.digest, sources: measuredSources })
        const completeOutline = wallpaperSourceOutlineTargets(audited.plan, true)
        if (settings.processing?.sourceEdgeEvidenceReuse === 'confirmed-outline-v1' && !blockingReason && !audited.unresolved.length && completeOutline.length
          && completeOutline.every(target => expected.some(inspected => inspected.entityId === target.entityId && inspected.edge === target.edge))) {
          confirmedSourceOutlines.set(source.id, { plan: { imageVersionId: source.id, objectRoles: audited.plan.objectRoles }, sources: [...measured.sources, ...corroborated?.sources ?? []] })
        }
        if (settings.processing?.sourceEdgeEvidenceReuse === 'confirmed-sides-v2' && !blockingReason && !audited.unresolved.length) {
          const outline = { imageVersionId: source.id, objectRoles: audited.plan.objectRoles }
          const reusedSides = priorMeasured ? wallpaperConfirmedSourceSides(outline, original.digest, priorMeasured.sources)
            .filter(side => framingReuses.some(reused => reused.sourceRequestId === side.sourceRequestId && reused.measurementIndex === side.measurementIndex)) : []
          const sides = [...wallpaperConfirmedSourceSides(outline, original.digest, measuredSources), ...reusedSides]
          const prior = confirmedSourceSides.get(source.id) ?? []
          const replaced = prior.filter(existing => !sides.some(next => next.object.entityId === existing.object.entityId && next.edge === existing.edge))
          confirmedSourceSides.set(source.id, [...replaced, ...sides])
        }
        return { ...audited, blockingReason, unreportedFrameEdges }
      }
      const holdUnconfirmedFocalSubject = async (item: WallpaperItem, observation: { mode: WallpaperPlan['mode']; reason: string }) => {
        if (!requireFocalSubject || observation.mode !== 'uncertain') return false
        item.status = 'needs-review'; item.reason = observation.reason; item.failedStep = 'planning'
        delete item.errorCode; await save(); return true
      }
      const holdUnconfirmedOutline = async (item: WallpaperItem, audited: { unresolved: SourceEdgeTargets; blockingReason?: string | undefined }) => {
        if (!efficientSourceInspection || !audited.unresolved.length) return false
        item.status = 'needs-review'; item.reason = audited.blockingReason ?? 'source-intent-unconfirmed'; item.failedStep = 'planning'
        delete item.errorCode; await save()
        return true
      }
      const verifySourcePlacement = async (item: WallpaperItem, stage: 'planning' | 'detail', source: ImageVersion, original: VisionImage, draft: WallpaperPlan, requestId: string, pendingEdges?: SourceEdgeTargets, extensionEdges: readonly SourceEdgeTargets[number]['edge'][] = []) => {
        const geometryFor = (plan: WallpaperPlan) => wallpaperGeometry(source.geometry, plan, settings, settings.sourceIntentPolicy)
        let expected = pendingEdges ?? (verifySourceEdges ? wallpaperSourceEdgeTargets(draft, geometryFor(draft), settings, undefined, wholeSourceContext) : [])
        let plan = draft, unresolved: SourceEdgeTargets = []
        const checked: SourceEdgeTargets = []
        const sameSide = (left: SourceEdgeTargets[number], right: SourceEdgeTargets[number]) => left.entityId === right.entityId && left.edge === right.edge
        for (let round = 0; round < 2 && expected.length; round++) {
          const result = await confirmSourceEdges(item, stage, source, original, plan, round ? `${requestId}:refit` : requestId, expected)
          unresolved = [...unresolved.filter(target => !expected.some(current => sameSide(target, current))), ...result.unresolved]
          if (result.plan === plan) return { plan, unresolved }
          plan = wallpaperPlanSchema.parse({ ...result.plan, placement: fitWallpaperPlacement(source.geometry, result.plan, settings,
            placementPolicy, extensionEdges, settings.sourceIntentPolicy, plan.placement.adaptedSourceEdges) })
          if (!inspectCrop || result.stoppedByBudget) return { plan, unresolved }

          // A refit can expose another strip of original pixels. Reuse coverage only when the checked strip encloses it.
          checked.push(...result.resolved)
          expected = wallpaperSourceEdgeTargets(plan, geometryFor(plan), settings, undefined, wholeSourceContext).filter(target => {
            const boundary = target.cropBoundary
            if (boundary === undefined) return false
            const leading = target.edge === 'left' || target.edge === 'top'
            return !checked.some(prior => sameSide(prior, target) && prior.cropBoundary !== undefined && (leading ? prior.cropBoundary >= boundary : prior.cropBoundary <= boundary))
          })
        }
        return { plan, unresolved: [...unresolved.filter(target => !expected.some(current => sameSide(target, current))), ...expected] }
      }
      const sourceEdgeHold = (unresolved: SourceEdgeTargets) => ({
        checks: unresolved.map(wallpaperSourceEdgeCheck),
        ...(unresolved.length ? { pendingSourceEdges: unresolved } : {}),
      })
      const savePlanAnalysis = async (item: WallpaperItem, source: ImageVersion, bytes: Uint8Array, attempt: WallpaperItem['attempts'][number]) => {
        if (attempt.analysisId) return
        const seed = await renderWallpaper(bytes, attempt.plan, settings, undefined, attempt.compositionMode, settings.sourceIntentPolicy), overlays = await wallpaperOverlays(seed.image, seed.geometry, settings), analysis = await this.artifact(source, overlays.analysis, ctx, 'analysis', item, attempt.revision)
        attempt.analysisId = analysis.image.id; attempt.layoutAnalysisId ??= analysis.image.id; await save(analysis.records)
      }
      const inspectFraming = async (item: WallpaperItem, source: ImageVersion, original: VisionImage, sourceBytes: Uint8Array, conflict: NonNullable<WallpaperItem['framingConflict']>) => {
        if (!conflict.analysisId) {
          const pixels = await wallpaperFramingAnnotation(sourceBytes, source.geometry, conflict.observation)
          const analysis = await this.artifact(source, pixels, ctx, 'analysis', item, 0)
          conflict.analysisId = analysis.image.id; await save(analysis.records)
        }
        const provider = await (providerPromise ??= this.deps.vision(ctx.spec.config))
        if (!prompts.framing || !efficientSourceInspection && !settings.decision?.maxDetailRequests || !provider.config.supportsMultiImage || provider.config.maxImages < 2 || conflict.inspection?.status === 'resolved' || conflict.inspection?.status === 'uncertain') {
          if (conflict.diagnostics.version === 'source-frame-observation-v1') conflict.resolution = 'uncertain'
          item.status = 'needs-review'; item.reason = conflict.resolution === 'uncertain' ? 'source-framing-uncertain' : 'source-framing-conflict'; item.failedStep = 'planning'; delete item.errorCode; await save(); return
        }
        const inspection = conflict.inspection ?? { requestId: `${ctx.runId}:${item.imageVersionId}:framing:1`, status: 'queued' as const, detailIds: [] }
        conflict.inspection = inspection; inspection.status = 'running'; item.status = 'planning'; await save()
        const suspectEdges = efficientSourceInspection || conflict.diagnostics.version === 'source-frame-observation-v1' ? wallpaperUnverifiedFramingEdges(conflict.observation, source.geometry, 2 * (settings.processing?.layoutInsetPixels ?? 0)) : []
        const detailRegions = wallpaperFramingDetailRects(conflict.observation, suspectEdges).slice(0, efficientSourceInspection ? provider.config.maxImages - 1 : Math.min(wallpaperSourceFramingMaxDetails, provider.config.maxImages - 1))
        const scopedEntities = efficientSourceInspection ? conflict.observation.objectRoles.filter(object => object.role !== 'supporting' && (object.sourceEdges.length || suspectEdges.some(edge => edge.entityId === object.entityId))) : undefined
        const inspectedEntities = scopedEntities?.length ? scopedEntities : conflict.observation.objectRoles.filter(object => object.role !== 'supporting')
        const requestedEntityIds = efficientSourceInspection ? inspectedEntities.map(object => object.entityId) : undefined
        const peripheralFraming = wallpaperGenerativeRepair(settings) && settings.sourceIntentPolicy?.alignment === 'subject-fill-v1' ? settings.sourceIntentPolicy.peripheralFrameAdaptation : undefined
        const maskContactEvidence = item.sourceSegmentation?.identityVersion === 'semantic-parts-v1' ? 'accepted-mask-v1' as const : undefined
        const framingPrompt = peripheralFraming === 'verified-v1' ? { ...prompts.framing, text: `${prompts.framing.text}\n${wallpaperPeripheralFramingInspectionInstructions}` } : prompts.framing
        const input: VisionInput = { wallpaperPrompt: framingPrompt, requestId: inspection.requestId, taskBrief: 'Inspect source boundaries only. Keep every existing entity and source-preservation requirement; never edit an image.', rules: [], images: [original], detailRegions: detailRegions.map(rect => ({ imageVersionId: source.id, rect })), ...(sourceInspectionEffort ? { deduplicateImages: true, reasoningEffort: sourceInspectionEffort } : {}), usage: toJson({ sourceGeometry: source.geometry, sourceMedium: conflict.observation.sourceMedium, ...(maskContactEvidence ? { sourceFrameContactEvidence: maskContactEvidence, contactInstructions: '初始visibility可由本次原图裁片纠正。sourceEdges只列真实画框截断；贴边但完整的轮廓不算截断。逐边分类并引用本次裁片，不凭掩码接触自行授权续接。' } : {}), sourceEntities: inspectedEntities.map(object => ({ entityId: object.entityId, name: object.name, role: object.role, rect: object.rect, sourceEdges: object.sourceEdges, framing: object.sourceIntent.framing, visibility: object.sourceIntent.visibility, layoutFocus: object.sourceIntent.layoutFocus })), ...(suspectEdges.length ? { unverifiedSourceEdges: suspectEdges.map(({ entityId, edge }) => ({ entityId, edge })) } : {}) }) }
        let nativeDetails: ReturnType<typeof wallpaperNativeDetails> = []
        const result = await committed(item, 'planning', input, 'wallpaper-plan', prepared => {
          inspection.detailIds = efficientSourceInspection ? wallpaperNativeDetails(prepared).map(view => view.imageVersionId) : prepared.images.filter(image => image.role === 'wallpaper-original-detail-only').map(image => image.imageVersionId)
          if (efficientSourceInspection || peripheralFraming) nativeDetails = wallpaperNativeDetails(prepared)
          if (peripheralFraming === 'verified-v2' || peripheralFraming === 'verified-v3' || peripheralFraming === 'verified-v4') prepared.usage = toJson({ ...typeof prepared.usage === 'object' && prepared.usage !== null ? prepared.usage : {}, edgeCrops: wallpaperFramingCropCoverage(nativeDetails) })
          return wallpaperFramingInspectionSchema(conflict.observation, inspection.detailIds, peripheralFraming, nativeDetails, requestedEntityIds, maskContactEvidence)
        }, { freshSchema: () => wallpaperFramingInspectionSchema(conflict.observation, inspection.detailIds, peripheralFraming, nativeDetails, requestedEntityIds, maskContactEvidence, 'fresh'), archivedSchema: () => wallpaperFramingInspectionSchema(conflict.observation, inspection.detailIds, peripheralFraming, nativeDetails, requestedEntityIds, maskContactEvidence, 'archived') })
        inspection.reason = result.reason; inspection.findings = result.findings.map(({ entityId, reason, evidenceImageVersionIds }) => ({ entityId, reason, evidenceImageVersionIds })); delete inspection.errorCode
        if (result.result === 'uncertain') {
          inspection.status = 'uncertain'; conflict.resolution = 'uncertain'; item.status = 'needs-review'; item.reason = 'source-framing-uncertain'; item.failedStep = 'planning'; delete item.errorCode; await save(); return
        }
        const observed = applyWallpaperFramingInspection(conflict.observation, result.findings, peripheralFraming, nativeDetails, maskContactEvidence)
        inspection.observation = observed
        const pixels = await wallpaperFramingAnnotation(sourceBytes, source.geometry, observed)
        const analysis = await this.artifact(source, pixels, ctx, 'analysis', item, 1)
        inspection.analysisId = analysis.image.id; await save(analysis.records)
        try {
          const adaptations = peripheralFraming ? wallpaperVerifiedPeripheralEdges(observed, result.findings, nativeDetails) : undefined
          // Verified frame contacts can make placement impossible regardless of the remaining estimated endpoints.
          if (efficientSourceInspection) {
            try { fitWallpaperPlacement(source.geometry, observed, settings, placementPolicy, [], settings.sourceIntentPolicy, adaptations) }
            catch (error) {
              if (!(error instanceof WallpaperFramingConflictError) || wallpaperConfirmedFrameConflict(error.diagnostics, observed, result.findings, adaptations, settings, nativeDetails)) throw error
            }
          }
          const audited = verifyWholeOutline ? await confirmSourceOutline(item, 'planning', source, original, observed, `${inspection.requestId}:source-outline`, undefined, adaptations, 'risk', { requestId: inspection.requestId, findings: result.findings, crops: nativeDetails }) : { plan: observed, unresolved: [], unreportedFrameEdges: [], overreportedFrameEdges: [] }
          if (audited.overreportedFrameEdges.length) {
            inspection.status = 'uncertain'; conflict.resolution = 'uncertain'; item.status = 'needs-review'; item.reason = 'source-framing-uncertain'; item.failedStep = 'planning'; delete item.errorCode
            await save(); return false
          }
          let effectivePlan = audited.plan
          if (audited.unresolved.length && audited.unreportedFrameEdges.length && observed.objectRoles) {
            // Merge newly discovered non-automobile frame contacts discovered during framing outline so peripheral foliage/edges do not dead-end.
            const mergeable = audited.unreportedFrameEdges.filter(({ entityId, edge }) => {
              const object = observed.objectRoles?.find(candidate => candidate.entityId === entityId)
              return !!object && object.role === 'primary' && object.safetyClass !== 'automobile' && !object.sourceEdges.includes(edge)
            })
            if (mergeable.length && mergeable.length === audited.unreportedFrameEdges.length) {
              const mergedRoles = observed.objectRoles.map(object => {
                const added = mergeable.filter(entry => entry.entityId === object.entityId).map(entry => entry.edge)
                if (!added.length) return object
                const left = added.includes('left') ? 0 : object.rect.x, top = added.includes('top') ? 0 : object.rect.y
                const right = added.includes('right') ? 1 : object.rect.x + object.rect.width, bottom = added.includes('bottom') ? 1 : object.rect.y + object.rect.height
                return { ...object, rect: { x: left, y: top, width: right - left, height: bottom - top }, sourceEdges: [...new Set([...object.sourceEdges, ...added])], ...(object.sourceIntent ? { sourceIntent: { ...object.sourceIntent, visibility: 'frame-cropped' as const } } : {}) }
              })
              effectivePlan = { ...observed, objectRoles: mergedRoles, regions: observed.regions.map(region => { const updated = mergedRoles.find(object => object.entityId === region.entityId); return updated ? { ...region, rect: updated.rect } : region }) }
              audited.unresolved.length = 0
            }
          }
          if (efficientSourceInspection && audited.unresolved.length) { inspection.status = 'uncertain'; conflict.resolution = 'uncertain' }
          if (await holdUnconfirmedOutline(item, audited)) return false
          const draft = wallpaperPlanSchema.parse({ ...effectivePlan, placement: fitWallpaperPlacement(source.geometry, effectivePlan, settings, placementPolicy, [], settings.sourceIntentPolicy, adaptations) })
          const { plan, unresolved } = audited.unresolved.length ? { plan: draft, unresolved: audited.unresolved } : await verifySourcePlacement(item, 'planning', source, original, draft, `${inspection.requestId}:source-extrema`)
          const geometry = wallpaperGeometry(source.geometry, plan, settings, settings.sourceIntentPolicy)
          conflict.resolution = 'cleared'; inspection.status = 'resolved'
          const hold = sourceEdgeHold(unresolved)
          item.attempts.push({ revision: (item.attempts.at(-1)?.revision ?? 0) + 1, createdAt: new Date().toISOString(), plan, ...hold, checks: [...geometry.checks, ...hold.checks], needsOutpaint: geometry.needsOutpaint, compositionMode })
          if (unresolved.length) {
            item.status = 'needs-review'; item.reason = 'source-intent-unconfirmed'; item.failedStep = 'planning'; delete item.errorCode; await save()
            return false
          }
          delete item.reason; delete item.errorCode; delete item.failedStep; await save()
          return true
        } catch (error) {
          if (!(error instanceof WallpaperFramingConflictError)) throw error
          conflict.diagnostics = error.diagnostics; conflict.resolution = 'blocked'; inspection.status = 'resolved'; item.status = 'needs-review'; item.reason = 'source-framing-conflict'; item.failedStep = 'planning'; delete item.errorCode; await save()
        }
      }
      const decide = async (item: WallpaperItem, source: ImageVersion, original: VisionImage) => {
        if (practical) return false
        if (!settings.decision?.enabled || !prompts.decision) return false
        const provider = await (providerPromise ??= this.deps.vision(ctx.spec.config))
        return await executeWallpaperDecision({ item, source, original, settings, prompt: prompts.decision, taskBrief, rules: visualRules, supportsDetail: provider.config.supportsMultiImage && provider.config.maxImages > 1, maxImages: provider.config.maxImages, ctx, domain: this.deps.domain, files: this.deps.files, ...(this.deps.llm ? { llm: this.deps.llm } : {}), commit: (input, schema) => committed(item, 'decision', input, 'wallpaper-decision', schema), save })
      }
      const failed = async (item: WallpaperItem, error: unknown) => {
        if (ctx.signal.aborted) throw error
        const latest = item.attempts.at(-1)
        if (error instanceof WallpaperFramingConflictError && latest && wallpaperAttemptReview(latest)) {
          item.status = 'needs-review'; item.failedStep = 'reviewing'; item.errorCode = error.code; item.reason = error.message
          await save(); return
        }
        const rejected = reviewOnly && (prompts.review.version === 'wallpaper-review-v3' || prompts.review.version === 'wallpaper-review-v4') && item.originalId && latest?.outputId && error instanceof MediaError && error.code === 'vision-invalid-output'
          ? wallpaperSubjectRejection(error.diagnostics?.modelOutput, item.originalId, latest.outputId) : undefined
        if (rejected && latest?.outputId) {
          latest.review = rejected; item.status = 'rejected'; item.reason = rejected.checks.subject.reason; delete item.errorCode; delete item.failedStep
          const assessment = assessmentSchema.parse({ schemaVersion: 1, profileId: ctx.current().profileId, createdAt: new Date().toISOString(), id: `wallpaper-review-${contentDigest({ runId: ctx.runId, output: latest.outputId }).slice(10)}`, kind: 'assessment', imageVersionId: latest.outputId, runId: ctx.runId, stage: 'final', ...reviewIdentity, reviewBundleId: `${ctx.runId}:${item.imageVersionId}:${latest.revision}`, technicalStatus: 'completed', verdict: 'reject', ruleResults: [], cropPotential: 'direct', preferenceScores: {}, data: toJson({ wallpaperReview: rejected, settings, inferredRegions: true }) })
          await save([assessment]); return
        }
        const failure = safeFailure(error)
        if (item.framingConflict?.inspection?.status === 'running') { item.framingConflict.inspection.status = 'failed'; item.framingConflict.inspection.errorCode = failure.code; item.framingConflict.inspection.reason = failure.safeMessage }
        if (latest?.boundaryReview?.status === 'pending') { latest.boundaryReview.status = 'failed'; latest.boundaryReview.errorCode = failure.code }
        if (item.detailInspection?.status === 'running' || item.detailInspection?.status === 'queued') {
          item.detailInspection.status = 'failed'; item.detailInspection.errorCode = failure.code; item.detailInspection.reason = failure.safeMessage
        }
        const deciding = item.decisions?.findLast(record => record.status === 'running')
        if (deciding && !ctx.signal.aborted) { deciding.status = 'failed'; deciding.errorCode = failure.code; deciding.reason = failure.safeMessage }
        if (item.download) item.download.retrying = false
        if (item.attempts.at(-1)?.clarity?.status === 'enhancing') { item.attempts.at(-1)!.clarity!.status = 'failed'; item.attempts.at(-1)!.clarity!.reason = failure.safeMessage }
        if (latest?.backgroundResolution && ['enhancing', 'reviewing'].includes(latest.backgroundResolution.status)) { latest.backgroundResolution.status = 'failed'; latest.backgroundResolution.reason = failure.safeMessage }
        item.failedStep = failure.code === 'image-resolution-insufficient' ? 'rendering' : item.status === 'downloading' ? 'downloading' : item.status === 'rendering' ? 'rendering' : item.status === 'reviewing' ? 'reviewing' : 'planning'
        const awaitingReview = latest?.generatedImageId && !latest.outputId && ['budget-exhausted', 'remote-request-failed', 'remote-timeout'].includes(failure.code)
        const awaitingFinalReview = latest?.postResolutionReview && !latest.postResolutionReview.review && latest.review
          && item.failedStep === 'reviewing' && ['vision-invalid-output', 'budget-exhausted', 'remote-request-failed', 'remote-timeout'].includes(failure.code)
        item.status = awaitingReview || awaitingFinalReview ? 'needs-review' : 'technical-failed'; item.reason = failure.safeMessage; item.errorCode = failure.code
        if (awaitingReview) item.failedStep = 'rendering'
        if (item.preparation) { item.preparation.phase = 'failed'; item.preparation.summary = failure.safeMessage.slice(0, 1200) }
        if (failure.code === 'budget-exhausted' && !['review-wall-clock', 'review-stream-idle'].includes(failure.stage)) {
          state.budgetStopped = true; await save()
          await ctx.save(ctx.current().stage ?? 'finalizing', { error: failure, warnings: [...new Set([...dataOf(ctx.current()).warnings, failure.safeMessage])] })
          throw error
        }
        await save()
      }
      const process = async (item: WallpaperItem): Promise<void> => {
        if (!pending(item)) return
        let decisionSource: ImageVersion | undefined, decisionOriginal: VisionImage | undefined
        try {
          if (stopped) return
          ctx.signal.throwIfAborted()
          if (!item.originalId) { item.status = 'downloading'; await save() }
          const source = await this.original(item, actor, ctx, save)
          if (stopped) return
          const latest = item.attempts.at(-1), latestReview = wallpaperAttemptReview(latest), needsPlan = !latest || latest.checks.length || latestReview && wallpaperVerdict(latestReview) === 'reject'
          item.status = reviewOnly ? 'reviewing' : needsPlan ? 'planning' : 'rendering'; await save()
          const bytes = await this.deps.files.read(source.blob, ctx.signal)
          const original: VisionImage = { imageVersionId: source.id, digest: source.blob.digest, mime: source.blob.mime, bytes, role: 'wallpaper-original' }
          decisionSource = source; decisionOriginal = original
          if (preparation && !latest) {
            const proposed = await preparation.decide({ ...ctx, imageIndex: state.items.indexOf(item) + 1 }, item, source, bytes, settings, save,
              () => historicalPreparationCrop(this.deps.domain, preparationHistory(), actor, source, settings))
            if (proposed.kind === 'hold') {
              item.status = 'needs-review'; item.reason = proposed.reason; item.failedStep = 'planning'; await save(); return
            }
            if (proposed.kind === 'crop') {
              const scale = settings.width / proposed.crop.width
              const safeSource = preparationSafetySource(source.geometry, {
                left: -proposed.crop.left * scale, top: -proposed.crop.top * scale,
                width: source.geometry.width * scale, height: source.geometry.height * scale,
              }, settings.safe)
              if (!await preparation.confirmCriticalSafety({ ...ctx, imageIndex: state.items.indexOf(item) + 1 }, item, source, bytes, settings, safeSource, save)) {
                item.status = 'needs-review'; item.reason = proposed.evidence.summary ?? 'critical-safety-unconfirmed'; item.failedStep = 'planning'; await save(); return
              }
              item.status = 'rendering'; await save()
              const preview = await saveExactWallpaperCrop(this.deps.domain, this.deps.files, source, bytes, proposed.crop, ctx.signal)
              proposed.evidence.previewId = preview.id; proposed.evidence.phase = 'crop-ready'
              item.status = 'crop-ready'; await save([preview]); return
            }
            const placement = fitWallpaperPlacement(source.geometry, proposed.observation, settings, 'subject-first-v2', [], settings.sourceIntentPolicy)
            const plan = wallpaperPlanSchema.parse({ ...proposed.observation, placement })
            const geometry = wallpaperGeometry(source.geometry, plan, settings, settings.sourceIntentPolicy)
            const checks = [...geometry.checks, ...preparationPlacementChecks(geometry, settings, proposed.observation.regions)]
            if (checks.length) {
              proposed.evidence.phase = 'needs-evidence'
              item.status = 'needs-review'; item.reason = checks.join(' · '); item.failedStep = 'planning'; await save(); return
            }
            const retained = preparationVisibleSource(source.geometry, geometry)
            if (retained && !await preparation.confirmPlacement({ ...ctx, imageIndex: state.items.indexOf(item) + 1 }, item, source, bytes, retained, save)) {
              item.status = 'needs-review'; item.reason = 'expansion-edge-unconfirmed'; item.failedStep = 'planning'; await save(); return
            }
            item.attempts.push({ revision: proposed.evidence.revision, createdAt: new Date().toISOString(), plan, checks: [], needsOutpaint: geometry.needsOutpaint, compositionMode })
            await save()
          }
          const inspectionQueued = () => item.detailInspection?.status === 'queued' || item.detailInspection?.status === 'running'
          if (!detailOnly && !inspectionQueued() && (item.decisions?.some(record => record.status === 'running') || item.decisions?.at(-1)?.status === 'applied' && item.decisions.at(-1)?.detailRect && item.decisions.at(-1)?.targetStage === 'decision' || decisionOnly && !item.decisions?.some(record => record.id.startsWith(ctx.runId + ':')))) {
            if (!await decide(item, source, original)) return
          }
          for (;;) {
            ctx.signal.throwIfAborted()
            if (item.framingConflict && item.framingConflict.resolution !== 'cleared') {
              if (!await inspectFraming(item, source, original, bytes, item.framingConflict)) return
            }
            let attempt = item.attempts.at(-1)
            const retryEdges = ctx.spec.input.retryImageId === item.imageVersionId && ctx.spec.input.retryImageStep === 'planning'
              && String(attempt?.revision) === ctx.spec.input.retryImageRevision
            const editedEdges = ctx.spec.input.continuationKind === 'replan' && ctx.spec.input.replacementImageId === item.imageVersionId
            const missingEdges = wallpaperUnconfirmedSourceEdges(attempt)
            if (attempt && (retryEdges || editedEdges) && missingEdges.length) {
              const draft = attempt.plan
              const targets = attempt.pendingSourceEdges ?? wallpaperSourceEdgeTargets(draft, wallpaperGeometry(source.geometry, draft, settings, settings.sourceIntentPolicy), settings, missingEdges, wholeSourceContext)
              if (!targets.length) throw new CuratorError('reference-unavailable', 'wallpaper-plan', 'The pending original edges no longer match the saved plan.')
              const outlineTargets = targets.filter(target => target.inspection === 'source-outline-v1')
              const audited = outlineTargets.length ? await confirmSourceOutline(item, 'planning', source, original, draft, `${ctx.runId}:${item.imageVersionId}:source-outline:${attempt.revision}`, outlineTargets) : undefined
              const verifiedDraft = audited && !audited.unresolved.length ? wallpaperPlanSchema.parse({ ...audited.plan, placement: fitWallpaperPlacement(source.geometry, audited.plan, settings, placementPolicy, [], settings.sourceIntentPolicy, draft.placement.adaptedSourceEdges) }) : draft
              const { plan, unresolved } = audited?.unresolved.length ? audited : await verifySourcePlacement(item, 'planning', source, original, verifiedDraft, `${ctx.runId}:${item.imageVersionId}:source-extrema:${attempt.revision}`, audited ? undefined : targets)
              const geometry = wallpaperGeometry(source.geometry, plan, settings, settings.sourceIntentPolicy), hold = sourceEdgeHold(unresolved)
              const next = { revision: attempt.revision + Number(retryEdges), createdAt: new Date().toISOString(), plan, ...hold, checks: [...geometry.checks, ...hold.checks],
                needsOutpaint: geometry.needsOutpaint, compositionMode: attempt.compositionMode ?? compositionMode, retryFrom: 'planning' as const, retryTarget: 'planning' as const }
              if (retryEdges) item.attempts.push(next)
              else item.attempts[item.attempts.length - 1] = next
              attempt = next
              if (next.checks.length) {
                item.status = 'needs-review'; item.reason = unresolved.length ? 'source-intent-unconfirmed' : geometry.checks.join('；'); item.failedStep = 'planning'
                if (!geometry.checks.length) await savePlanAnalysis(item, source, bytes, next)
                await save(); return
              }
              await save()
            }
            const inspecting = inspectionQueued() || detailOnly && !!attempt && !attempt.detailAnalysis
            // Explicit current-policy adoption reclassifies old source roles once, retaining every saved output and receipt.
            if (!inspecting && practical && attempt && (ctx.spec.input.practical === 'current' && !attempt.plan.objectRoles || settings.processing?.acceptance?.version === 'practical-v2' && (!attempt.plan.objectRoles || attempt.plan.objectRoles.some(object => object.role === 'primary' && !object.safetyClass)))) {
              item.status = 'planning'; await save()
              const input: VisionInput = { wallpaperPrompt: prompts.plan, requestId: `${ctx.runId}:${item.imageVersionId}:source-subjects:${attempt.revision}`, taskBrief, rules: visualRules, images: [original], usage: toJson({ settings: requestSettings, sourceGeometry: source.geometry, skill: prompts.plan.version === 'wallpaper-plan-v17' ? { id: skill.id } : skill }) }
              const observed = await observeRoles(item, input)
              if (await holdUnconfirmedFocalSubject(item, observed)) return
              const protectedPlan = { ...observed, regions: wallpaperObjectProtectionRegions(observed, settings) }
              const audited = verifyWholeOutline ? await confirmSourceOutline(item, 'planning', source, original, protectedPlan, `${input.requestId}:source-outline`) : { plan: protectedPlan, unresolved: [] }
              attempt.plan = wallpaperPlanSchema.parse({ ...audited.plan, placement: fitWallpaperPlacement(source.geometry, audited.plan, settings, placementPolicy, [], settings.sourceIntentPolicy) })
              const hold = sourceEdgeHold(audited.unresolved)
              if (audited.unresolved.length) {
                Object.assign(attempt, hold)
                item.status = 'needs-review'; item.reason = 'source-intent-unconfirmed'; item.failedStep = 'planning'; await save(); return
              }
              if (attempt.outputId || attempt.generation || attempt.generationOperation) attempt.checks = []
              else {
                const geometry = wallpaperGeometry(source.geometry, attempt.plan, settings, settings.sourceIntentPolicy)
                attempt.checks = geometry.checks
                attempt.needsOutpaint = !!attempt.generationOperation || geometry.needsOutpaint
              }
              await save()
            }
            const obsoleteComposition = completeCanvasPolicy && attempt && !wallpaperCompositionEligible(attempt)
            if (!inspecting && (!completeCanvasPolicy || reviewOnly || recomposeOnly) && attempt && !wallpaperCompositionEligible(attempt)) { item.status = 'needs-review'; item.reason = 'complete-canvas-required'; await save(); return }
            if (attempt && wallpaperReviewNeedsEvidence(attempt)) { item.status = 'needs-review'; item.reason = 'review-evidence-required'; await save(); return }
            if (!reviewOnly && !recomposeOnly && !inspecting && attempt && !obsoleteComposition && (!attempt.generation || attempt.outputId)) {
              const diagnostics = wallpaperFrameSafetyConflict(attempt.plan, settings, settings.sourceIntentPolicy)
              if (diagnostics) {
                const { placement: _placement, ...observation } = wallpaperModelPlan(attempt.plan)
                item.framingConflict = { version: 'source-framing-review-v1', observation: wallpaperFramingObservationSchema.parse(observation), diagnostics, resolution: 'blocked' }
                if (!await inspectFraming(item, source, original, bytes, item.framingConflict)) return
                continue
              }
            }
            const decisionReplan = wallpaperDecisionReplan(item, attempt?.revision ?? 0)
            if (!obsoleteComposition && !reviewOnly && !recomposeOnly && !decisionReplan && wallpaperReviewReworkAvailable(item, settings)) {
              const retry = wallpaperEditingRetry(item, settings, source.geometry)
              if (!retry && pureLayoutFailure(wallpaperAttemptReview(attempt))) { item.status = 'needs-review'; item.failedStep = 'reviewing'; item.reason = 'layout-retry-unavailable'; await save(); return }
              if (retry) { retry.createdAt = new Date().toISOString(); delete retry.reviewedAt; item.attempts.push(retry); attempt = retry; item.status = 'rendering'; delete item.reason; await save() }
            }
            const observedReview = wallpaperAttemptReview(attempt)
            const objectPolicyReplan = !reviewOnly && !recomposeOnly && wallpaperGenerativeRepair(settings) && attempt && !attempt.layoutCorrection && wallpaperHasBackgroundAnchors(attempt.plan)
            if (!decisionReplan && !objectPolicyReplan && observedReview && wallpaperVerdict(observedReview) === 'needs-review') { item.status = 'needs-review'; item.reason = observedReview.issues.map(issue => issue.reason).join('；'); await save(); if (await decide(item, source, original)) continue; return }
            if (!reviewOnly && !recomposeOnly && !inspecting && (obsoleteComposition || decisionReplan || objectPolicyReplan || !attempt || observedReview && wallpaperVerdict(observedReview) === 'reject' && (!practical || wallpaperReviewReworkAvailable(item, settings)) || attempt.checks.length) && (obsoleteComposition || decisionReplan || observedReview || wallpaperGenerativeRepair(settings) || !(attempt && prompts.detail && !attempt.detailAnalysis && wallpaperPlanConcerns(attempt.plan).length))) {
              if (attempt && wallpaperReworkCount(item) >= settings.maxReworks && !(practical && wallpaperReviewReworkAvailable(item, settings))) { item.status = 'needs-review'; item.reason = 'rework-limit'; await save(); return }
              item.status = 'planning'; await save()
              const frozenSourcePlan = settings.sourceIntentPolicy && attempt && !obsoleteComposition ? attempt.plan : undefined
              if (frozenSourcePlan?.objectRoles?.some(object => wallpaperSourceFocusRequired(object) && !object.sourceIntent?.layoutFocus)) { item.status = 'needs-review'; item.reason = 'source-layout-focus-required'; await save(); return }
              const planningPrompt = frozenSourcePlan ? prompts.replan : prompts.plan
              if (!planningPrompt) throw new CuratorError('configuration-required', 'wallpaper-plan', 'The saved task has no frozen source-replanning instructions. Continue it explicitly with the current policy.')
              const sourcingAdaptation = liveSourcingNotes?.[item.imageVersionId] ?? liveSourcingNotes?.[source.id]
              const input: VisionInput = { wallpaperPrompt: planningPrompt, requestId: `${ctx.runId}:${item.imageVersionId}:plan:${item.attempts.length + 1}`, taskBrief, rules: visualRules, images: [original], usage: toJson({ settings: requestSettings, sourceGeometry: source.geometry, ...(prompts.plan.version !== 'wallpaper-plan-v1' ? { protectedBounds: wallpaperProtectedBounds(settings) } : {}), skill: prompts.plan.version === 'wallpaper-plan-v17' ? { id: skill.id } : skill, ...(decisionReplan?.response?.action.kind === 'replan' ? { decisionGuidance: decisionReplan.response.action.guidance } : {}), previous: item.attempts.map(row => ({ plan: wallpaperModelPlan(row.plan), checks: row.checks, review: wallpaperAttemptReview(row) })), ...(sourcingAdaptation && !frozenSourcePlan ? { sourcingAdaptation } : {}) }) }
              if (attempt?.outputId && observedReview && wallpaperVerdict(observedReview) === 'reject') {
                const previous = this.deps.domain.authorizedImage(attempt.outputId, actor).image
                if (previous.parentImageVersionId !== source.id || previous.assetId !== source.assetId) throw new CuratorError('reference-unavailable', 'wallpaper-rework', 'The rejected output no longer belongs to this source image.')
                const provider = await (providerPromise ??= this.deps.vision(ctx.spec.config))
                if (provider.config.supportsMultiImage && provider.config.maxImages >= 2) input.images = [original, { imageVersionId: previous.id, digest: previous.blob.digest, mime: previous.blob.mime, bytes: await this.deps.files.read(previous.blob, ctx.signal), role: 'rejected-wallpaper' }]
                input.usage = { ...z.record(z.string(), z.unknown()).parse(input.usage), revisionTask: 'Correct the failed checks and issues from the last independent review in your new placement, protection regions and scene-specific editPrompt. Use the original as the fidelity reference. The rejected wallpaper illustrates the defects.' }
              }
              if (frozenSourcePlan) {
                const { placement: _placement, editPrompt: _editPrompt, ...observations } = wallpaperModelPlan(frozenSourcePlan)
                input.usage = toJson({ frozenSourcePlan: observations, outputLayout: wallpaperLayoutCoordinates(settings), previousReview: observedReview, revisionTask: 'Return only imageVersionId, editPrompt and reason. Describe the current visual correction briefly; exclude source coordinates, raster scale, past editing instructions and entity reclassification.' })
              }
              const observed = frozenSourcePlan
                ? { ...wallpaperModelPlan(frozenSourcePlan), ...await committed(item, 'planning', input, 'wallpaper-plan', wallpaperSourceReplanSchema.extend({ imageVersionId: z.literal(source.id) })) }
                : prompts.plan.version === 'wallpaper-plan-v9' || prompts.plan.version === 'wallpaper-plan-v10'
                ? wallpaperPreservationObservation(await committed(item, 'planning', input, 'wallpaper-plan', prompts.plan.version === 'wallpaper-plan-v10' ? wallpaperPreservationPlanSchema.safeExtend({ imageVersionId: z.literal(source.id) }).required({ backgroundBrief: true }) : wallpaperPreservationPlanSchema.safeExtend({ imageVersionId: z.literal(source.id) })))
                : (observeHandGestures || prompts.plan.version === 'wallpaper-plan-v8' && (wallpaperGenerativeRepair(settings) || settings.sourceIntentPolicy))
                ? await observeRoles(item, input, obsoleteComposition ? undefined : attempt?.plan)
                : await committed(item, 'planning', input, 'wallpaper-plan', wallpaperGenerativeRepair(settings) ? wallpaperRepairObservationPlanSchema : ['wallpaper-plan-v6', 'wallpaper-plan-v7'].includes(prompts.plan.version) ? wallpaperObservationPlanSchema.omit({ focalSubject: true }).required({ editPrompt: true }) : prompts.plan.version === 'wallpaper-plan-v4' || prompts.plan.version === 'wallpaper-plan-v5' ? wallpaperObservationPlanSchema.omit({ focalSubject: true }) : wallpaperPlanSchema.omit({ focalSubject: true }))
              if (await holdUnconfirmedFocalSubject(item, observed)) return
              if (!frozenSourcePlan && wallpaperGenerativeRepair(settings)) observed.regions = wallpaperObjectProtectionRegions(observed, settings)
              const retained = !frozenSourcePlan && !obsoleteComposition && (prompts.detail || decisionReplan) && attempt ? { ...observed, regions: retainWallpaperRegions(wallpaperGenerativeRepair(settings) && observed.objectRoles && !attempt.plan.objectRoles ? [] : wallpaperGenerativeRepair(settings) ? attempt.plan.regions.filter(region => region.role !== 'anchor') : attempt.plan.regions, observed.regions) } : observed
              if (!frozenSourcePlan && !obsoleteComposition && attempt?.plan.objectRoles && retained.objectRoles) retained.objectRoles = retainWallpaperObjectRoles(attempt.plan.objectRoles, retained.objectRoles)
              if (efficientSourceInspection && !frozenSourcePlan && retained.objectRoles?.some(object => object.role !== 'supporting' && object.sourceEdges.length)) {
                try { fitWallpaperPlacement(source.geometry, retained, settings, placementPolicy, [], settings.sourceIntentPolicy) }
                catch (error) {
                  if (!(error instanceof WallpaperFramingConflictError)) throw error
                  item.framingConflict = { version: 'source-framing-review-v1', observation: wallpaperFramingObservationSchema.parse(retained), diagnostics: error.diagnostics, resolution: 'blocked' }
                  await save(); continue
                }
              }
              const audited = verifyWholeOutline && !frozenSourcePlan ? await confirmSourceOutline(item, 'planning', source, original, retained, `${input.requestId}:source-outline`) : { plan: retained, unresolved: [], unreportedFrameEdges: [] as { entityId: string; edge: SourceEdgeTargets[number]['edge'] }[], overreportedFrameEdges: [] as { entityId: string; edge: SourceEdgeTargets[number]['edge'] }[] }
              if (audited.unresolved.length && audited.unreportedFrameEdges.length && !item.framingConflict && prompts.framing
                && settings.sourceIntentPolicy?.alignment === 'subject-fill-v1' && settings.sourceIntentPolicy.peripheralFrameAdaptation && retained.objectRoles) {
                const promotable = audited.unreportedFrameEdges.filter(({ entityId, edge }) => {
                  const object = retained.objectRoles?.find(candidate => candidate.entityId === entityId)
                  return !!object && object.role === 'primary' && object.safetyClass !== 'automobile' && !!object.sourceIntent && !object.sourceEdges.includes(edge)
                })
                if (promotable.length) {
                  const promotedRoles = retained.objectRoles.map(object => {
                    const added = promotable.filter(entry => entry.entityId === object.entityId).map(entry => entry.edge)
                    if (!added.length || !object.sourceIntent) return object
                    const left = added.includes('left') ? 0 : object.rect.x
                    const top = added.includes('top') ? 0 : object.rect.y
                    const right = added.includes('right') ? 1 : object.rect.x + object.rect.width
                    const bottom = added.includes('bottom') ? 1 : object.rect.y + object.rect.height
                    return { ...object, rect: { x: left, y: top, width: right - left, height: bottom - top },
                      sourceEdges: [...new Set([...object.sourceEdges, ...added])],
                      sourceIntent: { ...object.sourceIntent, visibility: 'frame-cropped' as const } }
                  })
                  const promotedObservation = wallpaperFramingObservationSchema.safeParse({ ...retained, objectRoles: promotedRoles,
                    regions: retained.regions.map(region => {
                      const updated = promotedRoles.find(object => object.entityId === region.entityId)
                      return updated ? { ...region, rect: updated.rect } : region
                    }) })
                  if (promotedObservation.success) {
                    item.framingConflict = { version: 'source-framing-review-v1', observation: promotedObservation.data,
                      diagnostics: { version: 'source-frame-observation-v1', edges: [...new Set(promotable.map(entry => entry.edge))], minimumScale: 0, limits: [] }, resolution: 'blocked' }
                    await save(); continue
                  }
                }
              }
              if (await holdUnconfirmedOutline(item, audited)) return
              const confirmed = audited.plan
              if (audited.overreportedFrameEdges.length && !attempt && !item.framingConflict && settings.sourceIntentPolicy && prompts.framing) {
                item.framingConflict = { version: 'source-framing-review-v1', observation: wallpaperFramingObservationSchema.parse(confirmed),
                  diagnostics: { version: 'source-frame-observation-v1', edges: [...new Set(audited.overreportedFrameEdges.map(row => row.edge))], minimumScale: 0, limits: [] }, resolution: 'blocked' }
                await save(); continue
              }
              const maskFramingEdges = wallpaperMaskFramingEdges(confirmed.objectRoles, item.sourceSegmentation?.identityVersion)
              if (!audited.unresolved.length && !attempt && !item.framingConflict && settings.sourceIntentPolicy?.version === 'source-intent-v2' && prompts.framing && (maskFramingEdges.length || confirmed.objectRoles?.some(object => object.role === 'primary' && object.sourceIntent?.framing === 'close-up' && object.sourceIntent.visibility === 'frame-cropped'))) {
                const observation = wallpaperFramingObservationSchema.parse(confirmed)
                const edges = [...new Set([...maskFramingEdges, ...wallpaperUnverifiedFramingEdges(observation, source.geometry, 2 * (settings.processing?.layoutInsetPixels ?? 0)).map(candidate => candidate.edge)])]
                if (edges.length) {
                  item.framingConflict = { version: 'source-framing-review-v1', observation, diagnostics: { version: 'source-frame-observation-v1', edges, minimumScale: 0, limits: [] }, resolution: 'blocked' }
                  await save(); continue
                }
              }
              let plan: WallpaperPlan, unresolved: SourceEdgeTargets
              const adaptations = verifySourceEdges ? frozenSourcePlan?.placement.adaptedSourceEdges : undefined
              try {
                const draft = wallpaperPlanSchema.parse({ ...confirmed, placement: daily ? fitDailyWallpaperPlacement(source.geometry, confirmed, settings) : !verifySourceEdges && 'placement' in confirmed ? confirmed.placement : fitWallpaperPlacement(source.geometry, confirmed, settings, placementPolicy, [], settings.sourceIntentPolicy, adaptations) })
                const verified = audited.unresolved.length ? { plan: draft, unresolved: audited.unresolved } : await verifySourcePlacement(item, 'planning', source, original, draft, `${input.requestId}:source-extrema`)
                plan = verified.plan; unresolved = verified.unresolved
              }
              catch (error) {
                if (!(error instanceof WallpaperFramingConflictError) || attempt?.generation || attempt?.outputId) throw error
                item.framingConflict = { version: 'source-framing-review-v1', observation: wallpaperFramingObservationSchema.parse(confirmed), diagnostics: error.diagnostics, resolution: 'blocked' }
                item.status = 'needs-review'; item.reason = 'source-framing-conflict'; item.failedStep = 'planning'; delete item.errorCode; await save(); continue
              }
              let geometry: ReturnType<typeof wallpaperGeometry> | undefined
              try { geometry = wallpaperGeometry(source.geometry, plan, settings, settings.sourceIntentPolicy) }
              catch (error) { if (!(error instanceof CuratorError && error.code === 'invalid-input' && error.stage === 'wallpaper-layout')) throw error }
              const hold = sourceEdgeHold(unresolved)
              attempt = { revision: (attempt?.revision ?? 0) + 1, createdAt: new Date().toISOString(), plan, ...hold, checks: [...(geometry?.checks ?? ['source-outside-canvas']), ...hold.checks], needsOutpaint: geometry?.needsOutpaint ?? false, compositionMode, ...(prompts.review.version === 'wallpaper-review-v4' ? { clarity: { status: 'pending' as const, reason: '' } } : {}), ...(attempt ? { retryFrom: attempt.review ? 'reviewing' as const : 'planning' as const, retryTarget: 'planning' as const } : {}) }
              item.attempts.push(attempt); delete item.reason; delete item.errorCode; delete item.failedStep
              if (unresolved.length) { item.status = 'needs-review'; item.reason = 'source-intent-unconfirmed'; item.failedStep = 'planning' }
              await save()
            }
            if (!attempt) throw new CuratorError('reference-unavailable', 'wallpaper-detail', 'The saved inspection has no matching source plan.')
            if (!inspecting && attempt.checks.includes('source-outside-canvas')) { if (settings.decision?.enabled && prompts.decision) { item.status = 'needs-review'; item.reason = 'source-outside-canvas'; await save(); if (!await decide(item, source, original)) return }; continue }
            if (inspecting || !daily && !wallpaperGenerativeRepair(settings) && prompts.detail && !wallpaperDecisionApproved(item, attempt) && !attempt.detailAnalysis && wallpaperPlanConcerns(attempt.plan).length) {
              const inspection: NonNullable<WallpaperItem['detailInspection']> = inspectionQueued() ? item.detailInspection! : {
                origin: detailOnly ? 'manual' : 'planning', status: 'queued', planRevision: attempt.revision, requestId: `${ctx.runId}:${item.imageVersionId}:detail:${attempt.revision}`, decisionRoundAtStart: item.decisions?.length ?? 0,
              }
              const detailPrompt = prompts.detail?.version === 'wallpaper-plan-detail-v4' || prompts.detail?.version === 'wallpaper-plan-detail-v5' ? prompts.detail : inspection.origin === 'decision' ? wallpaperPlanDetailPrompt : prompts.detail!
              if (inspection.planRevision !== attempt.revision || attempt.outputId || attempt.generation || attempt.generationOperation) throw new CuratorError('constraint-conflict', 'wallpaper-detail', 'The inspection cannot run after image production or against another plan revision.')
              item.detailInspection = inspection; item.status = 'planning'
              if (inspection.status === 'queued') await save()
              const concerns = wallpaperPlanConcerns(attempt.plan), nativeRect = wallpaperPlanDetailRect(attempt.plan), rect = inspection.rect ?? nativeRect, requestId = inspection.requestId
              inspection.status = 'running'; await save()
              const provider = await (providerPromise ??= this.deps.vision(ctx.spec.config))
              if (!rect || !provider.config.supportsMultiImage || provider.config.maxImages < 2) {
                inspection.status = 'unavailable'; inspection.reason = 'vision-detail-unavailable'
                attempt.detailAnalysis = { version: detailPrompt.version, requestId, outcome: 'unavailable' }; item.reason = inspection.reason; await save()
              } else {
                const rects = [rect]
                if (inspection.origin === 'decision' && nativeRect && provider.config.maxImages >= 3 && contentDigest(nativeRect) !== contentDigest(rect)) rects.push(nativeRect)
                const decision = inspection.decisionId ? item.decisions?.find(record => record.id === inspection.decisionId) : undefined
                const detailInput: VisionInput = { wallpaperPrompt: detailPrompt, requestId, taskBrief, rules: visualRules, images: [original], detailRegions: rects.map(rect => ({ imageVersionId: source.id, rect })), usage: toJson({ settings: requestSettings, protectedBounds: wallpaperProtectedBounds(settings), sourceGeometry: source.geometry, concerns, priorPlan: attempt.plan, frozenPlanInstructions: prompts.plan.text, ...(decision ? { inspection: { rect, reason: decision.reason, concernIds: decision.response?.action.kind === 'inspect_region' ? decision.response.action.concernIds : undefined } } : {}) }) }
                const detail = await committed(item, 'detail', detailInput, 'wallpaper-plan', prepared => wallpaperPlanDetailOutputSchema(source.id, concerns, prepared.images.filter(image => image.role === 'wallpaper-original-detail-only').map(image => image.imageVersionId), detailPrompt.version, wallpaperNativeDetails(prepared)))
                const resolved = resolveWallpaperPlanDetail(attempt.plan, detail, settings.sourceFrameRepair?.enabled)
                const detailAnalysis: NonNullable<WallpaperItem['attempts'][number]['detailAnalysis']> = { version: detailPrompt.version, requestId, outcome: resolved.outcome, ...('protectedSubjectExtent' in detail ? { protectedSubjectExtent: detail.protectedSubjectExtent.extent } : {}), ...('edgeRepair' in detail ? { edgeRepair: detail.edgeRepair } : {}), ...(detail.version === 'wallpaper-plan-detail-v5' ? { concerns: [...concerns, ...detail.findings.filter(finding => !concerns.some(concern => concern.id === finding.concernId)).map(finding => ({ id: finding.concernId, text: detail.observation.uncertainties[Number(finding.concernId.slice('observation:'.length))]! }))], findings: detail.findings, retainedUncertainties: resolved.retainedUncertainties } : {}) }
                if (resolved.outcome === 'resolved' || resolved.outcome === 'ready-for-edit') {
                  const observation = { ...resolved.observation, ...(resolved.observation.editPrompt ? {} : attempt.plan.editPrompt ? { editPrompt: attempt.plan.editPrompt } : {}) }
                  const repair = detailAnalysis.edgeRepair
                  const extensionEdges = repair?.classification === 'edge-continuation' ? repair.edges : []
                  const audited = verifyWholeOutline ? await confirmSourceOutline(item, 'detail', source, original, observation, `${requestId}:source-outline`) : { plan: observation, unresolved: [], blockingReason: undefined }
                  if (efficientSourceInspection && audited.unresolved.length) {
                    attempt.detailAnalysis = detailAnalysis; inspection.status = 'unresolved'; inspection.reason = audited.blockingReason ?? 'source-intent-unconfirmed'
                    await holdUnconfirmedOutline(item, audited); return
                  }
                  const draft = wallpaperPlanSchema.parse({ ...audited.plan, placement: fitWallpaperPlacement(source.geometry, audited.plan, settings, placementPolicy, extensionEdges, settings.sourceIntentPolicy) })
                  const { plan, unresolved } = audited.unresolved.length ? { plan: draft, unresolved: audited.unresolved } : inspectCrop ? await verifySourcePlacement(item, 'detail', source, original, draft, `${requestId}:source-extrema`, undefined, extensionEdges) : { plan: draft, unresolved: [] }
                  const geometry = wallpaperGeometry(source.geometry, plan, settings, settings.sourceIntentPolicy), hold = sourceEdgeHold(unresolved)
                  // Keep the inspection running until the verified replacement plan can be saved with its result.
                  attempt.detailAnalysis = detailAnalysis
                  attempt = { revision: attempt.revision + 1, createdAt: new Date().toISOString(), plan, ...hold, checks: [...geometry.checks, ...hold.checks], needsOutpaint: geometry.needsOutpaint, compositionMode, detailAnalysis, retryFrom: 'planning', retryTarget: 'planning', ...(attempt.clarity ? { clarity: { status: 'pending' as const, reason: '' } } : {}) }
                  item.attempts.push(attempt); delete item.reason
                  if (unresolved.length) { item.status = 'needs-review'; item.reason = 'source-intent-unconfirmed'; item.failedStep = 'planning' }
                } else {
                  attempt.detailAnalysis = detailAnalysis
                  item.reason = resolved.reason
                }
                inspection.status = resolved.outcome; inspection.reason = resolved.reason
                await save()
              }
            }
            await savePlanAnalysis(item, source, bytes, attempt)
            if (item.status === 'needs-review' && item.reason === 'source-intent-unconfirmed') return
            if (!wallpaperDecisionApproved(item, attempt) && (attempt.detailAnalysis?.outcome === 'unresolved' || attempt.detailAnalysis?.outcome === 'unavailable')) { item.status = 'needs-review'; item.reason ||= attempt.plan.uncertainties.join('；') || 'uncertain-subject'; await save(); if (await decide(item, source, original)) continue; return }
            if (attempt.detailAnalysis?.outcome === 'violated') {
              item.status = 'rejected'; await save()
              if (settings.decision?.enabled && attempt.detailAnalysis.protectedSubjectExtent === 'cut-off') return
              if (await decide(item, source, original)) continue
              return
            }
            if (attempt.plan.mode === 'uncertain' || attempt.checks.includes('uncertain-subject') || attempt.checks.includes('missing-protected-regions')) { item.status = 'needs-review'; item.reason = attempt.detailAnalysis && item.reason ? item.reason : attempt.plan.uncertainties.join('；') || 'uncertain-subject'; await save(); if (await decide(item, source, original)) continue; return }
            if (attempt.checks.length) continue
            item.status = reviewOnly ? 'reviewing' : 'rendering'; delete item.reason; delete item.errorCode; delete item.failedStep; await save()
            const previousReview = wallpaperAttemptReview(item.attempts.slice(0, -1).findLast(row => wallpaperAttemptReview(row)))
            const candidateBackgroundRepair = attempt.layoutCorrection?.version === 'candidate-subject-locked-v3' || attempt.layoutCorrection?.version === 'candidate-placement-v1' && previousReview?.checks.background.result === 'violated'
            if (settings.sourceIntentPolicy && attempt.layoutCorrection) throw new CuratorError('constraint-conflict', 'wallpaper-source-preservation', 'Source-intent processing requires the original reference and a complete generated canvas. Candidate pixel restoration is disabled.')
            const damagedObjects = attempt.plan.objectRoles?.filter(object => object.sourceIntent?.visibility === 'damaged') ?? []
            if (settings.sourceIntentPolicy && damagedObjects.length && (!wallpaperGenerativeRepair(settings) || damagedObjects.some(object => object.role === 'supporting' || object.sourceIntent?.framing !== 'whole'))) {
              item.status = 'needs-review'; item.reason = 'source-intent-repair-unconfirmed'; await save(); return
            }
            if (settings.sourceIntentPolicy && attempt.plan.objectRoles?.some(object => wallpaperSourceFocusRequired(object) && !object.sourceIntent?.layoutFocus)) { item.status = 'needs-review'; item.reason = 'source-layout-focus-required'; await save(); return }
            if (settings.sourceIntentPolicy && (attempt.plan.sourceMedium === 'uncertain' || attempt.plan.objectRoles?.some(object => object.role !== 'supporting' && (object.sourceIntent?.visibility === 'uncertain' || object.sourceIntent?.framing === 'uncertain' && (object.sourceEdges.length > 0 || object.sourceIntent.visibility === 'frame-cropped' || object.sourceIntent.visibility === 'damaged'))))) {
              item.status = 'needs-review'; item.reason = 'source-intent-unconfirmed'; await save(); return
            }
            const generatedCanvas = attempt.compositionMode === 'generated-canvas-v1'
            const previousBackgroundArtifacts = previousReview?.checks.background.result === 'violated' && 'modelIssues' in previousReview && 'actualLayout' in previousReview
              ? previousReview.modelIssues.filter(issue => issue.check === 'background' && issue.evidence?.kind === 'background-artifact' && issue.evidence.imageVersionId === previousReview.actualLayout.imageVersionId)
              : []
            const previousSeam = previousBackgroundArtifacts.find(issue => issue.code === 'collage-seam')?.evidence?.outputRect
            const previousBackground = previousSeam ?? previousBackgroundArtifacts[0]?.evidence?.outputRect
            const fullFrameTexture = wallpaperUsesFullFrameTexture(attempt.plan, source.geometry, settings)
            const adaptedEdges = attempt.plan.placement.adaptedSourceEdges
            const rebuildScene = !!adaptedEdges && (expansionPreviewPrompt?.version !== 'wallpaper-expansion-preview-placement-v8' || adaptedEdges.some(edge => edge.detail !== 'foliage-tip' && edge.detail !== 'portrait-shoulder-edge'))
              || !!previousSeam && attempt.retryTarget === 'rendering' && wallpaperGenerativeRepair(settings)
            const sourceLockedPreview = expansionPreviewPrompt && expansionPreviewPrompt.version !== 'wallpaper-expansion-preview-placement-v1'
              && (ctx.spec.fixed.completeCanvasInputPolicy !== 'positioned-master-v1' || !fullFrameTexture && !rebuildScene)
            const opaquePreview = sourceLockedPreview && ['wallpaper-expansion-preview-placement-v3', 'wallpaper-expansion-preview-placement-v4', 'wallpaper-expansion-preview-placement-v5', 'wallpaper-expansion-preview-placement-v6', 'wallpaper-expansion-preview-placement-v7', 'wallpaper-expansion-preview-placement-v8'].includes(expansionPreviewPrompt.version)
            const verifyPreviewSource = sourceLockedPreview && ['wallpaper-expansion-preview-placement-v6', 'wallpaper-expansion-preview-placement-v7', 'wallpaper-expansion-preview-placement-v8'].includes(expansionPreviewPrompt.version)
            const soleOriginal = ctx.spec.fixed.completeCanvasInputPolicy === 'sole-original-v1'
            const unmaskedRedraw = !expansionTest && completeCanvasPolicy && generatedCanvas && !attempt.layoutCorrection && (attempt.generationInput
              ? attempt.generationInput.version === 'wallpaper-edit-input-v7' || attempt.generationInput.version === 'wallpaper-edit-input-v4' && attempt.generationInput.references.length === 1 && attempt.generationInput.references[0]?.role === 'original'
              : !attempt.generation && (soleOriginal || fullFrameTexture || rebuildScene))
            const textureCanvas = unmaskedRedraw && fullFrameTexture
            const originalScene = unmaskedRedraw && !textureCanvas
            const reviewRedrawNative = originalScene && (!soleOriginal || rebuildScene ||
              previousReview && 'layoutChecks' in previousReview && previousReview.layoutChecks.some(check => check.startsWith('subject-center-drift:')))
            const positionedCanvas = completeCanvasPolicy && !unmaskedRedraw && (!attempt.generationInput || ['wallpaper-edit-input-v5', 'wallpaper-edit-input-v6', 'wallpaper-edit-input-v8', 'wallpaper-edit-input-v9', 'wallpaper-edit-input-v10'].includes(attempt.generationInput.version))
            const maskedCanvas = positionedCanvas && (attempt.generationInput ? ['wallpaper-edit-input-v6', 'wallpaper-edit-input-v8', 'wallpaper-edit-input-v9', 'wallpaper-edit-input-v10'].includes(attempt.generationInput.version) : expansionTest || daily || settings.sourceIntentPolicy?.version === 'source-intent-v2')
            const useCurrentReference = inspectCrop && (reviewOnly || recomposeOnly) && ctx.spec.input.reviewPolicy === 'current'
            if (useCurrentReference && attempt.reviewReferencePlan === undefined) {
              try {
                attempt.reviewReferencePlan = currentReviewReference(attempt.plan, source.geometry, settings)
              } catch (error) {
                if (!(error instanceof WallpaperFramingConflictError)) throw error
                // An impossible reference still permits inspection of the saved result's actual pixels.
                attempt.reviewReferencePlan = null
              }
              await save()
            }
            const referenceConflict = useCurrentReference && attempt.reviewReferencePlan === null
            if (referenceConflict && !reviewOnly) {
              item.status = 'needs-review'; item.reason = 'source-review-reference-conflict'; item.failedStep = 'reviewing'
              await save(); return
            }
            let rendered = await renderWallpaper(bytes, attempt.plan, settings, undefined, attempt.compositionMode, settings.sourceIntentPolicy)
            let editingBytes = bytes
            let editingSource = source
            const editingPlan = attempt.layoutCorrection?.plan ?? attempt.plan, editingGeometry = attempt.layoutCorrection ? settings : source.geometry
            const reference = useCurrentReference ? attempt.reviewReferencePlan : undefined
            const sourceLayout = sourceLayoutFor(reference ?? editingPlan, reference ? source.geometry : editingGeometry, settings, !referenceConflict)
            const sourceMeasurementContext: WallpaperSourceMeasurementContext | undefined = measureReviewSource && (reference ?? editingPlan).imageVersionId === source.id
              ? { sourceImageVersionId: source.id, sourceGeometry: source.geometry, placement: (reference ?? editingPlan).placement, objectRoles: (reference ?? editingPlan).objectRoles, ...(attempt.generationAlignment?.protectedSourceCorrelation !== undefined ? { protectedSourceCorrelation: attempt.generationAlignment.protectedSourceCorrelation } : {}) } : undefined
            const maskMeasurements = segmentedMeasurements(item, reference ?? editingPlan, original.digest)
            if (sourceMeasurementContext && maskMeasurements) sourceMeasurementContext.verifiedSourceMeasurements = maskMeasurements
            const priorCalibratedMeasurements = sourceMeasurementContext && !sourceMeasurementContext.verifiedSourceMeasurements
              ? wallpaperReusableCalibratedSourceMeasurements(
                item.attempts.slice(0, -1).map(row => {
                  const prior = wallpaperStoredSourceReviewV4Schema.safeParse(wallpaperAttemptReview(row))
                  return prior.success ? { status: prior.data.practicalReview?.sourceMeasurementStatus, measurements: prior.data.practicalReview?.sourceMeasurements } : {}
                }),
                source.id,
                source.geometry,
                (reference ?? editingPlan).objectRoles,
              )
              : undefined
            let deliveredSourceSeams: Awaited<ReturnType<typeof wallpaperGeneratedFrameSeams>> | undefined
            let sourceCalibrationRequested = false
            const applySourceReview = async (observation: unknown, comparisonLayout = sourceLayout) => {
              if (sourceMeasurementContext && attempt.generationAlignment?.protectedSourceCorrelation !== undefined) {
                sourceMeasurementContext.protectedSourceCorrelation = attempt.generationAlignment.protectedSourceCorrelation
              }
              const effectiveSourceMeasurementContext = sourceMeasurementContext && !sourceMeasurementContext.verifiedSourceMeasurements && priorCalibratedMeasurements
                ? { ...sourceMeasurementContext, verifiedSourceMeasurements: priorCalibratedMeasurements }
                : sourceMeasurementContext
              const parsed = wallpaperPracticalReviewSchema.safeParse(observation)
              const copiedSourceIds = effectiveSourceMeasurementContext && !effectiveSourceMeasurementContext.verifiedSourceMeasurements && parsed.success && parsed.data.protocol === 'practical-v2' && parsed.data.sourceMeasurements
                ? wallpaperReviewCopiedActualLayout(parsed.data.sourceMeasurements, parsed.data.actualLayout.regions, effectiveSourceMeasurementContext.sourceGeometry, effectiveSourceMeasurementContext.placement, settings)
                : new Set<string>()
              const sanitizedObservation = copiedSourceIds.size && parsed.success && parsed.data.protocol === 'practical-v2' && parsed.data.sourceMeasurements
                ? { ...parsed.data, sourceMeasurements: { ...parsed.data.sourceMeasurements, measurements: parsed.data.sourceMeasurements.measurements.map(row =>
                  copiedSourceIds.has(row.entityId) ? { entityId: row.entityId, result: 'unknown' as const, reason: '复审模型误将成品坐标复制为原图坐标，转由原生原图裁片独立校准。' } : row) } }
                : observation
              const apply = (): NonNullable<WallpaperItem['attempts'][number]['review']> => {
                const reviewed = applyWallpaperSourceReview(sanitizedObservation, wallpaperSubjectRepairAuthorized(attempt, settings), settings, comparisonLayout, undefined, effectiveSourceMeasurementContext)
                if (!deliveredSourceSeams) return reviewed
                const sourceReview = wallpaperStoredSourceReviewV4Schema.safeParse(reviewed)
                return sourceReview.success ? applyWallpaperSourceSeams(sourceReview.data, deliveredSourceSeams, 'generated-canvas') : reviewed
              }
              let reviewed = apply()
              const deliveredReview = resizeOnly && attempt.needsOutpaint && deliveredSourceSeams === undefined ? wallpaperStoredSourceReviewV4Schema.safeParse(reviewed) : undefined
              if (deliveredReview?.success) {
                const image = this.deps.domain.authorizedImage(deliveredReview.data.actualLayout.imageVersionId, actor).image
                deliveredSourceSeams = await wallpaperGeneratedFrameSeams(await this.deps.files.read(image.blob, ctx.signal), rendered.geometry.target, settings, image.geometry,
                  sourceEdgeContinuation.targets.filter(target => target.disposition === 'interior').map(target => target.edge), settings)
                reviewed = apply()
              }
              if (ctx.spec.fixed.actionPartMeasurement === 'paired-crops-v1' && parsed.success && parsed.data.protocol === 'practical-v2'
                && sourceMeasurementContext && comparisonLayout && 'reviewVersion' in reviewed && reviewed.reviewVersion === 'wallpaper-review-source-v4') {
                const targets = wallpaperActionPartMeasurementTargets(attempt.plan, reviewed, source.geometry, settings)
                if (targets !== undefined) {
                  const unresolved = () => {
                    const held = holdUnconfirmedBoundary(reviewed, '动作部位的原图与成品范围尚未配对确认，已保留成品；确认同一范围后再判断是否需要扩图。')
                    return { ...held, ...(held.practicalReview ? { practicalReview: { ...held.practicalReview, sourceMeasurementStatus: 'unknown' as const } } : {}) }
                  }
                  const provider = await (providerPromise ??= this.deps.vision(ctx.spec.config))
                  if (!targets.length || targets.length !== reviewed.layoutChecks.length || !provider.config.supportsMultiImage || provider.config.maxImages < 2 + targets.length * 2) return unresolved()
                  const candidate = this.deps.domain.authorizedImage(reviewed.actualLayout.imageVersionId, actor).image
                  const pendingReviews = state.items.filter(row => row !== item && pending(row)).length
                  const requestId = `${ctx.runId}:${item.imageVersionId}:review:${attempt.revision}:paired-action-parts:${candidate.id}:layout-confirm`
                  const local: VisionInput = { requestId, taskBrief, rules: visualRules, ...(settings.processing ? { reasoningEffort: settings.processing.criticalReasoningEffort } : {}),
                    wallpaperPrompt: { version: 'wallpaper-action-part-measure-v1', text: wallpaperActionPartMeasurementInstruction },
                    images: [original, { imageVersionId: candidate.id, digest: candidate.blob.digest, mime: candidate.blob.mime, bytes: await this.deps.files.read(candidate.blob, ctx.signal), role: 'actual-wallpaper' }],
                    detailRegions: targets.flatMap(target => [{ imageVersionId: source.id, rect: target.sourceRect }, { imageVersionId: candidate.id, rect: target.outputRect }]),
                    usage: toJson({ targets: targets.map(({ sourceRect: _source, outputRect: _output, ...scope }) => scope) }) }
                  const pairs: ReturnType<typeof wallpaperActionPartMeasurementSchema>['pairs'] = []
                  try {
                    const evidence = await committed(item, 'reviewing', local, 'wallpaper-review', prepared => {
                      const bound = wallpaperActionPartMeasurementSchema(prepared, targets, source.id, candidate.id)
                      pairs.splice(0, pairs.length, ...bound.pairs)
                      return bound.schema
                    }, { visionCeiling: (ctx.ledger.visionLimit() ?? Infinity) - pendingReviews })
                    const calibrated = applyWallpaperActionPartMeasurements(parsed.data, evidence, pairs, settings, comparisonLayout, effectiveSourceMeasurementContext!, wallpaperSubjectRepairAuthorized(attempt, settings), requestId)
                    if (!calibrated || calibrated.practicalReview?.sourceMeasurementStatus === 'unknown') return unresolved()
                    return deliveredSourceSeams ? applyWallpaperSourceSeams(calibrated, deliveredSourceSeams, 'generated-canvas') : calibrated
                  } catch (error) {
                    if (!(error instanceof CuratorError && error.code === 'budget-exhausted') && !(error instanceof MediaError && ['vision-detail-unavailable', 'vision-image-too-large', 'vision-invalid-output', 'vision-output-truncated'].includes(error.code))) throw error
                    return unresolved()
                  }
                }
              }
              if (sourceCalibrationRequested || settings.processing?.sourceInspection?.version !== 'risk-guided-v2' || !sourceMeasurementContext
                || !('practicalReview' in reviewed) || reviewed.practicalReview?.sourceMeasurementStatus !== 'unknown'
                || !parsed.success || parsed.data.protocol !== 'practical-v2' || !parsed.data.sourceMeasurements) return reviewed
              sourceCalibrationRequested = true
              const evidence = parsed.data.sourceMeasurements
              const objects = sourceMeasurementContext.objectRoles
              if (!objects || evidence.sourceImageVersionId !== source.id || objects.filter(object => object.role !== 'supporting').length !== evidence.measurements.length
                || evidence.measurements.some(row => !objects.some(object => object.role !== 'supporting' && object.entityId === row.entityId))) return reviewed
              const visualPass = reviewed.sourceCorrespondence.result === 'satisfied'
                && !parsed.data.defects.some(defect => defect.severity === 'major' && defect.kind !== 'layout')
                && parsed.data.uncertainties.length === 0
              const agreesWithPlan = evidence.measurements.every(row => {
                if (row.result !== 'measured') return false
                const prior = objects.find(object => object.role !== 'supporting' && object.entityId === row.entityId)
                if (!prior) return false
                return Math.abs(row.rect.x - prior.rect.x) <= 0.05
                  && Math.abs(row.rect.y - prior.rect.y) <= 0.05
                  && Math.abs((row.rect.x + row.rect.width) - (prior.rect.x + prior.rect.width)) <= 0.05
                  && Math.abs((row.rect.y + row.rect.height) - (prior.rect.y + prior.rect.height)) <= 0.05
              })
              if (visualPass && !copiedSourceIds.size && agreesWithPlan) {
                const priorVerified = sourceMeasurementContext.verifiedSourceMeasurements
                sourceMeasurementContext.verifiedSourceMeasurements = {
                  sourceImageVersionId: source.id,
                  measurements: objects.filter(object => object.role !== 'supporting').map(object => ({
                    entityId: object.entityId, result: 'measured' as const, rect: object.rect,
                    reason: '视觉保真已通过，沿用规划阶段已确认的原图轮廓进行尺寸对照。',
                  })),
                }
                const fastChecked = apply()
                if ('layoutChecks' in fastChecked && fastChecked.layoutChecks.length === 0 && fastChecked.checks.protection.result === 'satisfied') {
                  return fastChecked
                }
                if (priorVerified === undefined) delete sourceMeasurementContext.verifiedSourceMeasurements
                else sourceMeasurementContext.verifiedSourceMeasurements = priorVerified
              }
              const reviewMeasuredRoles: { entityId: string; rect: WallpaperPlan['regions'][number]['rect'] }[] = []
              const containedReviewIds = new Set<string>()
              const roles = objects.map(object => {
                const row = evidence.measurements.find(row => row.entityId === object.entityId)
                if (row?.result !== 'measured' || copiedSourceIds.has(object.entityId)) return object
                const frame = attempt.plan.placement.adaptedSourceEdges?.filter(edge => edge.entityId === object.entityId && object.sourceEdges.includes(edge.edge)).map(edge => edge.edge) ?? []
                const x = frame.includes('left') ? 0 : row.rect.x, y = frame.includes('top') ? 0 : row.rect.y
                const rect = { x, y, width: (frame.includes('right') ? 1 : row.rect.x + row.rect.width) - x,
                  height: (frame.includes('bottom') ? 1 : row.rect.y + row.rect.height) - y }
                reviewMeasuredRoles.push({ entityId: object.entityId, rect })
                if (wallpaperSourceRectContained(object.rect, rect, source.geometry)
                  && rect.width >= object.rect.width * 0.35 && rect.height >= object.rect.height * 0.35) {
                  containedReviewIds.add(object.entityId)
                }
                return { ...object, rect }
              })
              const allReusable = settings.processing.sourceEdgeEvidenceReuse === 'confirmed-sides-v2'
                ? wallpaperReusableSourceEndpoints({ imageVersionId: source.id, objectRoles: roles }, original.digest, confirmedSourceSides.get(source.id) ?? []) : []
              const unknownReviewIds = new Set(evidence.measurements.filter(row => row.result === 'unknown').map(row => row.entityId))
              const reusable = wallpaperCalibrationReusableEndpoints(allReusable, reviewMeasuredRoles, unknownReviewIds)
              const calibratedRoles = roles.map(object => {
                if (containedReviewIds.has(object.entityId)) return object
                const endpoints = reusable.filter(endpoint => endpoint.entityId === object.entityId)
                if (!endpoints.length) return object
                const point = (edge: SourceEdgeTargets[number]['edge'], fallback: number) => endpoints.find(endpoint => endpoint.edge === edge)?.coordinate ?? fallback
                const x = point('left', object.rect.x), y = point('top', object.rect.y)
                return { ...object, rect: { x, y, width: point('right', object.rect.x + object.rect.width) - x, height: point('bottom', object.rect.y + object.rect.height) - y } }
              })
              if (calibratedRoles.some(object => object.rect.width <= 0 || object.rect.height <= 0)) return reviewed
              const candidate = { ...attempt.plan, objectRoles: calibratedRoles, regions: attempt.plan.regions.map(region => {
                const object = calibratedRoles.find(object => object.entityId === region.entityId)
                return object ? { ...region, rect: object.rect } : region
              }) }
              // Native source-only receipts correct comparison geometry; generation protection and placement stay frozen.
              const targets = wallpaperSourceOutlineTargets(candidate, true, { source: source.geometry, marginPixels: settings.processing.sourceInspection.edgeMarginPixels,
                ...(settings.processing.sourceInspectionCoverage ? { coverage: settings.processing.sourceInspectionCoverage } : {}) })
                .filter(target => !containedReviewIds.has(target.entityId) && !reusable.some(endpoint => endpoint.entityId === target.entityId && endpoint.edge === target.edge))
              const audited = targets.length ? await confirmSourceOutline(item, 'detail', source, original, candidate, `${ctx.runId}:${item.imageVersionId}:source-calibration:${attempt.revision}`,
                targets, attempt.plan.placement.adaptedSourceEdges, 'complete') : { plan: candidate, unresolved: [], blockingReason: undefined }
              const overlapRatio = (a: WallpaperPlan['regions'][number]['rect'], b: WallpaperPlan['regions'][number]['rect']) => {
                const iw = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x))
                const ih = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y))
                const minArea = Math.min(a.width * a.height, b.width * b.height)
                return minArea > 0 ? (iw * ih) / minArea : 0
              }
              const sanitizeCalibratedRoles = (nextRoles: NonNullable<WallpaperPlan['objectRoles']>) => {
                const protectedPrior = objects.filter(object => object.role !== 'supporting')
                const guarded = nextRoles.map(object => {
                  if (object.role === 'supporting' || containedReviewIds.has(object.entityId)) return object
                  const prior = objects.find(candidate => candidate.entityId === object.entityId)
                  if (!prior) return object
                  const wRatio = object.rect.width / prior.rect.width, hRatio = object.rect.height / prior.rect.height
                  if (wRatio < 0.5 || wRatio > 1.6 || hRatio < 0.5 || hRatio > 1.6) return prior
                  return object
                })
                const protectedGuarded = guarded.filter(object => object.role !== 'supporting')
                for (let i = 0; i < protectedGuarded.length; i++) for (let j = i + 1; j < protectedGuarded.length; j++) {
                  const first = protectedGuarded[i]!, second = protectedGuarded[j]!
                  const priorFirst = protectedPrior.find(object => object.entityId === first.entityId)
                  const priorSecond = protectedPrior.find(object => object.entityId === second.entityId)
                  if (priorFirst && priorSecond && overlapRatio(priorFirst.rect, priorSecond.rect) < 0.15 && overlapRatio(first.rect, second.rect) > 0.4) {
                    return objects
                  }
                }
                return guarded
              }
              if (audited.blockingReason || audited.unresolved.length) {
                if (!visualPass) return reviewed
                const priorVerified = sourceMeasurementContext.verifiedSourceMeasurements
                sourceMeasurementContext.verifiedSourceMeasurements = { sourceImageVersionId: source.id, measurements: objects.filter(object => object.role !== 'supporting').map(object => ({
                  entityId: object.entityId, result: 'measured' as const, rect: object.rect, reason: '局部原图校准未决且视觉保真已通过，沿用已确认原图轮廓作为尺寸对照。',
                })) }
                const fallback = apply()
                if ('practicalReview' in fallback && (fallback.practicalReview?.sourceMeasurementStatus === 'unknown'
                  || fallback.layoutWarnings.some(warning => warning.startsWith('subject-aspect-changed:') || warning.startsWith('subject-too-small:')))) {
                  if (priorVerified === undefined) delete sourceMeasurementContext.verifiedSourceMeasurements
                  else sourceMeasurementContext.verifiedSourceMeasurements = priorVerified
                  return reviewed
                }
                return fallback
              }
              const safeRoles = sanitizeCalibratedRoles(audited.plan.objectRoles)
              const priorRoles = sourceMeasurementContext.objectRoles, priorVerified = sourceMeasurementContext.verifiedSourceMeasurements
              sourceMeasurementContext.objectRoles = safeRoles
              sourceMeasurementContext.verifiedSourceMeasurements = { sourceImageVersionId: source.id, measurements: safeRoles.filter(object => object.role !== 'supporting').map(object => {
                const rawReason = containedReviewIds.has(object.entityId)
                  ? '已保留复审独立原图测量（位于原图保护范围内）。'
                  : `已通过独立原图原生裁片逐边核验。${reusable.filter(endpoint => endpoint.entityId === object.entityId).map(endpoint => `${endpoint.edge}: ${endpoint.sourceRequestId}`).join('；')}`
                const reason = rawReason.length > 4000 ? `${rawReason.slice(0, 3999)}…` : rawReason
                return { entityId: object.entityId, result: 'measured' as const, rect: object.rect, reason }
              }) }
              const calibrated = apply()
              if ('practicalReview' in calibrated && calibrated.practicalReview?.sourceMeasurementStatus === 'unknown') {
                if (priorRoles === undefined) delete sourceMeasurementContext.objectRoles
                else sourceMeasurementContext.objectRoles = priorRoles
                if (visualPass) {
                  sourceMeasurementContext.verifiedSourceMeasurements = { sourceImageVersionId: source.id, measurements: objects.filter(object => object.role !== 'supporting').map(object => ({
                    entityId: object.entityId, result: 'measured' as const, rect: object.rect, reason: '校准投影边界未决且视觉保真已通过，沿用已确认原图轮廓作为尺寸对照。',
                  })) }
                  const fallback = apply()
                  if ('practicalReview' in fallback && fallback.practicalReview?.sourceMeasurementStatus !== 'unknown'
                    && !fallback.layoutWarnings.some(warning => warning.startsWith('subject-aspect-changed:') || warning.startsWith('subject-too-small:'))) {
                    return fallback
                  }
                }
                if (priorVerified === undefined) delete sourceMeasurementContext.verifiedSourceMeasurements
                else sourceMeasurementContext.verifiedSourceMeasurements = priorVerified
                return reviewed
              }
              return calibrated
            }
            const sourceEdgeContinuation = wallpaperSourceContinuationContext(reference ?? editingPlan, settings, reference ? source.geometry : editingGeometry, sourceLayout)
            const adaptedSourceReview = sourceEdgeContinuation.adaptedSourceEdges ? { sourceEdgeContinuation } : {}
            const boundaryReviewPrompt = sourceEdgeContinuation.adaptedSourceEdges ? `${wallpaperBoundaryReviewPrompt}\n${wallpaperPeripheralFrameReviewInstructions}` : wallpaperBoundaryReviewPrompt
            const useAdaptedFramingGuide = ctx.spec.fixed.adaptedFramingReviewGuide === 'same-pixels-v1' && !!sourceEdgeContinuation.adaptedSourceEdges
            const addAdaptedFramingGuide = async (input: VisionInput, guide: ImageVersion, provider: StructuredVisionProvider) => {
              if (!useAdaptedFramingGuide || !provider.config.supportsMultiImage || provider.config.maxImages <= input.images.length || !input.wallpaperPrompt) return
              input.images = [...input.images, { imageVersionId: guide.id, digest: guide.blob.digest, mime: guide.blob.mime, bytes: await this.deps.files.read(guide.blob, ctx.signal), role: 'wallpaper-layout-only' }]
              input.wallpaperPrompt = { ...input.wallpaperPrompt, text: `${input.wallpaperPrompt.text}\n${adaptedFramingGuideInstruction}` }
            }
            if (attempt.layoutCorrection) {
              const candidate = this.deps.domain.authorizedImage(editingPlan.imageVersionId, actor).image
              if (candidate.parentImageVersionId !== source.id || candidate.assetId !== source.assetId || candidate.geometry.width !== settings.width || candidate.geometry.height !== settings.height) throw new CuratorError('reference-unavailable', 'wallpaper-edit', 'The saved complete candidate does not belong to this original and frozen canvas.')
              editingBytes = await this.deps.files.read(candidate.blob, ctx.signal)
              editingSource = candidate
              rendered = await renderWallpaper(editingBytes, editingPlan, candidateBackgroundRepair ? { ...settings, backgroundContextPixels: 0, backgroundTransitionPixels: 0 } : settings, undefined, candidateBackgroundRepair ? 'protected-context-v2' : 'generated-canvas-v1')
            }
            if (!attempt.layoutCorrection && prompts.outpaint.version === 'wallpaper-outpaint-v5' && attempt.retryFrom === 'reviewing' && attempt.retryTarget === 'rendering' && !attempt.generation && !attempt.canvasId) {
              const rejected = item.attempts.slice(0, -1).findLast(row => row.outputId && row.review)
              if (rejected?.outputId && contentDigest({ placement: rejected.plan.placement, regions: rejected.plan.regions }) === contentDigest({ placement: attempt.plan.placement, regions: attempt.plan.regions })) {
                const previous = this.deps.domain.authorizedImage(rejected.outputId, actor).image
                if (previous.parentImageVersionId !== source.id || previous.assetId !== source.assetId) throw new CuratorError('reference-unavailable', 'wallpaper-edit', 'The rejected editing canvas does not belong to this original.')
                rendered = await renderWallpaper(bytes, attempt.plan, settings, await this.deps.files.read(previous.blob, ctx.signal), attempt.compositionMode)
              }
            }
            const needsRepair = wallpaperSourceRepairNeeded(attempt.plan, settings) || wallpaperGenerativeRepair(settings) && attempt.retryTarget === 'rendering'
            const clockSkyPolicy = settings.processing?.clockSkyTone
            let clockWhiteSky: ClockWhiteSkyMeasurement | undefined
            if (clockSkyPolicy && !attempt.outputId) {
              const skySemanticContext = [
                editingPlan.subject,
                editingPlan.anchors,
                editingPlan.editPrompt,
                editingPlan.reason,
                item.preparation?.expansion?.backgroundBrief?.setting,
                item.preparation?.expansion?.backgroundBrief?.light,
                item.preparation?.expansion?.backgroundBrief?.palette,
              ].filter((part): part is string => typeof part === 'string' && part.length > 0).join(' ')
              clockWhiteSky = await measureClockWhiteSky(
                await sharp(rendered.image).flatten({ background: { r: 128, g: 128, b: 128 } }).png().toBuffer(),
                editingPlan.imageVersionId,
                settings,
                clockSkyPolicy,
                skySemanticContext,
              )
            }
            const whiteSkyTriggered = clockWhiteSky?.triggered === true
            const needsSkyOnlyEdit = whiteSkyTriggered && !rendered.geometry.needsOutpaint && !needsRepair && !!settings.imageModel
            const needsGeneration = rendered.geometry.needsOutpaint || needsRepair || needsSkyOnlyEdit
            if (attempt.needsOutpaint !== needsGeneration) { attempt.needsOutpaint = needsGeneration; await save() }
            if (!completeCanvasPolicy && wallpaperGenerativeRepair(settings) && !attempt.outputId) {
              const clockPolicy = settings.processing?.clockContrast
              const priorReview = item.attempts.findLast(row => row.review)?.review
              const clockBackgroundNeedsEdit = whiteSkyTriggered || (!!clockPolicy && !priorReview && (await wallpaperClockContrast(
                await sharp(rendered.image).flatten({ background: { r: 128, g: 128, b: 128 } }).png().toBuffer(),
                editingPlan.imageVersionId, settings, clockPolicy,
              )).readableFraction < clockPolicy.minimumReadableFraction)
              rendered.mask = await wallpaperRepairMask(rendered.mask, editingPlan, settings, item.attempts, editingGeometry, clockBackgroundNeedsEdit)
            }
            if (sourceLockedPreview && !attempt.outputId && (whiteSkyTriggered || expansionPreviewPrompt.version === 'wallpaper-expansion-preview-placement-v8' && !attempt.layoutCorrection && sourceEdgeContinuation.targets.some(target => target.disposition === 'interior'))) {
              rendered.mask = await wallpaperRepairMask(rendered.mask, editingPlan, settings, [], editingGeometry, whiteSkyTriggered)
            }
            const canvasPixels = positionedCanvas ? await sharp(rendered.image).flatten({ background: { r: 128, g: 128, b: 128 } }).png().toBuffer() : rendered.image
            const plannedGuide = positionedCanvas ? await wallpaperOverlays(canvasPixels, rendered.geometry, settings) : undefined
            const archivedOriginal = item.download?.originalBlob ?? this.deps.domain.require('asset', source.assetId).originalBlob
            const saveMask = !soleOriginal || !unmaskedRedraw
            let referenceCanvas: ImageVersion
            if (!attempt.canvasId || saveMask && !attempt.maskId || !attempt.analysisId || positionedCanvas && !attempt.generationInput && !preparation) {
              // Reuse admitted source bytes; lossless normalization can be larger than the external upload limit.
              const referenceBlob = attempt.layoutCorrection ? editingSource.blob : archivedOriginal ?? source.blob
              const canvasImage = completeCanvasPolicy && !positionedCanvas ? this.artifactImage(source, { blob: referenceBlob, geometry: editingSource.geometry }, ctx, 'seed', item, attempt.revision) : undefined
              const canvas = canvasImage ? { image: canvasImage, records: [canvasImage] } : await this.artifact(source, canvasPixels, ctx, 'seed', item, attempt.revision)
              const mask = saveMask ? await this.artifact(source, rendered.mask, ctx, 'mask', item, attempt.revision) : undefined
              const marked = plannedGuide ?? await wallpaperOverlays(rendered.image, generatedCanvas ? { ...rendered.geometry, regions: [] } : rendered.geometry, settings), analysis = await this.artifact(source, marked.analysis, ctx, 'analysis', item, attempt.revision)
              attempt.canvasId = canvas.image.id; if (mask) attempt.maskId = mask.image.id
              attempt.layoutAnalysisId = positionedCanvas ? analysis.image.id : attempt.layoutAnalysisId ?? analysis.image.id; attempt.analysisId = analysis.image.id
              await save([...canvas.records, ...(mask?.records ?? []), ...analysis.records])
              referenceCanvas = canvas.image
            } else referenceCanvas = this.deps.domain.require('imageVersion', attempt.canvasId)
            if (preparation && item.preparation && !attempt.generationOperation && !attempt.generation) {
              const safeSource = preparationSafetySource(source.geometry, rendered.geometry, settings.safe)
              if (!await preparation.confirmCriticalSafety({ ...ctx, imageIndex: state.items.indexOf(item) + 1 }, item, source, bytes, settings, safeSource, save)) {
                item.status = 'needs-review'; item.reason = item.preparation.summary ?? 'critical-safety-unconfirmed'; item.failedStep = 'planning'; await save(); return
              }
              item.status = 'rendering'
            }
            if (attempt.needsOutpaint && !attempt.outputId) {
              if (!attempt.generationInput && !attempt.generationOperation && !attempt.generation) {
                const holds = wallpaperSupportingStructureHold(editingPlan, editingGeometry, settings)
                if (holds.length) {
                  const code = holds.some(finding => finding.reason === 'source-evidence-unconfirmed') ? 'source-supporting-structure-unconfirmed' : 'source-supporting-completion-not-authorized'
                  item.status = 'needs-review'; item.reason = `${code}:${[...new Set(holds.map(finding => finding.name))].join('、')}`; item.failedStep = 'rendering'
                  await save(); return
                }
              }
              if (item.preparation && !attempt.generationOperation && !attempt.generation) {
                const previous = reusablePreparationPreview(this.deps.domain, preparationHistory().filter(run =>
                  contentDigest(specOf(run).fixed.expansionPreviewPrompt ?? null) === contentDigest(ctx.spec.fixed.expansionPreviewPrompt ?? null)), actor, source, settings, attempt)
                if (previous) {
                  const previewBytes = await this.deps.files.read(previous.image.blob, ctx.signal)
                  item.preparation.historicalPreview = { runId: previous.runId, imageVersionId: previous.image.id, generationId: previous.generationId }
                  await saveExpansionPreview(source, previewBytes, item, attempt, 'expansion')
                  return
                }
                if (!settings.imageModel || state.items.some(row => row.edits > 0)) {
                  item.preparation.phase = 'waiting-generation'
                  item.status = 'needs-review'; item.reason = settings.imageModel ? 'preparation-batch-generation-limit' : 'preparation-generation-route-required'
                  await save(); return
                }
              }
              if (!this.deps.llm || !this.deps.attachments || typeof this.deps.llm.startImageGeneration !== 'function' || !settings.imageModel) { item.status = 'needs-review'; item.reason = 'image-capability-unavailable'; await save(); return }
              if (ctx.spec.fixed.previewCompletion === true && !attempt.generation) throw new CuratorError('constraint-conflict', 'wallpaper-edit', 'Preview completion requires its saved image receipt and cannot request another image.')
              if (!attempt.generation) {
                const imageLlm = this.deps.llm
                imageRouteReady ??= (async () => {
                  const sources = await imageLlm.listImageSources(settings.imageProvider)
                  const selected = settings.imageSourceId ? sources.find(source => source.id === settings.imageSourceId) : undefined
                  if (settings.imageSourceId && (!selected?.available || selected.modelError)) throw new CuratorError('configuration-required', 'wallpaper-image-route', `The selected image account is unavailable${selected?.modelError ? ` (${selected.modelError})` : ''}.`, { suggestedAction: 'Choose an available image account in the task configuration. Saved originals and passed results remain available.' })
                  const models = selected?.models ?? await imageLlm.listImageModels(settings.imageProvider)
                  if (!models.some(model => model.id === settings.imageModel)) throw new CuratorError('configuration-required', 'wallpaper-image-route', `Image model ${settings.imageModel} is unavailable for the selected account.`, { suggestedAction: 'Choose a model advertised by that account; image sources are never switched automatically.' })
                })()
                await imageRouteReady
                if (wallpaperGenerativeRepair(settings) && wallpaperRepairWithoutProgress(item, settings)) { item.status = 'needs-review'; item.reason = 'repeated-repair-without-progress'; await save(); return }
                if (recomposeOnly) throw new CuratorError('reference-unavailable', 'wallpaper-recompose', 'The saved image-generation receipt is unavailable; recomposition cannot request a new image.')
                if (!attempt.editReserved && wallpaperContentEditCount(item) >= settings.maxEditsPerImage) { item.status = 'needs-review'; item.reason = 'edit-limit'; await save(); return }
                ctx.signal.throwIfAborted()
                const canvasOnlyReferences = promptPreparation?.version === 'style-brief-v3'
                const includeOriginalReference = (attempt.generationInput ? attempt.generationInput.references.some(reference => reference.role === 'original') : promptPreparation?.enabled === true && promptPreparation.includeOriginalReference && !canvasOnlyReferences)
                const normalizedReference = plannedGuide ? await sharp(bytes).png().toBuffer() : undefined
                const originalReference = archivedOriginal ?? source.blob
                const priorCanvasReview = previousReview && 'reviewVersion' in previousReview && previousReview.reviewVersion === 'wallpaper-review-source-v4' ? previousReview : undefined
                const keepSeamRetryPlacement = scenePlacementRule && priorCanvasReview?.checks.protection.result === 'satisfied'
                  && priorCanvasReview.issues.length > 0 && priorCanvasReview.issues.every(issue => issue.code === 'collage-seam')
                const rejectedLayout = originalScene && priorCanvasReview && (priorCanvasReview.layoutChecks.length || keepSeamRetryPlacement)
                  ? { checks: priorCanvasReview.layoutChecks, actualCore: priorCanvasReview.actualLayout.regions.flatMap(region => {
                    if (region.scope !== 'core' || region.role === 'anchor' || scenePlacementRule && !expansionReview && region.role !== 'subject') return []
                    return [{ name: region.name, entityId: region.entityId, role: region.role, ...(expansionReview ? { outline: region.rect } : {}), rect: scenePlacementRule && sourceLayout && !sourceLayout.reviewWholeSubjects && region.role === 'subject'
                      && region.safetyClass !== 'automobile' && editingPlan.objectRoles?.find(object => object.entityId === region.entityId)?.safetyClass !== 'automobile'
                      ? region.layoutFocus ?? region.rect : region.rect }]
                  }) }
                  : undefined
                const sceneLayout = originalScene ? wallpaperPositionedLayout(editingPlan, editingGeometry, settings, sourceLayout) : undefined
                const groupGuide = sceneLayout && scenePlacementRule === 'focal-target-v3' && !previousSeam && (!attempt.generationInput || attempt.generationInput.version === 'wallpaper-edit-input-v7')
                  ? await wallpaperStackedGroupGuide(editingPlan, settings, sceneLayout, rejectedLayout) : undefined
                if (attempt.generationInput?.version === 'wallpaper-edit-input-v7' && !groupGuide) throw new CuratorError('operation-conflict', 'wallpaper-edit', 'The saved group guide cannot be recovered from the frozen observations.')
                const priorAspectFailure = item.attempts.slice(0, -1).findLast(row => row.generationFramingFailure)?.generationFramingFailure
                const includeAppearanceReferences = (expansionPreviewPrompt?.version === 'wallpaper-expansion-preview-placement-v7' || expansionPreviewPrompt?.version === 'wallpaper-expansion-preview-placement-v8') && (editingPlan.placement.scale >= 0.75 || editingPlan.mode !== 'group')
                const preparedInputs = sourceLockedPreview ? [{ data: canvasPixels, mediaType: 'image/png' as const, name: 'wallpaper-positioned-master.png', role: 'canvas' as const }, ...(includeAppearanceReferences ? await wallpaperAppearanceReferences(bytes, source.geometry, editingPlan) : [])]
                  : unmaskedRedraw ? [...(groupGuide ? [groupGuide.reference] : []), { data: await this.deps.files.read(originalReference, ctx.signal), mediaType: originalReference.mime, name: `wallpaper-original-${textureCanvas ? 'texture' : 'scene'}.${originalReference.mime.slice(6)}`, role: 'original' as const }]
                  : plannedGuide && normalizedReference ? wallpaperPositionedGenerationReferences(
                      archivedOriginal && normalizedReference.byteLength > this.deps.attachments.imageLimits.maxImageBytes
                        ? { data: await this.deps.files.read(archivedOriginal, ctx.signal), mediaType: archivedOriginal.mime }
                        : { data: normalizedReference, mediaType: 'image/png' }, canvasPixels, plannedGuide.analysis,
                    )
                  : completeCanvasPolicy ? [{ data: await this.deps.files.read(referenceCanvas.blob, ctx.signal), mediaType: referenceCanvas.blob.mime, name: `wallpaper-complete-reference.${referenceCanvas.blob.mime.slice(6)}`, role: 'canvas' as const }] : protectedContext ? await wallpaperGenerationReferences(bytes, rendered.image, (await wallpaperOverlays(rendered.image, rendered.geometry, settings)).analysis, editingPlan, opaqueCanvas ? 'opaque' : singleCanvas, includeOriginalReference) : [{ data: rendered.image, mediaType: 'image/png' as const, name: 'wallpaper-canvas.png', role: 'canvas' as const }, ...(includeOriginalReference ? [{ data: bytes, mediaType: 'image/png' as const, name: 'wallpaper-original-style-only.png', role: 'original' as const }] : [])]
                if (promptPreparation?.enabled && !unmaskedRedraw && !attempt.opaqueCanvasId) {
                  const referenceCanvas = await this.artifact(source, preparedInputs[0]!.data, ctx, 'seed', item, attempt.revision)
                  attempt.opaqueCanvasId = referenceCanvas.image.id; await save(referenceCanvas.records)
                }
                if (promptPreparation?.enabled && !unmaskedRedraw && !attempt.generationInput && !attempt.generationBrief?.status) {
                  const provider = await (providerPromise ??= this.deps.vision(ctx.spec.config))
                  const reasoningEffort = promptPreparation.reasoningEffort === 'highest' ? await provider.maximumReasoningEffort(ctx.signal) : promptPreparation.reasoningEffort
                  attempt.generationBrief = { status: 'running', requestId: `${ctx.runId}:${item.imageVersionId}:generation-brief:${attempt.revision}`, reasoningEffort }; await save()
                }
                if (promptPreparation?.enabled && !unmaskedRedraw && !attempt.generationInput && attempt.generationBrief?.status === 'running') {
                  const brief = attempt.generationBrief
                  const editCanvas = this.deps.domain.require('imageVersion', attempt.opaqueCanvasId!), editCanvasBytes = await this.deps.files.read(editCanvas.blob, ctx.signal)
                  const result = await committed(item, 'rendering', { requestId: brief.requestId, wallpaperPrompt: generationPrompt!, reasoningEffort: brief.reasoningEffort, taskBrief, rules: visualRules,
                    images: [original, { imageVersionId: editCanvas.id, digest: editCanvas.blob.digest, mime: editCanvas.blob.mime, bytes: editCanvasBytes, role: 'positioned-edit-canvas' }],
                     usage: toJson({ settings: requestSettings, plan: { subject: editingPlan.subject, priorities: editingPlan.priorities, editPrompt: editingPlan.editPrompt }, objectPolicy: { mode: attempt.plan.mode, sourceMedium: attempt.plan.sourceMedium, objectRoles: wallpaperPositionedLayout(editingPlan, editingGeometry, settings, sourceLayout).objectRoles }, sourceEdgeContinuation, referenceLayout: { ...wallpaperPositionedLayout(editingPlan, editingGeometry, settings, sourceLayout), referenceImageVersionId: editCanvas.id, layoutCorrectionApplied: !!attempt.layoutCorrection }, previousReview: item.attempts.slice(0, -1).findLast(row => row.review)?.review, generationReferenceRoles: preparedInputs.map(input => input.role === 'canvas' ? 'positioned-canvas-master' : 'original-style-and-detail-only') }) }, 'wallpaper-plan', wallpaperGenerationBriefOutputSchema.safeExtend({ sourceImageVersionId: z.literal(source.id), canvasImageVersionId: z.literal(editCanvas.id) }))
                  attempt.generationBrief = { ...brief, status: 'saved', result }; await save()
                }
                const inputs = preparedInputs
                let references: readonly ImageAttachmentRef[]
                try { references = await this.deps.attachments.saveImages(inputs) }
                catch (error) {
                  if (!isAttachmentError(error)) throw error
                  throw new MediaError(error.code, 'wallpaper-edit', error.code === 'ATTACHMENT_WRITE_FAILED', 'The image references could not be admitted. The original and saved progress are retained.', 'Inspect the reference encoding and attachment limits; do not reduce source quality or dispatch another image automatically.')
                }
                const reference = references[0]
                if (!reference) throw new CuratorError('reference-unavailable', 'wallpaper-edit', 'The edit canvas attachment is unavailable.')
                const mask = completeCanvasPolicy && !maskedCanvas ? undefined : await this.deps.attachments.saveFile({
                  data: await sharp(rendered.mask).resize(reference.width, reference.height, { fit: 'fill', kernel: 'nearest' }).png().toBuffer(), name: 'wallpaper-mask.png',
                })
                ctx.signal.throwIfAborted()
                if (!attempt.editReserved) {
                  item.edits++; attempt.editReserved = true; attempt.generationOperation = contentDigest({ runId: ctx.runId, imageId: item.imageVersionId, revision: attempt.revision }).slice(10); await save()
                }
                let task: z.infer<typeof handleSchema>
                try { task = handleSchema.parse(await this.deps.llm.getImageGeneration({ id: brandString<ImageGenerationId>(attempt.generationOperation!), provider: settings.imageProvider, model: settings.imageModel }, { signal: ctx.signal })) }
                catch (error) {
                  if (!(error instanceof Error) || !('code' in error) || error.code !== 'IMAGE_GENERATION_NOT_FOUND') throw error
                  const identities = inputs.map((input, index) => ({ role: input.role, attachmentId: references[index]!.attachmentId, width: references[index]!.width, height: references[index]!.height, ...('sourceRect' in input && input.sourceRect ? { sourceRect: input.sourceRect } : {}) }))
                  const corrections = previousReview?.issues.map(issue => issue.reason)
                  const expansionInstructions = expansionPreviewPrompt?.version === 'wallpaper-expansion-preview-placement-v8' && identities.length === 1
                    ? expansionPreviewPrompt.text.replace('，图2起是同一原图主角的细节，只核对原貌，不提供新构图', '').replace('不要把细节裁片铺满画布或重新设计', '不要重新设计')
                    : expansionPreviewPrompt?.text
                  const positionedInstructions = opaquePreview ? wallpaperPositionedCanvasInstructions(wallpaperPositionedLayout(editingPlan, editingGeometry, settings, sourceLayout), settings) : undefined
                  const basePrompt = attempt.generationInput?.prompt ?? (opaquePreview ? expansionPreviewPrompt.version === 'wallpaper-expansion-preview-placement-v8'
                    ? `在图1的同一画布上补全蒙版指定的背景及下文列明的原图内部断口，输出${settings.width}×${settings.height}完整、不透明的竖幅画面。`
                    : `在图1的同一画布上补全蒙版指定的外围背景，输出${settings.width}×${settings.height}完整、不透明的竖幅画面。`
                    : sourceLockedPreview ? `仅扩展图1配套蒙版的透明背景，输出${settings.width}×${settings.height}完整竖幅画面。`
                    : textureCanvas ? wallpaperTextureCanvasPrompt(editingPlan, settings, corrections)
                    : sceneLayout ? wallpaperOriginalScenePrompt(editingPlan, settings, sceneLayout, rejectedLayout, scenePlacementRule, soleOriginal || rebuildScene ? previousReview?.issues.filter(issue => issue.kind !== 'layout' && issue.kind !== 'unknown').map(issue => issue.reason) : undefined, groupGuide?.instructions, editingGeometry)
                    : completeCanvasPolicy ? wallpaperCompleteCanvasPrompt(editingPlan, settings, corrections, rendered.geometry.target, scenePlacementRule ? wallpaperPositionedLayout(editingPlan, editingGeometry, settings, sourceLayout) : undefined)
                    : protectedContext || attempt.generationBrief?.status === 'saved' ? wallpaperGenerationPrompt(prompts.outpaint.text, editingPlan, settings, identities, item.attempts, singleCanvas ? editingGeometry : undefined, opaqueCanvas, attempt.generationBrief?.status === 'saved' ? attempt.generationBrief.result : undefined) : prompts.outpaint.text)
                  const background = item.preparation?.expansion?.backgroundBrief
                  const aspectCorrection = priorAspectFailure
                    ? `【高优先级比例纠偏】上一轮生成图返回了错误尺寸 ${priorAspectFailure.width}×${priorAspectFailure.height}，画布比例严重偏离目标 ${settings.width}×${settings.height}（9:16）。本次必须严格按图1完整 9:16 竖幅画布输出，把图1左右两侧及上下的全部灰色待扩区都自然延展为连续背景，严禁裁掉左右待扩区或按原图窄比例输出。`
                    : undefined
                  const clockSkyInstruction = whiteSkyTriggered && clockWhiteSky && clockSkyPolicy
                    ? buildClockWhiteSkyInstruction(clockWhiteSky, clockSkyPolicy, needsSkyOnlyEdit)
                    : undefined
                  const prompt = attempt.generationInput ? basePrompt : [basePrompt,
                    ...(aspectCorrection ? [aspectCorrection] : []),
                    ...(clockSkyInstruction ? [clockSkyInstruction] : []),
                    ...(sourceLockedPreview && expansionInstructions ? [expansionInstructions] : []),
                    ...(positionedInstructions ? [identities.length === 1 ? positionedInstructions.replace('；不要把图2起的局部细节当成完整构图', '') : positionedInstructions] : []),
                    ...(settings.processing?.supportingContinuation === 'interior-structure-v2' || sourceLockedPreview && expansionPreviewPrompt.version === 'wallpaper-expansion-preview-placement-v8' ? [wallpaperSourceContinuationInstructions(sourceEdgeContinuation.targets)] : []),
                    ...(sourceLockedPreview && ctx.spec.fixed.completeCanvasInputPolicy === 'positioned-master-v1' && corrections?.length
                      ? [`上一版实际像素复审确认的问题：${corrections.join('；')}。本次只纠正这些已确认的问题。图1仍是唯一位置依据；严格保留图1主体的原貌、大小和位置，不另作构图。${corrections.some(reason => reason.startsWith('safe-top-overlap:') || reason.startsWith('fixed-safe-outside:')) ? `\n上一版主体侵入了安全区边界。完整输出顶部 ${settings.safe.top}px（画高的 ${(settings.safe.top / settings.height * 100).toFixed(2)}%）只能保留背景；主体最高点与四周轮廓必须严格回到图1预置位置，不得再次放大主体或向上移位。` : ''}`] : []),
                    ...(background ? [sourceLockedPreview ? '以下仅描述蒙版透明区的背景延续，不改变图1已有像素或主体外观：' : '背景延续依据', background.setting, background.light, background.palette, background.texture, background.perspective] : []),
                    ...(daily && editingPlan.editPrompt ? [`背景延续参考（仅用于蒙版透明区，不改变图1已有主体与画面）：${editingPlan.editPrompt}`] : []),
                    ...(!sourceLockedPreview && expansionInstructions && ctx.spec.fixed.completeCanvasInputPolicy !== 'positioned-master-v1' ? [expansionInstructions] : []),
                  ].filter(part => part.length > 0).join('\n')
                  if (expansionReview && unmaskedRedraw && !attempt.generationInput && attempt.retryFrom === 'reviewing' && ctx.spec.input.continuationKind !== 'rework'
                    && item.attempts.slice(0, -1).findLast(row => row.generationInput)?.generationInput?.prompt === prompt) {
                    // The provider has no receipt for this draft. Keep the reviewed candidate and its edit allowance.
                    item.attempts.pop(); item.edits--
                    item.status = 'needs-review'; item.reason = '当前复审没有给出可执行的新修正，已保留原候选。'; await save(); return
                  }
                  const generationInput = wallpaperGenerationInputSchema.parse({ version: opaquePreview ? identities.length > 1 ? 'wallpaper-edit-input-v10' : 'wallpaper-edit-input-v9' : sourceLockedPreview ? 'wallpaper-edit-input-v8' : groupGuide ? 'wallpaper-edit-input-v7' : maskedCanvas ? 'wallpaper-edit-input-v6' : positionedCanvas ? 'wallpaper-edit-input-v5' : completeCanvasPolicy ? 'wallpaper-edit-input-v4' : opaqueCanvas ? 'wallpaper-edit-input-v3' : singleCanvas ? 'wallpaper-edit-input-v2' : 'wallpaper-edit-input-v1', prompt, references: identities, ...(opaquePreview ? { background: 'opaque' } : {}), ...(maskedCanvas && mask ? { mask: { attachmentId: mask.attachmentId, width: reference.width, height: reference.height } } : {}) })
                  if (attempt.generationInput && contentDigest(attempt.generationInput) !== contentDigest(generationInput)) throw new CuratorError('operation-conflict', 'wallpaper-edit', 'The saved image request differs from the current references. Keep the receipt for reconciliation before requesting another image.')
                  attempt.generationInput = generationInput; await save()
                  if (!resizeOnly && !expansionTest && (reviewBeforeResolution || reviewRedrawNative) && generatedCanvas && !attempt.reviewReserved) {
                    await ctx.ledger.reserve('vision')
                    attempt.reviewReserved = true; await save()
                  }
                  const llm = this.deps.llm
                  if (batchBinding && !expansionTest) {
                    const reviews = state.items.filter(row => pending(row) && row.status !== 'planning' && row.status !== 'downloading').length
                    const remaining = ctx.ledger.remainingVision() + (attempt.reviewReserved ? 1 : 0)
                    const generations = state.items.filter(row => row.status === 'rendering' && !row.attempts.at(-1)?.generation && !row.attempts.at(-1)?.generatedImageId).length
                    const requiredClosure = batchBinding.dispatchMode === 'host-direct-v1'
                      ? reviews + 1
                      : batchBinding.dispatchMode === 'preclaimed-coordinator-v1'
                        ? reviews * 2 + 2
                        : generations * 4 + reviews * 4 + 2
                    if (remaining < requiredClosure) {
                      if (attempt.editReserved) { item.edits--; attempt.editReserved = false }
                      if (attempt.reviewReserved) { ctx.ledger.releaseUnusedVision(); delete attempt.reviewReserved }
                      throw new CuratorError('budget-exhausted', 'wallpaper-edit', 'The remaining model budget cannot cover generation delegation, pending final reviews and batch settlement. No new image was requested.')
                    }
                  }
                  const generated = await runGeneration(item, attempt, source, contentDigest(generationInput), async () => llm.startImageGeneration({ id: brandString<ImageGenerationId>(attempt.generationOperation!), provider: settings.imageProvider, model: settings.imageModel, ...(settings.imageSourceId ? { sourceId: settings.imageSourceId } : {}), prompt, references, ...(opaquePreview ? { background: 'opaque' } : {}), ...(mask ? { mask } : {}), size: settings.imageSize, quality: settings.imageQuality, signal: ctx.signal }))
                  task = handleSchema.parse(generated)
                }
                attempt.generation = task
                await save()
              }
              if (batchAgents && batchBinding && !attempt.generatedImageId) {
                const generation = attempt.generation, llm = this.deps.llm
                if (!generation || !attempt.generationInput || !llm) throw new CuratorError('reference-unavailable', 'wallpaper-edit', 'The saved generation receipt or frozen input is unavailable.')
                const handle = { ...generation, id: brandString<ImageGenerationId>(generation.id), taskId: brandString<ImageGenerationTaskId>(generation.taskId) }
                await runGeneration(item, attempt, source, contentDigest(attempt.generationInput), async () => await llm.getImageGeneration(handle, { waitMs: 0, signal: ctx.signal }))
              }
              let generatedBytes: Buffer
              if (attempt.generatedImageId) generatedBytes = Buffer.from(await this.deps.files.read(this.deps.domain.require('imageVersion', attempt.generatedImageId).blob, ctx.signal))
              else {
                const saved = attempt.generation, handle: ImageGenerationHandle = { ...saved, id: brandString<ImageGenerationId>(saved.id), taskId: brandString<ImageGenerationTaskId>(saved.taskId) }
                let task: ImageGenerationTask = await this.deps.llm.getImageGeneration(handle, { waitMs: 0, signal: ctx.signal })
                while (task.state === 'queued' || task.state === 'sent') { ctx.signal.throwIfAborted(); task = await this.deps.llm.getImageGeneration(handle, { waitMs: Math.min(20_000, ctx.spec.config.limits.requestTimeoutMs), signal: ctx.signal }) }
                if (!generationImageUsable(task)) {
                  if (attempt.reviewReserved) { ctx.ledger.releaseUnusedVision(); delete attempt.reviewReserved }
                  const transientRejection = task.state === 'failed' && task.error?.code === 'IMAGE_GENERATION_FAILED' && /OpenAI rejected the image edit \(HTTP (408|429|5\d\d)\)/.test(task.error.message)
                  const code = task.error?.code ?? task.state
                  if (task.state === 'cancelled' && wallpaperGenerationUnsent(code)) recordUnsentGeneration(item, attempt, code)
                  else attempt.generationFailure = { outcome: task.state === 'failed' ? 'failed' : task.state === 'cancelled' ? 'cancelled' : 'unknown', code, transientRejection }
                  const rejectedRequests = item.attempts.filter(row => row.generationFailure?.transientRejection).length
                  if (completeCanvasPolicy && transientRejection && rejectedRequests <= ctx.spec.config.limits.maxRetryAttempts && wallpaperContentEditCount(item) < settings.maxEditsPerImage && wallpaperReworkCount(item) < settings.maxReworks) {
                    item.attempts.push(wallpaperGenerationRetry(attempt, new Date().toISOString())); item.status = 'rendering'; delete item.reason; delete item.errorCode; delete item.failedStep; await save(); continue
                  }
                  item.status = 'technical-failed'; item.failedStep = 'rendering'; item.errorCode = task.error?.code ?? task.state; item.reason = task.error?.message ?? task.state; await save(); return
                }
                const generated = task.images[0]!, chunks: Uint8Array[] = []; let size = 0
                for await (const chunk of this.deps.attachments.readFileStream(generated.original, ctx.signal)) { size += chunk.byteLength; if (size > this.deps.files.limits.maxFileBytes) throw new CuratorError('invalid-input', 'wallpaper-edit', 'The generated original exceeds the configured media bound.'); chunks.push(chunk) }
                generatedBytes = Buffer.concat(chunks)
                if (task.error?.code === 'image-partial-result') attempt.generationAdvisory = { code: task.error.code, message: task.error.message }
                delete attempt.generationFailure
              }
              if (singleCanvas) {
                if (!attempt.generatedImageId) {
                  const artifact = await this.artifact(source, generatedBytes, ctx, 'seed', item, attempt.revision)
                  attempt.generatedImageId = artifact.image.id; await save(artifact.records)
                }
                // Reconstruction and recovery identify the same persisted, oriented PNG, including its encoding.
                generatedBytes = Buffer.from(await this.deps.files.read(this.deps.domain.require('imageVersion', attempt.generatedImageId).blob, ctx.signal))
              }
              let backgroundBytes = generatedBytes
              const generatedMetadata = await sharp(generatedBytes).metadata()
              if (!generatedMetadata.width || !generatedMetadata.height) throw new CuratorError('image-resolution-insufficient', 'wallpaper-background', 'The generated background dimensions are unavailable. Keep the original and generation receipt.')
              let actual = { width: generatedMetadata.width, height: generatedMetadata.height, hasAlpha: generatedMetadata.hasAlpha }
              if (attempt.generationInput && protectedContext) {
                if (generatedCanvas && actual.hasAlpha && !(await sharp(generatedBytes).stats()).isOpaque) {
                  if (attempt.reviewReserved) { ctx.ledger.releaseUnusedVision(); delete attempt.reviewReserved }
                  const code = 'generated-canvas-transparent'
                  if (!attempt.checks.includes(code)) attempt.checks.push(code)
                  if (!reviewOnly && !recomposeOnly && wallpaperContentEditCount(item) < settings.maxEditsPerImage && wallpaperReworkCount(item) < settings.maxReworks) {
                    item.attempts.push(wallpaperGenerationRetry(attempt, new Date().toISOString()))
                    item.status = 'rendering'; await save(); continue
                  }
                  item.status = 'technical-failed'; item.failedStep = 'rendering'; item.errorCode = code
                  item.reason = 'The generated canvas contains transparent pixels. The provider image and receipt are saved.'
                  await save(); return
                }
                if (generatedCanvas && (wallpaperGenerativeRepair(settings) || settings.maxTechnicalGenerationRetries !== undefined) && Math.abs(actual.width - actual.height * settings.width / settings.height) > 1) {
                  attempt.generationFramingFailure = { code: 'canvas-aspect-mismatch', width: actual.width, height: actual.height }
                  const cropWidth = Math.min(actual.width, Math.floor(actual.height * settings.width / settings.height)), cropHeight = Math.min(actual.height, Math.floor(actual.width * settings.height / settings.width))
                  const crop = { left: Math.floor((actual.width - cropWidth) / 2), top: Math.floor((actual.height - cropHeight) / 2), width: cropWidth, height: cropHeight }
                  const removedRatio = 1 - cropWidth * cropHeight / (actual.width * actual.height)
                  if (removedRatio <= wallpaperProcessingSchema.parse(settings.processing ?? {}).maxCanvasAspectCropRatio) {
                    const sourceDigest = createHash('sha256').update(generatedBytes).digest('hex'), savedCrop = attempt.generationCanvasCrop
                    if (savedCrop && savedCrop.sourceDigest === sourceDigest && savedCrop.width === crop.width && savedCrop.height === crop.height && savedCrop.left === crop.left && savedCrop.top === crop.top) generatedBytes = Buffer.from(await this.deps.files.read(this.deps.domain.require('imageVersion', savedCrop.croppedId).blob, ctx.signal))
                    else {
                      const sourceWidth = actual.width, sourceHeight = actual.height
                      generatedBytes = await sharp(generatedBytes).extract(crop).png().toBuffer()
                      const cropped = await this.artifact(source, generatedBytes, ctx, 'seed', item, attempt.revision)
                      attempt.generationCanvasCrop = { originalId: attempt.generatedImageId!, croppedId: cropped.image.id, sourceDigest, sourceWidth, sourceHeight, ...crop }
                      await save(cropped.records)
                    }
                    if (attempt.backgroundResolution?.status === 'failed' && !attempt.backgroundResolution.enhancedId) delete attempt.backgroundResolution
                    backgroundBytes = generatedBytes; actual = { ...actual, width: crop.width, height: crop.height }
                  } else {
                    if (attempt.reviewReserved) { ctx.ledger.releaseUnusedVision(); delete attempt.reviewReserved }
                    await save()
                    if (recomposeOnly || reviewOnly) throw new CuratorError('constraint-conflict', 'wallpaper-background', 'The saved generated canvas has the wrong aspect ratio. Continue image processing to correct it within the edit budget; review or reconstruction alone cannot generate another image.')
                    if (settings.maxTechnicalGenerationRetries !== undefined) {
                      const retry = wallpaperTechnicalGenerationRetry(item, settings, new Date().toISOString())
                      if (retry) { item.attempts.push(retry); item.status = 'rendering'; await save(); continue }
                      item.status = 'needs-review'; item.reason = 'technical-retry-limit'; await save(); return
                    }
                    if (wallpaperContentEditCount(item) >= settings.maxEditsPerImage || wallpaperReworkCount(item) >= settings.maxReworks) { item.status = 'needs-review'; item.reason = wallpaperContentEditCount(item) >= settings.maxEditsPerImage ? 'edit-limit' : 'rework-limit'; await save(); return }
                    item.attempts.push(wallpaperGenerationRetry(attempt, new Date().toISOString()))
                    item.status = 'rendering'; await save(); continue
                  }
                }
              }
              if (singleCanvas) {
                if (!completeCanvasPolicy || verifyPreviewSource) attempt.generationAlignment ??= await wallpaperGenerationAlignment(editingBytes, generatedBytes, editingPlan, settings, verifyPreviewSource || opaqueCanvas)
                await save()
                if (verifyPreviewSource && attempt.generationAlignment?.result !== 'not-detected' && ctx.spec.fixed.sourceAlignmentReview !== 'native-pixels-v1') {
                  const preview = await renderCompleteWallpaper(generatedBytes, settings)
                  await saveExpansionPreview(source, preview.image, item, attempt, 'expansion', '扩图未能核实保持原图主体的位置或内容；已保留原生图、预览与回执，停在预览等待人工确认。')
                  return
                }
                if (!completeCanvasPolicy && attempt.generationAlignment && !recomposeOnly && !(reviewBeforeResolution && generatedCanvas) && (!generatedCanvas || !wallpaperSourceRepairNeeded(attempt.plan, settings)) && ['reframed-source', 'misaligned-source'].includes(attempt.generationAlignment.result)) {
                  if (attempt.reviewReserved) { ctx.ledger.releaseUnusedVision(); delete attempt.reviewReserved }
                  item.reason = '生成结果未保持目标画布中受保护主体的位置或内容；已保留原始结果与回执，须重新编辑，不能回贴制造重复主体。'
                  if (wallpaperContentEditCount(item) >= settings.maxEditsPerImage || wallpaperReworkCount(item) >= settings.maxReworks) { item.status = 'needs-review'; item.reason = wallpaperContentEditCount(item) >= settings.maxEditsPerImage ? 'edit-limit' : 'rework-limit'; await save(); return }
                  item.attempts.push(wallpaperGenerationRetry(attempt, new Date().toISOString()))
                  item.status = 'rendering'; await save(); continue
                }
              }
              if (attempt.generationInput && protectedContext) {
                if (expansionTest) {
                  const preview = await renderCompleteWallpaper(generatedBytes, settings)
                  await saveExpansionPreview(source, preview.image, item, attempt, 'expansion')
                  return
                }
                const needsResize = actual.width < settings.width || actual.height < settings.height
                const seamScreen = ctx.spec.fixed.nativeSeamScreen
                const seamRegions = (!reviewBeforeResolution || previousBackground) && generatedCanvas && !attempt.backgroundResolution && !attempt.preResolutionReview
                  && (seamScreen === 'positioned-edge-v4' || seamScreen === 'positioned-edge-v3' || seamScreen === 'positioned-edge-v2' || needsResize && seamScreen === 'positioned-edge-pair-v1')
                  ? await wallpaperPositionedSeamRegions(generatedBytes, !unmaskedRedraw || soleOriginal && !textureCanvas ? rendered.geometry.target : undefined, settings, previousBackground, seamScreen) : []
                const reviewNative = generatedCanvas && !resizeOnly && (reviewBeforeResolution || reviewRedrawNative || (expansionReview || textureCanvas) && needsResize || seamRegions.length > 0 || !!attempt.nativeReviewCandidate || !!attempt.preResolutionReview)
                let nativeReviewArtifact: Awaited<ReturnType<WallpaperWorkflows['artifact']>> | undefined
                if (reviewNative) {
                  const reviewedBytes = generatedBytes
                  nativeReviewArtifact = await this.artifact(source, reviewedBytes, ctx, 'seed', item, attempt.revision)
                  if (attempt.preResolutionReview && (nativeReviewArtifact.image.id !== attempt.preResolutionReview.nativeId || nativeReviewArtifact.image.blob.digest !== attempt.preResolutionReview.nativeDigest)) throw new CuratorError('operation-conflict', 'wallpaper-review', 'The saved native review does not match the generated pixels.')
                  generatedBytes = Buffer.from(await this.deps.files.read(nativeReviewArtifact.image.blob, ctx.signal))
                  backgroundBytes = generatedBytes
                }
                if (reviewNative && !attempt.preResolutionReview) {
                  const native = nativeReviewArtifact!
                  const layout = { ...rendered, ...await renderCompleteWallpaper(generatedBytes, settings) }
                  const sourceSeams = await wallpaperGeneratedFrameSeams(generatedBytes, layout.geometry.target, settings, { width: actual.width!, height: actual.height! }, sourceEdgeContinuation.targets.filter(target => target.disposition === 'interior').map(target => target.edge), settings)
                  const preview = await this.artifact(source, layout.image, ctx, 'analysis', item, attempt.revision)
                  const overlays = await wallpaperOverlays(layout.image, { ...layout.geometry, regions: [] }, settings)
                  const analysis = await this.artifact(source, overlays.analysis, ctx, 'analysis', item, attempt.revision)
                  const simulation = await this.artifact(source, overlays.simulation, ctx, 'simulation', item, attempt.revision)
                  attempt.analysisId = analysis.image.id; attempt.simulationId = simulation.image.id
                  item.status = 'reviewing'; delete item.reason; delete item.errorCode; delete item.failedStep
                  attempt.nativeReviewCandidate = { nativeId: native.image.id, nativeDigest: native.image.blob.digest, previewId: preview.image.id, simulationId: simulation.image.id }
                  await save([...native.records, ...preview.records, ...analysis.records, ...simulation.records])
                  const nativeBytes = generatedBytes
                  const input: VisionInput = { wallpaperPrompt: prompts.review, requestId: `${ctx.runId}:${item.imageVersionId}:review:${attempt.revision}`, taskBrief, rules: visualRules,
                    images: [{ imageVersionId: native.image.id, digest: native.image.blob.digest, mime: native.image.blob.mime, bytes: nativeBytes, role: 'actual-wallpaper' }, original, ...(settings.processing?.clockContrast ? [{ imageVersionId: simulation.image.id, digest: simulation.image.blob.digest, mime: simulation.image.blob.mime, bytes: await this.deps.files.read(simulation.image.blob, ctx.signal), role: 'lock-screen-simulation-only' }] : [])],
                      usage: toJson({ settings: requestSettings, ...(attempt.generationBrief?.status === 'saved' ? { originalStyleAndDetailRequirements: { styleAnchors: attempt.generationBrief.result.styleAnchors, detailAnchors: attempt.generationBrief.result.detailAnchors } } : {}), composition: { mode: attempt.compositionMode, nativeSourceRestored: false, ...(!textureCanvas ? { appliedReferenceLayout: wallpaperPositionedLayout(editingPlan, editingGeometry, settings, sourceLayout) } : {}), reviewStage: 'native-generation-before-super-resolution', reviewedPixels: native.image.id, layoutPreview: preview.image.id, simulationIsResampledPreview: true, instruction: textureCanvas ? textureReviewInstruction : 'Review the complete native generated image. Compare its visible subjects, structure, style and details against the original after the planned uniform placement; model redrawing outside the blank area alone is not a defect. Independently check actual subject bounds and visible defects. The layout preview and optional lock-screen simulation are stored separately; only an explicitly configured clock rule uses simulation. Native dimensions are adapted with ordinary resampling after this review; this does not improve detail or establish quality acceptance.' }, measured: { width: actual.width, height: actual.height, targetWidth: settings.width, targetHeight: settings.height } }) }
                  {
                    const provider = await (providerPromise ??= this.deps.vision(ctx.spec.config))
                     await addAdaptedFramingGuide(input, analysis.image, provider)
                     const currentText = input.wallpaperPrompt!.text
                     const reviewText = textureCanvas ? `${currentText}\n${textureReviewInstruction}` : currentText
                     if (textureCanvas) input.wallpaperPrompt = { ...prompts.review, text: reviewText }
                    if (seamRegions.length) {
                       input.wallpaperPrompt = { ...prompts.review, text: `${reviewText}\n原生候选的预估拼接位置见nativeSeamScreen，或本请求中对应的原生局部图。先核对边缘是否为画面本身的连续结构，只有确认存在不自然的裁断、贴块或拼接才报告缺陷。像素筛查仅提供位置，成品仍须独立复审。${seamRegions.length === 1 ? '\n即使另一侧已经自然融合，单边把水果、器皿或纹理等连续物体切成平直断口，也属于拼接。确认此缺陷时填写 major collage-seam，outputRect 用完整原生候选坐标；木板接线、正常物体轮廓或阴影边缘仍按正常结构判断。' : ''}` }
                      if (provider.config.supportsMultiImage) input.detailRegions = seamRegions.slice(0, Math.max(0, provider.config.maxImages - input.images.length)).map(rect => ({ imageVersionId: native.image.id, rect }))
                      input.usage = toJson({ ...typeof input.usage === 'object' && input.usage !== null ? input.usage : {}, nativeSeamScreen: seamRegions })
                    } else if (provider.config.supportsMultiImage && provider.config.maxImages > input.images.length) {
                      const details = wallpaperSourceContinuationReviewRegions(editingPlan, settings, editingGeometry, sourceLayout)
                        .sort((a, b) => (a.edge === 'top' ? 0 : 1) - (b.edge === 'top' ? 0 : 1))
                        .slice(0, provider.config.maxImages - input.images.length)
                      if (details.length) {
                        input.detailRegions = details.map(detail => ({ imageVersionId: native.image.id, rect: detail.rect }))
                        input.usage = toJson({ ...typeof input.usage === 'object' && input.usage !== null ? input.usage : {}, sourceEdgeReviewDetails: details })
                      }
                    }
                  }
                  input.usage = toJson({ ...typeof input.usage === 'object' && input.usage !== null ? input.usage : {}, objectPolicy: { mode: attempt.plan.mode, sourceMedium: attempt.plan.sourceMedium, coordinateSystem: 'source-image-normalized', sourceImageVersionId: attempt.plan.imageVersionId, regions: wallpaperModelPlan(attempt.plan).regions, objectRoles: attempt.plan.objectRoles }, sourceEdgeContinuation, layoutCoordinates: wallpaperLayoutCoordinates(settings), alignmentDiagnosticOnly: true, generationAlignment: attempt.generationAlignment })
                  const schema = (prepared: VisionInput) => wallpaperReviewOutputSchema(prompts.review.version, prepared.rules.map(rule => rule.ruleId), prepared.images.map(image => image.imageVersionId), native.image.id, source.id, wallpaperGenerativeRepair(settings), attempt.plan.objectRoles, completeCanvasPolicy && !practical, practical, attempt.plan.mode, !!settings.sourceIntentPolicy, protectActionParts, requireExtrema, measureReviewSource && !sourceMeasurementContext?.verifiedSourceMeasurements)
                  const reviewed = await committed(item, 'reviewing', input, 'wallpaper-review', schema, { reservedVision: attempt.reviewReserved === true })
                  attempt.review = await applySourceReview(reviewed)
                  if (await holdSourceMeasurement(item, attempt.review)) return
                  const effectiveClockPolicy = settings.processing?.clockContrast ?? (whiteSkyTriggered && clockSkyPolicy ? { version: 'white-clock-v1' as const, minimumRatio: clockSkyPolicy.minimumRatio, minimumReadableFraction: clockSkyPolicy.minimumReadableFraction } : undefined)
                  if (!effectiveClockPolicy) {
                    const currentReview = wallpaperStoredSourceReviewV4Schema.safeParse(attempt.review)
                    if (currentReview.success) attempt.review = applyWallpaperNoClockRequirement(currentReview.data)
                  }
                  if (sourceSeams.length) {
                    const currentReview = wallpaperStoredSourceReviewV4Schema.safeParse(attempt.review)
                    if (currentReview.success) attempt.review = applyWallpaperSourceSeams(currentReview.data, sourceSeams, 'generated-canvas')
                  }
                  let sourceReview = wallpaperStoredSourceReviewV4Schema.safeParse(attempt.review)
                  let boundaryReviewUnavailable = false
                  if (sourceReview.success && effectiveClockPolicy) {
                    const contrast = await wallpaperClockContrast(layout.image, preview.image.id, settings, effectiveClockPolicy)
                    attempt.review = applyWallpaperClockContrast(sourceReview.data, contrast)
                    sourceReview = wallpaperStoredSourceReviewV4Schema.safeParse(attempt.review)
                  }
                  const localizedSafety = sourceReview.success ? await inspectSafetyBoundary(item, attempt, sourceReview.data, input, sourceLayout, undefined, false, [], sourceMeasurementContext) : undefined
                  if (localizedSafety) {
                    attempt.review = localizedSafety.review
                    sourceReview = wallpaperStoredSourceReviewV4Schema.safeParse(attempt.review)
                    boundaryReviewUnavailable = localizedSafety.unavailable
                  } else if (sourceReview.success && settings.processing && settings.processing.detailReview !== 'disabled-v1' && wallpaperBoundaryReviewNeeded(sourceReview.data)) {
                    const provider = await (providerPromise ??= this.deps.vision(ctx.spec.config))
                    const pendingReviews = state.items.filter(row => row !== item && pending(row)).length
                     const requestId = `${input.requestId}:boundary-detail`
                     const resumeBoundary = attempt.boundaryReview?.requestId === requestId && attempt.boundaryReview.status === 'pending'
                     const hasGuide = input.images.some(image => image.imageVersionId === analysis.image.id)
                     if (provider.config.supportsMultiImage && provider.config.maxImages >= input.images.length + (hasGuide ? 0 : 1) && (resumeBoundary || ctx.ledger.snapshot().vision < (ctx.ledger.visionLimit() ?? Infinity) - pendingReviews)) {
                      attempt.boundaryReview = { requestId, status: 'pending' }; await save()
                      const boundaryInput: VisionInput = { ...input, requestId, detailRegions: [], reasoningEffort: settings.processing.criticalReasoningEffort,
                        wallpaperPrompt: { ...input.wallpaperPrompt!, text: boundaryReviewPrompt },
                        images: hasGuide ? input.images : [...input.images, { imageVersionId: analysis.image.id, digest: analysis.image.blob.digest, mime: analysis.image.blob.mime, bytes: await this.deps.files.read(analysis.image.blob, ctx.signal), role: 'wallpaper-layout-only' }],
                        usage: toJson({ ...typeof input.usage === 'object' && input.usage !== null ? input.usage : {}, boundaryReview: { initialLayout: sourceReview.data.actualLayout, initialChecks: sourceReview.data.checks, diagnosticOnly: true } }) }
                      const measured = wallpaperStoredSourceReviewV4Schema.parse(await applySourceReview(await committed(item, 'reviewing', withBorderlineReviewDetails(boundaryInput, sourceReview.data, settings, sourceLayout, provider), 'wallpaper-review', schema)))
                      const boundary = applyWallpaperBoundaryDetail(sourceReview.data, measured, requestId, undefined, sourceMeasurementContext)
                      attempt.review = boundary
                      attempt.boundaryReview.status = 'completed'
                      if (ctx.spec.fixed.criticalBoundaryReview === 'localized-entity-context-v3') {
                        const localized = await inspectSafetyBoundary(item, attempt, boundary, input, sourceLayout, undefined, false, [], sourceMeasurementContext)
                        if (localized) { attempt.review = localized.review; boundaryReviewUnavailable = localized.unavailable }
                      }
                      sourceReview = wallpaperStoredSourceReviewV4Schema.safeParse(attempt.review)
                    } else boundaryReviewUnavailable = true
                  }
                  if (sourceReview.success && settings.processing && settings.processing.detailReview !== 'disabled-v1' && !boundaryReviewUnavailable && !sourceReview.data.criticalDetail) {
                    const targets = wallpaperCriticalReviewTargets(sourceReview.data), focus = wallpaperCriticalReviewFocus(sourceReview.data)
                    const provider = await (providerPromise ??= this.deps.vision(ctx.spec.config))
                    if (targets.length && focus && provider.config.supportsMultiImage && provider.config.maxImages >= Math.max(5, input.images.length + 2)) {
                      const requestId = `${input.requestId}:critical-detail`
                      const detailInput: VisionInput = { ...input, requestId, wallpaperPrompt: { ...input.wallpaperPrompt!, text: `${input.wallpaperPrompt!.text}\n本次是唯一一次high局部复核，仅针对${targets.join('、')}的unknown；局部边缘不是画布边缘，其余确定结论保持原状。` }, reasoningEffort: settings.processing.criticalReasoningEffort,
                        detailRegions: [{ imageVersionId: source.id, rect: focus.sourceRect }, { imageVersionId: native.image.id, rect: focus.outputRect }],
                        usage: toJson({ ...typeof input.usage === 'object' && input.usage !== null ? input.usage : {}, criticalReview: { targets, question: focus.question, initialChecks: sourceReview.data.checks } }) }
                      const detail = await committed(item, 'reviewing', detailInput, 'wallpaper-review', schema)
                      const checked = wallpaperStoredSourceReviewV4Schema.parse(await applySourceReview(detail))
                      attempt.review = applyWallpaperCriticalDetail(sourceReview.data, checked, settings, requestId, sourceLayout, sourceMeasurementContext)
                    }
                  }
                  const placementCrop = originalScene && attempt.generationInput?.version !== 'wallpaper-edit-input-v7' && !reviewOnly && !boundaryReviewUnavailable && ctx.spec.fixed.redrawPlacementCrop === 'single-core-v1'
                    && sourceReview.success ? wallpaperRedrawPlacementCrop(sourceReview.data, editingPlan, settings, sourceLayout) : undefined
                  attempt.preResolutionReview = { nativeId: native.image.id, nativeDigest: native.image.blob.digest, previewId: preview.image.id, simulationId: simulation.image.id, ...(placementCrop ? { placementCrop } : {}) }
                  if (!settings.processing?.clockContrast) {
                    const currentReview = wallpaperStoredSourceReviewV4Schema.safeParse(attempt.review)
                    if (currentReview.success) attempt.review = applyWallpaperNoClockRequirement(currentReview.data)
                  }
                  attempt.reviewedAt = new Date().toISOString()
                  await save()
                  const earlyVerdict = wallpaperVerdict(attempt.review)
                  if (earlyVerdict !== 'pass' && !placementCrop) {
                    attempt.outputId = preview.image.id
                    item.reason = attempt.review.issues.map(issue => issue.reason).join('；')
                    if (boundaryReviewUnavailable) { item.status = 'needs-review'; item.reason = 'boundary-review-unavailable'; await save(); return }
                    if (!reviewOnly && !recomposeOnly && wallpaperReviewReworkAvailable(item, settings)) {
                      const retry = wallpaperEditingRetry(item, settings, source.geometry)
                      if (!retry && pureLayoutFailure(attempt.review)) { item.status = 'needs-review'; item.failedStep = 'reviewing'; item.reason = 'layout-retry-unavailable'; await save(); return }
                      item.status = retry ? 'rendering' : 'planning'; await save(); continue
                    }
                    if (!reviewOnly && (wallpaperGenerativeRepair(settings) || attempt.needsOutpaint) && wallpaperContentEditCount(item) >= settings.maxEditsPerImage) item.reason = 'edit-limit'
                    else if (!reviewOnly && wallpaperReworkCount(item) >= settings.maxReworks) item.reason = 'rework-limit'
                    item.status = earlyVerdict === 'reject' && reviewOnly ? 'rejected' : 'needs-review'; await save(); return
                  }
                }
                if (reviewNative && !wallpaperCanProcessNative(attempt)) {
                  item.status = 'needs-review'; item.reason = 'native-review-required'; await save(); return
                }
              }
              if (attempt.compositionMode !== 'generated-canvas-v1') throw new CuratorError('constraint-conflict', 'wallpaper-render', 'Source/candidate overlay composition is disabled. Generate one complete canvas.')
              if (!attempt.outputId && !resizeOnly && attempt.backgroundResolution) {
                const enhancedId = attempt.backgroundResolution.enhancedId
                if (!enhancedId) throw new CuratorError('reference-unavailable', 'wallpaper-background', 'The saved reconstruction has no completed image. Keep its generation receipt and choose another source or start a new batch.')
                const enhanced = this.deps.domain.authorizedImage(enhancedId, actor).image
                if (enhanced.assetId !== source.assetId || enhanced.parentImageVersionId !== source.id) throw new CuratorError('operation-conflict', 'wallpaper-background', 'The saved reconstructed image does not belong to this original.')
                backgroundBytes = Buffer.from(await this.deps.files.read(enhanced.blob, ctx.signal))
                attempt.finalReviewRequired = true
              }
              rendered = { ...rendered, ...await renderCompleteWallpaper(backgroundBytes, settings, attempt.preResolutionReview?.placementCrop) }
            }
            if (expansionTest) {
              await saveExpansionPreview(source, rendered.image, item, attempt, 'crop')
              return
            }
            if (!attempt.outputId) {
              const output = await this.artifact(source, rendered.image, ctx, 'final', item, attempt.revision, attempt.needsOutpaint ? 'composition' : 'crop')
              attempt.outputId = output.image.id; await save(output.records)
            }
            if (generatedCanvas && wallpaperCanProcessNative(attempt)) {
              if (finalQualityReview || unmaskedRedraw || attempt.preResolutionReview.placementCrop || referenceConflict) attempt.finalReviewRequired = true
              const proof = attempt.preResolutionReview, native = this.deps.domain.require('imageVersion', proof.nativeId)
              if (native.blob.digest !== proof.nativeDigest || proof.simulationId !== attempt.simulationId) throw new CuratorError('operation-conflict', 'wallpaper-review', 'The saved native review evidence changed before delivery.')
              const output = this.deps.domain.require('imageVersion', attempt.outputId!), finalBytes = await this.deps.files.read(output.blob, ctx.signal)
              const metadata = await sharp(finalBytes).metadata()
              if (metadata.format !== 'png' || metadata.width !== settings.width || metadata.height !== settings.height || !(await sharp(finalBytes).stats()).isOpaque) throw new CuratorError('constraint-conflict', 'wallpaper-output', 'The processed image failed format, dimensions or opacity validation.')
              if (attempt.backgroundResolution) {
                const resolution = attempt.backgroundResolution
                if (resolution.input.digest !== `sha256-v1:${native.blob.digest}` || !resolution.enhancedId || resolution.model !== 'espcn-x3-luma' || resolution.modelSha256 !== legacyEspcnWeightsDigest || resolution.output?.width !== settings.width || resolution.output.height !== settings.height) throw new CuratorError('operation-conflict', 'wallpaper-background', 'The final image lacks matching reconstruction evidence.')
                resolution.status = 'passed'; resolution.reason = 'Native generated image reviewed before super-resolution; output passed technical validation.'
              }
              if (attempt.finalReviewRequired) {
                const nativeLayout = expansionReview && !proof.placementCrop && 'reviewVersion' in attempt.review && attempt.review.reviewVersion === 'wallpaper-review-source-v4'
                  && attempt.review.actualLayout.imageVersionId === native.id ? attempt.review : undefined
                const nativeFrame = nativeLayout ? await this.deps.files.read(native.blob, ctx.signal) : undefined
                const matchingDelivery = !measureSubjectEdges && expansionReview?.version === 'expansion-first-v2' && recheckSaved ? item.attempts.slice(0, -1).findLast(saved => {
                  const prior = saved.postResolutionReview
                  return prior?.imageVersionId === output.id && prior.digest === output.blob.digest && (requireExtrema || saved.boundaryReview?.status === 'completed' && saved.boundaryReview.requestId === `${prior.requestId}:safety-crops`)
                    && prior.review && 'layoutChecks' in prior.review && prior.review.layoutChecks.some(check => check.startsWith('subject-overflow:'))
                })?.postResolutionReview?.review : undefined
                const measuredDelivery = wallpaperStoredSourceReviewV4Schema.safeParse(matchingDelivery)
                const corroborated = measuredDelivery.success ? measuredDelivery.data
                  : nativeLayout && nativeFrame && await wallpaperSameFullFrame(nativeFrame, finalBytes) ? nativeLayout : undefined
                let finalProof = attempt.postResolutionReview
                if (finalProof && (finalProof.imageVersionId !== output.id || finalProof.digest !== output.blob.digest || finalProof.nativeId !== native.id || finalProof.nativeDigest !== native.blob.digest)) throw new CuratorError('operation-conflict', 'wallpaper-review', 'The final review no longer matches the native candidate and delivered pixels.')
                if (!finalProof) {
                  const overlays = await wallpaperOverlays(finalBytes, { ...rendered.geometry, regions: [] }, settings)
                  const analysis = await this.artifact(source, overlays.analysis, ctx, 'analysis', item, attempt.revision)
                  const simulation = await this.artifact(source, overlays.simulation, ctx, 'simulation', item, attempt.revision)
                  finalProof = { requestId: `${ctx.runId}:${item.imageVersionId}:final-review:${attempt.revision}`, imageVersionId: output.id, digest: output.blob.digest, nativeId: native.id, nativeDigest: native.blob.digest, analysisId: analysis.image.id, simulationId: simulation.image.id }
                  attempt.postResolutionReview = finalProof
                  item.status = 'reviewing'; await save([...analysis.records, ...simulation.records])
                }
                if (!finalProof.review) {
                  const provider = await (providerPromise ??= this.deps.vision(ctx.spec.config))
                  const qualityFocus = expansionReview
                    ? '本次验收实际交付的最终文件。检查最终像素的连接、接缝、光晕、纹理、重复主体、关键结构和文字是否完整清晰。主体框基于实际最终图，超分前后画幅一致时Host会统一两次安全区坐标。轻微构图漂移记提示。'
                    : '本次验收实际交付的最终文件。独立比较原图与最终图，检查超分或合成后的细纹、主体、文字、边缘光晕、接缝和保护区；不能沿用原生图通过作为本次通过依据。wallpaper-native-reference-only仅供对照处理前细节；actual-wallpaper是唯一最终坐标系。所有unknown或violated继续阻塞，不允许为了通过要求再次生图。'
                  const skyReviewFocus = whiteSkyTriggered
                    ? '\n本轮对时钟区过曝白天空做了自然调色：请同时核对新天空的色温、光源方向和人物发丝/主体边缘是否与原图画风自然融合；若出现顶部生硬黑色渐变暗角、假蓝天或明显色温割裂，须在 background 或 style 中明确否决。'
                    : ''
                  const input: VisionInput = { requestId: finalProof.requestId, wallpaperPrompt: { ...prompts.review, text: prompts.review.text + '\n' + qualityFocus + skyReviewFocus + (textureCanvas ? `\n${textureReviewInstruction}` : '') }, ...(settings.processing ? { reasoningEffort: expansionReview ? settings.processing.reasoningEffort : settings.processing.criticalReasoningEffort } : {}), taskBrief, rules: visualRules,
                    images: [{ imageVersionId: output.id, digest: output.blob.digest, mime: output.blob.mime, bytes: finalBytes, role: 'actual-wallpaper' }, original],
                    usage: toJson({ settings: requestSettings, layoutCoordinates: wallpaperLayoutCoordinates(settings), objectPolicy: { mode: attempt.plan.mode, sourceMedium: attempt.plan.sourceMedium, regions: wallpaperModelPlan(attempt.plan).regions, objectRoles: attempt.plan.objectRoles }, ...adaptedSourceReview, composition: { reviewStage: 'post-resolution-final', nativeImageVersionId: native.id, nativeDigest: native.blob.digest, finalImageVersionId: output.id, finalDigest: output.blob.digest, ...(proof.placementCrop ? { placementCrop: proof.placementCrop } : {}) } }) }
                  if (useAdaptedFramingGuide) await addAdaptedFramingGuide(input, this.deps.domain.require('imageVersion', finalProof.analysisId), provider)
                  const includeNative = provider.config.supportsMultiImage && provider.config.maxImages > input.images.length
                  if (includeNative) input.images = [...input.images, { imageVersionId: native.id, digest: native.blob.digest, mime: native.blob.mime, bytes: nativeFrame ?? await this.deps.files.read(native.blob, ctx.signal), role: 'wallpaper-native-reference-only' }]
                  const measured = await committed(item, 'reviewing', input, 'wallpaper-review', prepared => wallpaperReviewOutputSchema(prompts.review.version, prepared.rules.map(rule => rule.ruleId), prepared.images.map(image => image.imageVersionId), output.id, source.id, wallpaperSubjectRepairAuthorized(attempt, settings), attempt.plan.objectRoles, completeCanvasPolicy && !practical, practical, attempt.plan.mode, !!settings.sourceIntentPolicy, protectActionParts, requireExtrema, measureReviewSource && !sourceMeasurementContext?.verifiedSourceMeasurements))
                  let review = await applySourceReview(measured)
                  if (await holdSourceMeasurement(item, review)) return
                  const current = wallpaperStoredSourceReviewV4Schema.safeParse(review)
                  const finalClockPolicy = settings.processing?.clockContrast ?? (whiteSkyTriggered && clockSkyPolicy ? { version: 'white-clock-v1' as const, minimumRatio: clockSkyPolicy.minimumRatio, minimumReadableFraction: clockSkyPolicy.minimumReadableFraction } : undefined)
                  if (current.success) {
                    const quality = corroborated ? applyWallpaperStableFrameReview(current.data, corroborated, settings, sourceLayout, sourceMeasurementContext) : current.data
                    review = finalClockPolicy ? applyWallpaperClockContrast(quality, await wallpaperClockContrast(finalBytes, output.id, settings, finalClockPolicy)) : applyWallpaperNoClockRequirement(quality)
                  }
                  finalProof.review = review; finalProof.reviewedAt = new Date().toISOString(); await save()
                }
                const finalReview = finalProof.review
                const previousSafety = reviewOnly ? savedSafetyMeasurements(item, output) : []
                let finalBoundaryUnavailable = false
                const finalSafety = 'reviewVersion' in finalReview && finalReview.reviewVersion === 'wallpaper-review-source-v4'
                  ? await inspectSafetyBoundary(item, attempt, finalReview, { requestId: finalProof.requestId, wallpaperPrompt: prompts.review, taskBrief, rules: visualRules,
                    images: [{ imageVersionId: output.id, digest: output.blob.digest, mime: output.blob.mime, bytes: finalBytes, role: 'actual-wallpaper' }, original],
                    usage: toJson({ settings: requestSettings, objectPolicy: { mode: attempt.plan.mode, sourceMedium: attempt.plan.sourceMedium, objectRoles: attempt.plan.objectRoles },
                      ...adaptedSourceReview, composition: { reviewStage: 'post-resolution-final', finalImageVersionId: output.id, nativeImageVersionId: native.id } }) }, sourceLayout,
                    originalScene && (scenePlacementRule === 'focal-target-v2' || scenePlacementRule === 'focal-target-v3') && 'reviewVersion' in attempt.review && attempt.review.reviewVersion === 'wallpaper-review-source-v4' ? attempt.review : undefined,
                    !!corroborated || expansionReview?.version === 'expansion-first-v2' && !!proof.placementCrop, previousSafety, sourceMeasurementContext) : undefined
                if (finalSafety) {
                  const finalClockPolicy = settings.processing?.clockContrast ?? (whiteSkyTriggered && clockSkyPolicy ? { version: 'white-clock-v1' as const, minimumRatio: clockSkyPolicy.minimumRatio, minimumReadableFraction: clockSkyPolicy.minimumReadableFraction } : undefined)
                  finalProof.review = finalClockPolicy ? finalSafety.review : applyWallpaperNoClockRequirement(finalSafety.review)
                  finalProof.reviewedAt = new Date().toISOString()
                  finalBoundaryUnavailable = finalSafety.unavailable
                  await save()
                } else if ('reviewVersion' in finalReview && finalReview.reviewVersion === 'wallpaper-review-source-v4' && settings.processing && settings.processing.detailReview !== 'disabled-v1' && wallpaperBoundaryReviewNeeded(finalReview)) {
                  const provider = await (providerPromise ??= this.deps.vision(ctx.spec.config))
                  const pendingReviews = state.items.filter(row => row !== item && pending(row)).length
                  const images: VisionImage[] = [{ imageVersionId: output.id, digest: output.blob.digest, mime: output.blob.mime, bytes: finalBytes, role: 'actual-wallpaper' }, original]
                  const guide = this.deps.domain.require('imageVersion', finalProof.analysisId)
                   const requestId = `${finalProof.requestId}:boundary-detail`
                   const resumeBoundary = attempt.boundaryReview?.requestId === requestId && attempt.boundaryReview.status === 'pending'
                   if (provider.config.supportsMultiImage && provider.config.maxImages >= images.length + 1 && (resumeBoundary || ctx.ledger.snapshot().vision < (ctx.ledger.visionLimit() ?? Infinity) - pendingReviews)) {
                    attempt.boundaryReview = { requestId, status: 'pending' }; await save()
                    const input: VisionInput = { requestId, wallpaperPrompt: { ...prompts.review, text: boundaryReviewPrompt }, reasoningEffort: settings.processing.criticalReasoningEffort, taskBrief, rules: visualRules,
                      images: [...images, { imageVersionId: guide.id, digest: guide.blob.digest, mime: guide.blob.mime, bytes: await this.deps.files.read(guide.blob, ctx.signal), role: 'wallpaper-layout-only' }],
                      usage: toJson({ settings: requestSettings, layoutCoordinates: wallpaperLayoutCoordinates(settings), objectPolicy: { mode: attempt.plan.mode, sourceMedium: attempt.plan.sourceMedium, regions: wallpaperModelPlan(attempt.plan).regions, objectRoles: attempt.plan.objectRoles }, ...adaptedSourceReview,
                        boundaryReview: { initialLayout: finalReview.actualLayout, initialChecks: finalReview.checks, nativeLayout: 'actualLayout' in attempt.review ? attempt.review.actualLayout : undefined, diagnosticOnly: true },
                        composition: { reviewStage: 'post-resolution-final', finalImageVersionId: output.id, nativeImageVersionId: native.id } }) }
                    const measured = await committed(item, 'reviewing', withBorderlineReviewDetails(input, finalReview, settings, sourceLayout, provider), 'wallpaper-review', prepared => wallpaperReviewOutputSchema(prompts.review.version, prepared.rules.map(rule => rule.ruleId), prepared.images.map(image => image.imageVersionId), output.id, source.id, wallpaperSubjectRepairAuthorized(attempt, settings), attempt.plan.objectRoles, completeCanvasPolicy && !practical, practical, attempt.plan.mode, !!settings.sourceIntentPolicy, protectActionParts, requireExtrema, measureReviewSource && !sourceMeasurementContext?.verifiedSourceMeasurements))
                    const boundary = applyWallpaperBoundaryDetail(finalReview, wallpaperStoredSourceReviewV4Schema.parse(await applySourceReview(measured)), requestId, undefined, sourceMeasurementContext)
                    finalProof.review = settings.processing.clockContrast ? boundary : applyWallpaperNoClockRequirement(boundary)
                    attempt.boundaryReview.status = 'completed'
                    if (ctx.spec.fixed.criticalBoundaryReview === 'localized-entity-context-v3') {
                      const localized = await inspectSafetyBoundary(item, attempt, boundary, { ...input, requestId: finalProof.requestId }, sourceLayout, undefined, false, [], sourceMeasurementContext)
                      if (localized) {
                        finalProof.review = settings.processing.clockContrast ? localized.review : applyWallpaperNoClockRequirement(localized.review)
                        finalBoundaryUnavailable = localized.unavailable
                      }
                    }
                    finalProof.reviewedAt = new Date().toISOString(); await save()
                  } else finalBoundaryUnavailable = true
                }
                if (!finalSafety && previousSafety.length && wallpaperVerdict(finalProof.review) === 'pass') {
                  const checked = wallpaperStoredSourceReviewV4Schema.parse(finalProof.review)
                  finalProof.review = holdUnconfirmedBoundary(checked, '同一成品已保存的局部边缘与本次全图测量存在安全冲突，已保留成品待复核。')
                  finalProof.reviewedAt = new Date().toISOString(); await save()
                }
                if (reviewOnly && ctx.spec.fixed.wallpaperNodeIntake === true && wallpaperVerdict(finalProof.review) === 'pass') {
                  const knownBoundary = savedBoundaryEvidence(this.deps.domain, source, output, settings, ctx.runId)
                  const checked = wallpaperStoredSourceReviewV4Schema.safeParse(finalProof.review)
                  if (knownBoundary && checked.success) finalProof.review = holdUnconfirmedBoundary(checked.data, `同一成品已有局部取证确认越出安全区（${knownBoundary.checks.join('、')}）。回执 ${knownBoundary.requestId}`)
                }
                const finalVerdict = wallpaperVerdict(finalProof.review)
                if (referenceConflict || finalVerdict !== 'pass') {
                  if (attempt.backgroundResolution) { attempt.backgroundResolution.status = 'needs-review'; attempt.backgroundResolution.reason = 'The final delivered image requires independent quality review.' }
                  if (!reviewOnly && !recomposeOnly && !finalBoundaryUnavailable && wallpaperReviewReworkAvailable(item, settings)) {
                    const retry = wallpaperEditingRetry(item, settings, source.geometry)
                    if (!retry && pureLayoutFailure(attempt.review)) { item.status = 'needs-review'; item.failedStep = 'reviewing'; item.reason = 'layout-retry-unavailable'; await save(); return }
                    item.status = retry ? 'rendering' : 'planning'; await save(); continue
                  }
                  item.status = 'needs-review'; item.failedStep = 'reviewing'; item.reason = finalBoundaryUnavailable ? 'boundary-review-unavailable' : referenceConflict && finalVerdict === 'pass' ? 'source-review-reference-conflict' : 'final-quality-review-required'; await save(); return
                }
              }
              proof.finalId = output.id
              const stamp = new Date().toISOString(), base = { schemaVersion: 1, profileId: source.profileId, createdAt: stamp }
              const assessment = assessmentSchema.parse({ ...base, id: `wallpaper-review-${contentDigest({ runId: ctx.runId, output: output.id }).slice(10)}`, kind: 'assessment', imageVersionId: output.id, runId: ctx.runId, stage: 'final', ...reviewIdentity, reviewBundleId: `${ctx.runId}:${item.imageVersionId}:${attempt.revision}`, technicalStatus: 'completed', verdict: 'pass', ruleResults: [], cropPotential: 'direct', preferenceScores: {}, data: toJson({ wallpaperReview: attempt.review, settings, reviewedImageVersionId: native.id, reviewedDigest: proof.nativeDigest, deliveredImageVersionId: output.id, postProcessing: { kind: 'resize' }, ...(proof.placementCrop ? { placementCrop: proof.placementCrop } : {}), postResolutionModelReview: !!attempt.postResolutionReview, ...(attempt.postResolutionReview ? { finalReview: attempt.postResolutionReview } : {}) }) })
              const approvedReview = proof.placementCrop ? attempt.postResolutionReview?.review ?? attempt.review : attempt.review
              const selection = selectionSchema.parse({ ...base, id: `wallpaper-selection-${contentDigest({ runId: ctx.runId, imageId: item.imageVersionId }).slice(10)}`, kind: 'selection', runId: ctx.runId, imageVersionId: output.id, assessmentId: assessment.id, qualification: 'auto-qualified', rank: state.items.indexOf(item), warnings: 'layoutWarnings' in approvedReview ? approvedReview.layoutWarnings : [] })
              item.status = 'passed'; delete item.reason; await save([assessment, selection]); await deliverApproved(item); return
            }
            const savedOutput = this.deps.domain.require('imageVersion', attempt.outputId)
            const fromPreview = reviewOnly && expansionReview?.version === 'expansion-first-v2' && savedOutput.id === attempt.nativeReviewCandidate?.previewId
            const output = fromPreview ? this.artifactImage(source, savedOutput, ctx, 'final', item, attempt.revision) : savedOutput
            if (fromPreview) { attempt.outputId = output.id; await save([output]) }
            const finalBytes = await this.deps.files.read(output.blob, ctx.signal)
            if (!attempt.analysisId || !attempt.simulationId) {
              const overlays = await wallpaperOverlays(finalBytes, generatedCanvas ? { ...rendered.geometry, regions: [] } : rendered.geometry, settings), analysis = await this.artifact(source, overlays.analysis, ctx, 'analysis', item, attempt.revision), simulation = await this.artifact(source, overlays.simulation, ctx, 'simulation', item, attempt.revision)
              attempt.analysisId = analysis.image.id; attempt.simulationId = simulation.image.id; await save([...analysis.records, ...simulation.records])
            }
            if (output.geometry.width !== settings.width || output.geometry.height !== settings.height) throw new CuratorError('constraint-conflict', 'wallpaper-output', 'Actual output dimensions differ from the frozen template.')
            if (!(await sharp(finalBytes).stats()).isOpaque) throw new CuratorError('constraint-conflict', 'wallpaper-output', 'The actual wallpaper contains unfilled transparent pixels.')
            item.status = 'reviewing'; delete item.reason; delete item.errorCode; delete item.failedStep
            if (attempt.backgroundResolution) { attempt.backgroundResolution.status = 'reviewing'; attempt.backgroundResolution.reason = '' }
            await save()
            const measuredClock = generatedCanvas && wallpaperGenerativeRepair(settings) && settings.processing?.clockContrast ? await wallpaperClockContrast(finalBytes, output.id, settings, settings.processing.clockContrast) : undefined
            const simulation = this.deps.domain.require('imageVersion', attempt.simulationId!)
            const comparePositionedCanvas = sourceLayout?.reviewWholeSubjects || protectActionParts && !!attempt.plan.actionPartIds?.length
            const positionedReviewGuide = !useCurrentReference && practical && (comparePositionedCanvas || protectActionParts && attempt.plan.mode === 'group') && attempt.layoutAnalysisId
              ? this.deps.domain.require('imageVersion', attempt.layoutAnalysisId) : undefined
            const originalRoles = attempt.plan.objectRoles
            const plannedFocus = verifySourceEdges ? undefined : sourceLayout?.expectedSubjects?.filter(({ entityId }) => !protectActionParts || originalRoles?.some(object => object.entityId === entityId && object.sourceIntent?.layoutFocus))
              .map(({ entityId, rect, focus }) => ({ entityId, rect: focus ?? rect }))
            const focusComparison = verifySourceEdges
              ? 'wallpaper-layout-only展示成品坐标中的完整主体规划。请在actual-wallpaper独立测量相同实体的实际轮廓，省略layoutFocus。'
              : protectActionParts
              ? 'wallpaper-layout-only是已摆放的原图规划，与成品使用相同画布坐标。referenceFocus标明原图焦点所覆盖的部位。只为原图已记录焦点的主体在actual-wallpaper中测量对应layoutFocus。使用成品像素确定完整可见主体和每个关键物件的边缘与位置。'
              : 'wallpaper-layout-only是已摆放的原图规划，与成品使用相同画布坐标。referenceFocus标明原图焦点所覆盖的部位。跟随相同可见部位（例如头顶到手部），在actual-wallpaper中重新测量layoutFocus。使用成品像素确定所有边缘与位置。完整可见主体和关键物件另行测量。'
            if (!attempt.review && daily && !reviewOnly && !attempt.needsOutpaint && !attempt.generation) {
              const verified = wallpaperGeometry(source.geometry, attempt.plan, settings)
              if (!verified.checks.length) {
                const clampUnit = (value: number) => Math.max(0, Math.min(1, value))
                const actualRegions = verified.regions.filter(region => region.role !== 'anchor').map(region => {
                  const x0 = clampUnit(region.left / settings.width), y0 = clampUnit(region.top / settings.height)
                  const x1 = clampUnit((region.left + region.width) / settings.width), y1 = clampUnit((region.top + region.height) / settings.height)
                  return { name: region.name, ...(region.entityId ? { entityId: region.entityId } : {}), role: region.role === 'critical' ? 'critical' as const : 'subject' as const, scope: 'core' as const, rect: { x: x0, y: y0, width: Math.max(1e-6, x1 - x0), height: Math.max(1e-6, y1 - y0) } }
                })
                const extent = actualRegions.length ? 'complete' as const : 'not-applicable' as const
                const directOk = { result: 'satisfied' as const, reason: '日常裁剪原图直接适配，未调用 AI 重绘。' }
                const clockOk = { result: 'satisfied' as const, reason: '日常裁剪已避让顶部时钟区，不启用时间白字对比门槛。' }
                const protectionOk = { result: 'satisfied' as const, reason: `日常裁剪确定性核验通过：成品尺寸 ${settings.width} × ${settings.height}，主体位于安全区及日常容差范围内。` }
                attempt.review = wallpaperStoredSourceReviewV4Schema.parse({
                  reviewVersion: 'wallpaper-review-source-v4',
                  subject: attempt.plan.subject,
                  checks: { subject: directOk, protection: protectionOk, clock: clockOk, readability: clockOk, composition: directOk, background: directOk, style: directOk, clarity: directOk },
                  issues: [],
                  styleResults: [],
                  sourceRepair: directOk,
                  sourceCorrespondence: directOk,
                  subjectIntegrity: {
                    mode: attempt.plan.mode,
                    source: { extent, reason: directOk.reason, imageVersionId: source.id },
                    output: { extent, reason: protectionOk.reason, imageVersionId: output.id },
                    task: directOk,
                  },
                  actualLayout: { imageVersionId: output.id, regions: actualRegions },
                  layoutChecks: [],
                  layoutWarnings: verified.warnings,
                  modelProtectionCheck: protectionOk,
                  modelIssues: [],
                })
                await save()
              }
            }
            if (!attempt.review) {
              const imageDigest = (id: string | undefined) => id ? this.deps.domain.require('imageVersion', id).blob.digest : undefined
              const subjectRects = (plan: WallpaperPlan) => plan.regions.filter(region => region.role === 'subject').map(region => region.rect)
              const unchangedFailure = !reviewOnly && !recomposeOnly && !(ctx.spec.input.practical === 'current' && attempt.retryTarget === 'reviewing') && prompts.detail && item.attempts.slice(0, -1).some(prior => prior.review && wallpaperVerdict(prior.review) === 'reject' && prior.outputId && prior.simulationId
                && imageDigest(prior.outputId) === output.blob.digest && imageDigest(prior.simulationId) === simulation.blob.digest
                && (contentDigest(subjectRects(prior.plan)) === contentDigest(subjectRects(attempt.plan)) || [prior.review.checks.clock, prior.review.checks.readability, prior.review.checks.composition, prior.review.checks.background, prior.review.checks.style].some(check => check.result === 'violated'))
                && imageDigest(prior.clarity?.originalOutputId) === imageDigest(attempt.clarity?.originalOutputId))
              if (unchangedFailure) { item.status = 'needs-review'; item.failedStep = 'reviewing'; item.reason = 'unchanged-review-evidence'; await save(); return }
              const input: VisionInput = { wallpaperPrompt: prompts.review, requestId: `${ctx.runId}:${item.imageVersionId}:review:${attempt.revision}`, taskBrief, rules: visualRules, images: [{ imageVersionId: output.id, digest: output.blob.digest, mime: output.blob.mime, bytes: finalBytes, role: 'actual-wallpaper' }, original, ...(settings.processing?.clockContrast || prompts.review.version !== 'wallpaper-review-source-v4' ? [{ imageVersionId: simulation.id, digest: simulation.blob.digest, mime: simulation.blob.mime, bytes: await this.deps.files.read(simulation.blob, ctx.signal), role: 'lock-screen-simulation-only' }] : [])], usage: toJson({ settings: requestSettings, ...(attempt.generationBrief?.status === 'saved' ? { originalStyleAndDetailRequirements: { styleAnchors: attempt.generationBrief.result.styleAnchors, detailAnchors: attempt.generationBrief.result.detailAnchors } } : {}), ...(wallpaperSubjectRepairAuthorized(attempt, settings) ? { edgeRepair: attempt.detailAnalysis?.edgeRepair } : {}), ...(attempt.detailAnalysis?.retainedUncertainties?.length ? { retainedUnknowns: attempt.detailAnalysis.retainedUncertainties } : {}), ...(generatedCanvas ? { composition: { mode: attempt.compositionMode, nativeSourceRestored: false, instruction: wallpaperGenerativeRepair(settings) ? wallpaperRepairInstructions : 'The actual wallpaper is one complete generated canvas. Original placement is planning evidence only. No native source pixels were pasted over it. Compare visible object identity, count, structure, relative arrangement, colors, materials, markings and text against the original after accounting for one whole-group translation and uniform scale. Independently observe actual final subject and critical regions, then check frozen bounds, completeness and clarity. Apply clock readability only when explicitly configured. Local deformation, independent object movement, new or missing objects, defects and uncertainty prevent acceptance.' } } : {}), measured: { width: output.geometry.width, height: output.geometry.height, protectedSourceRegions: !generatedCanvas && !attempt.clarity?.enhancedOutputId, backgroundTransitionPixels: settings.backgroundTransitionPixels, ...(rendered.generatedSize ? { generatedSize: rendered.generatedSize } : {}) } }) }
              if ((!settings.processing || !wallpaperGenerativeRepair(settings)) && (prompts.review.version === 'wallpaper-review-v4' || prompts.review.version === 'wallpaper-review-source-v1' || prompts.review.version === 'wallpaper-review-source-v2' || prompts.review.version === 'wallpaper-review-source-v3' || prompts.review.version === 'wallpaper-review-source-v4')) {
                const subjects = attempt.plan.regions.filter(region => region.role === 'subject')
                if (subjects.length) {
                  const bounds = (rects: { x: number; y: number; width: number; height: number }[]) => {
                    const left = Math.min(...rects.map(rect => rect.x)), top = Math.min(...rects.map(rect => rect.y)), right = Math.max(...rects.map(rect => rect.x + rect.width)), bottom = Math.max(...rects.map(rect => rect.y + rect.height))
                    const x = Math.max(0, left - (right - left) * 0.05), y = Math.max(0, top - (bottom - top) * 0.05)
                    return { x, y, width: Math.min(1, right + (right - left) * 0.05) - x, height: Math.min(1, bottom + (bottom - top) * 0.05) - y }
                  }
                  const observed = item.attempts.slice(0, -1).findLast(prior => prior.outputId === output.id && prior.review && 'reviewVersion' in prior.review && (prior.review.reviewVersion === 'wallpaper-review-source-v3' || prior.review.reviewVersion === 'wallpaper-review-source-v4'))?.review
                  const baseReview = attempt.clarityBaseReview
                  const actualRegions = baseReview && 'reviewVersion' in baseReview && (baseReview.reviewVersion === 'wallpaper-review-source-v3' || baseReview.reviewVersion === 'wallpaper-review-source-v4') ? baseReview.actualLayout.regions : observed && 'reviewVersion' in observed && (observed.reviewVersion === 'wallpaper-review-source-v3' || observed.reviewVersion === 'wallpaper-review-source-v4') ? observed.actualLayout.regions : undefined
                  input.detailRegions = [{ imageVersionId: source.id, rect: bounds((generatedCanvas ? attempt.plan.regions : subjects).map(region => region.rect)) }, { imageVersionId: output.id, rect: generatedCanvas ? actualRegions ? bounds(actualRegions.map(region => region.rect)) : { x: 0, y: 0, width: 1, height: 1 } : bounds(rendered.geometry.regions.filter(region => region.role === 'subject').map(region => ({ x: region.left / settings.width, y: region.top / settings.height, width: region.width / settings.width, height: region.height / settings.height }))) }]
                }
              }
              if (attempt.clarity?.enhancedOutputId && attempt.clarity.originalOutputId) {
                const before = this.deps.domain.require('imageVersion', attempt.clarity.originalOutputId)
                input.images = [...input.images, { imageVersionId: before.id, digest: before.blob.digest, mime: before.blob.mime, bytes: await this.deps.files.read(before.blob, ctx.signal), role: 'wallpaper-before-enhancement' }]
                input.usage = { ...typeof input.usage === 'object' && input.usage !== null ? input.usage : {}, clarity: { enhanced: true, ...attempt.clarity, policy: settings.clarity, unchangedCriticalRegions: !generatedCanvas } }
              }
              if (attempt.backgroundResolution?.originalId) {
                const background = this.deps.domain.require('imageVersion', attempt.backgroundResolution.originalId)
                input.images = [...input.images, { imageVersionId: background.id, digest: background.blob.digest, mime: background.blob.mime, bytes: await this.deps.files.read(background.blob, ctx.signal), role: 'background-before-super-resolution-only' }]
                input.usage = { ...typeof input.usage === 'object' && input.usage !== null ? input.usage : {}, backgroundResolution: { ...attempt.backgroundResolution, policy: settings.backgroundResolution, nativeGeneration: false, protectedSourceRegions: !generatedCanvas, acceptance: wallpaperGenerativeRepair(settings) ? wallpaperRepairInstructions : generatedCanvas ? `This standalone canvas is the complete saved model image, reconstructed by ${attempt.backgroundResolution.model}. No original pixels were pasted over it. Compare every subject, identity, structure, relative arrangement, color, material, text and marking against the supplied original after accounting for whole-group translation and uniform scale. Verify actual full-frame subject safety bounds, completeness and clarity; apply clock readability only when explicitly configured. Reject changes, missing structures, duplicated objects, invented textures, blur or uncertainty. Saved native placement is a planning reference, not evidence that generated subjects stayed inside it.` : `The saved low-resolution background was reconstructed by ${attempt.backgroundResolution.model}, not generated at the target resolution. Compare editable background against its original and the actual final wallpaper. Reject visible tile seams, ringing, halos, changed color, invented structures or unnatural ground, sky and horizon transitions. Source subject and critical regions were pasted last from the original; judge their actual clarity and every existing check without relaxing any criterion.` } }
              }
              input.usage = toJson({ ...typeof input.usage === 'object' && input.usage !== null ? input.usage : {}, layoutCoordinates: wallpaperLayoutCoordinates(settings), objectPolicy: { mode: attempt.plan.mode, sourceMedium: attempt.plan.sourceMedium, coordinateSystem: 'source-image-normalized', sourceImageVersionId: attempt.plan.imageVersionId, regions: wallpaperModelPlan(attempt.plan).regions, objectRoles: attempt.plan.objectRoles }, sourceEdgeContinuation })
              if (daily) {
                delete input.detailRegions
                input.images = input.images.filter(image => ['actual-wallpaper', 'wallpaper-original'].includes(image.role ?? ''))
                input.usage = toJson({
                  settings: { width: settings.width, height: settings.height, safe: settings.safe, acceptance: settings.processing?.acceptance },
                  layoutCoordinates: wallpaperLayoutCoordinates(settings),
                  plannedSubjects: attempt.plan.regions.filter(region => region.role !== 'anchor').map(region => ({ name: region.name, role: region.role })),
                })
              } else if (practical) {
                delete input.detailRegions
                const nativeBeforeResolution = input.images.find(image => image.role === 'background-before-super-resolution-only')
                input.images = input.images.filter(image => ['actual-wallpaper', 'wallpaper-original', 'lock-screen-simulation-only'].includes(image.role ?? ''))
                let referenceFocus: WallpaperSourceLayout['expectedSubjects']
                if (positionedReviewGuide && comparePositionedCanvas) {
                  const provider = await (providerPromise ??= this.deps.vision(ctx.spec.config))
                  if (provider.config.supportsMultiImage && input.images.length < provider.config.maxImages) {
                    input.images = [...input.images, { imageVersionId: positionedReviewGuide.id, digest: positionedReviewGuide.blob.digest, mime: positionedReviewGuide.blob.mime, bytes: await this.deps.files.read(positionedReviewGuide.blob, ctx.signal), role: 'wallpaper-layout-only' }]
                    input.wallpaperPrompt = { ...prompts.review, text: `${prompts.review.text}\n${focusComparison}` }
                    referenceFocus = plannedFocus
                  }
                }
                if (nativeBeforeResolution) {
                  const provider = await (providerPromise ??= this.deps.vision(ctx.spec.config))
                  if (provider.config.supportsMultiImage && input.images.length < provider.config.maxImages) {
                    input.images = [...input.images, nativeBeforeResolution]
                    input.wallpaperPrompt = { ...input.wallpaperPrompt!, text: `${input.wallpaperPrompt!.text}\nbackground-before-super-resolution-only 是生图原件，仅供对照超分前后的边缘、颜色和细节。只在 actual-wallpaper 上测量安全区和判定交付质量。` }
                  }
                }
                input.usage = toJson({ settings: { width: settings.width, height: settings.height, safe: settings.safe, acceptance: settings.processing?.acceptance }, layoutCoordinates: wallpaperLayoutCoordinates(settings), objectPolicy: { mode: attempt.plan.mode, sourceMedium: attempt.plan.sourceMedium, objectRoles: coreSubjectMeasurements ? attempt.plan.objectRoles : attempt.plan.objectRoles?.filter(object => settings.sourceIntentPolicy ? object.role !== 'supporting' : object.role === 'primary') }, ...adaptedSourceReview, referenceFocus })
              }
              const reviewSchema = (prepared: VisionInput) => daily
                ? wallpaperReviewOutputSchema(prompts.review.version, prepared.rules.map(rule => rule.ruleId), prepared.images.map(image => image.imageVersionId), output.id, source.id, false, undefined, false, true, attempt.plan.mode, false, false, false, false)
                : wallpaperReviewOutputSchema(prompts.review.version, prepared.rules.map(rule => rule.ruleId), prepared.images.map(image => image.imageVersionId), output.id, source.id, wallpaperGenerativeRepair(settings), attempt.plan.objectRoles, completeCanvasPolicy && !practical, practical, attempt.plan.mode, !!settings.sourceIntentPolicy, protectActionParts, requireExtrema, measureReviewSource && !sourceMeasurementContext?.verifiedSourceMeasurements)
              if (textureCanvas) input.wallpaperPrompt = { ...prompts.review, text: `${input.wallpaperPrompt?.text ?? prompts.review.text}\n${textureReviewInstruction}` }
              const review = await committed(item, 'reviewing', input, 'wallpaper-review', reviewSchema)
              attempt.review = await applySourceReview(review)
              if (await holdSourceMeasurement(item, attempt.review)) return
              if (!settings.processing?.clockContrast) {
                const currentReview = wallpaperStoredSourceReviewV4Schema.safeParse(attempt.review)
                if (currentReview.success) attempt.review = applyWallpaperNoClockRequirement(currentReview.data)
              }
              await save()
              let canvasReview = wallpaperStoredSourceReviewV4Schema.safeParse(attempt.review)
              if (measuredClock && canvasReview.success) {
                attempt.review = applyWallpaperClockContrast(canvasReview.data, measuredClock)
                canvasReview = wallpaperStoredSourceReviewV4Schema.safeParse(attempt.review)
                await save()
              }
              if (settings.processing && settings.processing.detailReview !== 'disabled-v1' && generatedCanvas && canvasReview.success) {
                const targets = wallpaperCriticalReviewTargets(canvasReview.data)
                const focus = wallpaperCriticalReviewFocus(canvasReview.data)
                const provider = await (providerPromise ??= this.deps.vision(ctx.spec.config))
                if (targets.length && focus && provider.config.supportsMultiImage && provider.config.maxImages >= 5) {
                  const previous = item.attempts.flatMap(row => {
                    const review = wallpaperStoredSourceReviewV4Schema.safeParse(row.review)
                    return row.plan.imageVersionId === source.id && row.outputId && imageDigest(row.outputId) === output.blob.digest && review.success ? [review.data] : []
                  })
                  const { evidenceDigest, cached, mayInspect } = wallpaperCriticalReviewHistory({ source: source.blob.digest, output: output.blob.digest, focus, targets }, previous)
                  if (cached) {
                    attempt.review = applyWallpaperCriticalDetail(canvasReview.data, cached, settings, cached.criticalDetail!.requestId, sourceLayout, sourceMeasurementContext)
                  } else if (mayInspect) {
                  const requestId = `${input.requestId}:critical-detail`
                  const detailInput: VisionInput = { ...input, requestId, wallpaperPrompt: { ...input.wallpaperPrompt!, text: `${input.wallpaperPrompt!.text}\n本次是唯一一次high局部复核，仅针对${targets.join('、')}的unknown；使用本次原图与成品局部真实像素。局部图的边缘不是画布边缘。其余已确定结论保持原状，不能因重新叙述而改判。` }, reasoningEffort: settings.processing.criticalReasoningEffort,
                    images: input.images.filter(image => ['actual-wallpaper', 'wallpaper-original', 'lock-screen-simulation-only'].includes(image.role)),
                    detailRegions: [{ imageVersionId: source.id, rect: focus.sourceRect }, { imageVersionId: output.id, rect: focus.outputRect }],
                    usage: toJson({ ...typeof input.usage === 'object' && input.usage !== null ? input.usage : {}, criticalReview: { targets, question: focus.question, initialChecks: canvasReview.data.checks, initialSourceCorrespondence: canvasReview.data.sourceCorrespondence, initialSourceRepair: canvasReview.data.sourceRepair } }) }
                  const detail = await committed(item, 'reviewing', detailInput, 'wallpaper-review', reviewSchema)
                  const checked = wallpaperStoredSourceReviewV4Schema.parse(await applySourceReview(detail))
                  const merged = applyWallpaperCriticalDetail(canvasReview.data, checked, settings, requestId, sourceLayout, sourceMeasurementContext)
                  attempt.review = wallpaperStoredSourceReviewV4Schema.parse({ ...merged, ...(practical && checked.practicalReview ? { practicalReview: checked.practicalReview } : {}), criticalDetail: { ...merged.criticalDetail, evidenceDigest } })
                  }
                }
              }
            }
            const practicalReview = wallpaperStoredSourceReviewV4Schema.safeParse(attempt.review)
            const knownBoundary = reviewOnly && ctx.spec.fixed.wallpaperNodeIntake === true ? savedBoundaryEvidence(this.deps.domain, source, output, settings, ctx.runId) : undefined
            const samePixels = reviewOnly && expansionReview?.version === 'expansion-first-v2' ? item.attempts.slice(0, -1).flatMap(saved => {
              if (!saved.outputId || !requireExtrema && saved.boundaryReview?.status !== 'completed' || this.deps.domain.repository.get('imageVersion', saved.outputId)?.blob.digest !== output.blob.digest) return []
              const measured = wallpaperStoredSourceReviewV4Schema.safeParse(wallpaperAttemptReview(saved))
              return measured.success ? [measured.data] : []
            }) : []
            const previousSafety = reviewOnly ? savedSafetyMeasurements(item, output) : []
            for (const measured of previousSafety) if (!samePixels.some(review => review.criticalDetail?.requestId === measured.criticalDetail?.requestId)) samePixels.push(measured)
            if (knownBoundary && !samePixels.some(review => review.criticalDetail?.requestId === knownBoundary.requestId)) samePixels.push(knownBoundary.review)
            const targetedReworkSafety = settings.processing?.detailReview === 'disabled-v1' && !reviewOnly && !recomposeOnly && wallpaperReviewReworkAvailable(item, settings)
              && practicalReview.success && pureLayoutFailure(practicalReview.data) && practicalReview.data.layoutChecks.some(check => /^(?:safe-top-overlap|automobile-outside|critical-outside):/u.test(check))
              && attempt.boundaryReview?.status !== 'completed'
            const deliveredSafety = practical && practicalReview.success
              ? await inspectSafetyBoundary(item, attempt, practicalReview.data, { requestId: `${ctx.runId}:${item.imageVersionId}:review:${attempt.revision}`, wallpaperPrompt: prompts.review, taskBrief, rules: visualRules,
                images: [{ imageVersionId: output.id, digest: output.blob.digest, mime: output.blob.mime, bytes: finalBytes, role: 'actual-wallpaper' }, original],
                usage: toJson({ settings: requestSettings, objectPolicy: { mode: attempt.plan.mode, sourceMedium: attempt.plan.sourceMedium, objectRoles: attempt.plan.objectRoles },
                  ...adaptedSourceReview }) }, sourceLayout, undefined, false, samePixels, sourceMeasurementContext, targetedReworkSafety) : undefined
            if (deliveredSafety) {
              attempt.review = settings.processing?.clockContrast ? deliveredSafety.review : applyWallpaperNoClockRequirement(deliveredSafety.review)
              if (deliveredSafety.unavailable) { item.status = 'needs-review'; item.failedStep = 'reviewing'; item.reason = 'boundary-review-unavailable'; await save(); return }
              await save()
            } else if (!measureReviewSource && settings.processing?.detailReview !== 'disabled-v1' && practical && practicalReview.success && practicalReview.data.layoutChecks.length && !practicalReview.data.modelIssues.length && !practicalReview.data.practicalReview?.uncertainties.length && attempt.boundaryReview?.status !== 'completed') {
              const priorRequest = attempt.boundaryReview?.requestId
              const provider = await (providerPromise ??= this.deps.vision(ctx.spec.config))
              const pendingReviews = state.items.filter(row => row !== item && pending(row)).length
              if (!provider.config.supportsMultiImage || provider.config.maxImages < 3 || !priorRequest && ctx.ledger.snapshot().vision >= (ctx.ledger.visionLimit() ?? Infinity) - pendingReviews) {
                item.status = 'needs-review'; item.failedStep = 'reviewing'; item.reason = 'boundary-review-unavailable'; await save(); return
              }
              const measurementLayout = sourceLayout && priorRequest?.endsWith(':source-and-actual:layout-confirm') ? { ...sourceLayout, expectedActionParts: [] } : sourceLayout
              const sourceTargets = wallpaperSourceMeasurementTargets(attempt.plan, measurementLayout, practicalReview.data.layoutChecks, practicalReview.data.actualLayout.regions, coreSubjectMeasurements)
              const measureActionParts = sourceTargets.some(target => attempt.plan.actionPartIds?.includes(target.entityId))
              const requestId = priorRequest ?? `${ctx.runId}:${item.imageVersionId}:review:${attempt.revision}:${measureActionParts ? 'source-parts-and-actual' : sourceTargets.length ? 'source-and-actual' : 'actual-pixels'}:layout-confirm`
              const measureSource = requestId.endsWith(':source-and-actual:layout-confirm') || requestId.endsWith(':source-parts-and-actual:layout-confirm')
              attempt.boundaryReview = { requestId, status: 'pending' }; await save()
              // Pending historical requests keep the guide and prompt that identify their saved receipts.
              const useActualGuide = measureSource || requestId.endsWith(':actual-pixels:layout-confirm')
              const plannedGuide = useActualGuide ? undefined : positionedReviewGuide
              let guide = plannedGuide
              if (!guide) {
                const artifact = await this.artifact(source, (await wallpaperOverlays(finalBytes, { ...rendered.geometry, regions: [] }, settings)).analysis, ctx, 'analysis', item, attempt.revision)
                guide = artifact.image; await save(artifact.records)
              }
              const remeasure = measureSource
                 ? `返回两个独立字段。先填写sourceMeasurements，只观察wallpaper-original，在原图坐标中重测指定实体的${coreSubjectMeasurements ? '主体测量范围' : '完整可见轮廓'}。建筑量到实体塔基或建筑底面，排除相邻山坡、地面、植被、投影和背景。不得参考成品坐标或用成品反推原图。看不清实际边缘就返回unknown。然后填写review，按同一轮廓标准独立检查actual-wallpaper。wallpaper-layout-only与成品同坐标，只用于核对成品安全线。` + (measureSubjectEdges ? wallpaperMeasuredSubjectInstructions : coreSubjectMeasurements ? requireExtrema ? wallpaperPrimaryMeasurementInstructions : wallpaperCoreMeasurementInstructions : '') + (measureActionParts ? '手持件量可见实体两端，排除手指、袖口、承托物、倒影，并区分正常遮挡。' : '')
                : useActualGuide
                ? '本次只核对成品坐标。wallpaper-layout-only使用与actual-wallpaper相同的成品画面，叠加安全区标注。用这两张同坐标图定位实际可见边缘，逐边比对安全线；原图只用于核对身份、外观和原有遮挡。主体框须覆盖焦点框四边；手持道具从可见末端量到另一端，排除手指、袖口、承托物和倒影。主体框排除独立托盘、背景、投影和留白。现有数据无法确定边缘时，请报告疑点。'
                : protectActionParts
                ? '本次仅核对一次布局矛盾：快速检查没有发现明确缺陷，但估算框触发布局检查。请依据完整成品与单独安全区辅助图重新定位主体和关键道具，紧贴可见边缘，不把托盘、投影、背景或留白并入主框。仍不确定就如实保留疑点，不能据粗略框要求重新生图。'
                : '本次仅核对一次布局矛盾：快速检查没有发现明确缺陷，但其估算框触发安全区检查。请依据完整成品与单独安全区辅助图重新定位主体主要体量，紧贴主体本身，不把托盘、投影、背景或留白并入主框；不要沿用上次估算。外围小细节可自然伸出。仍不确定就如实保留疑点，不能据粗略框要求重新生图。'
              const comparisonRoles = measureSource ? attempt.plan.objectRoles?.map(({ rect: _estimate, ...object }) => object) : attempt.plan.objectRoles
              const confirmation: VisionInput = { requestId, wallpaperPrompt: { ...prompts.review, text: `${prompts.review.text}\n${remeasure}${plannedGuide ? `\n${focusComparison}` : ''}` }, taskBrief, rules: visualRules, reasoningEffort: settings.processing!.criticalReasoningEffort,
                images: [{ imageVersionId: output.id, digest: output.blob.digest, mime: output.blob.mime, bytes: finalBytes, role: 'actual-wallpaper' }, original, { imageVersionId: guide.id, digest: guide.blob.digest, mime: guide.blob.mime, bytes: await this.deps.files.read(guide.blob, ctx.signal), role: 'wallpaper-layout-only' }], usage: toJson({ settings: { width: settings.width, height: settings.height, safe: settings.safe, acceptance: settings.processing?.acceptance }, objectPolicy: { mode: attempt.plan.mode, sourceMedium: attempt.plan.sourceMedium, objectRoles: comparisonRoles }, ...adaptedSourceReview, layoutCoordinates: wallpaperLayoutCoordinates(settings), referenceFocus: plannedGuide ? plannedFocus : undefined, ...(measureSource ? { sourceMeasurementTargets: sourceTargets } : protectActionParts ? { remeasure: practicalReview.data.layoutChecks } : {}) }) }
              const confirmationSchema: z.ZodType<WallpaperPracticalReview> = wallpaperPracticalReviewOutputSchema(source.id, output.id, attempt.plan.objectRoles?.filter(object => settings.sourceIntentPolicy ? object.role !== 'supporting' : object.role === 'primary'), attempt.plan.mode, !!settings.sourceIntentPolicy, protectActionParts, requireExtrema)
              const localized = withBorderlineReviewDetails(confirmation, practicalReview.data, settings, sourceLayout, provider)
              const confirmed = measureSource && sourceLayout
                ? await committed(item, 'reviewing', localized, 'wallpaper-review', z.strictObject({ sourceMeasurements: wallpaperSourceMeasurementSchema(source.id, sourceTargets), review: confirmationSchema }))
                : { sourceMeasurements: undefined, review: await committed(item, 'reviewing', localized, 'wallpaper-review', confirmationSchema) }
              const retainedMeasurements = practicalReview.data.practicalReview?.sourceMeasurements
              const measurements = confirmed.sourceMeasurements ? {
                sourceImageVersionId: source.id,
                measurements: [...retainedMeasurements?.measurements.filter(row => !confirmed.sourceMeasurements?.measurements.some(next => next.entityId === row.entityId)) ?? [], ...confirmed.sourceMeasurements.measurements],
              } : retainedMeasurements
              const measured = sourceLayout && measurements ? wallpaperMeasuredSourceLayout(sourceLayout, measurements, source.geometry, attempt.plan.placement, settings, sourceMeasurementContext?.objectRoles) : sourceLayout
              const applyConfirmed = async (observation: WallpaperPracticalReview) => wallpaperStoredSourceReviewV4Schema.parse(await applySourceReview(observation.protocol === 'practical-v2' && measurements ? { ...observation, sourceMeasurements: measurements } : observation, measured))
              let review = await applyConfirmed(confirmed.review)
              let completedRequestId = requestId
              const priorEdges = wallpaperBorderlineReviewRegions(practicalReview.data.actualLayout, settings, sourceLayout).slice(0, localized.detailRegions?.length ?? 0)
              const sameEdge = (first: BorderlineRegion, second: BorderlineRegion) => first.edge === second.edge && sameBorderlineSubject(first, second)
              const overflowIssue = (target: BorderlineRegion) => `subject-overflow:${target.name}`
              const newEdges = wallpaperBorderlineReviewRegions(review.actualLayout, settings, measured).filter(target => review.layoutChecks.includes(overflowIssue(target)) && !priorEdges.some(prior => sameEdge(prior, target)))
              if (ctx.spec.fixed.criticalBoundaryReview !== 'localized-entity-context-v3' && newEdges.length && review.layoutChecks.every(check => newEdges.some(target => overflowIssue(target) === check))
                && review.issues.every(issue => issue.kind === 'layout' && issue.check === 'protection') && !review.practicalReview?.uncertainties.length) {
                const edgeRequestId = `${requestId.slice(0, requestId.indexOf(':'))}:${item.imageVersionId}:review:${attempt.revision}:actual-edge:layout-confirm`
                const edgeInput = withBorderlineReviewDetails({
                  ...confirmation, requestId: edgeRequestId, images: confirmation.images.filter(image => image.role !== 'wallpaper-layout-only'),
                  wallpaperPrompt: { ...prompts.review, text: `${prompts.review.text}\n同一成品的前次复核出现新的主体临界越界估计。结合完整成品与局部图确认指定主体边缘；排除独立托盘、投影、留白及其他陪衬。其余主体、保真和缺陷结论沿用priorReview。局部图无法确认主体或边缘时，明确报告疑点。` },
                  usage: toJson({ settings: { width: settings.width, height: settings.height, safe: settings.safe, acceptance: settings.processing?.acceptance }, objectPolicy: { mode: attempt.plan.mode, sourceMedium: attempt.plan.sourceMedium, objectRoles: comparisonRoles }, ...adaptedSourceReview, layoutCoordinates: wallpaperLayoutCoordinates(settings), priorReview: confirmed.review }),
                }, review, settings, measured, provider, newEdges)
                let detail: WallpaperPracticalReview | undefined
                if (edgeInput.detailRegions?.length === newEdges.length) {
                  try {
                    // Keep the first request pending so recovery can replay it before recreating the same crops.
                    detail = await committed(item, 'reviewing', edgeInput, 'wallpaper-review', confirmationSchema, { visionCeiling: (ctx.ledger.visionLimit() ?? Infinity) - pendingReviews })
                    completedRequestId = edgeRequestId
                  } catch (error) {
                    if (!(error instanceof CuratorError && error.code === 'budget-exhausted') && !(error instanceof MediaError && (error.code === 'vision-detail-unavailable' || error.code === 'vision-image-too-large'))) throw error
                  }
                }
                const updated = detail && applyFocusedBorderlineObservation(confirmed.review, detail, newEdges, measured)
                if (updated) {
                  review = await applyConfirmed(updated)
                  const unchecked = wallpaperBorderlineReviewRegions(review.actualLayout, settings, measured).some(target => !newEdges.some(selected => sameEdge(selected, target)))
                  if (unchecked || review.layoutChecks.some(check => !newEdges.some(target => overflowIssue(target) === check))) review = holdUnconfirmedBoundary(review, '局部复核后仍有其他布局疑点，已保留成品待复核。')
                } else {
                  review = holdUnconfirmedBoundary(review, detail ? '局部复核未确认实际主体边缘，已保留成品待复核。' : '当前无法核对主体边缘局部，已保留成品待复核。')
                }
              }
              if (measureSource && sourceLayout && measured === sourceLayout && review.practicalReview && review.issues.every(issue => issue.kind === 'layout' && issue.check === 'protection')
                && wallpaperSourceMeasurementTargets(attempt.plan, sourceLayout, review.layoutChecks, review.actualLayout.regions, coreSubjectMeasurements).some(target => sourceTargets.some(selected => selected.entityId === target.entityId))) {
                review = holdUnconfirmedBoundary(review, '无法独立确认原图主体的边界，已保留成品以复核体量和位置。')
              }
              attempt.review = settings.processing?.clockContrast ? review : applyWallpaperNoClockRequirement(review)
              attempt.boundaryReview = { requestId: completedRequestId, status: 'completed' }
              if (ctx.spec.fixed.criticalBoundaryReview === 'localized-entity-context-v3') {
                const boundary = await inspectSafetyBoundary(item, attempt, review, { ...confirmation, requestId: `${ctx.runId}:${item.imageVersionId}:review:${attempt.revision}` }, measured, undefined, false, [], sourceMeasurementContext)
                if (boundary) {
                  attempt.review = settings.processing?.clockContrast ? boundary.review : applyWallpaperNoClockRequirement(boundary.review)
                  if (boundary.unavailable) { item.status = 'needs-review'; item.failedStep = 'reviewing'; item.reason = 'boundary-review-unavailable'; await save(); return }
                }
              }
              await save()
            }
            if (measuredClock) {
              const currentReview = wallpaperStoredSourceReviewV4Schema.safeParse(attempt.review)
              if (currentReview.success) attempt.review = applyWallpaperClockContrast(currentReview.data, measuredClock)
            }
            if (!settings.processing?.clockContrast) {
              const currentReview = wallpaperStoredSourceReviewV4Schema.safeParse(attempt.review)
              if (currentReview.success) attempt.review = applyWallpaperNoClockRequirement(currentReview.data)
            }
            if (!deliveredSafety && previousSafety.length && wallpaperVerdict(attempt.review) === 'pass') {
              attempt.review = holdUnconfirmedBoundary(wallpaperStoredSourceReviewV4Schema.parse(attempt.review), '同一成品已保存的局部边缘与本次全图测量存在安全冲突，已保留成品待复核。')
            }
            if (knownBoundary && wallpaperVerdict(attempt.review) === 'pass') {
              const checked = wallpaperStoredSourceReviewV4Schema.safeParse(attempt.review)
              if (checked.success) attempt.review = holdUnconfirmedBoundary(checked.data, `同一成品已有局部取证确认越出安全区（${knownBoundary.checks.join('、')}）。回执 ${knownBoundary.requestId}`)
            }
            attempt.reviewedAt = new Date().toISOString()
            if (attempt.review && 'reviewVersion' in attempt.review && (attempt.review.reviewVersion === 'wallpaper-review-source-v3' || attempt.review.reviewVersion === 'wallpaper-review-source-v4')) {
              const actualRegions = daily ? attempt.review.actualLayout.regions.filter(region => !('scope' in region) || region.scope === 'core') : attempt.review.actualLayout.regions
              const actual = wallpaperGeometry(output.geometry, { ...attempt.plan, objectRoles: undefined, regions: actualRegions, placement: { scale: 1, left: 0, top: 0 } }, settings)
              const overlays = await wallpaperOverlays(finalBytes, actual, settings)
              const analysis = await this.artifact(source, overlays.analysis, ctx, 'analysis', item, attempt.revision)
              attempt.analysisId = analysis.image.id; await save(analysis.records)
            }
            await save()
            if ('clarity' in attempt.review.checks) {
              const check = attempt.review.checks.clarity
              attempt.clarity = { ...attempt.clarity, status: check.result === 'satisfied' ? attempt.clarity?.enhancedOutputId ? 'passed' : 'not-needed' : 'needs-review', reason: check.reason }
              const otherChecksPassed = Object.entries(attempt.review.checks).every(([key, row]) => key === 'clarity' || row.result === 'satisfied') && (!('sourceRepair' in attempt.review) || attempt.review.sourceRepair.result === 'satisfied') && (!('sourceCorrespondence' in attempt.review) || attempt.review.sourceCorrespondence.result === 'satisfied')
              if (check.result === 'violated' && otherChecksPassed) {
                if (!wallpaperGenerativeRepair(settings)) { item.status = 'needs-review'; item.reason = check.reason; await save(); return }
              }
              await save()
            }
            const verdict = wallpaperVerdict(attempt.review)
            if (attempt.backgroundResolution) {
              Object.assign(attempt.backgroundResolution, wallpaperBackgroundReview(attempt.review))
              await save()
            }
            if (verdict === 'pass') {
              if (referenceConflict) {
                item.status = 'needs-review'; item.failedStep = 'reviewing'; item.reason = 'source-review-reference-conflict'
                await save(); return
              }
              const stamp = new Date().toISOString(), base = { schemaVersion: 1, profileId: source.profileId, createdAt: stamp }
              const assessment = assessmentSchema.parse({ ...base, id: `wallpaper-review-${contentDigest({ runId: ctx.runId, output: output.id }).slice(10)}`, kind: 'assessment', imageVersionId: output.id, runId: ctx.runId, stage: 'final', ...reviewIdentity, reviewBundleId: `${ctx.runId}:${item.imageVersionId}:${attempt.revision}`, technicalStatus: 'completed', verdict: 'pass', ruleResults: [], cropPotential: 'direct', preferenceScores: {}, data: toJson({ wallpaperReview: attempt.review, settings, inferredRegions: true }) })
              const selection = selectionSchema.parse({ ...base, id: `wallpaper-selection-${contentDigest({ runId: ctx.runId, imageId: item.imageVersionId }).slice(10)}`, kind: 'selection', runId: ctx.runId, imageVersionId: output.id, assessmentId: assessment.id, qualification: 'auto-qualified', rank: state.items.indexOf(item), warnings: 'layoutWarnings' in attempt.review ? attempt.review.layoutWarnings : [] })
              item.status = 'passed'; delete item.reason
              await save([assessment, selection])
              await deliverApproved(item)
              return
            }
            item.reason = attempt.review.issues.map(issue => issue.reason).join('；')
            if (reviewOnly || 'subjectIntegrity' in attempt.review && attempt.review.subjectIntegrity.source.extent === 'cut-off' && !('sourceRepairAuthorized' in attempt.review && attempt.review.sourceRepairAuthorized === true)) {
              const assessment = assessmentSchema.parse({ schemaVersion: 1, profileId: source.profileId, createdAt: new Date().toISOString(), id: `wallpaper-review-${contentDigest({ runId: ctx.runId, output: output.id }).slice(10)}`, kind: 'assessment', imageVersionId: output.id, runId: ctx.runId, stage: 'final', ...reviewIdentity, reviewBundleId: `${ctx.runId}:${item.imageVersionId}:${attempt.revision}`, technicalStatus: 'completed', verdict, ruleResults: [], cropPotential: 'direct', preferenceScores: {}, data: toJson({ wallpaperReview: attempt.review, settings, inferredRegions: true }) })
              item.status = verdict === 'reject' ? 'rejected' : 'needs-review'; await save([assessment]); return
            }
            if (recomposeOnly || 'styleMatch' in attempt.review && attempt.review.checks.style.result !== 'satisfied' && Object.entries(attempt.review.checks).every(([key, check]) => key === 'style' || check.result === 'satisfied')) { item.status = 'needs-review'; await save(); return }
            if (wallpaperReviewReworkAvailable(item, settings)) {
              const retry = wallpaperEditingRetry(item, settings, source.geometry)
              if (!retry && pureLayoutFailure(attempt.review)) { item.status = 'needs-review'; item.failedStep = 'reviewing'; item.reason = 'layout-retry-unavailable'; await save(); return }
              item.status = retry ? 'rendering' : 'planning'; await save(); continue
            }
            if (practical || daily) { item.status = 'needs-review'; await save(); return }
            if (verdict === 'needs-review') { item.status = 'needs-review'; await save(); if (await decide(item, source, original)) continue; return }
            if (attempt.needsOutpaint && wallpaperContentEditCount(item) >= settings.maxEditsPerImage || wallpaperReworkCount(item) >= settings.maxReworks) {
              item.status = 'needs-review'; item.reason = attempt.needsOutpaint && wallpaperContentEditCount(item) >= settings.maxEditsPerImage ? 'edit-limit' : 'rework-limit'; await save(); return
            }
            if (settings.decision?.enabled && prompts.decision) { item.status = 'needs-review'; await save(); if (await decide(item, source, original)) continue; return }
            if (wallpaperReworkCount(item) >= settings.maxReworks) { item.status = 'needs-review'; item.reason ||= 'rework-limit'; await save(); return }
            if (attempt.needsOutpaint && attempt.review.issues.length > 0 && attempt.review.issues.every(issue => issue.kind === 'background')) { item.attempts.push({ ...wallpaperGenerationRetry(attempt, new Date().toISOString()), retryFrom: 'reviewing' }); delete item.reason; await save() }
          }
        } catch (error) {
          await failed(item, error)
          if (item.detailInspection?.status === 'failed') return
          if (decisionSource && decisionOriginal && await decide(item, decisionSource, decisionOriginal)) await process(item)
        }
      }
      // Continued batches retain the original review identity and record child-owned qualification.
      const parentId = typeof ctx.spec.input.continuationOf === 'string' ? ctx.spec.input.continuationOf : undefined
      const ancestorIds: string[] = []
      const ancestorSet = new Set<string>([ctx.runId])
      for (let cursor = parentId; cursor && !ancestorSet.has(cursor);) {
        ancestorSet.add(cursor)
        ancestorIds.push(cursor)
        const ancestor = this.deps.domain.repository.get('run', cursor)
        const nextParent = ancestor ? specOf(ancestor).input.continuationOf : undefined
        cursor = typeof nextParent === 'string' ? nextParent : undefined
      }
      const qualificationRuns = [ctx.runId, ...ancestorIds]
      const qualifications = new Map(qualificationRuns.flatMap(id => this.deps.domain.repository.listIn(runAggregateId(this.deps.domain.repository, id), 'selection')
        .filter(row => row.qualification === 'auto-qualified' && row.runId === id))
        .sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0).map(row => [`${row.runId}:${row.imageVersionId}`, row]))
      const inherited: CuratorRecord[] = []
      const retained = (ctx.spec.input.recheckAll === 'unresolved' || ctx.spec.input.continuationKind === 'replan-current') && ctx.spec.fixed.initialWallpaperState
        ? new Set(wallpaperStateSchema.parse(ctx.spec.fixed.initialWallpaperState).items.filter(item => item.status === 'passed').map(item => item.imageVersionId)) : undefined
      for (const item of state.items.filter(item => item.status === 'passed' || item.status === 'technical-failed' && item.errorCode === 'reference-unavailable' && retained?.has(item.imageVersionId))) {
        try {
          const attempt = item.attempts.at(-1)
          const selection = attempt?.outputId ? qualificationRuns.map(id => qualifications.get(`${id}:${attempt.outputId}`)).find(Boolean) : undefined
          const assessment = selection ? this.deps.domain.repository.get('assessment', selection.assessmentId) : undefined
          const approvedReview = wallpaperAttemptReview(attempt)
          const reusedPolicy = assessment && typeof assessment.data === 'object' && assessment.data !== null && 'reusedQualification' in assessment.data
            ? z.object({ policyRunId: z.string().optional() }).safeParse(assessment.data.reusedQualification)
            : undefined
          const priorRetainedPolicyRunId = reusedPolicy?.success && reusedPolicy.data.policyRunId && ancestorSet.has(reusedPolicy.data.policyRunId)
            ? reusedPolicy.data.policyRunId : undefined
          // Single-image, replan-current, and previously policy-retained items keep their approving run's policy.
          const retainPolicy = !!workImageVersionId && workImageVersionId !== item.imageVersionId || !!retained?.has(item.imageVersionId) || !!priorRetainedPolicyRunId
          const policyRunId = priorRetainedPolicyRunId ?? (retainPolicy && selection && selection.runId !== ctx.runId ? selection.runId : ctx.runId)
          const policyRun = policyRunId === ctx.runId ? undefined : this.deps.domain.repository.get('run', policyRunId)
          const expectedPolicy = policyRun ? specOf(policyRun).fixed.directPolicy : ctx.spec.fixed.directPolicy
          if (!attempt?.review || !approvedReview || wallpaperVerdict(approvedReview) !== 'pass' || !wallpaperCompositionEligible(attempt) || attempt.checks.length || !item.originalId || !attempt.outputId || !selection || !assessment
            || assessment.runId !== selection.runId || assessment.imageVersionId !== attempt.outputId || assessment.stage !== 'final' || assessment.technicalStatus !== 'completed' || assessment.verdict !== 'pass'
            || (contentDigest(assessment.directPolicy) !== contentDigest(expectedPolicy) || assessment.recipeId !== 'wallpaper-review-source-v1')) throw new CuratorError('reference-unavailable', 'wallpaper-qualification', 'The saved passing result has no matching review and selection evidence. Review this image before continuing.')
          const evidence = z.object({ wallpaperReview: wallpaperStoredReviewSchema, settings: z.json() }).passthrough().parse(assessment.data)
          const reviewedSettings = wallpaperSettingsSchema.parse(evidence.settings)
          const qualificationSettings = retainPolicy ? reviewedSettings : settings
          const processing = reviewedSettings.processing, previous = processing?.acceptance
          // The newer rule relaxes placement preferences. Safety and all other frozen settings must still match.
          const compatible: WallpaperSettings = !retainPolicy && processing && previous?.version === 'practical-v2' && previous.expansionReview?.version === 'expansion-first-v1' && expansionReview?.version === 'expansion-first-v2'
            ? { ...reviewedSettings, processing: { ...processing, acceptance: { ...previous, expansionReview: { ...previous.expansionReview, version: expansionReview.version } } } } : reviewedSettings
          const comparable = (value: WallpaperSettings) => ({ ...value, decision: undefined, clarity: undefined, backgroundResolution: undefined, maxEditsPerImage: undefined, maxReworks: undefined, recoveryLimitVersion: undefined, processing: value.processing ? { ...value.processing, clockContrast: undefined } : undefined })
          if (contentDigest(evidence.wallpaperReview) !== contentDigest(attempt.review) || contentDigest(comparable(compatible)) !== contentDigest(comparable(qualificationSettings))) throw new CuratorError('reference-unavailable', 'wallpaper-qualification', 'The saved review does not match this output and frozen template.')
          const source = this.deps.domain.authorizedImage(item.originalId, actor).image, output = this.deps.domain.authorizedImage(attempt.outputId, actor).image
          if (attempt.preResolutionReview) {
            const proof = attempt.preResolutionReview, native = this.deps.domain.authorizedImage(proof.nativeId, actor).image
            const reviewedEvidence = z.object({ reviewedImageVersionId: z.string(), reviewedDigest: z.string(), deliveredImageVersionId: z.string(), postResolutionModelReview: z.boolean() }).parse(assessment.data)
            if (proof.finalId !== output.id || reviewedEvidence.reviewedImageVersionId !== native.id || reviewedEvidence.reviewedDigest !== native.blob.digest || reviewedEvidence.deliveredImageVersionId !== output.id || proof.nativeDigest !== native.blob.digest || native.parentImageVersionId !== source.id || native.assetId !== source.assetId || proof.simulationId !== attempt.simulationId) throw new CuratorError('reference-unavailable', 'wallpaper-qualification', 'The final file is not linked to its saved native-image review.')
            if (attempt.backgroundResolution) {
              const resolution = attempt.backgroundResolution
              const backgroundInput = resolution.originalId ? this.deps.domain.authorizedImage(resolution.originalId, actor).image : undefined
              const expectedModel = reviewedSettings.backgroundResolution?.version === 'realesrgan-background-v1' ? 'realesrgan-x4plus' : 'espcn-x3-luma'
              const expectedDigest = expectedModel === 'realesrgan-x4plus' ? legacyRealEsrganWeightsDigest : legacyEspcnWeightsDigest
              if (!backgroundInput || backgroundInput.parentImageVersionId !== source.id || backgroundInput.assetId !== source.assetId || backgroundInput.id !== native.id || !resolution.enhancedId || resolution.model !== expectedModel || resolution.modelSha256 !== expectedDigest || resolution.input.digest !== `sha256-v1:${native.blob.digest}`) throw new CuratorError('reference-unavailable', 'wallpaper-qualification', 'The reconstruction no longer matches the reviewed native image and its saved generated background.')
            }
          }
          if (attempt.finalReviewRequired || attempt.preResolutionReview?.placementCrop) {
            const proof = attempt.postResolutionReview
            if (!proof?.review || wallpaperVerdict(proof.review) !== 'pass' || proof.imageVersionId !== output.id || proof.digest !== output.blob.digest) throw new CuratorError('reference-unavailable', 'wallpaper-qualification', 'The final delivered pixels have no matching independent quality approval.')
          }
          if (attempt.plan.imageVersionId !== source.id || output.assetId !== source.assetId || output.parentImageVersionId !== source.id || output.geometry.width !== qualificationSettings.width || output.geometry.height !== qualificationSettings.height
            || wallpaperGeometry(source.geometry, attempt.plan, qualificationSettings, qualificationSettings.sourceIntentPolicy).checks.length) throw new CuratorError('constraint-conflict', 'wallpaper-qualification', 'The saved passing output does not match its protected source and frozen template.')
          const bytes = await this.deps.files.read(output.blob, ctx.signal), metadata = await sharp(bytes).metadata()
          if (metadata.width !== qualificationSettings.width || metadata.height !== qualificationSettings.height || metadata.orientation !== undefined && metadata.orientation !== 1) throw new CuratorError('constraint-conflict', 'wallpaper-qualification', 'The saved wallpaper pixels do not match the frozen output dimensions.')
          const clockPolicy = qualificationSettings.processing?.clockContrast
          if (clockPolicy && wallpaperGenerativeRepair(qualificationSettings) && ['generated-canvas-v1', 'generated-canvas-protected-v2'].includes(attempt.compositionMode ?? '') && !attempt.preResolutionReview) {
            const priorReview = wallpaperStoredSourceReviewV4Schema.parse(attempt.review), savedClock = priorReview.clockContrast
            const measured = savedClock?.imageVersionId === output.id && savedClock.minimumRatio === clockPolicy.minimumRatio && savedClock.minimumReadableFraction === clockPolicy.minimumReadableFraction ? savedClock : await wallpaperClockContrast(bytes, output.id, qualificationSettings, clockPolicy)
            attempt.review = applyWallpaperClockContrast(priorReview, measured)
            if (wallpaperVerdict(attempt.review) !== 'pass') {
              item.status = 'rejected'; item.reason = attempt.review.checks.readability.reason
              if (!workImageVersionId) {
                queued.push(item)
              }
              continue
            }
          }
          item.status = 'passed'; delete item.errorCode; delete item.reason; delete item.failedStep
          if (selection.runId === ctx.runId) continue
          const stamp = new Date().toISOString()
          const reused = assessmentSchema.parse({ ...assessment, id: `wallpaper-review-${contentDigest({ runId: ctx.runId, output: output.id }).slice(10)}`, runId: ctx.runId, createdAt: stamp,
            data: toJson({ ...evidence, wallpaperReview: attempt.review, settings: evidence.settings, reusedQualification: { runId: selection.runId, assessmentId: assessment.id, selectionId: selection.id, ...(retainPolicy && policyRunId !== ctx.runId ? { policyRunId } : {}) } }) })
          inherited.push(reused, selectionSchema.parse({ ...selection, id: `wallpaper-selection-${contentDigest({ runId: ctx.runId, imageId: item.imageVersionId }).slice(10)}`, runId: ctx.runId, createdAt: stamp, assessmentId: reused.id, rank: state.items.indexOf(item) }))
        } catch (error) {
          item.status = 'reviewing'
          await failed(item, error)
        }
      }
      await save(inherited)
      for (const item of state.items) if (item.status === 'passed') await deliverApproved(item)
      const seenItemIds = new Set(state.items.map(item => item.imageVersionId))
      const syncStreamingIntake = (): boolean => {
        const intake = streamingIntakeSchema.optional().parse(dataOf(ctx.current()).checkpoint.streamingIntake)
        liveSourcingNotes = mergedSourcingNotes(ctx.current())
        for (const id of intake?.appendedIds ?? []) {
          if (seenItemIds.has(id)) continue
          if (workImageVersionId && id !== workImageVersionId) continue
          seenItemIds.add(id)
          const next: WallpaperItem = { imageVersionId: id, familyId: this.deps.domain.familyOf(this.deps.domain.require('asset', this.deps.domain.require('imageVersion', id).assetId).familyId), status: 'queued', edits: 0, attempts: [] }
          state.items.push(next)
          queued.push(next)
        }
        return intake?.open === true
      }
      const processItems = async (items: WallpaperItem[]) => {
        let cursor = 0
        const maxWorkers = batchBinding
          ? batchBinding.maxActiveSubagents
          : expansionSession || preparation ? 1 : settings.concurrency
        const workerCount = syncStreamingIntake() ? Math.max(1, maxWorkers) : Math.min(maxWorkers, items.length)
        await Promise.all(Array.from({ length: workerCount }, async () => {
          while (!stopped && !ctx.signal.aborted) {
            syncStreamingIntake()
            if (cursor < items.length) { const item = items[cursor++]!; try { await process(item) } catch (error) { stopped = error } }
            else if (syncStreamingIntake()) {
              try { await this.waitForIntake(ctx.runId, ctx.signal) } catch (error) { if (!ctx.signal.aborted) stopped = error; return }
            } else break
          }
        }))
      }
      await processItems(queued)
      if (stopped) { ctx.signal.throwIfAborted(); if (state.budgetStopped) return 'budget-exhausted'; throw stopped }
      return state.items.every(item => item.status === (expansionTest ? 'expansion-ready' : 'passed') || !!preparation && item.status === 'crop-ready') ? 'target-met' : state.budgetStopped ? 'budget-exhausted' : 'source-exhausted'
      } finally {
        if (inspectionSessions && inspectionBinding) await inspectionSessions.release(inspectionBinding)
      }
      } finally {
        if (batchAgents && batchBinding) await batchAgents.release(batchBinding, ctx.signal, batchBinding.dispatchMode === 'host-direct-v1' ? { summarize: false } : undefined)
      }
    }
  }

  private async original(item: WallpaperItem, actor: DomainActor, ctx: WorkContext, save: (records?: CuratorRecord[]) => Promise<void>): Promise<ImageVersion> {
    const id = item.imageVersionId
    const { image, asset } = this.deps.domain.authorizedImage(id, actor)
    item.download ??= { attempts: 0, retrying: false }
    let cached: ImageVersion | undefined
    if (item.originalId) cached = this.deps.domain.authorizedImage(item.originalId, actor).image
    else if (image.versionKind !== 'preview' && image.versionKind !== 'remote-reference') cached = image
    else {
      const repository = this.deps.domain.repository
      for (const candidateId of repository.recordIds('imageVersion')) {
        if (!candidateId.startsWith('wallpaper-original-')) continue
        const candidate = repository.get('imageVersion', candidateId)
        if (candidate?.assetId !== asset.id || candidate.parentImageVersionId !== id || candidate.versionKind !== 'normalized') continue
        cached = candidate
        break
      }
    }
    if (cached) {
      await this.deps.files.read(cached.blob, ctx.signal)
      item.originalId = cached.id; item.download.retrying = false; item.download.reused = true; item.download.savedAt ??= new Date().toISOString(); item.download.byteLength ??= cached.blob.byteLength
      delete item.download.lastErrorCode; await save(); return cached
    }
    const progress = this.downloads.begin(ctx.runId, id, ctx.signal, { phase: asset.originalBlob ? 'saving' : 'locating', attempt: item.download.attempts, receivedBytes: 0 })
    try {
      const failedAttempt = async (error: unknown) => {
        if (ctx.signal.aborted) return
        const failure = safeFailure(error)
        progress.update({ phase: 'retrying', attempt: item.download!.attempts, receivedBytes: 0 })
        item.download!.retrying = failure.retryable; item.download!.lastErrorCode = failure.code; await save()
      }
      let bytes: Buffer
      if (asset.originalBlob) bytes = await this.deps.files.read(asset.originalBlob, ctx.signal)
      else {
        const providerAssetId = asset.source.kind === 'provider' ? asset.source.providerAssetId : undefined
        if (!providerAssetId) throw new MediaError('original-source-unavailable', 'wallpaper-original', false, 'This preview has no verifiable original source.', 'Choose another source image.')
        const identity = sourceIdentity(ctx.spec.config)
        if (asset.source.kind !== 'provider' || asset.source.providerId !== identity.providerId || asset.source.accountIdentity !== identity.accountIdentity) throw new MediaError('original-account-mismatch', 'wallpaper-original', false, 'The frozen source account does not match this image.', 'Restore the source account used to select the image.')
        const location = await ctx.request('search', toJson({ operation: 'wallpaper-original-lookup', providerAssetId }), async signal => {
          const provider = await this.deps.source(ctx.spec.config)
          progress.update({ phase: 'locating', attempt: item.download!.attempts, receivedBytes: 0 })
          try { return await provider.lookup(providerAssetId, { ...requestBounds(ctx.spec.config, ctx), signal }) }
          catch (error) { await failedAttempt(error); throw error }
        }, result => ({ originalAvailable: !!result.originalUrl, ...(result.originalUnavailable ? { originalUnavailable: result.originalUnavailable } : {}) }), { skipSearchPageQuota: true })
        if (location.originalUnavailable) throw new MediaError('original-source-restricted', 'wallpaper-original', false, 'The source provider marks this original as restricted.', 'Choose an accessible original; a preview cannot replace it.')
        if (!location.originalUrl) throw new MediaError('original-source-unavailable', 'wallpaper-original', false, 'The source did not provide a downloadable original.', 'Choose another source image or check its availability.')
        const response = await ctx.request('download', toJson({ operation: 'wallpaper-original-download', providerAssetId }), async signal => {
          const bound = Math.min(ctx.ledger.remainingBytes(), this.deps.files.limits.maxFileBytes)
          if (bound <= 0) throw new CuratorError('budget-exhausted', 'wallpaper-original', 'The original download budget is exhausted.')
          await ctx.ledger.reserve('download', bound)
          item.download!.attempts++; item.download!.retrying = false
          progress.update({ phase: 'downloading', attempt: item.download!.attempts, receivedBytes: 0 }); await save()
          try {
            const result = await this.deps.media(ctx.spec.config).request(location.originalUrl!, { ...originalRequestBounds(ctx.spec.config, ctx), method: 'GET', maxBytes: bound, signal, onProgress: bytes => progress.update({ phase: 'downloading', attempt: item.download!.attempts, ...bytes }) })
            ctx.ledger.settleDownload(bound, result.bytes.length)
            if (result.status !== 200) throw new MediaError(`original-download-http-${result.status}`, 'wallpaper-original', [408, 425, 429].includes(result.status) || result.status >= 500, `The original download returned HTTP ${result.status}.`, 'Continue after checking the source or network; saved originals are retained.')
            return result
          } catch (error) { await failedAttempt(error); throw error }
        }, result => ({ status: result.status, bytes: result.bytes.length }))
        bytes = response.bytes
      }
      progress.update({ phase: 'saving', attempt: item.download.attempts, receivedBytes: bytes.length, totalBytes: bytes.length })
      const imported = await this.deps.files.importBytes(bytes, undefined, ctx.signal), file = imported.normalized
      const imageId = `wallpaper-original-${contentDigest({ imageId: id, digest: file.blob.digest }).slice(10)}`, existing = this.deps.domain.repository.get('imageVersion', imageId)
      const normalized = existing ?? imageVersionSchema.parse({ schemaVersion: 1, profileId: image.profileId, id: imageId, createdAt: new Date().toISOString(), kind: 'imageVersion', assetId: asset.id, versionKind: 'normalized', parentImageVersionId: image.id, blob: file.blob, geometry: { width: file.width, height: file.height, colorSpace: file.colorSpace, sourceOrientation: 1, processorVersion: file.processorVersion } })
      item.originalId = normalized.id; item.download.originalBlob = blobRefSchema.parse(imported.originalBlob); item.download.byteLength = imported.originalBlob.byteLength; item.download.savedAt = new Date().toISOString(); item.download.retrying = false
      delete item.download.lastErrorCode
      const preview = imageVersionSchema.parse({ ...normalized, id: imageId + ':preview', versionKind: 'preview', parentImageVersionId: normalized.id, blob: imported.preview.blob, geometry: { width: imported.preview.width, height: imported.preview.height, colorSpace: imported.preview.colorSpace, processorVersion: imported.preview.processorVersion } })
      await save([...(existing ? [] : [normalized]), ...(this.deps.domain.repository.get('imageVersion', preview.id) ? [] : [preview])]); return normalized
    } finally { progress.close() }
  }

  private artifactImage(parent: ImageVersion, file: { blob: BlobRef; geometry: ImageVersion['geometry'] }, ctx: WorkContext, purpose: 'seed' | 'mask' | 'analysis' | 'simulation' | 'expansion-preview' | 'final' | 'clarity', item: WallpaperItem, revision: number, kind: 'crop' | 'composition' = 'composition'): ImageVersion {
    const id = `wallpaper-${purpose}-${contentDigest({ runId: ctx.runId, imageId: item.imageVersionId, revision, digest: file.blob.digest }).slice(10)}`
    return this.deps.domain.repository.get('imageVersion', id) ?? imageVersionSchema.parse({ schemaVersion: 1, profileId: parent.profileId, id, createdAt: new Date().toISOString(), kind: 'imageVersion', assetId: parent.assetId, versionKind: kind, parentImageVersionId: parent.id, blob: file.blob, geometry: file.geometry, processing: { recipeDigest: contentDigest({ runId: ctx.runId, imageId: item.imageVersionId, revision, purpose }), processorVersion: file.geometry.processorVersion, sourceDigest: parent.blob.digest, encoding: file.blob.mime, outputWidth: file.geometry.width, outputHeight: file.geometry.height, wallpaperArtifact: purpose === 'clarity' ? 'final' : purpose, ...(item.attempts.at(-1)?.generation ? { generationId: item.attempts.at(-1)!.generation!.taskId } : {}) } })
  }

  private async artifact(parent: ImageVersion, bytes: Uint8Array, ctx: WorkContext, purpose: 'seed' | 'mask' | 'analysis' | 'simulation' | 'expansion-preview' | 'final' | 'clarity', item: WallpaperItem, revision: number, kind: 'crop' | 'composition' = 'composition', signal: AbortSignal = ctx.signal): Promise<{ image: ImageVersion; records: ImageVersion[] }> {
    const { normalized: file, preview } = await this.deps.files.importBytes(bytes, 'image/png', signal, 'rendered')
    signal.throwIfAborted()
    const image = this.artifactImage(parent, { blob: file.blob, geometry: { width: file.width, height: file.height, colorSpace: file.colorSpace, sourceOrientation: 1, processorVersion: file.processorVersion } }, ctx, purpose, item, revision, kind)
    if (purpose === 'seed' || purpose === 'mask') return { image, records: [image] }
    const small = imageVersionSchema.parse({ schemaVersion: 1, profileId: image.profileId, id: `${image.id}:preview`, createdAt: image.createdAt, kind: 'imageVersion', assetId: image.assetId, parentImageVersionId: image.id, versionKind: 'preview', blob: preview.blob, geometry: { width: preview.width, height: preview.height, colorSpace: preview.colorSpace, processorVersion: preview.processorVersion } })
    return { image, records: [image, small] }
  }
}
