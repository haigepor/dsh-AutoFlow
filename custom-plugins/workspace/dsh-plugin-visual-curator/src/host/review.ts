/** Required-rule decisions are computed locally from measured and inferred checks. */
import { z } from 'zod'
import { createHash } from 'node:crypto'
import { compileStyleInstructions, matchStyle } from './style-execution.ts'
import { searchPotentialForReview } from './search-potential.ts'
import { searchQualityPolicySchema } from './search-quality.ts'
import { assessmentSchema, jsonSchema, type Assessment, type ImageVersion, type Rule, type StyleStandard, type StyleCandidate, type DomainActor } from '../shared/model.ts'
import type { CuratorDomain } from '../domain/curator.ts'
import { contentDigest } from '../domain/repository.ts'
import { CuratorError } from '../shared/errors.ts'
import { visionReviewSchema } from '../media/index.ts'
import type { AssetFiles, StructuredVisionProvider, VisionImage, VisionInput, VisionReview } from '../media/index.ts'
import { runAggregateId, decideAssessment, toJson, type WorkContext } from './runtime.ts'
import { visionBounds } from './providers.ts'
import { remoteReferenceSource } from '../media/remote-reference.ts'
import { selectReviewReferences, effectiveReviewReferenceRole } from './review-references.ts'
import { subjectReviewResults, subjectFocusVerdict } from './subject-review.ts'
import { decodeVisionReview } from '../media/vision.ts'
import { readReferenceSubjectStatus, searchReviewIssues } from '../media/search-review-evidence.ts'

/** @param image Authorized saved image. @param files Private byte reader. @param role Model-visible reference role. @param signal Request lifetime. @returns Exact pixels or an explicitly identified remote URL. */
export async function visionImageInput(image: ImageVersion, files: AssetFiles, role: string, signal: AbortSignal): Promise<VisionImage> {
  const remoteSource = remoteReferenceSource(image.blob)
  return { imageVersionId: image.id, digest: image.blob.digest, mime: image.blob.mime, role, ...(remoteSource ? { remoteSource } : { bytes: await files.read(image.blob, signal) }) }
}

/** @param domain Authorized records. @param files Private verified files. @param release Frozen reference strategy. @param actor Task owner. @param signal Task cancellation. @param complete Use bounded full-frame views for every unique frozen reference, or fail when the bundle cannot fit. @returns Stable ordered, actual reference pixels; originals remain unchanged. */
export async function referenceImages(domain: CuratorDomain, files: AssetFiles, release: StyleStandard | StyleCandidate, actor: DomainActor, signal: AbortSignal, complete = false): Promise<VisionImage[]> {
  const selected = complete
    ? [...release.references].sort((a, b) => a.reference.id.localeCompare(b.reference.id, 'en')).filter((snapshot, index, rows) => rows.findIndex(row => row.reference.imageVersionId === snapshot.reference.imageVersionId) === index)
    : release.recipe.promptVersion === 'visual-curator-rules-v3'
    ? selectReviewReferences(release, snapshot => domain.authorizedImage(snapshot.reference.imageVersionId, actor).image.blob.byteLength)
    : [...release.references].sort((a, b) => a.reference.id.localeCompare(b.reference.id, 'en')).slice(0, release.recipe.referenceStrategy.maxImages)
  if (complete && selected.length > release.recipe.referenceStrategy.maxImages) throw new CuratorError('constraint-conflict', 'reviewing', 'All frozen references exceed the saved image-count limit; no reference was silently omitted.')
  const result: VisionImage[] = []; let bytes = 0
  for (const snapshot of selected) {
    const { image } = domain.authorizedImage(snapshot.reference.imageVersionId, actor)
    if (image.blob.digest !== snapshot.imageDigest) throw new Error('Fixed reference digest is unavailable')
    const role = { role: release.recipe.promptVersion === 'visual-curator-rules-v3' ? effectiveReviewReferenceRole(release, snapshot) : snapshot.reference.role, ...(release.recipe.promptVersion === 'visual-curator-rules-v3' ? { importedRole: snapshot.reference.role } : {}), intent: snapshot.reference.intent, context: snapshot.reference.context, judgments: snapshot.judgments }
    const remote = remoteReferenceSource(image.blob)
    const preview = complete && !remote ? await files.thumbnail(image.blob, signal) : undefined
    const input: VisionImage = preview
      ? { imageVersionId: image.id, digest: createHash('sha256').update(preview).digest('hex'), mime: 'image/webp', bytes: preview, role: JSON.stringify({ ...role, representation: 'full-frame-preview', sourceDigest: image.blob.digest, sourceGeometry: image.geometry }) }
      : await visionImageInput(image, files, JSON.stringify(role), signal)
    bytes += input.bytes?.length ?? 0
    if (bytes > release.recipe.referenceStrategy.maxBytes) throw new CuratorError('constraint-conflict', 'reviewing', 'Fixed reference views exceed the saved recipe byte limit; no reference was silently omitted.')
    result.push(input)
  }
  return result
}

/** @param ctx Durable task. @returns Actor reconstructed from the trusted saved owner. */
export function runActor(ctx: WorkContext): DomainActor {
  const run = ctx.current()
  return { kind: run.owner.kind === 'session' ? 'agent' : 'human', id: 'workflow', profileId: run.profileId, ...(run.owner.kind === 'session' ? { sessionId: run.owner.sessionId } : {}) }
}

/** @param standard Frozen style and its model-selected alternatives. @param brief Caller task. @param ruleIds Exact visual rules requested by a policy-scoped review; omission retains the frozen legacy brief. @returns Style context limited to the requested review, or complete context for planning and screening. */
export function styleReviewBrief(standard: StyleStandard | StyleCandidate, brief: string, ruleIds?: readonly string[]): string {
  if (ruleIds !== undefined) {
    const requested = new Set(ruleIds)
    const currentStyle = standard.kind === 'modelProfile' ? JSON.parse(compileStyleInstructions({ ...standard, rules: standard.rules.filter(rule => requested.has(rule.ruleId)), options: standard.options.filter(option => requested.has(option.rule.ruleId)) })) : undefined
    return JSON.stringify({ task: brief, ...(currentStyle ? { currentStyle } : {}), reviewScope: { ruleIds,
      instruction: 'Return exactly the rule IDs requested in input.rules, once each. Never create rule IDs from the task or reference text. subjectFocus covers only requested subject-dimension rules. When ruleIds is empty, return ruleResults=[] and subjectFocus=[]. Independently assess every explicit task requirement through taskRelevance, including subject completeness, exclusions and requested medium. A real-photography request excludes recognizable game screenshots, CGI, illustrations and simulated scenes even when their subject and style match. Inspect rendering, material, lighting and scene evidence rather than accepting photorealism or a matching object alone; report irrelevant for a visible contradiction and unknown for material ambiguity. Weighted style preferences cannot compensate for a task mismatch. Other stages are not part of this review.' } })
  }
  if (standard.kind === 'modelProfile' && standard.recipe.styleMatching) return JSON.stringify({ task: brief, currentStyle: JSON.parse(compileStyleInstructions(standard)) })
  return standard.kind === 'modelProfile' ? JSON.stringify({ task: brief, matchingPrompt: standard.matchingPrompt,
    instruction: 'Inspect the actual candidate and reference images. Shared rules apply globally; style groups are alternatives, so match one applicable group instead of requiring every group at once. Subject-only hints do not impose a required subject. Report irrelevant when no group matches, unknown when evidence is missing, and not-applicable for rules of another group.',
    groups: standard.groups, ruleGroups: standard.options.filter(option => option.enabled).map(option => ({ ruleId: option.rule.ruleId, groupId: option.groupId })) }) : brief
}

/** @param rule Measured rule. @param image Actual normalized or derived geometry. @returns Program result, or unknown when not a measurable rule. */
export function measuredRule(rule: Rule, image: ImageVersion): Assessment['ruleResults'][number] {
  if (rule.check.kind !== 'measured') return { ruleId: rule.ruleId, result: 'unknown', basis: 'inferred', reason: 'Visual review is required.' }
  if (image.blob.remoteSource) return { ruleId: rule.ruleId, result: 'unknown', basis: 'inferred', reason: 'Remote reference dimensions are provider metadata; local pixel measurements are unavailable.' }
  const value = rule.check.field === 'width' ? image.geometry.width : rule.check.field === 'height' ? image.geometry.height : rule.check.field === 'aspect' ? image.geometry.width / image.geometry.height : image.blob.byteLength
  const accepted = (rule.check.min === undefined || value + rule.check.tolerance >= rule.check.min) && (rule.check.max === undefined || value - rule.check.tolerance <= rule.check.max)
  return { ruleId: rule.ruleId, result: accepted ? 'satisfied' : 'violated', basis: 'measured', reason: `${rule.check.field}=${value} ${rule.check.unit}; tolerance=${rule.check.tolerance}` }
}

/** @param dependencies Domain, private files and resolved vision adapter. @param ctx Current run. @param image Authorized target. @param release Frozen release. @param stage Rule stage. @returns Persistable assessment and fixed preference score. */
export async function reviewImage(dependencies: { domain: CuratorDomain; files: AssetFiles; vision: StructuredVisionProvider; subject?: VisionImage; reviewPurpose?: 'search-independent'; referenceViews?: readonly VisionImage[]; searchReview?: VisionInput['searchReview']; cropReadiness?: VisionInput['cropReadiness']; prepareInput?(input: VisionInput): Promise<VisionInput> }, ctx: WorkContext, image: ImageVersion, release: StyleStandard | StyleCandidate, stage: 'source' | 'final'): Promise<{ assessment: Assessment; score: number }> {
  const actor = runActor(ctx), refs = dependencies.referenceViews ?? await referenceImages(dependencies.domain, dependencies.files, release, actor, ctx.signal)
  const subject = dependencies.subject ?? await visionImageInput(image, dependencies.files, 'subject', ctx.signal)
  const images = [subject, ...refs.filter(ref => ref.imageVersionId !== image.id)]
  const outputChoice = ctx.spec.fixed.output
  const preview = !!outputChoice && typeof outputChoice === 'object' && !Array.isArray(outputChoice) && outputChoice.kind === 'preview'
  const unsplashPlusPreview = preview && !!image.blob.remoteSource && (() => {
    try { return new URL(image.blob.remoteSource.url).hostname === 'plus.unsplash.com' } catch { return false }
  })()
  const rules = release.rules.filter(rule => rule.stage === stage || stage === 'final' && (preview || release.recipe.styleMatching && rule.strength !== 'reference-only' && rule.check.kind === 'visual'))
  const identity = contentDigest({ runId: ctx.runId, imageVersionId: image.id, standardDigest: release.contentDigest, stage, ...(dependencies.reviewPurpose ? { purpose: dependencies.reviewPurpose } : {}), ...(dependencies.cropReadiness ? { cropReadiness: dependencies.cropReadiness } : {}) }).slice(10)
  const brief = typeof ctx.spec.input.taskBrief === 'string' ? ctx.spec.input.taskBrief : 'Review supplied image against the frozen visual standard.'
  const plusWatermarkNote = unsplashPlusPreview ? '\nNote: This candidate is an Unsplash+ preview whose tiled "Unsplash+" preview watermark disappears when the clean licensed original is downloaded. Ignore the tiled Unsplash+ preview watermark when judging visual style and do not classify it as an overlay blocker (use kind="observation" if noted).' : ''
  const taskBrief = styleReviewBrief(release, (dependencies.reviewPurpose ? `${brief}\nIndependent search verification: inspect the actual candidate and references without assuming acceptance. Look for contradictory color, directional lighting, sharpness and composition evidence before marking a rule satisfied. An exception permits only its stated variation; fog does not establish diffuse lighting, and background blur does not establish fog depth. Preserve preferred versus required and alternative groups. Unknown evidence remains unknown.` : brief) + plusWatermarkNote, ctx.spec.fixed.cropReviewPolicy === 'candidate-focus-v1' ? rules.filter(rule => rule.check.kind === 'visual').map(rule => rule.ruleId) : undefined)
  const focused = release.recipe.promptVersion === 'visual-curator-rules-v3'
  const subjectReviewPolicy = ctx.spec.fixed.subjectReviewPolicy === 'dominance-v2' ? 'dominance-v2' : undefined
  const candidatePotential = ctx.spec.kind === 'search' && stage === 'final' && !dependencies.reviewPurpose && ctx.spec.fixed.searchPotentialPolicy === 'crop-potential-v1' ? 'crop-potential-v1' : undefined
  const requestId = `${dependencies.reviewPurpose ?? 'review'}-${identity}`
  const canonical: VisionInput = { ...(focused ? { promptVersion: 'visual-curator-rules-v3' as const } : release.recipe.styleMatching ? { promptVersion: 'visual-curator-rules-v2' as const } : {}), requestId, taskBrief, ...(subjectReviewPolicy ? { subjectReviewPolicy } : {}), ...(candidatePotential ? { candidatePotential } : {}), rules: rules.filter(rule => rule.check.kind === 'visual').map(rule => ({ ...rule, stage })), stage, images, ...(dependencies.searchReview ? { searchReview: dependencies.searchReview } : {}), ...(dependencies.cropReadiness ? { cropReadiness: dependencies.cropReadiness } : {}), ...(ctx.spec.fixed.usage ? { usage: ctx.spec.fixed.usage } : {}) }
  // Optional saved model views change only model pixels; measured checks retain original geometry.
  const input = dependencies.prepareInput ? await dependencies.prepareInput(canonical) : canonical
  const descriptor = dependencies.vision.describeRequest(input, 'review')
  const bundle = toJson(descriptor), requestDigest = contentDigest(bundle)
  const saved = dependencies.domain.repository.findIn(runAggregateId(dependencies.domain.repository, ctx.runId), 'request', request => request.runId === ctx.runId && request.state === 'committed' && request.requestDigest === requestDigest)
  let output: VisionReview
  if (saved === undefined) output = await ctx.request('vision', bundle, (signal, recordMetadata, previous) => {
    const attemptInput = previous && ctx.visionSession ? { ...input, requestId: `${input.requestId}:retry:${previous.requestId}` } : input
    return dependencies.vision.review(attemptInput, visionBounds(ctx.spec.config, ctx, signal, recordMetadata))
  })
  else {
    const replay = z.object({ bundle: jsonSchema, output: visionReviewSchema }).safeParse(saved.data)
    if (!replay.success || contentDigest(replay.data.bundle) !== requestDigest) throw new CuratorError('reference-unavailable', 'reviewing', 'The committed visual response is missing or does not match its saved request.')
    // 已提交响应与完整描述摘要匹配时直接重放，避免检查点前退出导致重复计费。
    output = replay.data.output
  }
  output = decodeVisionReview(output, input)
  const evidenceForGate = output.searchEvidence && unsplashPlusPreview ? {
    ...output.searchEvidence,
    imageConcerns: output.searchEvidence.imageConcerns.filter(concern => {
      if (typeof concern === 'string') return !/unsplash/i.test(concern)
      return !(concern.kind === 'overlay' && /unsplash/i.test(concern.observation))
    }),
  } as typeof output.searchEvidence : output.searchEvidence
  const evidenceIssues = evidenceForGate ? searchReviewIssues(evidenceForGate, output.ruleResults, dependencies.searchReview) : []
  const checked = focused ? subjectReviewResults(rules, output, subjectReviewPolicy) : { ruleResults: output.ruleResults, focusRuleIds: [], focusResults: [] }
  const preserveNotApplicable = release.kind === 'modelProfile' && release.recipe.styleMatching?.version === 3
  const results = rules.map(rule => {
    if (rule.check.kind === 'measured') return measuredRule(rule, image)
    const inferred = checked.ruleResults.find(item => item.ruleId === rule.ruleId)!
    return { ruleId: rule.ruleId, result: inferred.status === 'not-applicable' && !preserveNotApplicable ? 'unknown' as const : inferred.status, basis: 'inferred' as const, reason: inferred.reason, ...(inferred.region ? { region: inferred.region } : {}) }
  })
  const alternativeRules = release.kind === 'modelProfile' && release.recipe.styleMatching ? new Set(release.options.filter(option => option.enabled && option.groupId !== null && option.rule.check.kind === 'visual').map(option => option.rule.ruleId)) : new Set<string>()
  let verdict = decideAssessment(results.filter(result => !alternativeRules.has(result.ruleId)).map(result => ({ strength: rules.find(rule => rule.ruleId === result.ruleId)!.strength, result: result.result })))
  const subjectMatchStatus = dependencies.searchReview?.evidenceVersion === 4 ? readReferenceSubjectStatus({ searchEvidence: output.searchEvidence }) : undefined
  if (output.taskRelevance === 'irrelevant' || subjectMatchStatus === 'mismatched') verdict = 'reject'
  if ((output.taskRelevance === 'unknown' || subjectMatchStatus === 'unknown') && verdict === 'pass') verdict = 'needs-review'
  if ((stage === 'final' || ctx.spec.fixed.cropReviewPolicy !== 'candidate-focus-v1') && Object.entries(release.recipe.preferenceScale.weights).some(([dimension, weight]) => weight > 0 && !output.preferenceScores.some(score => score.dimension === dimension)) && verdict === 'pass') verdict = 'needs-review'
  const focusVerdict = subjectFocusVerdict(release, checked.focusResults, checked.focusRuleIds)
  if (focusVerdict === 'not-matched') verdict = 'reject'
  else if (focusVerdict === 'unknown' && verdict === 'pass') verdict = 'needs-review'
  const styleMatch = stage === 'final' && release.kind === 'modelProfile' && release.recipe.styleMatching ? matchStyle(release, results, release.recipe.styleMatching.minSatisfiedRatio, checked.focusRuleIds, checked.focusResults) : undefined
  if (styleMatch?.verdict === 'not-matched') verdict = 'reject'
  else if (styleMatch?.verdict === 'unknown' && verdict === 'pass') verdict = 'needs-review'
  if (evidenceIssues.length && verdict === 'pass') {
    const localized = evidenceIssues.map(issue => /^(?:search-evidence-conflict|search-unreadable-criterion):(.+)$/u.exec(issue)?.[1])
    if (localized.some(ruleId => ruleId === undefined) || !styleMatch || release.kind !== 'modelProfile' || !release.recipe.styleMatching) {
      verdict = 'needs-review'
    } else {
      const uncertainRuleIds = new Set(localized)
      const blocksMandatory = rules.some(rule => uncertainRuleIds.has(rule.ruleId) && (rule.strength === 'required' || checked.focusRuleIds.includes(rule.ruleId)))
      const conservative = matchStyle(release, results.map(item => uncertainRuleIds.has(item.ruleId) ? { ...item, result: 'violated' } : item), release.recipe.styleMatching.minSatisfiedRatio, checked.focusRuleIds, checked.focusResults)
      if (blocksMandatory || conservative.verdict !== 'matched') verdict = 'needs-review'
    }
  }
  const weights = release.recipe.preferenceScale.weights, scores = Object.fromEntries(Object.keys(weights).map(key => [key, output.preferenceScores.find(score => score.dimension === key)?.score ?? 0]))
  const weightSum = Object.values(weights).reduce((sum, weight) => sum + (weight ?? 0), 0)
  const score = weightSum > 0 ? Object.entries(weights).reduce((sum, [key, weight]) => sum + weight * (scores[key] ?? 0), 0) / weightSum : 0
  const sampled = Number.parseInt(image.blob.digest.slice(0, 8), 16) / 0xffffffff < ctx.spec.config.limits.reviewSampleRate
  const reviewData = { descriptor, ...(styleMatch ? { styleMatch } : {}), ...(output.searchEvidence ? { searchEvidence: output.searchEvidence } : {}), taskRelevance: output.taskRelevance, score, ...(focused ? { subjectFocus: output.subjectFocus, subjectFocusVerdict: focusVerdict } : {}), reviewQueueReasons: [...(verdict === 'needs-review' ? ['unknown'] : []), ...evidenceIssues, ...(subjectMatchStatus === 'unknown' ? ['reference-subject-unknown'] : []), ...(sampled ? ['random-sample'] : [])] }
  const assessment = assessmentSchema.parse({ schemaVersion: 1, profileId: actor.profileId, id: `assessment-${identity}`, createdAt: new Date().toISOString(), kind: 'assessment', imageVersionId: image.id, runId: ctx.runId, stage, ...(release.kind === 'release' ? { releaseId: release.id } : {}), standard: { kind: release.kind, id: release.id, contentDigest: release.contentDigest }, recipeId: release.recipe.id, reviewBundleId: requestId, technicalStatus: 'completed', verdict, ruleResults: results, cropPotential: output.cropPotential, preferenceScores: scores, data: toJson(reviewData) })
  const potential = candidatePotential ? searchPotentialForReview({ standard: release, image, assessment: { ...assessment, verdict }, output, focusRuleIds: checked.focusRuleIds, focusResults: checked.focusResults, focusVerdict, evidenceIssues, ...(ctx.spec.fixed.searchQuality === undefined ? {} : { quality: searchQualityPolicySchema.parse(ctx.spec.fixed.searchQuality) }) }) : undefined
  if (potential) return { assessment: { ...assessment, verdict: 'needs-review' as const, data: toJson({ ...reviewData, searchPotential: potential }) }, score }
  return { assessment, score }
}
