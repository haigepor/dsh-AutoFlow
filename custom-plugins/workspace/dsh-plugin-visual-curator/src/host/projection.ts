/** Safe browser projections derive permissions and feedback context from committed records. */
import { readSearchPotential } from './search-potential.ts'
import type { CuratorDomain } from '../domain/curator.ts'
import { z } from 'zod'
import { contentDigest, type DomainRepository } from '../domain/repository.ts'
import { analysisReferenceDigest } from '../domain/style-analysis.ts'
import { styleAnalysisOf, type StyleAnalysis } from '../shared/style-analysis.ts'
import { ModelProfiles } from '../domain/model-profile.ts'
import { analysisSelectionProgress } from './analysis-selection.ts'
import { dimensionSchema, styleStandardSchema, type Assessment, type DomainActor, type HumanFeedback, type ImageVersion, type RecordOf, type Reference, type RunRecord, type Rule } from '../shared/model.ts'
import { executionStandard } from './style-execution.ts'
import { effectiveReviewReferenceRole } from '../shared/reference-semantics.ts'
import { styleMatchSchema } from '../shared/style-matching.ts'
import { CuratorError } from '../shared/errors.ts'
import type { ConfigurationView, CuratorSnapshot, FeedbackView, ImageView, RuleView, RunView, StyleView, StyleAnalysisView } from '../client/contract.ts'
import { canReadWallpaperChild } from './wallpaper-state.ts'
import { wallpaperStateSchema, wallpaperStoredReviewSchema } from '../shared/wallpaper.ts'
import { configRevision, type CuratorConfig } from './config.ts'
import { runAggregateId, dataOf, rankedSelections, specOf, analysisContinuation, readRunContinuation, runFailure, type RunEngine } from './runtime.ts'
import type { AnalysisTask } from '../shared/analysis-process.ts'
import { resultCategory, searchIssueSchema, type RunResultFilter } from '../shared/search-feedback.ts'
import type { ProfileSelection } from '../shared/profile-selection.ts'
import type { ModelProfile } from '../shared/model.ts'
import { searchOutputSchema, searchLaunchInputSchema } from '../shared/search-launch.ts'
import { createAnalysisTaskReads, type AnalysisTaskReads } from './analysis-task-reads.ts'
import { searchQualityV6Schema, searchQualityV7Schema, searchQualityV8Schema, searchRankScore } from './search-quality.ts'
import { searchScreeningState, searchScreeningSummary } from './search-screening-state.ts'

/** @param config Current defaults. @param credentialStatus Presence only, never secret values. @returns Lightweight settings projection. */
export function projectConfiguration(config: CuratorConfig, credentialStatus: { source: boolean; vision: boolean; imageKeys?: Record<string, boolean> }): ConfigurationView {
  const { reasoningEffort, ...vision } = config.vision
  return { revision: configRevision(config), sourceConfigured: config.source.provider === 'unsplash' ? credentialStatus.source : !!config.source.endpoint && (!config.source.credentialRef || credentialStatus.source),
    visionConfigured: !!config.vision.model && config.vision.supportsMultipleImages && config.vision.supportsJson && (config.vision.backend === 'native' || config.vision.provider && config.vision.backend !== 'compatible' ? !!config.vision.provider : !!config.vision.endpoint && (!config.vision.credentialRef || credentialStatus.vision)),
    sourceCredentialConfigured: credentialStatus.source, visionCredentialConfigured: credentialStatus.vision, imageSources: { apiKeys: config.imageSources.apiKeys.map(item => ({ ...item, configured: credentialStatus.imageKeys?.[item.id] === true })) }, wallpaperImage: { imageProvider: config.wallpaper.imageProvider, imageSourceId: config.wallpaper.imageSourceId, imageModel: config.wallpaper.imageModel }, source: config.source, vision: { ...vision, ...(reasoningEffort ? { reasoningEffort } : {}) }, limits: config.limits, ...(config.searchScreening ? { searchScreening: config.searchScreening } : {}) }
}

/** @param domain Saved collections. @param engine Task owner. @param actor Authenticated reader. @param reads Optional service-owned bounded summary reuse. @returns Authorized task summaries without image projection or full Run clones. */
export function projectAnalysisTasks(domain: CuratorDomain, engine: RunEngine, actor: DomainActor, reads?: AnalysisTaskReads): AnalysisTask[] {
  if (reads) return reads.list(domain, engine, actor)
  const reader = createAnalysisTaskReads(() => ({ maxEntries: 0, maxBytes: 0 }))
  try { return reader.list(domain, engine, actor) } finally { reader.dispose() }
}

function ruleView(rule: Rule): RuleView {
  return { ruleId: rule.ruleId, dimension: rule.dimension, statement: rule.statement, strength: rule.strength,
    stage: rule.stage, confirmed: rule.confirmation.status === 'confirmed', condition: rule.condition.subjects?.join(', ') ?? '',
    exceptions: rule.exceptions.map(condition => condition.subjects?.join(', ') ?? condition.usageRevisionIds?.join(', ') ?? ''),
    supportRefs: rule.supportRefs, counterRefs: rule.counterRefs, ...(rule.notApplicableRefs ? { notApplicableRefs: rule.notApplicableRefs } : {}) }
}

/** Project only mutable rule-selection fields; callers retain observations from the same analysis.
 * @param domain Current profile data. @param profile Authorized immutable selection. @param actor Reader whose current references determine freshness. @returns Selection metadata without image observations or resource URLs.
 */
export function projectProfileSelection(domain: CuratorDomain, profile: ModelProfile, actor: DomainActor): ProfileSelection {
  return { id: profile.id, revision: profile.revision, styleId: profile.styleId, analysisRunId: profile.analysisRunId,
    stale: !new ModelProfiles(domain).isFresh(profile, actor), options: new ModelProfiles(domain).ruleOptions(profile).map(option => ({ ...option, rule: ruleView(option.rule) })) }
}

function familyStatusReader(domain: CuratorDomain, initial?: ReadonlyMap<string, boolean>) {
  let statuses = initial
  return () => statuses ??= domain.familyConfirmationStatuses()
}

function sampleViews(domain: CuratorDomain, analysis: StyleAnalysis, actor: DomainActor, familyStatuses: () => ReadonlyMap<string, boolean>, index: ProjectionIndex, profile?: ModelProfile): StyleAnalysisView['samples'] {
  return analysis.samples.map(sample => {
    const { asset } = domain.authorizedImage(sample.reference.imageVersionId, actor), observation = domain.require('observation', sample.observationId)
    const frozen = profile?.references.find(ref => ref.reference.id === sample.reference.id)
    return { referenceId: sample.reference.id, imageVersionId: sample.reference.imageVersionId, familyId: asset.familyId, digest: sample.imageDigest, role: frozen && profile ? effectiveReviewReferenceRole(profile, frozen) : sample.reference.role,
      intent: sample.reference.intent.kind, dimensions: sample.reference.intent.kind === 'dimensions' ? sample.reference.intent.dimensions : [],
      image: imageView(domain, domain.require('imageVersion', sample.reference.imageVersionId), actor, index, sample.reference, undefined, familyStatuses()),
      observations: observation.inferred.map(row => ({ dimension: row.field, description: typeof row.value === 'string' ? row.value : JSON.stringify(row.value), uncertain: row.uncertain, requestId: row.requestId })) }
  })
}

function canReadRun(domain: CuratorDomain, run: RunRecord, actor: DomainActor): boolean {
  if (run.profileId !== actor.profileId) return false
  return run.owner.kind === 'profile' ? actor.kind === 'human' || canReadWallpaperChild(domain, run, actor) : run.owner.sessionId === actor.sessionId
}

function readableImage(domain: CuratorDomain, image: ImageVersion, actor: DomainActor): boolean {
  try { domain.authorizedImage(image.id, actor); return true }
  catch (error) { if (error instanceof CuratorError && error.code === 'owner-denied') return false; throw error }
}

function feedbackValue(feedback: HumanFeedback): string {
  switch (feedback.judgment.kind) {
    case 'observation-correction': return String(feedback.judgment.correctedValue)
    case 'rule-suggestion': return feedback.judgment.proposedRule.statement
    default: return feedback.judgment.value
  }
}
function feedbackView(feedback: HumanFeedback): FeedbackView {
  return { feedbackId: feedback.id, kind: feedback.judgment.kind, value: feedbackValue(feedback), scope: feedback.scope,
    dimensions: feedback.judgment.kind === 'dimension-verdict' ? [feedback.judgment.dimension] : [], comment: feedback.comment ?? '', createdAt: feedback.createdAt }
}

type PreviewCandidate = Pick<ImageVersion, 'id' | 'assetId'> & { parentImageVersionId: string }

function previewCandidate(image: Readonly<ImageVersion>): PreviewCandidate | undefined {
  if (image.versionKind !== 'preview' || !image.parentImageVersionId || image.processing?.requestedRect) return undefined
  return { id: image.id, assetId: image.assetId, parentImageVersionId: image.parentImageVersionId }
}

/**
 * @param repository Committed image records.
 * @returns A lookup for one synchronous view. Selects the last preview in ID order, optionally requiring the parent's asset ID.
 */
export function createPreviewLookup(repository: DomainRepository) {
  const previewGroups = new Map<string, Map<string, PreviewCandidate[]>>()
  function previewsIn(aggregateId: string) {
    let groups = previewGroups.get(aggregateId)
    if (!groups) {
      groups = new Map()
      for (const row of repository.projectIn(aggregateId, 'imageVersion', previewCandidate)) {
        append(groups, row.parentImageVersionId, row)
      }
      previewGroups.set(aggregateId, groups)
    }
    return groups
  }
  return (image: Pick<ImageVersion, 'id' | 'assetId'>, runId?: string, matchAsset = true): PreviewCandidate | undefined => {
    const exact = repository.project('imageVersion', `${image.id}:preview`, previewCandidate)
    let winner = exact?.parentImageVersionId === image.id && (!matchAsset || exact.assetId === image.assetId) ? exact : undefined
    const owners = new Set([repository.ownerOf('imageVersion', image.id), `asset:${image.assetId}`, runId === undefined ? undefined : `run:${runId}`, runId === undefined ? undefined : runAggregateId(repository, runId)])
    for (const owner of owners) {
      if (owner === undefined) continue
      for (const row of previewsIn(owner).get(image.id) ?? []) {
        if ((!matchAsset || row.assetId === image.assetId) && (!winner || row.id > winner.id)) winner = row
      }
    }
    return winner
  }
}

interface RunProjectionIndex {
  assessment: { rows: Assessment[]; byImage: Map<string, Assessment[]> }
  crop: { rows: RecordOf<'cropCandidate'>[]; derived: Map<string, RecordOf<'cropCandidate'>>; sources: Set<string> }
  selection: { rows: RecordOf<'selection'>[]; byImage: Map<string, RecordOf<'selection'>> }
}
interface ProjectionIndex {
  preview: ReturnType<typeof createPreviewLookup>
  run(runId: string): RunProjectionIndex
  assessmentById(id: string): Assessment | undefined
  feedback: Map<string, HumanFeedback[]>
  feedbackHeads: Set<string>
}

function append<T>(groups: Map<string, T[]>, key: string, value: T): void {
  const rows = groups.get(key)
  if (rows) rows.push(value)
  else groups.set(key, [value])
}

function projectionIndex(domain: CuratorDomain): ProjectionIndex {
  const repository = domain.repository
  const runs = new Map<string, RunProjectionIndex>()
  let feedbackRows: ProjectionIndex['feedback'] | undefined, heads: ProjectionIndex['feedbackHeads'] | undefined
  function indexRun(runId: string): RunProjectionIndex {
    const aggregateId = runAggregateId(repository, runId)
    let assessment: RunProjectionIndex['assessment'] | undefined
    let crop: RunProjectionIndex['crop'] | undefined
    let selection: RunProjectionIndex['selection'] | undefined
    return {
      get assessment() {
        if (!assessment) {
          const rows = repository.listIn(aggregateId, 'assessment').filter(row => row.runId === runId)
          const byImage = new Map<string, Assessment[]>()
          for (const row of rows) append(byImage, row.imageVersionId, row)
          assessment = { rows, byImage }
        }
        return assessment
      },
      get crop() {
        if (!crop) {
          const rows = repository.listIn(aggregateId, 'cropCandidate').filter(row => row.runId === runId)
          const derived = new Map<string, RecordOf<'cropCandidate'>>(), sources = new Set<string>()
          for (const row of rows) {
            if (!row.derivedImageVersionId) continue
            derived.set(row.derivedImageVersionId, row)
            sources.add(row.parentImageVersionId)
          }
          crop = { rows, derived, sources }
        }
        return crop
      },
      get selection() {
        if (!selection) {
          const rows = repository.listIn(aggregateId, 'selection').filter(row => row.runId === runId)
          const byImage = new Map<string, RecordOf<'selection'>>()
          for (const row of rows) {
            if (!byImage.has(row.imageVersionId)) byImage.set(row.imageVersionId, row)
          }
          selection = { rows, byImage }
        }
        return selection
      },
    }
  }
  return {
    preview: createPreviewLookup(repository),
    run(runId) {
      let run = runs.get(runId)
      if (!run) {
        run = indexRun(runId)
        runs.set(runId, run)
      }
      return run
    },
    assessmentById: id => repository.get('assessment', id),
    get feedback() {
      if (!feedbackRows) {
        feedbackRows = new Map()
        for (const row of domain.repository.list('feedback')) {
          const ids = row.subject.kind === 'pair' ? new Set([row.subject.leftImageVersionId, row.subject.rightImageVersionId]) : [row.subject.imageVersionId]
          for (const id of ids) append(feedbackRows, id, row)
        }
      }
      return feedbackRows
    },
    get feedbackHeads() { return heads ??= new Set(domain.repository.list('feedbackThread').map(row => row.headFeedbackId)) },
  }
}

/** @param run Fixed execution standard. @param selections Committed selections for this Run. @param assessmentFor Saved assessment lookup. @returns The effective score and rank of each selected image. */
export function rankedRunSelections(run: RunRecord, selections: readonly RecordOf<'selection'>[], assessmentFor: (id: string) => Assessment | undefined): { id: string; score: number }[] {
  const spec = specOf(run), fixedRelease = spec.fixed.release
  const standard = fixedRelease === undefined ? undefined : executionStandard(styleStandardSchema.parse(fixedRelease), spec.fixed.executionRecipe)
  const policy = z.union([searchQualityV6Schema, searchQualityV7Schema, searchQualityV8Schema]).safeParse(spec.fixed.searchQuality)
  if (policy.success && standard && searchOutputSchema.safeParse(spec.fixed.output).data?.kind !== 'usage') {
    const scores = policy.data.version >= 7 ? searchScreeningState(run)?.contactSheetCalibration?.scores : undefined
    return selections.map(selection => {
      const assessment = assessmentFor(selection.assessmentId)
      const base = assessment?.runId === run.id ? searchRankScore(assessment, standard.recipe, policy.data) : 0
      return { id: selection.imageVersionId, base, calibrated: scores?.[selection.imageVersionId], rank: selection.rank }
    }).sort((a, b) => (b.calibrated ?? b.base) - (a.calibrated ?? a.base)
      || b.base - a.base || a.rank - b.rank || a.id.localeCompare(b.id, 'en'))
      .map(({ id, base, calibrated }) => ({ id, score: calibrated ?? base }))
  }
  return rankedSelections(selections.map(selection => {
    const row = assessmentFor(selection.assessmentId), assessment = row?.runId === run.id ? row : undefined
    const score = Object.entries(standard?.recipe.preferenceScale.weights ?? {}).reduce((sum, [dimension, weight]) => sum + (assessment?.preferenceScores[dimensionSchema.parse(dimension)] ?? 0) * weight, 0)
    return { id: selection.imageVersionId, score }
  }))
}

function styleGateProjection(run: RunRecord, imageVersionId: string): { verdict: 'reject' | 'needs-review'; reason: string } | undefined {
  const calibration = searchScreeningState(run)?.contactSheetCalibration
  if (!calibration || !('protocol' in calibration) || calibration.protocol !== 'style-gate-v2') return undefined
  const item = calibration.items[imageVersionId]
  if (!item || item.effectiveVerdict === 'fit') return undefined
  return { verdict: item.effectiveVerdict === 'unknown' ? 'needs-review' : 'reject', reason: item.reason }
}

function imageView(domain: CuratorDomain, image: ImageVersion, actor: DomainActor, index: ProjectionIndex, reference?: Reference, run?: RunRecord, familyStatuses?: ReadonlyMap<string, boolean>): ImageView {
  const { asset } = domain.authorizedImage(image.id, actor)
  const spec = run ? specOf(run) : undefined
  const fixedRelease = spec?.fixed.release
  const releaseId = fixedRelease && typeof fixedRelease === 'object' && !Array.isArray(fixedRelease) && typeof fixedRelease.id === 'string' ? fixedRelease.id : undefined
  const fixedUsage = spec?.fixed.usage
  const usageId = fixedUsage && typeof fixedUsage === 'object' && !Array.isArray(fixedUsage) && typeof fixedUsage.id === 'string' ? fixedUsage.id : undefined
  const release = releaseId ? domain.repository.get('modelProfile', releaseId) ?? domain.require('release', releaseId) : undefined
  const style = reference ? domain.require('style', reference.styleId) : release ? domain.require('style', release.styleId) : undefined
  const draft = style ? domain.require('draft', style.draftId) : undefined
  const context = style && draft ? {
    styleId: style.id, standard: release ? { kind: 'release' as const, releaseId: release.id } : { kind: 'draft' as const, draftId: draft.id, draftRevision: draft.revision },
    usage: usageId ? { kind: 'revision' as const, usageRevisionId: usageId } : { kind: 'none' as const },
    ...(run ? { runId: run.id } : {}), taskBriefDigest: contentDigest(spec?.input.taskBrief ?? ''),
  } : undefined
  const feedback = (index.feedback.get(image.id) ?? []).filter(item => !context || contentDigest(item.context) === contentDigest(context))
  const current = feedback.filter(item => index.feedbackHeads.has(item.id))
  const runIndex = run ? index.run(run.id) : undefined
  const assessments = runIndex?.assessment.byImage.get(image.id) ?? []
  const assessment = assessments.findLast(item => item.stage === 'final') ?? assessments.at(-1)
  const styleGate = run ? styleGateProjection(run, image.id) : undefined
  const effectiveVerdict = styleGate?.verdict ?? assessment?.verdict
  const crop = runIndex?.crop.derived.get(image.id)
  const match = z.object({ styleMatch: styleMatchSchema }).safeParse(assessment?.data)
  const potential = readSearchPotential(assessment)
  const selection = runIndex?.selection.byImage.get(image.id)
  const reviewQueueReasons: NonNullable<ImageView['reviewQueueReasons']> = []
  if (assessment?.technicalStatus === 'failed') reviewQueueReasons.push('technical-failed')
  else if (effectiveVerdict === 'needs-review' || assessment?.ruleResults.some(result => result.result === 'unknown')) reviewQueueReasons.push('unknown')
  if (effectiveVerdict && current.some(feedback => {
    const judgment = feedback.judgment
    if (judgment.kind === 'style-verdict') return (judgment.value === 'accept' && effectiveVerdict === 'reject') || (judgment.value === 'reject' && effectiveVerdict === 'pass')
    if (!assessment || judgment.kind !== 'dimension-verdict' || judgment.value === 'unknown') return false
    const rules = release?.rules ?? draft?.rules ?? []
    return assessment.ruleResults.some(result => rules.some(rule => rule.ruleId === result.ruleId && rule.dimension === judgment.dimension)
      && ((judgment.value === 'accept' && result.result === 'violated') || (judgment.value === 'reject' && result.result === 'satisfied')))
  })) reviewQueueReasons.push('human-model-disagreement')
  const groupingConfirmed = familyStatuses ? familyStatuses.get(asset.familyId) === true : domain.isFamilyConfirmed(asset.familyId)
  if (run && !groupingConfirmed && !release?.references.some(item => domain.familyOf(item.familyId) === asset.familyId)) reviewQueueReasons.push('new-source-group')
  // 固定像素摘要的分值让刷新与恢复使用相同抽检结果；部署修改不影响已固定任务的比例。
  const sample = Number.parseInt(contentDigest(image.blob.digest).slice(10, 18), 16) / 0x1_0000_0000
  if (spec && assessment?.technicalStatus === 'completed' && (effectiveVerdict === 'pass' || effectiveVerdict === 'reject') && sample < spec.config.limits.reviewSampleRate) reviewQueueReasons.push('ordinary-sample')
  const parameters = new URLSearchParams({ imageVersionId: image.id })
  const thumbnailId = image.blob.remoteSource ? undefined : image.versionKind === 'preview' ? image.id : index.preview(image, run?.id)?.id
  const thumbnail = thumbnailId === image.id ? image : thumbnailId ? domain.repository.get('imageVersion', thumbnailId) : undefined
  const wallpaperReview = z.object({ wallpaperReview: wallpaperStoredReviewSchema }).safeParse(assessment?.data)
  const failure = z.object({ error: z.object({ code: z.string() }) }).safeParse(assessment?.data)
  return { imageVersionId: image.id, assetId: asset.id, familyId: asset.familyId,
    ...(run ? { resultCategory: resultCategory({ selected: !!selection && !styleGate, potential: !styleGate && potential !== undefined, technicalFailed: assessment?.technicalStatus === 'failed', verdict: styleGate?.verdict ?? assessment?.verdict, settled: !['created', 'running', 'pausing', 'cancelling'].includes(run.status), source: runIndex!.crop.sources.has(image.id) }) } : {}),
    ...(match.success ? { styleMatch: match.data.styleMatch } : {}),
    ...(!styleGate && potential ? { searchPotential: potential } : {}),
    selection: selection ? { kind: 'selected', selectionId: selection.id, qualification: selection.qualification, rank: selection.rank, rankScore: 0, warnings: selection.warnings } : { kind: 'not-selected' },
    ...(assessment ? { reviewStage: assessment.stage } : {}),
    ...(image.parentImageVersionId ? { sourcePreviewPath: `/api/visual-curator/resource?imageVersionId=${encodeURIComponent(image.parentImageVersionId)}` } : {}),
    width: image.geometry.width, height: image.geometry.height, kind: image.versionKind,
    previewPath: `/api/visual-curator/resource?${parameters}`, name: asset.source.description || asset.id, source: asset.source.kind,
    ...(image.blob.remoteSource && spec && searchOutputSchema.safeParse(spec.fixed.output).data?.kind === 'preview' ? { previewUrl: image.blob.remoteSource.url } : {}),
    ...(image.blob.remoteSource ? { thumbnailPath: `/api/visual-curator/resource?${parameters}&preview=thumbnail` } : thumbnail && readableImage(domain, thumbnail, actor) ? { thumbnailPath: `/api/visual-curator/resource?${new URLSearchParams({ imageVersionId: thumbnail.id })}` } : {}),
    ...(actor.kind === 'human' && image.blob.localSource ? { localPath: image.blob.localSource.path } : {}),
    exportPermission: asset.exportPermission, groupingStatus: groupingConfirmed ? 'confirmed' : 'unreviewed', reviewQueueReasons,
    ...(reference ? { referenceId: reference.id, styleId: reference.styleId, role: reference.role, intent: reference.intent.kind,
      dimensions: reference.intent.kind === 'dimensions' ? reference.intent.dimensions : [] } : style ? { styleId: style.id } : {}),
    ...(run ? { runId: run.id } : {}), ...(releaseId ? { releaseId } : {}), ...(usageId ? { usageRevisionId: usageId } : {}),
    ...(image.parentImageVersionId ? { parentImageVersionId: image.parentImageVersionId } : {}),
    ...(crop?.effectivePixelRect ? { candidateId: crop.id, effectivePixelRect: crop.effectivePixelRect } : {}),
    ...(effectiveVerdict ? { verdict: effectiveVerdict } : {}),
    ...(assessment?.technicalStatus === 'failed' ? { technicalFailure: failure.success ? failure.data.error.code : 'vision-invalid-output' } : {}),
    ...(assessment || styleGate ? { reason: [styleGate?.reason, assessment ? wallpaperReview.success ? [...wallpaperReview.data.wallpaperReview.issues.map(issue => issue.reason), wallpaperReview.data.wallpaperReview.checks.subject.reason].filter((reason, index, all) => all.indexOf(reason) === index).join(' · ') : assessment.ruleResults.map(item => item.reason).filter(Boolean).join(' · ') : undefined].filter(Boolean).join(' · ') } : {}),
    ...(context ? { feedbackContext: context } : {}),
    feedbackHeads: Object.fromEntries(current.map(item => [item.judgment.kind + (item.judgment.kind === 'dimension-verdict' ? `:${item.judgment.dimension}` : ''), item.id])),
    feedbackHistory: feedback.map(feedbackView),
  }
}

/** Select result cards after full Run counts and authorized IDs have been derived. */
export interface RunProjection {
  /** Result category applied before card construction. */
  resultFilter?: RunResultFilter
  /** @param ids Authorized filtered image identities in their stable order. @returns Requested offset and page size. */
  imageWindow?(ids: string[]): { offset: number; size: number }
}

/** Project one already-authorized durable run, including rejected and failed image results.
 * @param domain Profile's committed record service.
 * @param run Saved run.
 * @param actor Host-created caller identity.
 * @param familyStatuses Confirmation statuses reused within one synchronous workspace projection.
 * @param includeResults Whether this read needs per-image result cards; summaries retain their full counts.
 * @param projection Optional category and authorized page selection before card construction.
 * @returns Safe run fields and authorized media references.
 */
export function projectRun(domain: CuratorDomain, run: RunRecord, actor: DomainActor, familyStatuses?: ReadonlyMap<string, boolean>, includeResults = true, projection: RunProjection = {}): RunView {
  return domain.repository.readSnapshot(() => projectRunNow(domain, run, actor, familyStatusReader(domain, familyStatuses), includeResults, projection, projectionIndex(domain)))
}

function projectRunNow(domain: CuratorDomain, run: RunRecord, actor: DomainActor, familyStatuses: () => ReadonlyMap<string, boolean>, includeResults: boolean, projection: RunProjection, index: ProjectionIndex, includeSummaries = true): RunView {
  if (!canReadRun(domain, run, actor)) throw new CuratorError('owner-denied', 'run-read', 'This task belongs to another owner.')
  const spec = specOf(run), data = dataOf(run)
  const search = z.object({ importedImages: z.record(z.string(), z.string()), issues: z.array(searchIssueSchema).default([]) }).safeParse(data.checkpoint.searchScreening ?? data.checkpoint.previewSearch ?? data.checkpoint.search)
  const screening = searchScreeningSummary(run)
  const fixedRelease = spec.fixed.release, fixedUsage = spec.fixed.usage
  const standard = fixedRelease === undefined ? undefined : executionStandard(styleStandardSchema.parse(fixedRelease), spec.fixed.executionRecipe)
  const releaseId = fixedRelease && typeof fixedRelease === 'object' && !Array.isArray(fixedRelease) && typeof fixedRelease.id === 'string' ? fixedRelease.id : undefined
  const usageRevisionId = fixedUsage && typeof fixedUsage === 'object' && !Array.isArray(fixedUsage) && typeof fixedUsage.id === 'string' ? fixedUsage.id : undefined
  const issues = search.success ? search.data.issues : []
  const deliveryManifest = typeof spec.fixed.searchLaunchId === 'string' ? domain.repository.manifest(`search-delivery:${spec.fixed.searchLaunchId}:${run.id}`) : undefined
  const delivery = deliveryManifest ? z.object({ directory: z.string(), files: z.array(z.json()) }).parse(deliveryManifest.state) : undefined
  const output = searchOutputSchema.safeParse(spec.fixed.output)
  const upstreamSourceId = spec.input.workflow === 'wallpaper-v1' && typeof spec.input.sourceRunId === 'string'
    ? spec.input.sourceRunId
    : spec.input.workflow === 'wallpaper-direct-v1' && typeof spec.input.searchSourceRunId === 'string'
      ? spec.input.searchSourceRunId
      : undefined
  const sourceTask = upstreamSourceId ? domain.repository.get('run', upstreamSourceId) : undefined
  const isWallpaperWorkflow = spec.input.workflow === 'wallpaper-v1' || (spec.input.workflow === 'wallpaper-direct-v1' && typeof spec.input.searchSourceRunId === 'string')
  const launchId = searchLaunchInputSchema.shape.operationId.safeParse(spec.fixed.searchLaunchId ?? (sourceTask ? specOf(sourceTask).fixed.searchLaunchId : undefined))
  const failure = runFailure(run, data), hasImageCounts = spec.kind === 'search' || spec.kind === 'crop'
  const view: RunView = { runId: run.id, ...(isWallpaperWorkflow ? { wallpaperTask: true } : {}), revision: run.revision, ...(output.success ? { outputKind: output.data.kind } : {}), ...(launchId.success ? { launchId: launchId.data } : {}), owner: run.owner, kind: spec.kind, status: run.status, ...(standard ? { styleId: standard.styleId } : typeof spec.input.styleId === 'string' ? { styleId: spec.input.styleId } : {}), issues,
    ...(output.data?.kind !== 'preview' && typeof spec.fixed.searchLaunchId === 'string' ? { delivery: delivery ? { status: 'delivered', directory: delivery.directory, files: delivery.files.length } : { status: 'pending', files: 0 } } : {}),
    ...(data.jobId ? { jobId: data.jobId } : {}), ...(run.stage ? { stage: run.stage } : {}), ...(run.outcome ? { outcome: run.outcome } : {}), ...(releaseId ? { releaseId } : {}), ...(usageRevisionId ? { usageRevisionId } : {}),
    taskBrief: typeof spec.input.taskBrief === 'string' ? spec.input.taskBrief : '', counts: hasImageCounts && screening ? { ...data.counts, screeningReviewed: screening.screeningReviewed, screeningRejected: screening.screeningRejected, screeningFallback: screening.screeningFallback, deepReviewed: screening.deepReviewed } : data.counts,
    warnings: data.warnings, results: [], ...(failure ? { error: failure } : {}) }
  if (!includeResults && !includeSummaries) return view

  const { assessment, crop: crops, selection } = index.run(run.id)
  const imageIds = new Set(assessment.rows.map(row => row.imageVersionId))
  if (search.success) for (const id of Object.values(search.data.importedImages)) imageIds.add(id)
  for (const crop of crops.rows) {
    imageIds.add(crop.parentImageVersionId)
    if (crop.derivedImageVersionId) imageIds.add(crop.derivedImageVersionId)
  }
  for (const row of selection.rows) imageIds.add(row.imageVersionId)
  // 排序从已保存终审推导；已提交的选择记录保留原样，刷新不写入或调用模型。
  const selected = rankedRunSelections(run, selection.rows, index.assessmentById)
  const ranks = new Map<string, { rank: number; score: number }>()
  selected.forEach((item, rank) => { if (!ranks.has(item.id)) ranks.set(item.id, { rank, score: item.score }) })
  const selectedIds = new Set(selected.map(item => item.id))
  // 未入选项按图像身份排序，翻页不依赖 assessment 的摘要顺序。
  const orderedIds = [...selectedIds, ...[...imageIds].filter(id => !selectedIds.has(id)).sort()]
  const categories = orderedIds.map(id => {
    const rows = assessment.byImage.get(id) ?? [], latest = rows.findLast(item => item.stage === 'final') ?? rows.at(-1)
    const styleGate = styleGateProjection(run, id)
    return resultCategory({ selected: selectedIds.has(id) && !styleGate, potential: !styleGate && readSearchPotential(latest) !== undefined, technicalFailed: latest?.technicalStatus === 'failed', verdict: styleGate?.verdict ?? latest?.verdict, settled: !['created', 'running', 'pausing', 'cancelling'].includes(run.status), source: crops.sources.has(id) })
  })
  // 全局计数保持完整；只为当前授权分页组装反馈、复核和预览字段。
  const resultImages = includeResults ? orderedIds.filter((_, position) => !projection.resultFilter || projection.resultFilter === 'all' || categories[position] === projection.resultFilter).map(id => domain.require('imageVersion', id)).filter(image => readableImage(domain, image, actor)) : []
  const window = projection.imageWindow?.(resultImages.map(image => image.id))
  const visibleImages = window ? resultImages.slice(window.offset, window.offset + window.size) : resultImages
  const wallpaper = isWallpaperWorkflow && data.checkpoint.wallpaper !== undefined ? wallpaperStateSchema.parse(data.checkpoint.wallpaper) : undefined
  const workflowImages = new Map(wallpaper?.items.flatMap(item => [item.imageVersionId, item.originalId, ...item.attempts.flatMap(attempt => [attempt.outputId, attempt.analysisId, attempt.simulationId])].filter((id): id is string => !!id).map(id => [id, item.imageVersionId] as const)))
  const failedImages = categories.filter(value => value === 'failed').length
  const technicalFailed = failedImages + issues.filter(issue => issue.category === 'technical' && !issue.imageVersionId).length
  const unavailable = issues.filter(issue => issue.category === 'unavailable').length
  if (hasImageCounts) view.counts = { ...view.counts, technicalFailed, unavailable }
  if (includeSummaries) {
    view.continuation = readRunContinuation(run, domain.repository)
    view.resultSummary = { ...(categories.includes('potential') ? { potentialCandidates: categories.filter(value => value === 'potential').length } : {}), selected: categories.filter(value => value === 'selected').length, needsReview: categories.filter(value => value === 'review').length, rejected: categories.filter(value => value === 'rejected').length, failedImages, technicalFailed, processing: categories.filter(value => value === 'processing').length, pending: categories.filter(value => value === 'pending').length, sourceImages: categories.filter(value => value === 'source').length, unavailable, candidates: orderedIds.length, target: typeof spec.input.targetCount === 'number' ? spec.input.targetCount : null }
  }
  view.results = visibleImages.map(image => {
    const view = imageView(domain, image, actor, index, undefined, run, familyStatuses()), ranked = ranks.get(image.id)
    if (view.selection?.kind === 'selected' && ranked) view.selection = { ...view.selection, rank: ranked.rank, rankScore: ranked.score }
    if (view.selection?.kind === 'selected' && view.selection.qualification === 'auto-qualified' && typeof spec.fixed.searchLaunchId === 'string' && z.object({ kind: z.literal('original') }).safeParse(spec.fixed.output).success) view.originalDownloadPath = `/api/visual-curator/resource?selectionId=${encodeURIComponent(view.selection.selectionId)}&sessionId=${encodeURIComponent(actor.sessionId ?? '')}`
    const workflowImageVersionId = workflowImages.get(image.id)
    return workflowImageVersionId ? { ...view, workflowImageVersionId } : view
  })
  return view
}

/** Select a validated image window before building cards, independently of full task-detail reads. */
export interface SnapshotProjection {
  /** @param ids Authorized image identities in stable page order. @returns Requested offset and page size. */
  imageWindow?(ids: string[]): { offset: number; size: number }
  /** False for workspace summaries whose task results load separately. */
  includeRunResults?: boolean
  /** False when reference images are loaded separately; defaults to including the image page. */
  includeImages?: boolean
  /** False when summaries and continuation are loaded with task detail; defaults to including both. */
  includeRunSummaries?: boolean
  /** False for workspace navigation; full observations remain available through style-get. */
  includeStyleSamples?: boolean
  /** @param digest Verified export record digest. @param files Export contents. @returns Their checksum, optionally reused across reads. */
  profileExportChecksum?(digest: string, files: Readonly<import('../shared/model.ts').RecordOf<'profileExport'>>['files']): string
}

/** Build all four workspaces using authorized records; no storage references or external media URLs leave the Host.
 * @param domain Profile's business service.
 * @param engine Durable task engine.
 * @param config Resolved non-secret deployment configuration.
 * @param actor Host-created identity.
 * @param credentialStatus Credential presence only.
 * @param projection Optional validated page selection and task-summary mode; omitted for full domain consumers.
 * @returns Complete browser projection while viewing selections remain Client-owned.
 */
export function projectSnapshot(domain: CuratorDomain, engine: RunEngine, config: CuratorConfig, actor: DomainActor, credentialStatus: { source: boolean; vision: boolean }, projection: SnapshotProjection = {}): CuratorSnapshot {
  return domain.repository.readSnapshot(() => snapshotNow(domain, engine, config, actor, credentialStatus, projection))
}

function analysisRunsForStyles(domain: CuratorDomain, actor: DomainActor, styleIds: ReadonlySet<string>): RunRecord[] {
  const latestByStyle = new Map<string, { id: string; createdAt: string }>()
  for (const id of domain.repository.recordIds('run')) {
    const hit = domain.repository.project('run', id, run => {
      if (!canReadRun(domain, run, actor)) return null
      const spec = specOf(run)
      if (spec.kind !== 'analyze' || spec.input.buildDataset !== true || typeof spec.input.styleId !== 'string' || !styleIds.has(spec.input.styleId)) return null
      return { id: run.id, styleId: spec.input.styleId, createdAt: run.createdAt }
    })
    if (!hit) continue
    const prev = latestByStyle.get(hit.styleId)
    if (!prev || hit.createdAt > prev.createdAt) latestByStyle.set(hit.styleId, { id: hit.id, createdAt: hit.createdAt })
  }
  return [...latestByStyle.values()].map(item => domain.require('run', item.id))
}

/** @param domain Saved collection service. @param styleId Requested collection. @param actor Authenticated reader. @returns Current collection fields without projecting unrelated image cards or task results. */
export function projectStyle(domain: CuratorDomain, styleId: string, actor: DomainActor): StyleView {
  return domain.repository.readSnapshot(() => {
    const base = styleBase(domain, actor)
    base.styles = base.styles.filter(style => style.id === styleId)
    if (!base.styles.length) throw new CuratorError('reference-unavailable', 'style-read', 'The requested style is unavailable.')
    return styleViews(domain, base, actor, familyStatusReader(domain), analysisRunsForStyles(domain, actor, new Set([styleId])), projectionIndex(domain))[0]!
  })
}

type StyleBase = Pick<ReturnType<CuratorDomain['snapshot']>, 'styles' | 'drafts' | 'feedback' | 'releases' | 'candidates'>

function styleBase(domain: CuratorDomain, actor: DomainActor): StyleBase {
  return { styles: domain.repository.list('style'), drafts: domain.repository.list('draft'), feedback: domain.currentFeedback(actor), releases: domain.repository.list('release'), candidates: domain.repository.list('candidate') }
}

/** Project one authorized style page without materializing workspace images or unrelated profiles.
 * @param domain Saved collection service. @param actor Authenticated reader.
 * @param window Validates the cursor against all ordered style IDs before selecting a page.
 * @returns Complete style fields for the requested page, in the existing stable order.
 */
export function projectStyles(domain: CuratorDomain, actor: DomainActor, window: (ids: string[]) => { offset: number; size: number }): StyleView[] {
  return domain.repository.readSnapshot(() => {
    const base = styleBase(domain, actor), page = window(base.styles.map(style => style.id))
    base.styles = base.styles.slice(page.offset, page.offset + page.size)
    return styleViews(domain, base, actor, familyStatusReader(domain), analysisRunsForStyles(domain, actor, new Set(base.styles.map(style => style.id))), projectionIndex(domain))
  })
}

function styleViews(domain: CuratorDomain, base: StyleBase, actor: DomainActor, familyStatuses: () => ReadonlyMap<string, boolean>, runs: RunRecord[], index: ProjectionIndex, includeSamples = true): StyleView[] {
  const profiles = new ModelProfiles(domain), modelProfiles = domain.repository.list('modelProfile')
  const latestByStyle = new Map<string, RunRecord>()
  for (const run of runs) {
    const spec = specOf(run), styleId = spec.input.styleId
    if (spec.kind !== 'analyze' || spec.input.buildDataset !== true || typeof styleId !== 'string') continue
    const previous = latestByStyle.get(styleId)
    if (!previous || run.createdAt > previous.createdAt) latestByStyle.set(styleId, run)
  }
  return base.styles.map(style => {
    const draft = base.drafts.find(item => item.id === style.draftId) ?? domain.require('draft', style.draftId)
    const run = latestByStyle.get(style.id)
    let analysis: StyleAnalysisView | undefined
    if (run) {
      const result = styleAnalysisOf(run), spec = specOf(run), data = dataOf(run)
      const references = draft.referenceIds.map(id => domain.require('reference', id))
      const threads = new Set(references.flatMap(ref => ref.feedbackThreadIds))
      const feedbackIds = base.feedback.filter(item => item.context.styleId === style.id && item.scope === 'style-candidate' && (threads.has(item.threadId) || draft.feedbackIds.includes(item.id))).map(item => item.id)
      analysis = { runId: run.id, status: run.status, stage: run.stage, ...analysisSelectionProgress(spec, data), model: spec.config.vision.model, continuation: analysisContinuation(run, { spec, data }),
        ...(run.outcome ? { outcome: run.outcome } : {}),
        stale: result ? result.referenceDigest !== analysisReferenceDigest(references, feedbackIds) : false,
        ...(result ? { summary: result.summary } : {}), ...(data.error ? { error: data.error } : {}),
        samples: result && includeSamples ? sampleViews(domain, result, actor, familyStatuses, index) : [] }
    }
    const profile = profiles.current(style.id, actor, modelProfiles)
    const visibleProfile = profile && profile.references.every(ref => readableImage(domain, domain.require('imageVersion', ref.reference.imageVersionId), actor)) ? profile : undefined
    const profileAnalysis = visibleProfile ? styleAnalysisOf(domain.require('run', visibleProfile.analysisRunId)) : undefined
    return { styleId: style.id, ...(!includeSamples ? { evidenceLoaded: false } : {}), name: style.name, revision: style.revision, draftId: draft.id, draftRevision: draft.revision,
      archived: style.archived, ...(style.defaultReleaseId ? { defaultReleaseId: style.defaultReleaseId } : {}),
      ...(analysis ? { analysis } : {}),
      ...(visibleProfile && profileAnalysis ? { modelProfile: { id: visibleProfile.id, revision: visibleProfile.revision, analysisRunId: visibleProfile.analysisRunId, model: visibleProfile.model, stale: !profiles.isFresh(visibleProfile, actor, undefined, base.feedback), summary: profileAnalysis.summary, samples: includeSamples ? sampleViews(domain, profileAnalysis, actor, familyStatuses, index, visibleProfile) : [], groups: visibleProfile.groups, options: (includeSamples ? profiles.ruleOptions(visibleProfile) : visibleProfile.options).map(option => ({ ...option, rule: ruleView(option.rule) })) } } : {}),
      rules: draft.rules.map(ruleView), conflicts: draft.conflicts.filter(item => !item.resolved).map(item => item.reason), referenceIds: draft.referenceIds, feedbackIds: draft.feedbackIds,
      releases: base.releases.filter(item => item.styleId === style.id && style.committedReleaseIds.includes(item.id)).map(item => ({ id: item.id, label: `v${item.releaseNumber}`, contentDigest: item.contentDigest, draftRevision: item.draftRevision, validation: item.validation.status, evaluationIds: item.validation.evaluationIds, rules: item.rules.map(ruleView) })),
      candidates: base.candidates.filter(item => item.styleId === style.id).map(item => ({ id: item.id, label: item.id, contentDigest: item.contentDigest, rules: item.rules.map(ruleView) })),
    }
  })
}

function snapshotNow(domain: CuratorDomain, engine: RunEngine, config: CuratorConfig, actor: DomainActor, credentialStatus: { source: boolean; vision: boolean }, projection: SnapshotProjection): CuratorSnapshot {
  const base = domain.snapshot(actor)
  const index = projectionIndex(domain)
  const familyStatuses = familyStatusReader(domain)
  const runs = domain.repository.filter('run', run => canReadRun(domain, run, actor) && specOf(run).input.workflow !== 'wallpaper-direct-v1')
  const modelExports = domain.repository.projectAll('profileExport', (record, digest) => {
    if (record.access.kind === 'session-run' && record.access.sessionId !== actor.sessionId) return
    if (!record.resources.every(resource => readableImage(domain, domain.require('imageVersion', resource.imageVersionId), actor))) return
    const checksum = projection.profileExportChecksum?.(digest, record.files) ?? contentDigest(record.files)
    return { id: record.id, modelProfileId: record.modelProfileId, analysisRunId: record.analysisRunId, sampleScope: record.sampleScope, checksum }
  })
  const views = [base]
  const unique = <T extends { id: string }>(values: T[]) => [...new Map(values.map(item => [item.id, item])).values()]
  const feedback = unique(views.flatMap(view => view.feedback)), exports = unique(views.flatMap(view => view.exports)), suggestions = unique(views.flatMap(view => view.suggestions)), evaluations = unique(views.flatMap(view => view.evaluations))
  const configuration = projectConfiguration(config, credentialStatus)
  let images: ImageView[] = []
  if (projection.includeImages !== false) {
    const references = unique(views.flatMap(view => view.references))
    const referenced = new Set(references.map(reference => reference.imageVersionId))
    const entries: { image: ImageVersion; reference?: Reference }[] = references.map(reference => ({ image: domain.require('imageVersion', reference.imageVersionId), reference }))
    const libraryIds = new Set<string>(domain.repository.projectAll('asset', asset => asset.access.kind === 'profile-library' ? asset.id : undefined))
    if (libraryIds.size) {
      const libraryImages = domain.repository.filter('imageVersion', image => libraryIds.has(image.assetId)
        && !referenced.has(image.id) && image.versionKind !== 'preview'
        && (!image.processing?.wallpaperArtifact || image.processing.wallpaperArtifact === 'final')
        && readableImage(domain, image, actor))
      for (const image of libraryImages) entries.push({ image })
    }
    // 游标先在授权后的完整顺序中校验，仅对当前页构建反馈和图片字段。
    const window = projection.imageWindow?.(entries.map(entry => entry.image.id))
    const visible = window ? entries.slice(window.offset, window.offset + window.size) : entries
    images = visible.map(({ image, reference }) => imageView(domain, image, actor, index, reference, undefined, familyStatuses()))
  }
  const styles = styleViews(domain, base, actor, familyStatuses, runs, index, projection.includeStyleSamples !== false)
  // Invocation through engine.get enforces the same task ownership used by control and tool reads.
  const runViews = runs.map(run => projectRunNow(domain, engine.get(run.id, actor), actor, familyStatuses, projection.includeRunResults !== false, {}, index, projection.includeRunSummaries))
  const latestUsages = [...new Map(base.usages.sort((left, right) => left.revision - right.revision).map(usage => [usage.presetId, usage])).values()]
  return { ownerScopeId: domain.profileId, styles, images, usages: latestUsages.map(usage => ({ usageRevisionId: usage.id, presetId: usage.presetId, revision: usage.revision, name: usage.name, ...usage.output,
    protectedContent: usage.protectedContent, safeRegions: usage.safeRegions.map(region => ({ ...region.rect, strength: region.strength, description: region.interference })) })),
    runs: runViews, splits: base.splits.map(split => ({ splitId: split.id, label: split.id, assignments: split.assignments })),
    evaluations: evaluations.map(report => ({ reportId: report.id, leftId: report.left.id, rightId: report.right.id, splitId: report.splitId,
      metrics: Object.entries(report.metrics).map(([name, metric]) => ({ name, numerator: metric.numerator, denominator: metric.denominator, value: metric.status === 'available' ? metric.value : null })),
      counts: { items: report.items.length, calls: report.items.reduce((sum, item) => sum + item.calls, 0) }, warnings: report.notes,
      items: report.items.map(item => ({ imageVersionId: item.imageVersionId, left: item.left, right: item.right })) })),
    exports: [...exports.map(record => ({ exportId: record.id, kind: record.exportKind, status: 'completed', releaseId: record.releaseId,
      ...runs.filter(run => specOf(run).kind === 'export' && dataOf(run).resultIds.includes(record.id)).flatMap(run => typeof specOf(run).input.analysisRunId === 'string' ? [{ analysisRunId: String(specOf(run).input.analysisRunId) }] : []).at(0),
      downloadPath: `/api/visual-curator/resource?exportId=${encodeURIComponent(record.id)}`,
      checksum: contentDigest(record.files.map(file => ({ name: file.name, checksum: file.checksum }))),
      preview: record.files.map(file => `${file.name}\n${file.content}`).join('\n'), exclusions: Object.entries(record.exclusions).map(([reason, count]) => ({ reason, count })) })),
      ...modelExports.map(record => ({ exportId: record.id, kind: 'style', status: 'completed', modelProfileId: record.modelProfileId, analysisRunId: record.analysisRunId, sampleScope: record.sampleScope ?? 'all', downloadPath: `/api/visual-curator/resource?exportId=${encodeURIComponent(record.id)}`, checksum: record.checksum, exclusions: [] }))],
    suggestions: suggestions.map(suggestion => ({ suggestionId: suggestion.id, text: suggestion.text, status: suggestion.status })), configuration }
}
