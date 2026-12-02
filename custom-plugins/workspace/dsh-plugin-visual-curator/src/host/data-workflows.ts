/** Analyze, compare and export immutable task inputs without promoting machine output to human labels. */
import { z } from 'zod'
import type { CuratorDomain } from '../domain/curator.ts'
import { contentDigest } from '../domain/repository.ts'
import { analysisReferenceDigest } from '../domain/style-analysis.ts'
import { ModelProfiles } from '../domain/model-profile.ts'
import { styleAnalysisSchema, styleSummarySchema, organizedStyleSummarySchema, type StyleSummary } from '../shared/style-analysis.ts'
import { observationPromptVersion } from './observation-prompt-version.ts'
import { referenceFeedbackRole, isMatchingRule } from '../shared/reference-semantics.ts'
import {
  candidateSchema, releaseSchema, draftSchema, referenceSchema, recipeSchema, usageSchema, splitSchema, evaluationSchema,
  imageVersionSchema, feedbackSchema, observationSchema, suggestionSchema, assessmentSchema,
  evaluationItemSchema, type DomainActor, type ImageVersion, type StyleCandidate, type StyleRelease,
  type EvaluationReport, type Assessment, type CuratorRecord, type Json,
} from '../shared/model.ts'
import { CuratorError } from '../shared/errors.ts'
import { visionAnalysisSchema, visionReviewSchema } from '../media/index.ts'
import type { AssetFiles, StructuredVisionProvider, VisionImage, VisionInput } from '../media/index.ts'
import type { CuratorConfig } from './config.ts'
import { runAggregateId, dataOf, specOf, decideAssessment, safeFailure, toJson, type Worker, type WorkContext } from './runtime.ts'
import { measuredRule, runActor, visionImageInput } from './review.ts'
import { visionBounds } from './providers.ts'
import { validObservationReuse } from './reference-state.ts'
import { reusedObservationSchema } from '../shared/reference-state.ts'
import { analysisScopeSchema, datasetScopeSchema, type DatasetProgress } from '../shared/datasets.ts'
import { observationRole, referenceRoleInstruction, referenceDetailInstruction } from './analysis-selection.ts'
import { datasetOrganizationInstruction } from './dataset-organization-prompt.ts'

/** All I/O remains owned by the current Run and its shared budget. */
export interface DataWorkerDependencies { domain: CuratorDomain; files: AssetFiles; vision: (config: CuratorConfig) => Promise<StructuredVisionProvider>; compactSummary?: (input: VisionInput, provider: StructuredVisionProvider, ctx: WorkContext) => Promise<VisionInput> }
const actorSchema = z.strictObject({ kind: z.enum(['human', 'agent']), id: z.string().min(1), profileId: z.string().min(1), sessionId: z.string().optional() })
const standardSchema = z.union([releaseSchema, candidateSchema])
const checkpointSchema = z.object({ analysisDoneImageIds: z.array(z.string()).default([]), analysisResultIds: z.array(z.string()).default([]), evaluationItems: z.array(z.string()).default([]) })
const exportArgsSchema = z.strictObject({ operationId: z.string(), exportKind: z.enum(['style', 'classification', 'preference', 'crop', 'skill']), purpose: z.enum(['training', 'development', 'holdout', 'reference']), releaseId: z.string(), splitId: z.string(), mode: z.enum(['references-only', 'with-bytes']).optional(), usageRevisionId: z.string().optional(), analysisRunId: z.string().optional() })

function spreadReferences<T>(items: readonly T[]): T[] {
  if (items.length < 3) return [...items]
  const result = [items[0]!, items.at(-1)!], ranges = [{ start: 1, end: items.length - 1 }]
  for (let index = 0; index < ranges.length; index++) {
    const { start, end } = ranges[index]!
    if (start >= end) continue
    const middle = Math.floor((start + end) / 2)
    result.push(items[middle]!)
    ranges.push({ start, end: middle }, { start: middle + 1, end })
  }
  return result
}

function recordBase(ctx: WorkContext, kind: string, identity: unknown) { return { schemaVersion: 1 as const, profileId: ctx.current().profileId, id: `${kind}-${contentDigest({ runId: ctx.runId, identity }).slice(10, 50)}`, createdAt: new Date().toISOString() } }
function modelFeedback(items: z.infer<typeof feedbackSchema>[]) { return items.map(item => ({ feedbackId: item.id, subject: item.subject, judgment: item.judgment, context: item.context, reasonCodes: item.reasonCodes, ...(item.comment ? { comment: item.comment } : {}) })) }
function fixedActor(ctx: WorkContext, key: 'actor' | 'humanActor'): DomainActor {
  const actor = actorSchema.parse(ctx.spec.fixed[key])
  const owner = ctx.current().owner
  if (actor.profileId !== ctx.current().profileId || (owner.kind === 'session' ? actor.sessionId !== owner.sessionId : actor.kind !== 'human' || actor.sessionId !== undefined)) throw new CuratorError('owner-denied', 'data-workflow', 'The saved data operation belongs to another owner.')
  return { kind: actor.kind, id: actor.id, profileId: actor.profileId, ...(actor.sessionId === undefined ? {} : { sessionId: actor.sessionId }) }
}
async function imagePixels(deps: DataWorkerDependencies, image: ImageVersion, role: string, ctx: WorkContext): Promise<VisionImage> {
  const stored = deps.domain.authorizedImage(image.id, runActor(ctx)).image
  if (contentDigest(stored) !== contentDigest(image)) throw new CuratorError('reference-unavailable', 'data-workflow', 'A frozen image record changed.')
  return await visionImageInput(image, deps.files, role, ctx.signal)
}
/** A committed auxiliary response is replayed after a crash before the owner checkpoint. */
function savedResponse(deps: DataWorkerDependencies, ctx: WorkContext, requestId: string): { output: Json; descriptor: Json } | undefined {
  for (const request of deps.domain.repository.listIn(runAggregateId(deps.domain.repository, ctx.runId), 'request').reverse()) {
    if (request.runId !== ctx.runId || request.state !== 'committed') continue
    const data = z.object({ bundle: z.object({ requestId: z.string() }).passthrough(), output: z.json() }).safeParse(request.data)
    if (data.success && data.data.bundle.requestId === requestId) return { output: data.data.output, descriptor: toJson(data.data.bundle) }
  }
  return undefined
}

async function analyze(deps: DataWorkerDependencies, ctx: WorkContext): Promise<void> {
  ctx.report({ phase: 'preparing' })
  // 任务所有者在本次执行期间不变，避免逐图读取并复制整份不可变执行输入。
  const actor = runActor(ctx)
  const draft = draftSchema.parse(ctx.spec.fixed.draft)
  const references = z.array(referenceSchema).parse(ctx.spec.fixed.references)
  const analysisScope = analysisScopeSchema.parse(ctx.spec.input.analysisScope ?? 'all')
  const roleAware = ctx.spec.fixed.referencePrompts === 'role-aware-v1'
  const frameSkeletonObservations = ctx.spec.fixed.referenceDetailPrompts === 'subject-context-v3'
  const strictDimensions = frameSkeletonObservations || ctx.spec.fixed.referenceDetailPrompts === 'subject-context-v2'
  const preciseObservations = strictDimensions || ctx.spec.fixed.referenceDetailPrompts === 'subject-context-v1'
  const frameSkeletonDataset = ctx.spec.fixed.datasetPrompts === 'evidence-scoped-v2'
  const preciseEvidence = frameSkeletonDataset || ctx.spec.fixed.datasetPrompts === 'evidence-scoped-v1'
  const summaryPromptVersion = frameSkeletonDataset ? 'visual-curator-summary-v6' : preciseEvidence ? 'visual-curator-summary-v5' : 'visual-curator-summary-v4'
  const feedback = z.array(feedbackSchema).parse(ctx.spec.fixed.feedback)
  const roleOf = (reference: typeof references[number]) => referenceFeedbackRole(draft.rules, reference, feedback)
  const selectedImages = new Set(references.filter(reference => analysisScope === 'all' || roleOf(reference) === analysisScope).map(reference => reference.imageVersionId))
  const recipe = recipeSchema.parse(ctx.spec.fixed.recipe)
  // 新任务冻结观察模式；历史快照未记录该字段时，恢复原来的观察与建议格式。
  const { analysisOutput } = z.object({ analysisOutput: z.literal('observations-only').optional() }).parse(ctx.spec.fixed)
  if (draft.styleId !== ctx.spec.input.styleId || references.some(r => r.styleId !== draft.styleId)
    || contentDigest([...draft.referenceIds].sort()) !== contentDigest(references.map(r => r.id).sort())) throw new CuratorError('constraint-conflict', 'analyze', 'The fixed references do not match the requested draft.')
  for (const item of feedback) if (item.context.styleId !== draft.styleId || item.scope !== 'style-candidate' || contentDigest(deps.domain.require('feedback', item.id)) !== contentDigest(item)) throw new CuratorError('reference-unavailable', 'analyze', 'Fixed feedback is unavailable or outside this style.')
  const split = ctx.spec.fixed.split === undefined ? undefined : splitSchema.parse(ctx.spec.fixed.split)
  for (const item of feedback) {
    const ids = item.subject.kind === 'pair' ? [item.subject.leftImageVersionId, item.subject.rightImageVersionId] : [item.subject.imageVersionId]
    for (const id of ids) {
      const { asset } = deps.domain.authorizedImage(id, actor)
      deps.domain.assertLearningFamily(asset.familyId)
      if (split?.assignments.some(assignment => deps.domain.familyOf(assignment.familyId) === asset.familyId && assignment.split === 'holdout')) throw new CuratorError('constraint-conflict', 'analyze', 'Holdout feedback cannot be used for rule induction.')
    }
  }
  let checkpoint = checkpointSchema.parse(dataOf(ctx.current()).checkpoint)
  if (ctx.spec.fixed.reuseObservations !== undefined && !checkpoint.analysisDoneImageIds.length) {
    const links = z.array(reusedObservationSchema).parse(ctx.spec.fixed.reuseObservations)
    if (!validObservationReuse(deps.domain, ctx.spec.fixed, links, actor)) throw new CuratorError('reference-unavailable', 'analyze', 'The saved observations no longer match the frozen analysis inputs.')
    for (const link of links) await deps.files.verifyReference(deps.domain.authorizedImage(link.imageVersionId, actor).image.blob, ctx.signal)
    if (links.length) {
      checkpoint = { ...checkpoint, analysisDoneImageIds: links.map(link => link.imageVersionId), analysisResultIds: links.map(link => link.observationId) }
      await ctx.save('reviewing', { checkpoint: { ...dataOf(ctx.current()).checkpoint, ...checkpoint }, resultIds: checkpoint.analysisResultIds, counts: { observed: links.length, suggestions: 0 } })
    }
  }
  if (ctx.spec.fixed.reuseAnalysis && !checkpoint.analysisDoneImageIds.length) {
    const reuse = z.object({ runId: z.string() }).parse(ctx.spec.fixed.reuseAnalysis), source = deps.domain.require('run', reuse.runId), fixed = specOf(source)
    if (!(source.status === 'failed' || source.status === 'completed' && source.outcome === 'budget-exhausted') || contentDigest(source.owner) !== contentDigest(ctx.current().owner) || fixed.kind !== 'analyze' || fixed.input.buildDataset !== true
      || contentDigest(fixed.fixed.references) !== contentDigest(references) || contentDigest(fixed.fixed.feedback) !== contentDigest(feedback)
      || contentDigest(draftSchema.parse(fixed.fixed.draft).rules) !== contentDigest(draft.rules)
      || recipeSchema.parse(fixed.fixed.recipe).visionRevision !== recipe.visionRevision) throw new CuratorError('reference-unavailable', 'analyze', 'The reusable observation snapshot does not match this analysis.')
    const savedCheckpoint = checkpointSchema.parse(dataOf(source).checkpoint)
    const ids = savedCheckpoint.analysisResultIds
    const observations = ids.map(id => deps.domain.require('observation', id))
    const done = savedCheckpoint.analysisDoneImageIds
    if (!done.length || new Set(done).size !== done.length || observations.length !== done.length
      || done.some(id => !references.some(ref => ref.imageVersionId === id) || observations.filter(row => row.imageVersionId === id).length !== 1)) throw new CuratorError('reference-unavailable', 'analyze', 'The saved analysis checkpoint does not match its committed observations.')
    for (const id of done) await deps.files.verifyReference(deps.domain.authorizedImage(id, actor).image.blob, ctx.signal)
    checkpoint = { ...checkpoint, analysisDoneImageIds: done, analysisResultIds: ids }
    await ctx.save('reviewing', { checkpoint: { ...dataOf(ctx.current()).checkpoint, ...checkpoint }, resultIds: ids, counts: { observed: done.length, suggestions: 0 }, warnings: [`Reused ${done.length} committed observations from matching references; only pending images and style organization are requested.`] })
  }
  const provider = await deps.vision(ctx.spec.config)
  const nativeBatch = ctx.spec.fixed.analysisAgentBatch !== undefined
  const maxImages = Math.min(recipe.referenceStrategy.maxImages, ctx.spec.config.limits.maxReferenceImages, nativeBatch ? ctx.spec.config.limits.maxAnalysisImagesPerTask : Infinity)
  const maxBytes = Math.min(recipe.referenceStrategy.maxBytes, ctx.spec.config.limits.maxReferenceBytes)
  const pending: { image: ImageVersion; role: string; analysisRole: ReturnType<typeof observationRole> }[] = []
  const referencesByImage = new Map<string, typeof references>()
  for (const reference of references) { const rows = referencesByImage.get(reference.imageVersionId) ?? []; rows.push(reference); referencesByImage.set(reference.imageVersionId, rows) }
  for (const reference of [...references].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0)) {
    if (!selectedImages.has(reference.imageVersionId) || checkpoint.analysisDoneImageIds.includes(reference.imageVersionId) || pending.some(p => p.image.id === reference.imageVersionId)) continue
    const { image, asset } = deps.domain.authorizedImage(reference.imageVersionId, actor)
    deps.domain.assertLearningFamily(asset.familyId)
    if (split?.assignments.some(a => deps.domain.familyOf(a.familyId) === asset.familyId && a.split === 'holdout')) throw new CuratorError('constraint-conflict', 'analyze', 'Holdout families cannot be used for rule induction.')
    if (image.blob.byteLength > maxBytes) throw new CuratorError('constraint-conflict', 'analyze', 'A reference image exceeds the fixed review bundle byte limit.')
    const judgments = feedback.filter(item => reference.feedbackThreadIds.includes(item.threadId)).map(item => ({ feedbackId: item.id, judgment: item.judgment, context: item.context }))
    const imageReferences = referencesByImage.get(image.id)!
    pending.push({ image, analysisRole: observationRole(imageReferences.map(item => ({ role: roleOf(item) }))), role: JSON.stringify(roleAware ? { references: imageReferences.map(item => ({ role: roleOf(item), importedRole: item.role, intent: item.intent, context: item.context })), judgments } : { originalIntent: { role: reference.role, intent: reference.intent }, context: reference.context, judgments }) })
  }
  if (!references.length) throw new CuratorError('invalid-input', 'analyze', 'Choose at least one learning reference before analysis.')
  if (roleAware) { const order = { positive: 0, negative: 1, undecided: 2, mixed: 3 }; pending.sort((left, right) => order[left.analysisRole] - order[right.analysisRole]) }
  const batches: (typeof pending)[] = []
  while (pending.length) {
    const analysisRole = pending[0]!.analysisRole
    const batch: typeof pending = []
    let bytes = 0
    while (pending.length && (!roleAware || pending[0]!.analysisRole === analysisRole) && batch.length < maxImages && bytes + pending[0]!.image.blob.byteLength <= maxBytes) {
      const item = pending.shift()!
      batch.push(item); bytes += item.image.blob.byteLength
    }
    batches.push(batch)
  }
  const observe = async (items: typeof pending, index: number) => {
    ctx.signal.throwIfAborted()
    const analysisRole = items[0]!.analysisRole
    const batch: { image: ImageVersion; pixels: VisionImage }[] = []
    for (const item of items) batch.push({ image: item.image, pixels: await imagePixels(deps, item.image, item.role, ctx) })
    const requestId = `analysis-${contentDigest({ runId: ctx.runId, imageIds: batch.map(i => i.image.id), recipe: recipe.id }).slice(10, 50)}`
    const imageIds = new Set<string>(batch.map(item => item.image.id))
    // 每批只发送当前图片的判断；完整反馈留在冻结输入和最终归纳，避免逐批重复整个素材集。
    const applicableFeedback = feedback.filter(item => item.subject.kind === 'pair' ? imageIds.has(item.subject.leftImageVersionId) && imageIds.has(item.subject.rightImageVersionId) : imageIds.has(item.subject.imageVersionId))
    const input: VisionInput = { requestId, promptVersion: frameSkeletonObservations ? 'visual-curator-reference-v5' : strictDimensions ? 'visual-curator-reference-v4' : preciseObservations ? 'visual-curator-reference-v3' : 'visual-curator-reference-v2', ...(analysisOutput ? { analysisOutput } : {}), taskBrief: JSON.stringify({ instruction: (roleAware ? referenceRoleInstruction(analysisRole) + ' ' : '') + (preciseObservations ? referenceDetailInstruction(strictDimensions, frameSkeletonObservations) + ' ' : '') + 'Analyze only the selected reference dimensions. Describe color palette and saturation, light direction and contrast, material and grain, composition and negative space, density and depth. Separate subject content from style unless subject is selected. Record uncertainty, never infer hidden facts. Use the fixed human judgments; original import intent is historical context and does not override revised judgments. ' + (analysisOutput === 'observations-only' ? 'Return only per-image observations. Do not propose rules or a shared style profile in this stage; rule induction runs separately after all observations are saved. ' : 'Return observations and unconfirmed rule suggestions. ') + 'Write descriptions in Simplified Chinese.', ...(roleAware ? { analysisRole } : {}), styleId: draft.styleId, draftRevision: draft.revision, applicableFeedback: modelFeedback(applicableFeedback) }), rules: draft.rules, images: batch.map(i => i.pixels) }
    const cached = savedResponse(deps, ctx, requestId)
    const descriptor = cached?.descriptor ?? toJson(provider.describeRequest(input, 'analyze'))
    ctx.report({ phase: 'analyzing', imageIds: batch.map(item => item.image.id), batch: index + 1, resetOutput: true })
    const output = cached ? visionAnalysisSchema.parse(cached.output) : await ctx.request('vision', descriptor, (signal, recordMetadata) => provider.analyze(input, { ...visionBounds(ctx.spec.config, ctx, signal, recordMetadata), ...(!nativeBatch ? { onPhase: (phase: import('../shared/analysis-process.ts').AnalysisProcess['phase']) => ctx.report({ phase }), onOutput: (delta: { content?: string; reasoning?: string }) => ctx.report({ phase: 'receiving', ...delta }) } : {}) }))
    ctx.report({ phase: 'validating' })
    const records: CuratorRecord[] = []
    for (const observation of output.observations) {
      const item = batch.find(p => p.image.id === observation.imageVersionId)
      if (!item) throw new CuratorError('vision-invalid-output', 'analyze', 'The analysis refers to an image outside the saved bundle.')
      records.push(observationSchema.parse({ ...recordBase(ctx, 'observation', item.image.id), kind: 'observation', imageVersionId: item.image.id,
        measured: item.image.blob.remoteSource ? [] : [{ field: 'width', value: item.image.geometry.width, method: 'decoded-oriented-pixels', version: item.image.geometry.processorVersion }, { field: 'height', value: item.image.geometry.height, method: 'decoded-oriented-pixels', version: item.image.geometry.processorVersion }, { field: 'byteLength', value: item.image.blob.byteLength, method: 'saved-bytes', version: '1' }],
        inferred: observation.dimensions.map(d => ({ field: d.dimension, value: d.observation, uncertain: d.uncertain, requestId, imageVersionId: item.image.id, ...(d.region ? { region: d.region } : {}) })), corrections: [] }))
    }
    if (ctx.spec.input.buildDataset !== true) for (const [index, rule] of output.suggestedRules.entries()) records.push(suggestionSchema.parse({ ...recordBase(ctx, 'suggestion', { requestId, index }), kind: 'suggestion', status: 'pending', access: ctx.current().owner.kind === 'session' ? { kind: 'session-run', sessionId: actor.sessionId } : { kind: 'profile-library' }, author: { kind: 'model', sourceId: recipe.model }, text: JSON.stringify({ ...rule, requestId, draftId: draft.id, draftRevision: draft.revision, recipeId: recipe.id }), feedbackIds: feedback.map(item => item.id) }))
    await ctx.save('reviewing', current => {
      const saved = checkpointSchema.parse(current.checkpoint)
      saved.analysisDoneImageIds.push(...batch.map(item => item.image.id))
      saved.analysisResultIds.push(...records.map(record => record.id))
      return { checkpoint: { ...current.checkpoint, ...saved }, resultIds: saved.analysisResultIds, counts: { observed: saved.analysisDoneImageIds.length, suggestions: deps.domain.repository.list('suggestion').filter(s => saved.analysisResultIds.includes(s.id)).length + records.filter(r => r.kind === 'suggestion').length } }
    }, records)
  }
  let next = 0, failed = false
  const outcomes = await Promise.allSettled(Array.from({ length: Math.min(batches.length, nativeBatch ? ctx.spec.config.limits.maxConcurrentRequests : 1) }, async () => {
    while (next < batches.length && !failed) {
      const index = next++
      try { await observe(batches[index]!, index) } catch (error) { failed = true; throw error }
    }
  }))
  const failure = outcomes.find(outcome => outcome.status === 'rejected')
  if (failure?.status === 'rejected') throw failure.reason
  checkpoint = checkpointSchema.parse(dataOf(ctx.current()).checkpoint)
  if (ctx.spec.input.buildDataset !== true || dataOf(ctx.current()).checkpoint.styleAnalysis !== undefined) return
  const observations = checkpoint.analysisResultIds.flatMap(id => {
    const record = deps.domain.repository.get('observation', id)
    return record ? [record] : []
  })
  const observedImages = new Set(observations.map(observation => observation.imageVersionId))
  const awaiting = references.filter(reference => !observedImages.has(reference.imageVersionId))
  if (awaiting.length) {
    await ctx.save('finalizing', { checkpoint: { ...dataOf(ctx.current()).checkpoint, analysisAwaitingImageIds: [...new Set(awaiting.map(reference => reference.imageVersionId))], analysisNeedsPositiveReferences: !references.some(reference => roleOf(reference) === 'positive') }, counts: { observed: observations.length, suggestions: 0, awaiting: new Set(awaiting.map(reference => reference.imageVersionId)).size } })
  }
  const observedReferences = references.filter(reference => observedImages.has(reference.imageVersionId))
  const samples = observedReferences.map(reference => {
    const { image } = deps.domain.authorizedImage(reference.imageVersionId, actor)
    const observation = observations.find(item => item.imageVersionId === image.id)
    if (!observation) throw new CuratorError('vision-invalid-output', 'analyze', 'The analysis is missing an input image observation.')
    return { reference, imageDigest: image.blob.digest, observationId: observation.id, feedbackIds: feedback.filter(item => reference.feedbackThreadIds.includes(item.threadId)).map(item => item.id) }
  })
  // 角色内分散取样并交替取正反例，避免像素预算只覆盖最先导入的图片；完整观察仍全部发送。
  const positive = observedReferences.filter(ref => roleOf(ref) === 'positive'), negative = observedReferences.filter(ref => roleOf(ref) === 'negative')
  const groups = [spreadReferences(positive), spreadReferences(negative), spreadReferences(observedReferences.filter(ref => roleOf(ref) === 'undecided'))]
  const ordered = Array.from({ length: Math.max(...groups.map(group => group.length)) }, (_, index) => groups.flatMap(group => group[index] ? [group[index]!] : [])).flat()
  const representatives: VisionImage[] = []
  let totalBytes = 0
  for (const reference of ordered) {
    const { image } = deps.domain.authorizedImage(reference.imageVersionId, actor)
    if (representatives.some(item => item.imageVersionId === image.id) || representatives.length >= maxImages || totalBytes + image.blob.byteLength > maxBytes) continue
    representatives.push(await imagePixels(deps, image, JSON.stringify({ role: roleOf(reference), importedRole: reference.role, intent: reference.intent }), ctx)); totalBytes += image.blob.byteLength
  }
  const requestId = `summary-${contentDigest({ runId: ctx.runId, samples }).slice(10, 50)}`
  const input: VisionInput = { requestId, summaryPromptVersion, rules: draft.rules, images: representatives, taskBrief: JSON.stringify({
    instruction: datasetOrganizationInstruction(awaiting.length > 0, roleAware, preciseEvidence, frameSkeletonDataset),
    styleId: draft.styleId, coverage: { observed: observedImages.size, total: new Set(references.map(reference => reference.imageVersionId)).size, partial: awaiting.length > 0, representativePixels: representatives.length, representativeImageIds: representatives.map(image => image.imageVersionId), pixelLimits: { maxImages, maxBytes } },
    applicableFeedback: modelFeedback(feedback.filter(item => item.subject.kind === 'pair' ? observedImages.has(item.subject.leftImageVersionId) && observedImages.has(item.subject.rightImageVersionId) : observedImages.has(item.subject.imageVersionId))),
    samples: samples.map(sample => ({ imageVersionId: sample.reference.imageVersionId, role: roleOf(sample.reference), importedRole: sample.reference.role, intent: sample.reference.intent, observation: observations.find(item => item.id === sample.observationId) })),
  }) }
  const negativeIds = new Set(negative.map(ref => ref.imageVersionId))
  const organizationOf = (summary: StyleSummary) => {
    const organized = organizedStyleSummarySchema.safeParse(summary)
    if (!organized.success || negative.some(ref => !organized.data.negativeReasons.some(reason => reason.imageVersionId === ref.imageVersionId)) || organized.data.negativeReasons.some(reason => !negativeIds.has(reason.imageVersionId))) return undefined
    return organized.data
  }
  const validateOrganization = (summary: StyleSummary): StyleSummary => {
    const organized = organizationOf(summary)
    if (!organized) throw new CuratorError('vision-invalid-output', 'analyze', 'The model organization is missing scoped rejection reasons or rule applicability. Continue with the retained observations to retry organization.', { retryable: true })
    return { ...summary, ...(preciseEvidence && !feedback.some(item => (item.judgment.kind === 'style-verdict' || item.judgment.kind === 'dimension-verdict') && item.judgment.value === 'reject' && (!!item.comment?.trim() || item.reasonCodes.length > 0)) ? { avoidTerms: [] } : {}), negativeReasons: organized.negativeReasons.map(reason => ({ ...reason, uncertain: reason.uncertain || !feedback.some(item => item.subject.kind !== 'pair' && item.subject.imageVersionId === reason.imageVersionId && (item.judgment.kind === 'style-verdict' && item.judgment.value === 'reject' || item.judgment.kind === 'dimension-verdict' && item.judgment.dimension === reason.dimension && item.judgment.value === 'reject') && (!!item.comment?.trim() || item.reasonCodes.length > 0)) })) }
  }
  let cached = savedResponse(deps, ctx, requestId)
  if (cached) {
    const saved = styleSummarySchema.safeParse(cached.output)
    // Old requests could commit a response before its rejection coverage was checked.
    if (!saved.success || ['visual-curator-summary-v4', 'visual-curator-summary-v5', 'visual-curator-summary-v6'].includes(z.object({ promptVersion: z.string() }).parse(cached.descriptor).promptVersion) && !organizationOf(saved.data)) cached = undefined
  }
  ctx.report({ phase: 'summarizing', imageIds: representatives.map(image => image.imageVersionId), resetOutput: true })
  const summaryInput = !cached && deps.compactSummary ? await deps.compactSummary(input, provider, ctx) : input
  if (summaryInput !== input) ctx.report({ phase: 'summarizing', imageIds: representatives.map(image => image.imageVersionId), resetOutput: true })
  let summary = cached ? styleSummarySchema.parse(cached.output) : await ctx.request('vision', toJson(provider.describeRequest(summaryInput, 'summarize')), async (signal, recordMetadata) => validateOrganization(await provider.summarize(summaryInput, samples.map(sample => sample.reference.imageVersionId), { ...visionBounds(ctx.spec.config, ctx, signal, recordMetadata), validateSummary: validateOrganization, onPhase: phase => ctx.report({ phase: phase === 'analyzing' ? 'summarizing' : phase }), onOutput: delta => ctx.report({ phase: 'receiving', ...delta }) })))
  if (cached && ['visual-curator-summary-v4', 'visual-curator-summary-v5', 'visual-curator-summary-v6'].includes(z.object({ promptVersion: z.string() }).parse(cached.descriptor).promptVersion)) {
    summary = validateOrganization(summary)
  }
  ctx.report({ phase: 'saving' })
  const observationOwners = new Set(observations.flatMap(observation => {
    const owner = deps.domain.repository.ownerOf('observation', observation.id)
    return owner === undefined ? [] : [owner]
  }))
  const observationRequests = [...observationOwners].flatMap(owner => deps.domain.repository.listIn(owner, 'request'))
  const analysis = styleAnalysisSchema.parse({ formatVersion: 1, runId: ctx.runId, styleId: draft.styleId, draftId: draft.id, draftRevision: draft.revision,
    referenceDigest: analysisReferenceDigest(references, feedback.map(item => item.id)), feedbackIds: feedback.map(item => item.id), recipeId: recipe.id, model: provider.config.model, declaredModelVersion: provider.config.declaredModelVersion ?? null,
    observationPromptVersion: observationPromptVersion(observations, observationRequests), summaryPromptVersion: cached ? z.object({ promptVersion: z.enum(['visual-curator-summary-v1', 'visual-curator-summary-v2', 'visual-curator-summary-v3', 'visual-curator-summary-v4', 'visual-curator-summary-v5', 'visual-curator-summary-v6']) }).parse(cached.descriptor).promptVersion : summaryPromptVersion, summaryRequestId: requestId, samples, summary })
  const suggestions = summary.suggestedRules.map((rule, index) => suggestionSchema.parse({ ...recordBase(ctx, 'suggestion', { requestId, index }), kind: 'suggestion', status: 'pending', access: ctx.current().owner.kind === 'session' ? { kind: 'session-run', sessionId: actor.sessionId } : { kind: 'profile-library' }, author: { kind: 'model', sourceId: recipe.model }, text: JSON.stringify({ ...rule, requestId, draftId: draft.id, draftRevision: draft.revision, recipeId: recipe.id }), feedbackIds: feedback.map(item => item.id) }))
  await ctx.save('finalizing', { checkpoint: { ...dataOf(ctx.current()).checkpoint, styleAnalysis: toJson(analysis), ...(roleAware && !references.some(reference => roleOf(reference) === 'positive') ? { analysisNeedsPositiveReferences: true } : {}) }, resultIds: [...checkpoint.analysisResultIds, ...suggestions.map(item => item.id)], counts: { ...dataOf(ctx.current()).counts, observed: observations.length, suggestions: suggestions.length, summarized: samples.length } }, suggestions)
}

async function compareImage(deps: DataWorkerDependencies, ctx: WorkContext, provider: StructuredVisionProvider, image: ImageVersion, standard: StyleRelease | StyleCandidate, side: 'left' | 'right'): Promise<{ verdict: EvaluationReport['items'][number]['left']; records: Assessment[]; budgetExhausted: boolean }> {
  const records: Assessment[] = []
  let verdict: EvaluationReport['items'][number]['left'] = 'pass'
  const usage = usageSchema.parse(ctx.spec.fixed.usage)
  for (const stage of ['source', 'final'] as const) {
    const rules = standard.rules.filter(r => r.stage === stage && (!r.condition.usageRevisionIds || r.condition.usageRevisionIds.includes(usage.id)) && !r.exceptions.some(exception => !exception.subjects?.length && exception.usageRevisionIds?.includes(usage.id)))
    const requestId = `comparison-${contentDigest({ runId: ctx.runId, imageId: image.id, side, stage }).slice(10, 50)}`
    const references: VisionImage[] = []
    let bytes = 0
    for (const snapshot of [...standard.references].sort((a, b) => a.reference.id < b.reference.id ? -1 : 1)) {
      const reference = deps.domain.authorizedImage(snapshot.reference.imageVersionId, runActor(ctx)).image
      if (reference.blob.digest !== snapshot.imageDigest) throw new CuratorError('reference-unavailable', 'evaluate', 'A frozen style reference digest changed.')
      if (reference.id === image.id || references.some(r => r.imageVersionId === reference.id) || references.length >= standard.recipe.referenceStrategy.maxImages || bytes + reference.blob.byteLength > standard.recipe.referenceStrategy.maxBytes) continue
      references.push(await imagePixels(deps, reference, JSON.stringify({ role: snapshot.reference.role, intent: snapshot.reference.intent, judgments: snapshot.judgments }), ctx)); bytes += reference.blob.byteLength
    }
    const input: VisionInput = { requestId, taskBrief: 'Compare the supplied image against this fixed standard and usage. Do not infer acceptance from captions or human labels.', rules: rules.filter(rule => rule.check.kind === 'visual'), stage, images: [await imagePixels(deps, image, 'subject', ctx), ...references], usage: ctx.spec.fixed.usage }
    try {
      const cached = savedResponse(deps, ctx, requestId)
      const descriptor = cached?.descriptor ?? toJson(provider.describeRequest(input, 'review'))
      const reviewed = cached ? visionReviewSchema.parse(cached.output) : await ctx.request('vision', descriptor, (signal, recordMetadata) => provider.review(input, visionBounds(ctx.spec.config, ctx, signal, recordMetadata)))
      const results = rules.map(rule => {
        if (rule.check.kind === 'measured') return measuredRule(rule, image)
        const result = reviewed.ruleResults.find(r => r.ruleId === rule.ruleId)
        if (!result) throw new CuratorError('vision-invalid-output', 'evaluate', 'A required rule result is missing.')
        return { ruleId: rule.ruleId, result: result.status === 'not-applicable' ? 'unknown' as const : result.status, basis: 'inferred' as const, reason: result.reason, ...(result.region ? { region: result.region } : {}) }
      })
      let stageVerdict = decideAssessment(results.map(result => ({ strength: rules.find(r => r.ruleId === result.ruleId)!.strength, result: result.result })))
      const missingPreference = Object.entries(standard.recipe.preferenceScale.weights).some(([dimension, weight]) => weight > 0 && !reviewed.preferenceScores.some(score => score.dimension === dimension))
      if ((missingPreference || reviewed.taskRelevance === 'unknown') && stageVerdict === 'pass') stageVerdict = 'needs-review'
      if (reviewed.taskRelevance === 'irrelevant') stageVerdict = 'reject'
      if (stageVerdict === 'reject' || verdict === 'pass' && stageVerdict === 'needs-review') verdict = stageVerdict
      records.push(assessmentSchema.parse({ ...recordBase(ctx, 'assessment', { imageId: image.id, side, stage }), kind: 'assessment', imageVersionId: image.id, runId: ctx.runId, stage, ...(standard.kind === 'release' ? { releaseId: standard.id } : {}), standard: { kind: standard.kind, id: standard.id, contentDigest: standard.contentDigest }, recipeId: standard.recipe.id, reviewBundleId: requestId, technicalStatus: 'completed', verdict: stageVerdict, ruleResults: results, cropPotential: reviewed.cropPotential, preferenceScores: Object.fromEntries(reviewed.preferenceScores.map(s => [s.dimension, s.score])), data: toJson({ side, descriptor, missingPreference }) }))
    } catch (error) {
      ctx.signal.throwIfAborted()
      if (safeFailure(error).code === 'budget-exhausted') return { verdict: 'unprocessed', records, budgetExhausted: true }
      verdict = 'technical-failed'
      records.push(assessmentSchema.parse({ ...recordBase(ctx, 'assessment', { imageId: image.id, side, stage }), kind: 'assessment', imageVersionId: image.id, runId: ctx.runId, stage, ...(standard.kind === 'release' ? { releaseId: standard.id } : {}), standard: { kind: standard.kind, id: standard.id, contentDigest: standard.contentDigest }, recipeId: standard.recipe.id, reviewBundleId: requestId, technicalStatus: 'failed', ruleResults: [], cropPotential: 'unknown', preferenceScores: {}, data: toJson({ side, error: safeFailure(error) }) }))
      break
    }
  }
  return { verdict, records, budgetExhausted: false }
}

async function evaluate(deps: DataWorkerDependencies, ctx: WorkContext): Promise<'target-met' | 'budget-exhausted'> {
  const left = standardSchema.parse(ctx.spec.fixed.left), right = standardSchema.parse(ctx.spec.fixed.right)
  const split = splitSchema.parse(ctx.spec.fixed.split), usage = usageSchema.parse(ctx.spec.fixed.usage)
  const images = z.array(imageVersionSchema).parse(ctx.spec.fixed.images)
  const fixedFeedback = z.array(feedbackSchema).parse(ctx.spec.fixed.feedback)
  const actor = fixedActor(ctx, 'humanActor')
  deps.domain.assertSplitUsable(split)
  if (actor.kind !== 'human') throw new CuratorError('owner-denied', 'evaluate', 'Comparisons require an authenticated Client request.')
  if (left.id !== ctx.spec.input.leftId || right.id !== ctx.spec.input.rightId || split.id !== ctx.spec.input.splitId || usage.id !== ctx.spec.input.usageRevisionId) throw new CuratorError('constraint-conflict', 'evaluate', 'Comparison inputs do not match the frozen task.')
  for (const manifest of deps.domain.repository.manifests()) {
    const receipt = manifest.receipts[`${ctx.runId}:report`]
    if (!receipt) continue
    const state = receipt.state
    const report = state && !Array.isArray(state) && typeof state === 'object' ? evaluationSchema.safeParse(state.record) : undefined
    if (!report?.success || report.data.left.id !== left.id || report.data.right.id !== right.id || report.data.splitId !== split.id || report.data.usageRevisionId !== usage.id || report.data.budgetDigest !== contentDigest(ctx.spec.config.limits)) throw new CuratorError('constraint-conflict', 'evaluate', 'The committed evaluation does not match this task.')
    await ctx.save('finalizing', { resultIds: [report.data.id] })
    return report.data.executionOutcome === 'budget-exhausted' ? 'budget-exhausted' : 'target-met'
  }
  for (const feedback of fixedFeedback) if (contentDigest(deps.domain.require('feedback', feedback.id)) !== contentDigest(feedback)) throw new CuratorError('reference-unavailable', 'evaluate', 'Frozen feedback changed.')
  const checkpoint = checkpointSchema.parse(dataOf(ctx.current()).checkpoint)
  const provider = await deps.vision(ctx.spec.config)
  const storedRows = z.array(evaluationItemSchema).parse(dataOf(ctx.current()).checkpoint.comparisonRows ?? [])
  const items: EvaluationReport['items'] = images.map(image => {
    const previous = storedRows.find(row => row.imageVersionId === image.id)
    if (previous) return previous
    const labels = fixedFeedback.filter(f => f.subject.kind === 'image' && f.subject.imageVersionId === image.id && f.context.styleId === left.styleId && f.context.usage.kind === 'revision' && f.context.usage.usageRevisionId === usage.id && f.scope === 'style-candidate' && f.labelEligibility === 'confirmed-candidate' && f.judgment.kind === 'style-verdict')
    const values = new Set(labels.flatMap(f => f.judgment.kind === 'style-verdict' ? [f.judgment.value] : []))
    const humanLabel = values.size === 1 ? [...values][0] : undefined
    return { imageVersionId: image.id, ...(humanLabel ? { humanLabel } : {}), left: 'unprocessed', right: 'unprocessed', cropReviewed: false, calls: 0, elapsedMs: 0 }
  })
  let budgetExhausted = false
  for (const image of images) {
    if (checkpoint.evaluationItems.includes(image.id)) continue
    const { asset } = deps.domain.authorizedImage(image.id, actor)
    if (!split.assignments.some(a => deps.domain.familyOf(a.familyId) === asset.familyId && a.split !== 'learning')) throw new CuratorError('constraint-conflict', 'evaluate', 'Comparison images must belong to development or holdout.')
    const item = items.find(row => row.imageVersionId === image.id)!
    const before = ctx.ledger.snapshot().vision, start = performance.now()
    const a = await compareImage(deps, ctx, provider, image, left, 'left')
    const b = a.budgetExhausted ? { verdict: 'unprocessed' as const, records: [], budgetExhausted: true } : await compareImage(deps, ctx, provider, image, right, 'right')
    budgetExhausted = a.budgetExhausted || b.budgetExhausted
    item.left = a.verdict; item.right = b.verdict
    item.calls = ctx.ledger.snapshot().vision - before; item.elapsedMs = performance.now() - start
    checkpoint.evaluationItems.push(image.id)
    await ctx.save('reviewing', { checkpoint: { ...dataOf(ctx.current()).checkpoint, ...checkpoint, comparisonRows: toJson(items) }, counts: { compared: items.filter(i => i.left !== 'unprocessed' && i.right !== 'unprocessed').length, technicalFailed: items.filter(i => i.left === 'technical-failed' || i.right === 'technical-failed').length, unprocessed: items.filter(i => i.left === 'unprocessed' || i.right === 'unprocessed').length } }, [...a.records, ...b.records])
    if (budgetExhausted) break
  }
  const report = await deps.domain.evaluate({ operationId: `${ctx.runId}:report`, executionOutcome: budgetExhausted ? 'budget-exhausted' : 'completed', left: { kind: left.kind, id: left.id, contentDigest: left.contentDigest }, right: { kind: right.kind, id: right.id, contentDigest: right.contentDigest }, splitId: split.id, usageRevisionId: usage.id, recipeId: right.recipe.id, budgetDigest: contentDigest(ctx.spec.config.limits), items, notes: ['Crop generation and independent crop supervision were not part of this image comparison; crop metrics are unavailable.', ...(budgetExhausted ? ['The shared task budget stopped evaluation; every fixed input remains in the report and labeled denominators.'] : [])] }, actor)
  await ctx.save('finalizing', { resultIds: [report.id] })
  return budgetExhausted ? 'budget-exhausted' : 'target-met'
}

async function exportData(deps: DataWorkerDependencies, ctx: WorkContext): Promise<void> {
  if (typeof ctx.spec.input.modelProfileId === 'string') {
    const input = z.object({ operationId: z.string(), modelProfileId: z.string(), sampleScope: datasetScopeSchema.default('all') }).parse(ctx.spec.input)
    let savedPhase: DatasetProgress['phase'] | undefined, savedAt = 0
    const progress = async (value: DatasetProgress) => {
      const now = Date.now()
      // 阶段切换和阶段完成立即落盘，同阶段高频计数按既有进程刷新频率合并。
      if (value.phase === savedPhase && value.completed !== value.total && now - savedAt < ctx.spec.config.limits.processPollIntervalMs) return
      await ctx.save(value.phase === 'verifying' ? 'reviewing' : 'finalizing', { checkpoint: { ...dataOf(ctx.current()).checkpoint, datasetExportProgress: toJson(value) } })
      savedPhase = value.phase; savedAt = now
    }
    const snapshot = await new ModelProfiles(deps.domain).export(deps.domain.require('modelProfile', input.modelProfileId), input.operationId, fixedActor(ctx, 'actor'), { signal: ctx.signal, progress, sampleScope: input.sampleScope })
    await ctx.save('finalizing', { resultIds: [snapshot.id], counts: { ...dataOf(ctx.current()).counts, files: snapshot.files.length, resources: snapshot.resources.length }, checkpoint: { ...dataOf(ctx.current()).checkpoint, datasetExportProgress: { phase: 'saving', completed: 1, total: 1, unit: 'items' } } })
    return
  }
  const input = exportArgsSchema.parse(ctx.spec.input)
  const actor = fixedActor(ctx, 'actor')
  const feedbackIds = z.array(z.string()).parse(ctx.spec.fixed.feedbackHeads)
  const feedback = feedbackIds.map(id => deps.domain.require('feedback', id))
  const snapshot = await deps.domain.createExport({ ...input, feedbackIds }, actor, { feedback })
  await ctx.save('finalizing', { resultIds: [snapshot.id], counts: { files: snapshot.files.length, resources: snapshot.resources.length } })
}

/** @param deps Authorized domain, verified files and fixed-config vision factory. @returns A checkpointed worker for the three data tasks. */
export function createDataWorker(deps: DataWorkerDependencies): Worker {
  return async ctx => {
    switch (ctx.spec.kind) {
      case 'analyze': {
        await analyze(deps, ctx)
        ctx.checkAdmission()
        const profiles = new ModelProfiles(deps.domain), actor = runActor(ctx)
        const profile = await profiles.adopt(ctx.current(), actor, true)
        ctx.checkAdmission()
        if (ctx.spec.fixed.autoExportDataset === true) {
          if (!profile) throw new CuratorError('revision-conflict', 'dataset-export', 'The reference collection changed during analysis. Saved observations are retained; analyze the current collection to organize and save its dataset.')
          const complete = profile.rules.some(isMatchingRule) && dataOf(ctx.current()).checkpoint.analysisNeedsPositiveReferences !== true
          const snapshot = await profiles.export(profile, `analysis-dataset:${ctx.runId}`, actor, { sampleScope: complete ? 'all' : 'observations', signal: ctx.signal, finalizingAnalysisRunId: ctx.runId,
            progress: async progress => { await ctx.save('finalizing', { checkpoint: { ...dataOf(ctx.current()).checkpoint, datasetExportProgress: toJson(progress) } }) } }).catch(error => {
              if (error instanceof CuratorError && error.code === 'storage-commit-failed') throw new CuratorError('storage-commit-failed', 'dataset-export', 'The analysis is saved, but its final dataset could not be committed. Continue this task after resolving the storage failure to retry packaging without another model request.', { retryable: error.retryable, cause: error, ...(error.storage ? { storage: error.storage } : {}), ...(error.suggestedAction ? { suggestedAction: error.suggestedAction } : {}) })
              throw error
            })
          await ctx.save('finalizing', { checkpoint: { ...dataOf(ctx.current()).checkpoint, ...(complete ? { finalDatasetId: snapshot.id } : { observationDatasetId: snapshot.id }) } })
        }
        break
      }
      case 'evaluate': return await evaluate(deps, ctx)
      case 'export': await exportData(deps, ctx); break
      default: throw new CuratorError('invalid-input', 'data-workflow', 'This worker does not implement the task kind.')
    }
    return 'target-met'
  }
}
