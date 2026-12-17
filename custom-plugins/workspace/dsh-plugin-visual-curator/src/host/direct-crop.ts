import { isSourceSegmentationV3Like, wallpaperSegmentationPrompts, wallpaperSegmentationPromptsV2, wallpaperSegmentationPromptsV3 } from '../shared/segmentation.ts'
/** Direct-original admissions and reads never create collection references or synthetic searches. */
import { createHash, randomUUID } from 'node:crypto'
import { assertHumanApproval, type HumanApprovalReceipt } from './agent-operations.ts'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve, join, sep } from 'node:path'
import sharp from 'sharp'
import * as z from 'zod'
import { wallpaperPromptPreparationPolicySchema, wallpaperGenerationBriefPrompt } from '../shared/wallpaper-generation-brief.ts'
import type { CuratorDomain } from '../domain/curator.ts'
import { contentDigest } from '../domain/repository.ts'
import { importedRecords } from './imports.ts'
import { directCropStartSchema, sourcingDirectCropStartSchema, directCropDeleteSchema, directCropStopDeleteSchema, directCropMetadataSchema, directCropBatchSchema, previewQualityReviewStartSchema, streamingIntakeSchema, type DirectCropBatch, type DirectCropProfile, type DirectCropStart, type DirectCropStopDeleteReceipt, type SourcingDirectCropStart } from '../shared/direct-crop.ts'
import { legacySourcingPolicyVersions, sourcingPolicyVersion, type SourcingAdaptation } from '../shared/sourcing.ts'
import { cropTestBindingSchema } from '../shared/crop-test.ts'
import { cropTestPrompts } from '../shared/crop-test-prompts.ts'
import { wallpaperPreparationBindingSchema, wallpaperPreparationInstructions } from '../shared/wallpaper-preparation.ts'
import type { CropTestSessions } from './native-crop-test-session.ts'
import type { WallpaperPreparationSessions } from './native-wallpaper-preparation-session.ts'
import { wallpaperBatchAgentBindingSchema, type WallpaperBatchAgents } from './native-wallpaper-batch-agent.ts'
import { wallpaperDecisionSettingsSchema } from '../shared/wallpaper-decision.ts'
import { wallpaperSourceRiskPrompt, resolveWallpaperProcessing, wallpaperDailyAcceptance, wallpaperPracticalAcceptance, wallpaperProcessingSchema, wallpaperRepairPolicySchema, wallpaperGenerativeRepair, wallpaperRepairInstructions } from '../shared/wallpaper-policy.ts'
import { applyWallpaperConcurrency, wallpaperWorkImage, wallpaperProgress, wallpaperCompositionEligible, wallpaperDisplayState, wallpaperSettingsSchema, wallpaperPlanSchema, wallpaperAttemptReview, wallpaperVerdict, type WallpaperItem, type WallpaperSettings } from '../shared/wallpaper.ts'
import { dailyWallpaperPrompts, wallpaperDailyInstructions, wallpaperPracticalInstructions, completeCanvasWallpaperPrompts, wallpaperBaseSkill, wallpaperExpansionPreviewPrompt, wallpaperCategoryExpansionPreviewPrompt, wallpaperIdentityExpansionPreviewPrompt, wallpaperSupportingExpansionPreviewPrompt } from '../shared/wallpaper-prompts.ts'
import { wallpaperCategoryCompositionSkill, wallpaperBottomBalancedCompositionSkill, wallpaperFocalSubjectCompositionSkill, wallpaperFocalContextCompositionSkill, wallpaperUsableReviewSkill, wallpaperEntityEdgeScopeSkill } from '../shared/wallpaper-preparation-role-skills.ts'
import { wallpaperGeometry, fitWallpaperPlacement } from '../shared/wallpaper-geometry.ts'
import { assetSchema, imageVersionSchema, type Json, type DomainActor, type CuratorRecord, type ImageVersion, type RunRecord } from '../shared/model.ts'
import { CuratorError } from '../shared/errors.ts'
import { remoteReferenceBlob } from '../media/remote-reference.ts'
import type { AssetFiles, BlobRef } from '../media/assets.ts'
import { withWallpaperBatchVisionBudget, type CuratorConfig } from './config.ts'
import { runAggregateId, dataOf, executionSchema, RunEngine, safeFailure, specOf, toJson, type ExecutionSpec } from './runtime.ts'
import { savedBoundaryEvidence, wallpaperBatch, wallpaperCanvasState, wallpaperRunState } from './wallpaper-state.ts'
import { deleteTaskHistory, hiddenTaskIds } from './task-history.ts'
import type { WallpaperWorkflows } from './wallpaper-workflow.ts'

/** Existing profile-owned capabilities; image-model discovery never changes global selection. */
export interface DirectCropDependencies {
  domain: CuratorDomain; files: AssetFiles; engine: RunEngine; wallpaper: WallpaperWorkflows
  config(): CuratorConfig
  /** @param run An authorized snapshot in the confirmed batch. @param actor Profile owner. @returns Completion after cancellation and native work cleanup. */
  stop(run: RunRecord, actor: DomainActor): Promise<void>
  cropTestSessions?(): CropTestSessions | undefined
  preparationSessions?(): WallpaperPreparationSessions | undefined
  batchAgents?(): WallpaperBatchAgents | undefined
  imageModels?(provider: string, sourceId: string): Promise<readonly { id: string }[]>
  /** @param stage Checkpoint for the exact pixels. @param image Committed pixels to review. @param actor Profile owner. @param signal Review lifetime. @returns Completion only when the immutable policy passes. Required for sourcing batches. */
  reviewSourcing?(stage: 'original' | 'final', image: ImageVersion, actor: DomainActor, signal: AbortSignal): Promise<void>
}

type CropSelection = { kind: 'direct'; raw: unknown } | { kind: 'sourcing'; input: SourcingDirectCropStart }
type AdmittedInput = Omit<DirectCropStart, 'source'> & { source: DirectCropStart['source'] | { kind: 'sourcing'; photos: { id: string }[] } }

/** @param run Saved execution. @returns Whether it explicitly owns direct-original processing. */
export function isDirectCropRun(run: RunRecord): boolean { return specOf(run).input.workflow === 'wallpaper-direct-v1' }

const supportedSourcingPolicyVersions = new Set<string>([sourcingPolicyVersion, ...legacySourcingPolicyVersions])

/** @param domain Profile records. @param run Direct-crop root or continuation. @param readRun Authorized nested reader; omission uses existing profile lookup. @returns Whether the current, root or predecessor spec requires sourcing review. */
export function requiresSourcingReview(domain: CuratorDomain, run: RunRecord, readRun?: (runId: string) => RunRecord): boolean {
  if (!isDirectCropRun(run)) return false
  const read = (id: string): RunRecord | undefined => {
    const related = readRun ? readRun(id) : domain.repository.get('run', id)
    return related && related.profileId === run.profileId && isDirectCropRun(related) ? related : undefined
  }
  const rootId = specOf(run).input.sourceRunId
  const root = typeof rootId === 'string' && rootId !== run.id ? read(rootId) : undefined
  const visited = new Set<string>()
  let current: RunRecord | undefined = run
  while (current && !visited.has(current.id)) {
    const spec = specOf(current)
    const policy = spec.fixed.sourcingPolicy
    if (policy !== undefined) {
      if (!supportedSourcingPolicyVersions.has(String(policy))) throw new CuratorError('capability-unavailable', 'sourcing-policy', 'This batch requires an unavailable sourcing policy.')
      return true
    }
    visited.add(current.id)
    const next = spec.input.continuationOf
    current = typeof next === 'string' ? read(next) : undefined
  }
  if (!root || visited.has(root.id)) return false
  const policy = specOf(root).fixed.sourcingPolicy
  if (policy === undefined) return false
  if (!supportedSourcingPolicyVersions.has(String(policy))) throw new CuratorError('capability-unavailable', 'sourcing-policy', 'This batch requires an unavailable sourcing policy.')
  return true
}

/** Batch admission is serialized; durable per-file receipts retain successful originals across retries. */
export class DirectCropTasks {
  private admissions: Promise<void> = Promise.resolve()
  constructor(private readonly deps: DirectCropDependencies) {}

  /** @param raw Explicit original selection. @param actor Authenticated human. @param signal Admission lifetime. @returns Stable root task identity. */
  start(raw: unknown, actor: DomainActor, signal: AbortSignal): Promise<{ runId: string }> {
    return this.admit(() => this.startNow({ kind: 'direct', raw }, actor, signal))
  }

  /** @param input Trusted selection of archived originals. @param actor Profile owner. @param signal Admission lifetime.
   * @returns Stable direct-crop root for the frozen image selection after sourcing review.
   */
  startSourcing(input: SourcingDirectCropStart, actor: DomainActor, signal: AbortSignal): Promise<{ runId: string }> {
    const frozen = structuredClone(input)
    return this.admit(() => this.startNow({ kind: 'sourcing', input: frozen }, actor, signal))
  }

  /** @param raw Explicit local originals. @param actor Original caller. @param receipt Human approval for this profile. @param signal Admission lifetime. @returns Profile-owned root task. */
  startLocalApproved(raw: unknown, actor: DomainActor, receipt: HumanApprovalReceipt, signal: AbortSignal): Promise<{ runId: string }> {
    assertHumanApproval(receipt, { actor, profileId: this.deps.domain.profileId })
    const input = directCropStartSchema.parse(raw)
    if (input.source.kind !== 'local') throw new CuratorError('invalid-input', 'direct-crop-start', 'Agent cropping requires an explicit local file selection.')
    return this.admit(() => this.startNow({ kind: 'direct', raw: input }, actor, signal, receipt))
  }
  /** @param input Reviewed archived originals. @param actor Original caller. @param receipt Human approval for this profile. @param signal Admission lifetime. @returns Profile-owned sourcing crop task. */
  startSourcingApproved(input: SourcingDirectCropStart, actor: DomainActor, receipt: HumanApprovalReceipt, signal: AbortSignal): Promise<{ runId: string }> {
    assertHumanApproval(receipt, { actor, profileId: this.deps.domain.profileId })
    const frozen = structuredClone(input)
    return this.admit(() => this.startNow({ kind: 'sourcing', input: frozen }, actor, signal, receipt))
  }
  /** Inspect an explicit local selection without importing files or starting model work.
   * @param raw Local originals and requested processing. @param actor Authenticated profile reader. @param signal Inspection lifetime.
   * @returns Approval summary and digest covering files, routes, configuration, limits and any saved source revision.
   */
  async inspectLocalStartPlan(raw: unknown, actor: DomainActor, signal: AbortSignal): Promise<{ summary: Json; snapshotDigest: string }> {
    this.deps.domain.repository.assertProfile(actor.profileId)
    const input = directCropStartSchema.parse(raw)
    if (input.source.kind !== 'local') throw new CuratorError('invalid-input', 'direct-crop-plan', 'Agent cropping requires an explicit local file selection.')
    const prepared = await this.prepareDirectInput(input, signal)
    const { config, cropTest, expansionSession, preparation, batchAgent } = prepared
    const settings = cropTest ? { ...config.wallpaper, maxEditsPerImage: 0, maxReworks: 0, learningEnabled: false, autoPromote: false }
      : (await this.directSettings(input, config, !!preparation)).settings
    const files: { name: string; path: string; original: BlobRef; normalized: { digest: string; width: number; height: number } }[] = []
    for (const file of input.source.files) {
      signal.throwIfAborted()
      const selected = await this.deps.files.referenceFile(file.path, signal)
      const normalized = await sharp(await this.deps.files.read(selected.originalBlob, signal), { limitInputPixels: this.deps.files.limits.maxPixels }).autoOrient().toColourspace('srgb').png().toBuffer({ resolveWithObject: true })
      files.push({ name: file.name, path: file.path, original: selected.originalBlob, normalized: { digest: createHash('sha256').update(normalized.data).digest('hex'), width: normalized.info.width, height: normalized.info.height } })
    }
    const planningSource = input.planningSource && this.deps.domain.repository.readSnapshot(() => {
      const previous = this.deps.engine.getProfileRead(input.planningSource!.runId, actor)
      if (requiresSourcingReview(this.deps.domain, previous, id => this.deps.engine.getProfileRead(id, actor))) throw new CuratorError('constraint-conflict', 'direct-crop-plan', 'Use the sourced batch to continue processing its saved original.')
      if (!isDirectCropRun(previous) || !['completed', 'paused', 'interrupted'].includes(previous.status)) throw new CuratorError('constraint-conflict', 'direct-crop-plan', 'Choose a stopped direct-original task with a saved plan.')
      const state = wallpaperRunState(this.deps.domain, previous), source = input.planningSource!
      const item = state.items.find(row => row.imageVersionId === source.imageVersionId), attempt = item?.attempts.at(-1)
      if (!item?.originalId || !attempt || attempt.revision !== source.revision) throw new CuratorError('revision-conflict', 'direct-crop-plan', 'Choose the current saved source planning revision.')
      const original = this.deps.domain.authorizedImage(item.originalId, actor), template = wallpaperSettingsSchema.parse(specOf(previous).fixed.wallpaper)
      if (files.some(file => file.normalized.digest !== original.image.blob.digest) || template.width !== settings.width || template.height !== settings.height || contentDigest(template.safe) !== contentDigest(settings.safe)) throw new CuratorError('constraint-conflict', 'direct-crop-plan', 'The saved plan requires the same original pixels, output size and safety area.')
      return { previous, state, original }
    })
    signal.throwIfAborted()
    const frozen = cropTest ? { ...config, vision: { ...config.vision, backend: 'native' as const, provider: cropTest.provider, model: cropTest.model } } : withWallpaperBatchVisionBudget(config, settings, files.length)
    return {
      summary: toJson({ name: input.name, ...(input.cropProfile === 'daily' ? { cropProfile: input.cropProfile } : {}), files: files.map(file => ({ name: file.name, path: file.path, bytes: file.original.byteLength, digest: file.original.digest, width: file.normalized.width, height: file.normalized.height })), vision: { backend: frozen.vision.backend, provider: frozen.vision.provider, model: frozen.vision.model, reasoningEffort: frozen.vision.reasoningEffort }, imageRoute: { provider: settings.imageProvider, sourceId: settings.imageSourceId, model: settings.imageModel }, wallpaper: { width: settings.width, height: settings.height, safe: settings.safe, maxEditsPerImage: settings.maxEditsPerImage, maxReworks: settings.maxReworks }, budget: frozen.limits, planningSource: input.planningSource }),
      snapshotDigest: contentDigest({ input, config: frozen, settings, files, filePolicy: { root: this.deps.files.root, limits: this.deps.files.limits, processorVersion: this.deps.files.processorVersion }, routes: [cropTest, expansionSession, preparation, batchAgent].map(binding => this.routeSnapshot(binding)), planningSource }),
    }
  }
  /** @param raw Saved previews and completion choice. @param actor Authenticated reader. @param signal Inspection lifetime. @returns Approval summary and digest of current preview evidence, revisions, routes and limits. */
  async inspectPreviewReviewPlan(raw: unknown, actor: DomainActor, signal: AbortSignal): Promise<{ summary: Json; snapshotDigest: string }> {
    this.deps.domain.repository.assertProfile(actor.profileId)
    signal.throwIfAborted()
    const input = previewQualityReviewStartSchema.parse(raw)
    const selected = this.deps.domain.repository.readSnapshot(() => {
      const prepared = this.previewInputs(input, actor, id => this.deps.engine.getProfileRead(id, actor), true)
      const sources = input.sources.map(source => {
        const run = this.deps.engine.getProfileRead(source.runId, actor)
        return { run, state: wallpaperCanvasState(this.deps.domain, run), images: prepared.items.flatMap(item => [item.originalId, item.previewReview?.candidateId].flatMap(id => id ? [this.deps.domain.authorizedImage(id, actor)] : [])) }
      })
      return { ...prepared, sources }
    })
    const { config, template, items, sources } = selected
    const native = this.deps.cropTestSessions?.()
    if (!input.complete && !native) throw new CuratorError('configuration-required', 'wallpaper-preview-review', 'The native vision Session runtime is unavailable.')
    const route = !input.complete && native ? await native.preflight({}, config.vision, signal) : undefined
    const settings = this.previewSettings(!!input.complete, template, items, config)
    const frozen = withWallpaperBatchVisionBudget(route ? { ...config, vision: { ...config.vision, backend: 'native', provider: route.provider, model: route.model } } : config, settings, items.length)
    signal.throwIfAborted()
    return {
      summary: toJson({ name: input.name ?? (input.complete ? 'Preview completion' : 'Preview quality review'), complete: !!input.complete, sources: input.sources, images: items.length, vision: route ? { provider: route.provider, model: route.model } : { backend: config.vision.backend, provider: config.vision.provider, model: config.vision.model }, wallpaper: { width: settings.width, height: settings.height, safe: settings.safe, maxEditsPerImage: settings.maxEditsPerImage, maxReworks: settings.maxReworks }, budget: frozen.limits }),
      snapshotDigest: contentDigest({ input, config: frozen, settings, items, sources, route, filePolicy: { root: this.deps.files.root, limits: this.deps.files.limits, processorVersion: this.deps.files.processorVersion } }),
    }
  }
  private routeSnapshot(binding: { sessionId: string; cropSessionId?: string; expansionSessionId?: string } | undefined): Json {
    if (!binding) return null
    const { sessionId: _session, cropSessionId: _crop, expansionSessionId: _expansion, ...route } = binding
    return toJson(route)
  }
  private create(spec: ExecutionSpec, actor: DomainActor, operationId: string, receipt?: HumanApprovalReceipt, initialCheckpoint?: Record<string, Json>): Promise<RunRecord> {
    return receipt
      ? this.deps.engine.createApproved(spec, actor, receipt, this.deps.wallpaper.worker(), operationId, undefined, initialCheckpoint)
      : this.deps.engine.create(spec, actor, this.deps.wallpaper.worker(), operationId, undefined, initialCheckpoint)
  }
  private get(runId: string, actor: DomainActor, receipt?: HumanApprovalReceipt): RunRecord {
    return receipt ? this.deps.engine.getApproved(runId, actor, receipt) : this.deps.engine.get(runId, actor)
  }
  private admit<T>(operation: () => Promise<T>): Promise<T> {
    const work = this.admissions.then(operation)
    this.admissions = work.then(() => {}, () => {})
    return work
  }

  private async reviewSourcing(stage: 'original' | 'final', image: ImageVersion, actor: DomainActor, signal: AbortSignal): Promise<void> {
    signal.throwIfAborted()
    if (!this.deps.reviewSourcing) throw new CuratorError('capability-unavailable', 'sourcing-policy', 'Sourcing review is unavailable. No image can pass without an exact review.')
    await this.deps.reviewSourcing(stage, image, actor, signal)
    signal.throwIfAborted()
  }
  /** Append one reviewed original to an open streaming batch and let its worker pick it up.
   * @param input Open batch, exact archived original and the reviewed composition guidance.
   * @param actor Profile owner of the batch.
   * @param signal Admission lifetime.
   * @returns Whether the batch accepted the original; a cancelled or hidden batch refuses further intake.
   */
  async appendSourcingItem(input: { runId: string; imageId: string; sourcingNote?: SourcingAdaptation }, actor: DomainActor, signal: AbortSignal): Promise<{ admitted: boolean; skippedReason?: 'cancelled' | 'unavailable' }> {
    signal.throwIfAborted()
    const run = this.deps.domain.repository.get('run', input.runId)
    if (!run || run.profileId !== this.deps.domain.profileId || !isDirectCropRun(run)) return { admitted: false, skippedReason: 'unavailable' }
    if (['cancelled', 'cancelling'].includes(run.status) || hiddenTaskIds(this.deps.domain.repository).has(run.id)) return { admitted: false, skippedReason: 'cancelled' }
    const { image, asset } = this.deps.domain.authorizedImage(input.imageId, actor)
    if (image.versionKind !== 'normalized' || image.parentImageVersionId || image.blob.remoteSource || image.blob.localSource || !asset.originalBlob || asset.originalBlob.remoteSource || asset.originalBlob.localSource) {
      throw new CuratorError('constraint-conflict', 'streaming-intake', 'Choose an original archived by sourcing before appending it to a streaming batch.')
    }
    await this.reviewSourcing('original', image, actor, signal)
    signal.throwIfAborted()
    let admitted = false
    await this.deps.engine.updateCheckpoint(run.id, (checkpoint, current) => {
      const fixedIds = z.array(z.string()).parse(specOf(current).input.imageVersionIds)
      const existing = streamingIntakeSchema.optional().parse(checkpoint.streamingIntake)
      if (fixedIds.includes(input.imageId) || existing?.appendedIds.includes(input.imageId)) return undefined
      const intake = existing ?? { open: true, sourcingRunId: input.runId, appendedIds: [], sourcingNotes: {} }
      admitted = true
      return { ...checkpoint, streamingIntake: toJson({ ...intake, appendedIds: [...intake.appendedIds, input.imageId],
        sourcingNotes: { ...intake.sourcingNotes, ...(input.sourcingNote ? { [input.imageId]: input.sourcingNote } : {}) } }) }
    })
    if (!admitted) return { admitted: false }
    const current = this.deps.domain.repository.get('run', run.id)
    if (current?.status === 'completed') await this.deps.engine.reopenForStreamingIntake(run.id, this.deps.wallpaper.worker())
    this.deps.wallpaper.notifyIntake(run.id)
    return { admitted: true }
  }

  /** Reopen a settled streaming batch so a continued sourcing run can append more originals.
   * @param runId Batch identity.
   * @returns Whether the batch accepts intake; a cancelled or missing batch stays closed.
   */
  async reopenSourcingIntake(runId: string): Promise<boolean> {
    const run = this.deps.domain.repository.get('run', runId)
    if (!run || !isDirectCropRun(run) || ['cancelled', 'cancelling'].includes(run.status) || hiddenTaskIds(this.deps.domain.repository).has(runId)) return false
    await this.deps.engine.updateCheckpoint(runId, (checkpoint, current) => {
      const existing = streamingIntakeSchema.optional().parse(checkpoint.streamingIntake)
      if (!existing) return { ...checkpoint, streamingIntake: toJson({ open: true, sourcingRunId: String(specOf(current).input.sourceRunId ?? runId), appendedIds: [], sourcingNotes: {} }) }
      return existing.open ? undefined : { ...checkpoint, streamingIntake: toJson({ ...existing, open: true }) }
    })
    const current = this.deps.domain.repository.get('run', runId)
    if (current?.status === 'completed') await this.deps.engine.reopenForStreamingIntake(runId, this.deps.wallpaper.worker())
    this.deps.wallpaper.notifyIntake(runId)
    return true
  }

  /** Close a streaming batch after its sourcing run settles, releasing the waiting worker.
   * @param runId Batch identity; a missing or already closed batch is ignored.
   */
  async closeSourcingIntake(runId: string): Promise<void> {
    const run = this.deps.domain.repository.get('run', runId)
    if (!run || !isDirectCropRun(run) || streamingIntakeSchema.optional().parse(dataOf(run).checkpoint.streamingIntake)?.open !== true) return
    await this.deps.engine.updateCheckpoint(runId, (checkpoint, _current) => {
      const existing = streamingIntakeSchema.optional().parse(checkpoint.streamingIntake)
      if (!existing?.open) return undefined
      return { ...checkpoint, streamingIntake: toJson({ ...existing, open: false }) }
    })
    this.deps.wallpaper.notifyIntake(runId)
  }

  /** Replace one source in a settled batch; the preceding run retains its original, edits and outputs.
   * @param raw Current task, selected image and one local file. @param actor Authenticated profile owner. @param signal Import lifetime.
   * @returns Stable continuation identity for the replacement alone.
   */
  replace(raw: unknown, actor: DomainActor, signal: AbortSignal): Promise<{ runId: string }> {
    const work = this.admissions.then(async () => {
      if (actor.kind !== 'human' || actor.profileId !== this.deps.domain.profileId) throw new CuratorError('owner-denied', 'direct-crop-replace', 'Replacement requires the authenticated profile owner.')
      const input = z.strictObject({ runId: z.string(), imageVersionId: z.string(), operationId: z.string(), file: z.strictObject({ path: z.string().min(1), name: z.string().min(1) }) }).parse(raw)
      const old = this.deps.engine.get(input.runId, actor)
      if (requiresSourcingReview(this.deps.domain, old)) throw new CuratorError('constraint-conflict', 'direct-crop-replace', 'Send another reviewed original from sourcing to create a new batch.')
      const fixed = specOf(old).fixed
      if (fixed.cropTest !== undefined || fixed.wallpaperPreparation !== undefined || fixed.expansionTest === true || fixed.previewQualityReview === true) throw new CuratorError('constraint-conflict', 'direct-crop-replace', 'Import a new test to use a different original.')
      if (!isDirectCropRun(old) || ['created', 'running', 'pausing', 'cancelling', 'cancelled'].includes(old.status)) throw new CuratorError('constraint-conflict', 'direct-crop-replace', 'Pause or finish the current direct batch before replacing one original.')
      if (!wallpaperRunState(this.deps.domain, old).items.some(item => item.imageVersionId === input.imageVersionId)) throw new CuratorError('constraint-conflict', 'direct-crop-replace', 'Refresh the selected image before replacing its original.')
      const aggregateId = `direct-replacement:${contentDigest({ operationId: input.operationId, owner: actor })}`, inputDigest = contentDigest(input)
      const receipt = this.deps.domain.repository.manifest(aggregateId)
      let imageId: string
      if (receipt) imageId = z.object({ inputDigest: z.literal(inputDigest), imageId: z.string() }).parse(receipt.state).imageId
      else {
        const imported = await this.deps.files.importFile(input.file.path, signal)
        const saved = importedRecords(actor.profileId, actor, imported, { kind: 'local-import', description: input.file.name }, 'bytes-allowed')
        imageId = saved.image.id
        await this.deps.domain.repository.commit({ aggregateId, expectedRevision: 0, operationId: aggregateId, request: { inputDigest }, records: saved.records, state: { inputDigest, imageId } })
      }
      return await this.deps.wallpaper.continue({ runId: input.runId, operationId: input.operationId, imageAction: { action: 'replace', imageVersionId: input.imageVersionId, replacementId: imageId } }, actor)
    })
    this.admissions = work.then(() => {}, () => {})
    return work
  }
  private async startNow(selection: CropSelection, actor: DomainActor, signal: AbortSignal, approval?: HumanApprovalReceipt) {
    if (approval) assertHumanApproval(approval, { actor, profileId: this.deps.domain.profileId })
    else if (actor.kind !== 'human' || actor.profileId !== this.deps.domain.profileId) throw new CuratorError('owner-denied', 'direct-crop-start', 'Direct cropping requires the authenticated profile owner.')
    let input: AdmittedInput
    let sourcingNotes: SourcingDirectCropStart['sourcingNotes']
    let intake: { sourcingRunId: string; expectedCount?: number } | undefined
    if (selection.kind === 'sourcing') {
      const handoff = sourcingDirectCropStartSchema.parse(selection.input)
      input = { operationId: handoff.operationId, name: handoff.name, source: { kind: 'sourcing', photos: handoff.imageIds.map(id => ({ id })) } }
      sourcingNotes = handoff.sourcingNotes
      if (handoff.streamingSourcingRunId) intake = { sourcingRunId: handoff.streamingSourcingRunId, ...(handoff.streamingExpectedCount === undefined ? {} : { expectedCount: handoff.streamingExpectedCount }) }
    } else {
      input = directCropStartSchema.parse(selection.raw)
    }
    if (approval && selection.kind === 'direct' && (await this.inspectLocalStartPlan(input, actor, signal)).snapshotDigest !== approval.snapshotDigest) throw new CuratorError('AGENT_PLAN_CHANGED', 'direct-crop-start', 'The files, model routes or settings changed after planning. Create a new plan before importing originals.')
    const sourcing = input.source.kind === 'sourcing'
    const inputDigest = contentDigest(input)
    const owner: DomainActor = approval ? actor : { kind: 'human', id: actor.id, profileId: actor.profileId }
    const runId = approval ? this.deps.engine.operationRunIdForProfile(actor.profileId, input.operationId) : this.deps.engine.operationRunId(input.operationId, owner), prior = this.deps.domain.repository.get('run', runId)
    if (prior) {
      this.get(runId, owner, approval)
      if (!isDirectCropRun(prior) || specOf(prior).fixed.sourcingPolicy !== (sourcing ? sourcingPolicyVersion : undefined) || directCropMetadataSchema.parse(specOf(prior).fixed.directCrop).inputDigest !== inputDigest) throw new CuratorError('operation-conflict', 'direct-crop-start', 'The operation identity was used for different originals.')
      return { runId }
    }
    const { config, selected, cropTest, expansionSession, preparation, batchAgent } = await this.prepareDirectInput(input, signal)
    const images: string[] = []
    for (const [index, file] of selected.entries()) {
      signal.throwIfAborted()
      if (sourcing && 'id' in file) {
        const { image, asset } = this.deps.domain.authorizedImage(file.id, owner)
        if (image.versionKind !== 'normalized' || image.parentImageVersionId || image.blob.remoteSource || image.blob.localSource || !asset.originalBlob || asset.originalBlob.remoteSource || asset.originalBlob.localSource) {
          throw new CuratorError('constraint-conflict', 'sourcing-original', 'Choose an original archived by sourcing before starting a crop batch.')
        }
        await this.reviewSourcing('original', image, owner, signal)
        images.push(image.id)
        continue
      }
      const aggregateId = `direct-original:${runId}:${index}`, receipt = this.deps.domain.repository.manifest(aggregateId)
      if (receipt) {
        const saved = z.object({ inputDigest: z.literal(inputDigest), imageId: z.string() }).parse(receipt.state)
        this.deps.domain.authorizedImage(saved.imageId, owner); images.push(saved.imageId); continue
      }
      let records: CuratorRecord[], imageId: string
      if ('path' in file) {
        const imported = await this.deps.files.importFile(file.path, signal)
        const saved = importedRecords(actor.profileId, owner, imported, { kind: 'local-import', description: file.name }, 'bytes-allowed', approval ? { access: { kind: 'profile-library' }, confirmedBy: approval.confirmedBy } : undefined)
        records = saved.records; imageId = saved.image.id
      } else if (input.source.kind === 'server') {
        const imported = this.deps.domain.authorizedImage(file.id, owner)
        if (imported.asset.source.kind !== 'provider' || imported.asset.source.providerId !== 'oppo-server-v1' || imported.image.versionKind !== 'normalized' || !imported.asset.originalBlob) throw new CuratorError('owner-denied', 'direct-crop-start', 'Choose an original imported by the server queue.')
        records = []; imageId = imported.image.id
      } else {
        if (input.source.kind !== 'gallery') throw new CuratorError('invalid-input', 'direct-crop-start', 'The selected original kind is inconsistent.')
        const photo = input.source.photos.find(photo => photo.id === file.id)!
        const base = { schemaVersion: 1, profileId: actor.profileId, createdAt: new Date().toISOString() }, accountId = input.source.accountId
        const blob = remoteReferenceBlob({ providerId: 'unsplash', photoId: photo.id, accountId, url: photo.referenceUrl, thumbnailUrl: photo.thumbnailUrl })
        const asset = assetSchema.parse({ ...base, kind: 'asset', id: randomUUID(), familyId: `remote-unsplash:${contentDigest(file.id).slice(10)}`, source: { kind: 'provider', providerId: 'unsplash', providerAssetId: file.id, accountIdentity: accountId, description: photo.title || file.id, obtainedAt: base.createdAt }, access: { kind: 'profile-library' }, exportPermission: 'bytes-allowed', exportConfirmedBy: { kind: 'authenticated-human', id: actor.id, confirmationMethod: 'import-confirmation', confirmedAt: base.createdAt }, groupingStatus: 'unreviewed' })
        const image = imageVersionSchema.parse({ ...base, kind: 'imageVersion', id: randomUUID(), assetId: asset.id, versionKind: 'remote-reference', blob, geometry: { width: photo.width, height: photo.height, colorSpace: 'unverified', processorVersion: 'direct-gallery-source-v1' } })
        records = [asset, image]; imageId = image.id
      }
      await this.deps.domain.repository.commit({ aggregateId, expectedRevision: 0, operationId: aggregateId, request: { inputDigest, index }, records, state: { inputDigest, imageId } })
      images.push(imageId)
    }
    if (cropTest) {
      const inputFields = { workflow: 'wallpaper-direct-v1', operationId: input.operationId, sourceRunId: runId, imageVersionIds: images, targetCount: images.length, taskBrief: input.name }
      const fixed = { cropTest: toJson(cropTest), cropTestPrompts: toJson(cropTestPrompts), wallpaper: toJson({ ...config.wallpaper, maxEditsPerImage: 0, maxReworks: 0, learningEnabled: false, autoPromote: false }),
        directCrop: toJson({ version: 'direct-crop-v1', name: input.name, origin: 'local', inputDigest }), skill: { id: cropTestPrompts.version } }
      const task = { kind: 'crop', config: { ...config, vision: { ...config.vision, backend: 'native', provider: cropTest.provider, model: cropTest.model } }, input: inputFields, fixed }
      return { runId: (await this.create(executionSchema.parse({ ...task, specDigest: contentDigest(task) }), owner, input.operationId, approval)).id }
    }
    const { settings, practical, daily } = await this.directSettings(input, config, !!preparation)
    if (daily) {
      const prompts = dailyWallpaperPrompts(settings)
      const normalized = { workflow: 'wallpaper-direct-v1', operationId: input.operationId, sourceRunId: runId, imageVersionIds: images, targetCount: images.length, taskBrief: wallpaperDailyInstructions }
      const pipeline = {
        resolutionPolicy: 'resize-only-v1',
        finalReviewPolicy: 'final-output-v1',
        completeCanvasPolicy: 'provider-canvas-v1',
        completeCanvasInputPolicy: 'positioned-master-v1',
        reviewOrder: 'final-output-only-v1',
        generationPrompt: toJson(wallpaperGenerationBriefPrompt),
        generationPromptPolicy: toJson({ ...wallpaperPromptPreparationPolicySchema.parse(config.vision.wallpaperPromptPreparation ?? {}), enabled: false }),
        directCrop: toJson({ version: 'direct-crop-v1', name: input.name, origin: input.source.kind, inputDigest, cropProfile: 'daily' }),
        directPolicy: toJson({ version: 'daily-safe-v1', promptDigest: contentDigest(prompts) }),
        prompts: toJson(prompts),
        promptDigest: contentDigest(prompts),
        wallpaper: toJson(settings),
        skill: { id: 'direct-daily-v1', content: wallpaperDailyInstructions },
        expansionPreviewPrompt: toJson(wallpaperExpansionPreviewPrompt),
        ...(batchAgent ? { wallpaperBatchAgent: toJson(batchAgent) } : {}),
      }
      const frozenConfig = withWallpaperBatchVisionBudget(config, settings, images.length)
      const spec = executionSchema.parse({ kind: 'crop', config: frozenConfig, input: normalized, fixed: pipeline, specDigest: contentDigest({ kind: 'crop', config: frozenConfig, input: normalized, fixed: pipeline }) })
      return { runId: (await this.create(spec, owner, input.operationId, approval)).id }
    }
    const planningSource = input.planningSource
    const seed = planningSource && (() => {
      const previous = this.get(planningSource.runId, owner, approval)
      if (requiresSourcingReview(this.deps.domain, previous, approval ? id => this.get(id, owner, approval) : undefined)) throw new CuratorError('constraint-conflict', 'direct-crop-start', 'Use the sourced batch to continue processing its saved original.')
      if (!isDirectCropRun(previous) || !['completed', 'paused', 'interrupted'].includes(previous.status)) throw new CuratorError('constraint-conflict', 'direct-crop-start', 'Choose a stopped direct-original task with a saved plan.')
      const state = wallpaperRunState(this.deps.domain, previous)
      const item = state.items.find(row => row.imageVersionId === planningSource.imageVersionId)
      const attempt = item?.attempts.at(-1)
      if (!item?.originalId || !attempt || attempt.revision !== planningSource.revision) throw new CuratorError('constraint-conflict', 'direct-crop-start', 'Choose the saved source planning revision.')
      const currentLayout = planningSource.layoutPolicy === 'current'
      const sourceObjects = attempt.plan.objectRoles
      if (currentLayout) {
        if (!input.expansionTest || previous.status !== 'completed' || specOf(previous).fixed.expansionTest !== true || !attempt.expansionPreview || !attempt.generation
          || attempt.plan.imageVersionId !== item.originalId || attempt.layoutCorrection || attempt.checks.length || attempt.pendingSourceEdges?.length
          || attempt.plan.uncertainties.length || !sourceObjects || !sourceObjects.some(object => object.role === 'primary')
          || sourceObjects.some(object => object.role !== 'supporting' && (object.sourceIntent?.framing !== 'whole' || object.sourceIntent.visibility !== 'visible'))) {
          throw new CuratorError('constraint-conflict', 'direct-crop-start', 'Current layout reuse requires a completed preview with confirmed original outlines; unresolved source checks remain blocked.')
        }
      } else if (attempt.generationOperation || attempt.generation || attempt.outputId) throw new CuratorError('constraint-conflict', 'direct-crop-start', 'Choose the saved planning revision before generation.')
      const original = this.deps.domain.authorizedImage(item.originalId, owner).image
      const template = wallpaperSettingsSchema.parse(specOf(previous).fixed.wallpaper)
      if (images.some(id => this.deps.domain.authorizedImage(id, owner).image.blob.digest !== original.blob.digest) || template.width !== settings.width || template.height !== settings.height || contentDigest(template.safe) !== contentDigest(settings.safe)) throw new CuratorError('constraint-conflict', 'direct-crop-start', 'The saved plan requires the same original pixels, output size and safety area.')
      if (currentLayout) {
        settings.compositionPolicy = wallpaperSettingsSchema.shape.compositionPolicy.unwrap().parse({ ...settings.compositionPolicy, version: 'category-aware-v2' })
        const plan = wallpaperPlanSchema.parse({ ...attempt.plan,
          placement: fitWallpaperPlacement(original.geometry, attempt.plan, settings, 'subject-first-v2', [], settings.sourceIntentPolicy) })
        const geometry = wallpaperGeometry(original.geometry, plan, settings, settings.sourceIntentPolicy)
        if (geometry.checks.length) throw new CuratorError('constraint-conflict', 'direct-crop-start', 'The confirmed source cannot fit the current preview layout.')
        images[0] = item.imageVersionId
        const next = structuredClone(item)
        next.status = 'planning'; next.edits = 0
        next.attempts = [{ revision: attempt.revision + 1, createdAt: new Date().toISOString(), plan,
          checks: geometry.checks, needsOutpaint: geometry.needsOutpaint, compositionMode: 'generated-canvas-v1' }]
        delete next.reason; delete next.errorCode; delete next.failedStep
        return { ...state, sourceRunId: runId, skillVersion: wallpaperBottomBalancedCompositionSkill.name, items: [next], budgetStopped: false }
      }
      settings.compositionPolicy = template.compositionPolicy
      settings.sourceIntentPolicy = template.sourceIntentPolicy
      if (template.repairPolicy) settings.repairPolicy = template.repairPolicy
      const geometry = wallpaperGeometry(original.geometry, attempt.plan, settings, settings.sourceIntentPolicy)
      if (geometry.checks.length) throw new CuratorError('constraint-conflict', 'direct-crop-start', 'The saved placement does not fit the preview safety requirements.')
      images[0] = item.imageVersionId
      const next = structuredClone(item)
      next.status = 'planning'
      delete next.reason; delete next.errorCode; delete next.failedStep
      return { ...state, sourceRunId: runId, items: [next], budgetStopped: false }
    })()
    const compositionSkill = settings.compositionPolicy?.version === 'category-aware-v2' ? settings.processing.supportingContinuation !== undefined ? wallpaperFocalContextCompositionSkill : wallpaperFocalSubjectCompositionSkill : wallpaperCategoryCompositionSkill
    const prompts = completeCanvasWallpaperPrompts(settings, !!settings.sourceIntentPolicy, true, practical)
    const normalized = { workflow: 'wallpaper-direct-v1', operationId: input.operationId, sourceRunId: runId, imageVersionIds: images, targetCount: images.length, taskBrief: compositionSkill === wallpaperFocalContextCompositionSkill ? '将同一原图适配固定锁屏画布。先确定主角或自然主角组合，保留完整可见结构、原貌与场景关系；主角优先布局，陪衬保持合理连续，沿用冻结尺寸和分类安全区规则。' : settings.compositionPolicy ? compositionSkill.content : practical ? wallpaperPracticalInstructions : wallpaperGenerativeRepair(settings) ? wallpaperRepairInstructions : '忠于指定原图；保留现有主体、关键结构、颜色、材质和标识；允许经局部核实的画框边缘自然扩图，新增部位必须独立复审；严格遵守主体安全区与画面质量要求' }
    if (seed && planningSource) Object.assign(normalized, { planningSource: toJson(planningSource), retryImageId: planningSource.imageVersionId, retryImageStep: 'planning', retryImageRevision: String(planningSource.revision) })
    const fixed = { resolutionPolicy: 'resize-only-v1', ...(settings.processing?.sourceSegmentation ? { segmentationPrompts: toJson(isSourceSegmentationV3Like(settings.processing.sourceSegmentation.version) ? wallpaperSegmentationPromptsV3 : settings.processing.sourceSegmentation.version === 'mediapipe-interactive-v2' ? wallpaperSegmentationPromptsV2 : wallpaperSegmentationPrompts) } : {}), finalReviewPolicy: 'final-output-v1', reviewOrder: 'generation-before-resolution-v1', generationPrompt: toJson(wallpaperGenerationBriefPrompt), generationPromptPolicy: toJson(wallpaperPromptPreparationPolicySchema.parse(config.vision.wallpaperPromptPreparation ?? {})), directCrop: toJson({ version: 'direct-crop-v1', name: input.name, origin: sourcing ? 'search' : input.source.kind, inputDigest }), directPolicy: toJson({ version: wallpaperGenerativeRepair(settings) ? 'subject-repair-v1' : 'source-faithful-v2', promptDigest: contentDigest(prompts) }), prompts: toJson(prompts), promptDigest: contentDigest(prompts), wallpaper: toJson(settings), skill: settings.compositionPolicy ? { id: compositionSkill.name, content: compositionSkill.content } : { id: 'direct-original-base-v1', content: practical ? wallpaperPracticalInstructions : wallpaperGenerativeRepair(settings) ? wallpaperRepairInstructions : wallpaperBaseSkill } }
    const pipeline = { ...fixed, completeCanvasPolicy: 'provider-canvas-v1', reviewOrder: !practical && settings.processing.reviewStages === 'native-and-final-v1' ? 'generation-before-resolution-v1' : 'final-output-only-v1', ...(practical ? { completeCanvasInputPolicy: 'sole-original-v1', nativeSeamScreen: 'positioned-edge-v4', adaptedFramingReviewGuide: 'same-pixels-v1', sourceEdgeContext: 'whole-entity-v1', sourceEdgeScopeSkill: toJson(wallpaperEntityEdgeScopeSkill), criticalBoundaryReview: 'localized-entity-context-v3', actionPartMeasurement: 'paired-crops-v1', scenePlacementRule: 'focal-target-v3', redrawPlacementCrop: 'single-core-v1' } : {}), ...(input.expansionTest ? { expansionTest: true } : {}), generationPromptPolicy: toJson({ ...wallpaperPromptPreparationPolicySchema.parse(config.vision.wallpaperPromptPreparation ?? {}), enabled: false }) }
    if (sourcing) Object.assign(pipeline, { sourcingPolicy: sourcingPolicyVersion })
    if (sourcingNotes && Object.keys(sourcingNotes).length) Object.assign(pipeline, { sourcingNotes: toJson(sourcingNotes) })
    if (settings.processing.sourceInspection) Object.assign(pipeline, { sourceInspectionInstructions: toJson(wallpaperSourceRiskPrompt) })
    if (seed) Object.assign(pipeline, { initialWallpaperState: toJson(seed) })
    if (batchAgent) Object.assign(pipeline, { wallpaperBatchAgent: toJson(batchAgent) })
    if (practical && !input.expansionTest && !preparation) Object.assign(pipeline, { completeCanvasInputPolicy: 'positioned-master-v1', sourceAlignmentReview: 'native-pixels-v1' })
    if (practical || input.expansionTest || preparation) Object.assign(pipeline, { expansionPreviewPrompt: toJson(settings.compositionPolicy?.version === 'category-aware-v2' ? settings.processing.supportingContinuation !== undefined ? wallpaperSupportingExpansionPreviewPrompt : wallpaperIdentityExpansionPreviewPrompt : settings.compositionPolicy ? wallpaperCategoryExpansionPreviewPrompt : wallpaperExpansionPreviewPrompt) })
    if (expansionSession) Object.assign(pipeline, { expansionSession: toJson(expansionSession) })
    if (preparation) Object.assign(pipeline, {
      wallpaperPreparation: toJson(preparation), wallpaperPreparationInstructions: toJson(wallpaperPreparationInstructions),
    })
    // A streaming batch admits originals after admission, so its frozen budget covers the expected intake.
    const budgetedImages = intake ? Math.min(config.limits.maxImportFiles, Math.max(images.length, intake.expectedCount ?? 20)) : images.length
    const frozenConfig = withWallpaperBatchVisionBudget(config, settings, budgetedImages)
    const spec = executionSchema.parse({ kind: 'crop', config: frozenConfig, input: normalized, fixed: pipeline, specDigest: contentDigest({ kind: 'crop', config: frozenConfig, input: normalized, fixed: pipeline }) })
    const checkpoint = intake ? { streamingIntake: toJson({ open: true, sourcingRunId: intake.sourcingRunId, appendedIds: [], sourcingNotes: {} }) } : undefined
    return { runId: (await this.create(spec, owner, input.operationId, approval, checkpoint)).id }
  }

  private async prepareDirectInput(input: AdmittedInput, signal: AbortSignal) {
    const config = structuredClone(this.deps.config())
    if (input.reasoningEffort) config.vision = { ...config.vision, reasoningEffort: input.reasoningEffort }
    const selected = input.source.kind === 'local' ? input.source.files : input.source.photos
    const native = this.deps.cropTestSessions?.()
    const preparationNative = this.deps.preparationSessions?.()
    if (input.cropProfile === 'daily' && (input.source.kind === 'server' || input.source.kind === 'sourcing' || input.cropTest || input.expansionTest || input.preparationPreview || input.planningSource)) {
      throw new CuratorError('invalid-input', 'direct-crop-start', 'Daily cropping only applies to local or gallery direct imports and cannot be combined with server queues, sourcing or test previews.')
    }
    if (input.expansionSession && !input.expansionTest) throw new CuratorError('invalid-input', 'direct-crop-start', 'Choose expansion testing to bind an expansion Session.')
    if (input.expansionTest && (input.cropTest || input.source.kind !== 'local' || (input.imageRoute ? input.imageRoute.imageProvider !== 'autoflow-codex' || !input.imageRoute.imageSourceId || !input.imageRoute.imageModel : !input.planningSource))) throw new CuratorError('invalid-input', 'direct-crop-start', 'Expansion testing requires local originals and a selected Codex subscription route; a saved plan may be inspected without a generation route.')
    if (input.planningSource && (!input.expansionTest || selected.length !== 1)) throw new CuratorError('invalid-input', 'direct-crop-start', 'A saved plan can only seed a single-original expansion preview.')
    if (input.cropTest && (input.source.kind !== 'local' || input.imageRoute)) throw new CuratorError('invalid-input', 'direct-crop-start', 'Crop testing uses local originals and a vision Session.')
    if (input.preparationPreview &&
      (input.source.kind !== 'local' || input.cropTest || input.expansionTest || input.expansionSession ||
        input.imageRoute && (input.imageRoute.imageProvider !== 'autoflow-codex' || !input.imageRoute.imageSourceId || !input.imageRoute.imageModel))) {
      throw new CuratorError('invalid-input', 'direct-crop-start', 'Wallpaper preparation uses local originals, a vision Session and an optional selected Codex subscription.')
    }
    if ((input.cropTest || input.expansionSession) && !native) throw new CuratorError('configuration-required', 'direct-crop-start', 'The native vision Session runtime is unavailable.')
    if (input.preparationPreview && !preparationNative) throw new CuratorError('configuration-required', 'direct-crop-start', 'The native wallpaper preparation Session runtime is unavailable.')
    const cropTest = input.cropTest && native ? cropTestBindingSchema.parse({ ...await native.preflight(input.cropTest, config.vision, signal), sessionId: randomUUID() }) : undefined
    const expansionSession = input.expansionSession && native ? cropTestBindingSchema.parse({ ...await native.preflight(input.expansionSession, config.vision, signal), sessionId: randomUUID(), kind: 'expansion' }) : undefined
    const specialistSessionId = input.preparationPreview ? randomUUID() : undefined
    const preparation = input.preparationPreview && preparationNative ? wallpaperPreparationBindingSchema.parse({
      ...await preparationNative.preflight(input.preparationPreview, config.vision, signal),
      title: input.name, sessionId: randomUUID(), cropSessionId: specialistSessionId, expansionSessionId: specialistSessionId,
    }) : undefined
    const visionSession = expansionSession ?? preparation
    if (visionSession) config.vision = { ...config.vision, backend: 'native', provider: visionSession.provider, model: visionSession.model }
    const batchAgents = this.deps.batchAgents?.()
    if (config.vision.backend === 'native' && !batchAgents) throw new CuratorError('configuration-required', 'direct-crop-start', 'The native batch agent is unavailable. Wait for the desktop services to finish loading.')
    const batchSubagentLimit = Math.min(config.limits.maxBatchSubagents, config.limits.maxConcurrentRequests)
    const batchAgent = config.vision.backend === 'native' && batchAgents
      ? await batchAgents.preflight(config.vision, batchSubagentLimit, signal, undefined, resolveWallpaperProcessing(config.wallpaper.processing, config.vision.backend, 'direct-crop-v1').nativeAgentControls, input.workspaceId, 'host-direct-v1') : undefined
    const selectedWorkspace = visionSession ?? cropTest
    if (batchAgent && selectedWorkspace) Object.assign(batchAgent, { workspaceId: selectedWorkspace.workspaceId, workspacePath: selectedWorkspace.workspacePath })
    if (selected.length > config.limits.maxImportFiles || new Set(selected.map(file => 'path' in file ? file.path : file.id)).size !== selected.length) throw new CuratorError('invalid-input', 'direct-crop-start', 'Select a bounded set of distinct originals.')
    if (input.source.kind === 'gallery') {
      const accountId = input.source.accountId
      if (!config.source.unsplash.accounts.some(account => account.id === accountId)) throw new CuratorError('configuration-required', 'direct-crop-start', 'Choose a configured gallery account.')
      config.source.provider = 'unsplash'; config.source.unsplash.defaultAccountId = input.source.accountId
    }
    return { config, selected, cropTest, expansionSession, preparation, batchAgent }
  }
  private async directSettings(input: AdmittedInput, config: CuratorConfig, preparation: boolean) {
    const daily: boolean = input.cropProfile === 'daily' && input.source.kind !== 'sourcing' && input.source.kind !== 'server'
    if (daily) {
      const requested = wallpaperSettingsSchema.parse({ ...config.wallpaper, ...input.imageRoute, backgroundAlignment: config.wallpaper.backgroundAlignment ?? wallpaperSettingsSchema.shape.backgroundAlignment.unwrap().parse({}), sourceFrameRepair: { enabled: false, marginPixels: 0 }, decision: wallpaperDecisionSettingsSchema.parse({ enabled: false }), learningEnabled: false, autoPromote: false })
      let imageModel = requested.imageModel
      if (!imageModel && this.deps.imageModels) {
        try { imageModel = (await this.deps.imageModels(requested.imageProvider, requested.imageSourceId))[0]?.id ?? '' }
        catch (error) { /* An unavailable optional image route leaves pure cropping available. */ }
      }
      const effort = input.reasoningEffort ?? 'low'
      const processing = wallpaperProcessingSchema.parse({
        version: 'balanced-v1',
        reasoningEffort: effort,
        criticalReasoningEffort: 'high',
        sourceSelectionReasoningEffort: effort,
        reviewBudget: { version: 'bounded-review-v1', maxMs: 360_000, maxSilenceMs: 120_000, reasoningEffort: effort },
        nativeAgentControls: { coordination: { maxTokens: 4096, temperature: 0, reasoningEffort: 'low' }, operation: { maxTokens: 1024, temperature: 0, reasoningEffort: 'low' } },
        acceptance: { version: 'daily-v1' },
        layoutInsetPixels: 16,
        sourcePreservation: false,
        reviewStages: 'final-only-v1',
        detailReview: 'disabled-v1',
      })
      const settings = {
        ...requested,
        imageModel,
        maxEditsPerImage: Math.min(requested.maxEditsPerImage, 2),
        maxReworks: Math.min(requested.maxReworks, 1),
        processing,
        repairPolicy: wallpaperRepairPolicySchema.parse({ mode: 'preserve' }),
      }
      delete settings.compositionPolicy
      delete settings.sourceIntentPolicy
      delete settings.clarity
      delete settings.backgroundResolution
      applyWallpaperConcurrency(settings)
      return { settings, practical: false, daily: true as const }
    }
    const requested = wallpaperSettingsSchema.parse({ ...config.wallpaper, compositionPolicy: config.wallpaper.compositionPolicy ?? { version: 'category-aware-v2' }, ...input.imageRoute, ...(input.planningSource && !input.imageRoute ? { imageProvider: 'autoflow-codex', imageSourceId: '' } : {}), backgroundAlignment: config.wallpaper.backgroundAlignment ?? wallpaperSettingsSchema.shape.backgroundAlignment.unwrap().parse({}), sourceFrameRepair: config.wallpaper.sourceFrameRepair ?? wallpaperSettingsSchema.shape.sourceFrameRepair.unwrap().parse({}), decision: config.wallpaper.decision ?? wallpaperDecisionSettingsSchema.parse({}), learningEnabled: false, autoPromote: false })
    let imageModel = (preparation || input.planningSource) && !input.imageRoute ? '' : requested.imageModel
    if (!preparation && !input.planningSource && !imageModel && this.deps.imageModels) {
      try { imageModel = (await this.deps.imageModels(requested.imageProvider, requested.imageSourceId))[0]?.id ?? '' }
      catch (error) { /* An unavailable optional image route leaves pure cropping available. */ }
    }
    const localizedEffort = input.reasoningEffort === 'high' ? 'medium' : input.reasoningEffort
    const processingInput = input.reasoningEffort
      ? {
          ...requested.processing,
          reasoningEffort: input.reasoningEffort,
          sourceSelectionReasoningEffort: localizedEffort,
          sourceInspectionReasoningEffort: localizedEffort,
          reviewBudget: { version: 'bounded-review-v1' as const, ...requested.processing?.reviewBudget, reasoningEffort: localizedEffort },
        }
      : requested.processing
    const settings = { ...requested, imageModel, processing: resolveWallpaperProcessing(processingInput, config.vision.backend, 'direct-crop-v1'), repairPolicy: requested.repairPolicy ?? wallpaperRepairPolicySchema.parse({}) }
    if (input.expansionTest || preparation) {
      settings.maxEditsPerImage = preparation && !input.imageRoute ? 0 : 1
      settings.maxReworks = 0
      settings.repairPolicy = { ...settings.repairPolicy, mode: 'preserve' }
      settings.decision = wallpaperDecisionSettingsSchema.parse({ ...settings.decision, enabled: false })
    }
    const acceptance = wallpaperPracticalAcceptance(settings)
    if (acceptance) {
      settings.maxEditsPerImage = Math.min(settings.maxEditsPerImage, 1 + acceptance.maximumAutomaticCorrections)
      settings.maxReworks = Math.min(settings.maxReworks, acceptance.maximumAutomaticCorrections)
    }
    const practical = !!acceptance
    if (!practical) delete settings.compositionPolicy
    if (practical || preparation) {
      const policy = settings.sourceIntentPolicy, fill = policy?.alignment === 'subject-fill-v1' ? policy : undefined
      if (preparation || !policy || fill) settings.sourceIntentPolicy = wallpaperSettingsSchema.shape.sourceIntentPolicy.unwrap().parse({
        version: 'source-intent-v2', alignment: 'subject-fill-v1', ...fill, ...(preparation ? { version: 'source-intent-v2' } : {}), wholeSubjectSafety: 'extrema-v3', peripheralFrameAdaptation: 'verified-v4',
        portraitShoulderOutpaint: fill?.portraitShoulderOutpaint ?? { maxSingleSideWidthRatio: 0.1, maxTotalWidthRatio: 0.2 },
        ...(!preparation ? { outlineVerification: 'native-crops-v1' } : {}),
        boundaryInspection: input.expansionTest || preparation ? 'original-edge-v2' : 'projected-crop-v1',
        ...(input.expansionTest || preparation ? { criticalExpansionInsetPixels: 96 } : {}),
        fill: { ...fill?.fill, relativeLayout: fill?.fill.relativeLayout ?? {} },
      })
    }
    else if (settings.sourceIntentPolicy) throw new CuratorError('invalid-input', 'direct-crop', 'Source-intent preservation requires the practical review policy.')
    applyWallpaperConcurrency(settings); delete settings.clarity; delete settings.backgroundResolution
    return { settings, practical, daily: false as const }
  }

  /** @param raw Saved previews and explicit completion choice. @param actor Profile owner. @param signal Admission lifetime. @returns A new review or full-processing task, preserving its source previews. */
  startPreviewReview(raw: unknown, actor: DomainActor, signal: AbortSignal): Promise<{ runId: string }> {
    const work = this.admissions.then(() => this.startPreviewReviewNow(raw, actor, signal))
    this.admissions = work.then(() => {}, () => {})
    return work
  }

  /** @param raw Saved preview selection. @param actor Original caller. @param receipt Human approval for this profile. @param signal Admission lifetime. @returns Profile-owned review or completion task. */
  startPreviewReviewApproved(raw: unknown, actor: DomainActor, receipt: HumanApprovalReceipt, signal: AbortSignal): Promise<{ runId: string }> {
    assertHumanApproval(receipt, { actor, profileId: this.deps.domain.profileId })
    const input = previewQualityReviewStartSchema.parse(raw)
    return this.admit(() => this.startPreviewReviewNow(input, actor, signal, receipt))
  }

  private async startPreviewReviewNow(raw: unknown, actor: DomainActor, signal: AbortSignal, approval?: HumanApprovalReceipt): Promise<{ runId: string }> {
    if (approval) assertHumanApproval(approval, { actor, profileId: this.deps.domain.profileId })
    else if (actor.kind !== 'human' || actor.profileId !== this.deps.domain.profileId) throw new CuratorError('owner-denied', 'wallpaper-preview-review', 'Review requires the profile owner.')
    const input = previewQualityReviewStartSchema.parse(raw), inputDigest = contentDigest(input)
    if (approval && (await this.inspectPreviewReviewPlan(input, actor, signal)).snapshotDigest !== approval.snapshotDigest) throw new CuratorError('AGENT_PLAN_CHANGED', 'wallpaper-preview-review', 'The preview records, model routes or settings changed after planning. Create a new plan before starting review.')
    const runId = approval ? this.deps.engine.operationRunIdForProfile(actor.profileId, input.operationId) : this.deps.engine.operationRunId(input.operationId, actor)
    const prior = this.deps.domain.repository.get('run', runId)
    if (prior) {
      this.get(prior.id, actor, approval)
      const { fixed } = specOf(prior)
      if ((input.complete ? fixed.previewCompletion !== true : fixed.previewQualityReview !== true) || directCropMetadataSchema.parse(fixed.directCrop).inputDigest !== inputDigest) throw new CuratorError('operation-conflict', 'wallpaper-preview-review', 'The operation was used for a different review selection.')
      return { runId }
    }
    const native = this.deps.cropTestSessions?.()
    if (!native && !input.complete) throw new CuratorError('configuration-required', 'wallpaper-preview-review', 'The native vision Session runtime is unavailable.')
    const { config, items, template } = this.previewInputs(input, actor, id => this.get(id, actor, approval), !!approval)
    if (input.complete) {
      const settings = this.previewSettings(true, template, items, config)
      const taskBrief = '复用本任务明确选择的已保存扩图候选，不再生图或重新规划；使用普通尺寸适配，并独立检查最终像素。'
      const prompts = completeCanvasWallpaperPrompts(settings, true, true, true)
      const normalized = { workflow: 'wallpaper-direct-v1', operationId: input.operationId, sourceRunId: runId,
        imageVersionIds: items.map(item => item.imageVersionId), targetCount: items.length, taskBrief, candidateSources: toJson(input.sources) }
      const fixed = { previewCompletion: true, completeCanvasPolicy: 'provider-canvas-v1', completeCanvasInputPolicy: 'sole-original-v1',
        directPolicy: toJson({ version: wallpaperGenerativeRepair(settings) ? 'subject-repair-v1' : 'source-faithful-v2', promptDigest: contentDigest(prompts) }),
        finalReviewPolicy: 'final-output-v1', reviewOrder: 'final-output-only-v1', nativeSeamScreen: 'positioned-edge-v4',
        adaptedFramingReviewGuide: 'same-pixels-v1', criticalBoundaryReview: 'localized-entity-context-v3', actionPartMeasurement: 'paired-crops-v1',
        wallpaper: toJson(settings), prompts: toJson(prompts), promptDigest: contentDigest(prompts),
        generationPrompt: toJson(wallpaperGenerationBriefPrompt), generationPromptPolicy: toJson(wallpaperPromptPreparationPolicySchema.parse(config.vision.wallpaperPromptPreparation ?? {})),
        initialWallpaperState: toJson({ version: 2, sourceRunId: runId, skillVersion: wallpaperUsableReviewSkill.name, items, budgetStopped: false }),
        skill: { id: wallpaperUsableReviewSkill.name, content: wallpaperUsableReviewSkill.content },
        directCrop: toJson({ version: 'direct-crop-v1', name: input.name ?? 'Preview completion', origin: 'local', inputDigest }) }
      const task = { kind: 'crop', config: withWallpaperBatchVisionBudget(config, settings, items.length), input: normalized, fixed }
      return { runId: (await this.create(executionSchema.parse({ ...task, specDigest: contentDigest(task) }), actor, input.operationId, approval)).id }
    }
    if (!native) throw new CuratorError('configuration-required', 'wallpaper-preview-review', 'The native vision Session runtime is unavailable.')
    const binding = cropTestBindingSchema.parse({ ...await native.preflight({}, config.vision, signal), sessionId: randomUUID(), kind: 'expansion' })
    const settings = this.previewSettings(false, template, items, config)
    const taskBrief = 'Compare the saved original and preview, then stop at quality review.'
    const name = input.name ?? 'Preview quality review'
    const normalized = { workflow: 'wallpaper-direct-v1', operationId: input.operationId, sourceRunId: runId, imageVersionIds: items.map(item => item.imageVersionId), taskBrief, targetCount: items.length }
    const fixed = { previewQualityReview: true, wallpaper: toJson(settings), expansionSession: toJson(binding),
      initialWallpaperState: toJson({ version: 2, sourceRunId: runId, skillVersion: 'wallpaper-preview-review-v1', items, budgetStopped: false }),
      prompts: toJson(completeCanvasWallpaperPrompts(settings)), skill: { id: 'wallpaper-preview-review-v1', content: taskBrief },
      directCrop: toJson({ version: 'direct-crop-v1', name, origin: 'local', inputDigest }) }
    const frozen = withWallpaperBatchVisionBudget({ ...config, vision: { ...config.vision, backend: 'native', provider: binding.provider, model: binding.model } }, settings, items.length)
    const task = { kind: 'crop', config: frozen, input: normalized, fixed }
    return { runId: (await this.create(executionSchema.parse({ ...task, specDigest: contentDigest(task) }), actor, input.operationId, approval)).id }
  }

  private previewSettings(complete: boolean, template: WallpaperSettings, items: WallpaperItem[], config: CuratorConfig): WallpaperSettings {
    if (!complete) return { ...template, maxEditsPerImage: 0, maxReworks: 0, learningEnabled: false, autoPromote: false }
    const settings = structuredClone(template)
    settings.maxEditsPerImage = Math.max(...items.map(item => item.edits))
    settings.maxReworks = 0
    settings.decision = wallpaperDecisionSettingsSchema.parse({ ...settings.decision, enabled: false })
    settings.processing = resolveWallpaperProcessing({ ...settings.processing, reviewStages: 'final-only-v1' }, config.vision.backend, 'direct-crop-v1')
    delete settings.clarity; delete settings.backgroundResolution
    return settings
  }
  private previewInputs(input: z.infer<typeof previewQualityReviewStartSchema>, actor: DomainActor, readRun: (id: string) => RunRecord, profileRead = false) {
    const config = structuredClone(this.deps.config()), items: WallpaperItem[] = []
    const seen = new Set<string>()
    let template: WallpaperSettings | undefined
    for (const selection of input.sources) {
      const sourceRun = readRun(selection.runId), { fixed } = specOf(sourceRun)
      if (requiresSourcingReview(this.deps.domain, sourceRun, profileRead ? readRun : undefined)) throw new CuratorError('constraint-conflict', 'wallpaper-preview-review', 'Use the sourced batch to finish its review and processing.')
      const preparationRun = fixed.wallpaperPreparation !== undefined
      if (!isDirectCropRun(sourceRun) || sourceRun.status !== 'completed' || !preparationRun && fixed.expansionTest !== true && fixed.cropTest === undefined) throw new CuratorError('invalid-input', 'wallpaper-preview-review', 'Choose a completed crop or expansion test with saved previews.')
      const settings = wallpaperSettingsSchema.parse(fixed.wallpaper)
      template ??= settings
      if (settings.width !== template.width || settings.height !== template.height || contentDigest(settings.safe) !== contentDigest(template.safe)) throw new CuratorError('constraint-conflict', 'wallpaper-preview-review', 'The selected previews use different safety templates.')
      const before = items.length
      const canvas = wallpaperCanvasState(this.deps.domain, sourceRun)
      if (profileRead && canvas.legacy) for (const related of canvas.legacy.values()) readRun(related.id)
      for (const item of canvas.state.items) {
        if (selection.imageVersionId && item.imageVersionId !== selection.imageVersionId) continue
        if (input.complete && (fixed.expansionTest !== true || settings.compositionPolicy?.version !== 'category-aware-v2' || item.status !== 'expansion-ready' && !(item.status === 'needs-review' && item.attempts.at(-1)?.expansionPreview))) {
          throw new CuratorError('constraint-conflict', 'wallpaper-preview-review', 'Complete only current expansion previews whose source and placement checks have finished. Select an individual ready image when another image remains blocked.')
        }
        const preparation = preparationRun ? item.preparation : undefined
        if (preparationRun && (!preparation?.previewId || preparation.phase !== item.status)) continue
        const attempt = item.status === 'expansion-ready' || input.complete && item.status === 'needs-review' ? item.attempts.at(-1) : undefined
        const crop = preparation ? preparation.crop : item.cropTest?.crop
        const cropId = preparation ? crop && preparation.previewId : item.cropTest?.previewId
        const preview = attempt?.expansionPreview ?? (item.status === 'crop-ready' && cropId ? { imageVersionId: cropId, kind: 'crop' as const } : undefined)
        if (!preview || !item.originalId || preparation && preparation.previewId !== preview.imageVersionId) continue
        const original = this.deps.domain.authorizedImage(item.originalId, actor).image
        const candidate = this.deps.domain.authorizedImage(preview.imageVersionId, actor).image
        if (candidate.parentImageVersionId !== original.id || candidate.assetId !== original.assetId || preparation && (preparation.sourceImageVersionId !== original.id || preparation.sourceDigest !== original.blob.digest)) throw new CuratorError('reference-unavailable', 'wallpaper-preview-review', 'The saved preview is not attached to this original.')
        const selectedId = input.complete ? item.imageVersionId : candidate.id
        if (seen.has(selectedId)) throw new CuratorError('invalid-input', 'wallpaper-preview-review', input.complete ? 'Choose only one candidate for each original in a completion task.' : 'Choose each preview once.')
        seen.add(selectedId)
        if (input.complete) {
          if (!attempt || attempt.plan.mode === 'uncertain' || attempt.expansionPreview?.kind === 'expansion' && (!attempt.generatedImageId || !attempt.generation)
            || attempt.checks.length || attempt.pendingSourceEdges?.length || attempt.plan.uncertainties.length || attempt.plan.objectRoles?.some(object => object.role !== 'supporting' && object.sourceIntent?.visibility === 'uncertain') || attempt.review || attempt.backgroundResolution || attempt.outputId) {
            throw new CuratorError('constraint-conflict', 'wallpaper-preview-review', 'The saved candidate needs confirmed source evidence and aligned native pixels before review and resolution processing.')
          }
          const next = structuredClone(item)
          next.status = 'rendering'
          next.attempts = [structuredClone(attempt)]
          delete next.reason; delete next.errorCode; delete next.failedStep
          items.push(next)
          continue
        }
        const placedSource = attempt && preview.kind === 'expansion' ? wallpaperGeometry(original.geometry, attempt.plan, settings, settings.sourceIntentPolicy).target : undefined
        items.push({ imageVersionId: candidate.id, originalId: original.id, familyId: item.familyId, status: 'queued', edits: 0, attempts: [],
          previewReview: { sourceRunId: sourceRun.id, candidateId: candidate.id, kind: preview.kind, ...(attempt ? { plan: attempt.plan } : {}), ...(placedSource ? { placedSource } : {}),
            ...(crop ? { sourceCrop: { x: crop.left, y: crop.top, width: crop.width, height: crop.height } } : {}) } })
      }
      if (items.length === before) throw new CuratorError('reference-unavailable', 'wallpaper-preview-review', 'The selection has no saved preview.')
    }
    if (!template || items.length > config.limits.maxImportFiles) throw new CuratorError('invalid-input', 'wallpaper-preview-review', 'Choose a bounded batch of saved previews.')
    return { config, items, template }
  }

  /** @param actor Authenticated human. @param offset First root batch. @returns Bounded newest-first actual crop batches, each following its latest continuation. */
  list(actor: DomainActor, offset = 0, runId?: string): { batches: DirectCropBatch[]; total: number; nextOffset?: number } {
    if (actor.kind !== 'human' || actor.profileId !== this.deps.domain.profileId) throw new CuratorError('owner-denied', 'direct-crop-list', 'Direct batches require the profile owner.')
    return this.listPage(actor, offset, runId, false)
  }
  /** @param actor Authenticated agent reader. @param offset First root batch. @param runId Optional root filter; omission lists all accessible roots. @returns Same-profile library and own-Session batches. */
  listForAgent(actor: DomainActor, offset = 0, runId?: string): { batches: DirectCropBatch[]; total: number; nextOffset?: number } {
    if (actor.kind !== 'agent' || !actor.sessionId || actor.profileId !== this.deps.domain.profileId) throw new CuratorError('owner-denied', 'direct-crop-list', 'Agent batches require their authenticated profile and Session.')
    return this.listPage(actor, offset, runId, true)
  }
  private listPage(actor: DomainActor, offset: number, runId: string | undefined, profileRead: boolean): { batches: DirectCropBatch[]; total: number; nextOffset?: number } {
    return this.deps.domain.repository.readSnapshot(() => {
      const runs = this.deps.domain.repository.filter('run', run => isDirectCropRun(run) && (!profileRead || run.profileId === actor.profileId && (run.owner.kind === 'profile' || run.owner.sessionId === actor.sessionId)))
      const continuations = new Map<string, RunRecord[]>()
      for (const run of runs) {
        const sourceRunId = specOf(run).input.sourceRunId
        if (typeof sourceRunId !== 'string') throw new CuratorError('reference-unavailable', 'direct-crop-list', 'A direct-crop task is missing its source run identity.')
        const related = continuations.get(sourceRunId) ?? []
        related.push(run)
        continuations.set(sourceRunId, related)
      }
      for (const related of continuations.values()) related.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))
      const hidden = hiddenTaskIds(this.deps.domain.repository)
      const roots = runs.filter(run => !hidden.has(run.id) && specOf(run).input.sourceRunId === run.id && (!runId || run.id === runId)).sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))
      const limit = this.deps.config().limits.pageSize
      const batches = roots.slice(offset, offset + limit).map(root => {
        if (profileRead) this.deps.engine.authorizeProfileRead(root, actor)
        else this.deps.engine.authorize(root, actor)
        const related = continuations.get(root.id)!, current = related[0]!
        if (profileRead) this.deps.engine.authorizeProfileRead(current, actor)
        else this.deps.engine.authorize(current, actor)
        const canvas = wallpaperCanvasState(this.deps.domain, current)
        if (profileRead && canvas.legacy) for (const related of canvas.legacy.values()) this.deps.engine.getProfileRead(related.id, actor)
        const stopped = ['completed', 'failed', 'cancelled'].includes(canvas.status) && !related.some(run => ['created', 'running', 'pausing', 'cancelling'].includes(run.status))
        const metadata = directCropMetadataSchema.parse(specOf(root).fixed.directCrop), state = wallpaperDisplayState(canvas.state), counts = wallpaperProgress(state, wallpaperWorkImage(specOf(current).input), canvas.status), data = dataOf(current)
        const fixed = specOf(root).fixed
        const cropTest = fixed.cropTest !== undefined, preparationPreview = fixed.wallpaperPreparation !== undefined, expansionTest = fixed.expansionTest === true, previewQualityReview = fixed.previewQualityReview === true
        const cropProfile: DirectCropProfile | undefined = metadata.cropProfile ?? (wallpaperDailyAcceptance(wallpaperSettingsSchema.parse(fixed.wallpaper)) ? 'daily' : undefined)
        const streamingIntakeOpen = streamingIntakeSchema.optional().parse(dataOf(current).checkpoint.streamingIntake)?.open === true
        return directCropBatchSchema.parse({ runId: root.id, directCrop: true, ...(cropProfile ? { cropProfile } : {}), ...(streamingIntakeOpen ? { streamingIntakeOpen } : {}), ...(cropTest ? { cropTest: true } : {}), ...(preparationPreview ? { preparationPreview: true } : {}), ...(expansionTest ? { expansionTest: true } : {}), ...(previewQualityReview ? { previewQualityReview: true } : {}), ...(fixed.previewCompletion === true ? { previewCompletion: true } : {}), removable: stopped, name: metadata.name, origin: metadata.origin, kind: 'crop', status: canvas.status, createdAt: root.createdAt, taskBrief: metadata.name, matched: state.items.length, unavailable: false, images: [], wallpaper: { runId: current.id, status: canvas.status, total: state.items.length, planned: counts.planned, rendered: counts.rendered, reviewed: counts.reviewed, passed: counts.passed, ...(cropTest || preparationPreview ? { cropped: counts['crop-ready'] } : {}), ...(expansionTest || preparationPreview ? { expansionPreviews: counts['expansion-ready'] } : {}), attention: counts.attention, budgetStopped: state.budgetStopped, counts, ...(data.error ? { errorCode: data.error.code } : {}) } })
      })
      return { batches, total: roots.length, ...(offset + limit < roots.length ? { nextOffset: offset + limit } : {}) }
    })
  }

  /** @param raw Confirmed root batch, idempotent action identity and optional explicit stop consent. @param actor Profile owner. @returns Durable list removal after work settles; original files, outputs and all run records remain addressable. */
  remove(raw: unknown, actor: DomainActor): Promise<{ runId: string; deleted: true }> {
    const work = this.admissions.then(() => this.removeNow(raw, actor)); this.admissions = work.then(() => {}, () => {}); return work
  }
  /** @param raw Frozen root identities and explicit stop consent. @param actor Profile owner. @returns Per-root visibility results after every admitted cancellation settles. */
  stopAndRemove(raw: unknown, actor: DomainActor): Promise<DirectCropStopDeleteReceipt> {
    const work = this.admissions.then(() => this.stopAndRemoveNow(raw, actor)); this.admissions = work.then(() => {}, () => {}); return work
  }
  private async stopAndRemoveNow(raw: unknown, actor: DomainActor): Promise<DirectCropStopDeleteReceipt> {
    if (actor.kind !== 'human' || actor.profileId !== this.deps.domain.profileId) throw new CuratorError('owner-denied', 'direct-crop-stop-delete', 'Direct batch removal requires its profile owner.')
    const input = directCropStopDeleteSchema.parse(raw)
    const roots = input.runIds.map(id => {
      const root = this.deps.engine.get(id, actor)
      if (!isDirectCropRun(root) || specOf(root).input.sourceRunId !== root.id) throw new CuratorError('invalid-input', 'direct-crop-stop-delete', 'Choose only roots of direct-original batches.')
      return root
    })
    const hidden = hiddenTaskIds(this.deps.domain.repository)
    // Admit every cancellation before awaiting cleanup so releasing the active slot cannot start a scoped queued batch.
    const stopping = roots.map(root => ({ root, stopped: Promise.allSettled(hidden.has(root.id) ? [] : wallpaperBatch(this.deps.domain, root).runs.map(run => this.deps.stop(run, actor))) }))
    const stopped = await Promise.all(stopping.map(async target => ({ root: target.root, results: await target.stopped })))
    const results = await Promise.all(stopped.map(async target => {
      try {
        const failure = target.results.find((result): result is PromiseRejectedResult => result.status === 'rejected')
        if (failure) throw new CuratorError('constraint-conflict', 'direct-crop-delete-stop', 'Batch cancellation was not confirmed. Its history remains visible.', { retryable: true, cause: failure.reason })
        return await this.hide(target.root, input.operationId + ':' + target.root.id, true)
      } catch (error) {
        const failure = safeFailure(error)
        return { runId: target.root.id, deleted: false as const, error: { code: failure.code, stage: failure.stage } }
      }
    }))
    return { results }
  }
  private async removeNow(raw: unknown, actor: DomainActor): Promise<{ runId: string; deleted: true }> {
    if (actor.kind !== 'human' || actor.profileId !== this.deps.domain.profileId) throw new CuratorError('owner-denied', 'direct-crop-delete', 'Direct batch removal requires its profile owner.')
    const { runId, operationId, stopActive } = directCropDeleteSchema.parse(raw)
    const root = this.deps.engine.get(runId, actor)
    if (!isDirectCropRun(root) || specOf(root).input.sourceRunId !== root.id) throw new CuratorError('invalid-input', 'direct-crop-delete', 'Choose the root of a direct-original batch.')
    if (hiddenTaskIds(this.deps.domain.repository).has(root.id)) return { runId: root.id, deleted: true }
    if (stopActive) {
      const results = await Promise.allSettled(wallpaperBatch(this.deps.domain, root).runs.map(run => this.deps.stop(run, actor)))
      const failure = results.find((result): result is PromiseRejectedResult => result.status === 'rejected')
      if (failure) throw new CuratorError('constraint-conflict', 'direct-crop-delete-stop', 'Batch cancellation was not confirmed. Its history remains visible.', { retryable: true, cause: failure.reason })
    }
    return this.hide(root, operationId, stopActive === true)
  }
  private async hide(root: RunRecord, operationId: string, stopActive: boolean): Promise<{ runId: string; deleted: true }> {
    if (hiddenTaskIds(this.deps.domain.repository).has(root.id)) return { runId: root.id, deleted: true }
    const batch = wallpaperBatch(this.deps.domain, root)
    if (!batch.stopped || wallpaperCanvasState(this.deps.domain, batch.current).status === 'paused') throw new CuratorError('constraint-conflict', stopActive ? 'direct-crop-delete-stop' : 'direct-crop-delete', 'Stop every task in the batch before removing its list entry.')
    return deleteTaskHistory(this.deps.domain.repository, root, operationId, batch.current)
  }

  /** Read only the latest approved clean artifact; export and server delivery share the same gate.
   * @param runId Exact current task. @param imageVersionId Original slot. @param actor Profile owner. @param signal Read lifetime.
   * @returns Verified final bytes and identities, or an error for unapproved or superseded evidence.
   */
  async approvedFile(runId: string, imageVersionId: string, actor: DomainActor, signal: AbortSignal) {
    const run = this.deps.engine.get(runId, actor)
    const sourceSessionId = specOf(run).fixed.sourceSessionId
    const reader = { ...actor, ...(typeof sourceSessionId === 'string' ? { sessionId: sourceSessionId } : {}) }
    if (actor.kind !== 'human' || !isDirectCropRun(run)) throw new CuratorError('owner-denied', 'direct-crop-output', 'Choose a direct-original task owned by this profile.')
    const canvas = wallpaperCanvasState(this.deps.domain, run), state = canvas.state, item = state.items.find(item => item.imageVersionId === imageVersionId), attempt = item?.attempts.at(-1)
    const review = wallpaperAttemptReview(attempt)
    if (!item || !item.originalId || item.status !== 'passed' || !attempt || !review || wallpaperVerdict(review) !== 'pass' || attempt.checks.length || !attempt.outputId || attempt.preResolutionReview && attempt.preResolutionReview.finalId !== attempt.outputId) throw new CuratorError('constraint-conflict', 'direct-crop-output', 'The current output has no matching generated-image review and completed processing evidence.')
    if (!wallpaperCompositionEligible(attempt)) throw new CuratorError('constraint-conflict', 'direct-crop-output', 'Source-pasted compositions cannot qualify or export. Regenerate one complete provider canvas; historical files remain available for inspection.')
    const assertLatest = () => {
      const latest = this.deps.domain.repository.filter('run', row => isDirectCropRun(row) && specOf(row).input.sourceRunId === state.sourceRunId).sort((a,b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))[0]
      if (latest?.id !== run.id) throw new CuratorError('revision-conflict', 'direct-crop-output', 'A newer task owns this image; inspect its latest result.')
    }
    assertLatest()
    const legacy = canvas.legacy?.get(imageVersionId)
    if (legacy && (legacy.status !== 'completed' || specOf(legacy).input.wallpaperNode !== 'review' || specOf(legacy).input.reviewedOutputId !== attempt.outputId)) throw new CuratorError('constraint-conflict', 'direct-crop-output', 'The saved review must identify the exact delivered file.')
    const image = this.deps.domain.authorizedImage(attempt.outputId, reader).image, settings = wallpaperSettingsSchema.parse(specOf(legacy ?? run).fixed.wallpaper)
    const source = this.deps.domain.authorizedImage(item.originalId, reader).image
    if (legacy && savedBoundaryEvidence(this.deps.domain, source, image, settings, legacy.id)) throw new CuratorError('constraint-conflict', 'direct-crop-output', 'A saved inspection confirmed subject overflow on this file.')
    if (attempt.finalReviewRequired || attempt.preResolutionReview?.placementCrop) {
      const final = attempt.postResolutionReview
      if (!final?.review || wallpaperVerdict(final.review) !== 'pass' || final.imageVersionId !== image.id || final.digest !== image.blob.digest) throw new CuratorError('constraint-conflict', 'direct-crop-output', 'The delivered image has not passed its own final quality review. The native candidate remains saved.')
    }
    const bytes = await this.deps.files.read(image.blob, signal), measured = await sharp(bytes).metadata()
    if (image.processing?.wallpaperArtifact !== 'final' || measured.format !== 'png' || measured.width !== settings.width || measured.height !== settings.height) throw new CuratorError('constraint-conflict', 'direct-crop-output', 'The saved file is not a clean PNG of the required dimensions.')
    if (requiresSourcingReview(this.deps.domain, run)) {
      await this.reviewSourcing('final', image, reader, signal)
      assertLatest()
      const current = wallpaperCanvasState(this.deps.domain, this.deps.engine.get(runId, actor)).state.items.find(row => row.imageVersionId === imageVersionId)
      if (current?.status !== 'passed' || current.attempts.at(-1)?.outputId !== image.id) throw new CuratorError('revision-conflict', 'direct-crop-output', 'The approved file changed while review was running. Inspect the current result.')
    }
    return { item, attempt, image, bytes }
  }

  /** @param runId Exact reviewed task. @param directory Native-picker destination. @param actor Authenticated human. @param signal Export lifetime. @returns Saved clean PNGs and a manifest; no history or existing file is overwritten. */
  async export(runId: string, directory: string, actor: DomainActor, signal: AbortSignal): Promise<{ directory: string; files: number; excluded: number }> {
    const run = this.deps.engine.get(runId, actor)
    if (actor.kind !== 'human' || !isDirectCropRun(run)) throw new CuratorError('owner-denied', 'direct-crop-export', 'Choose a direct-original task owned by this profile.')
    const sourceSessionId = specOf(run).fixed.sourceSessionId
    const reader = { ...actor, ...(typeof sourceSessionId === 'string' ? { sessionId: sourceSessionId } : {}) }
    const state = wallpaperCanvasState(this.deps.domain, run).state, settings = wallpaperSettingsSchema.parse(specOf(run).fixed.wallpaper)
    const accepted = state.items.filter(item => {
      const attempt = item.attempts.at(-1), review = wallpaperAttemptReview(attempt)
      return item.status === 'passed' && attempt && review && wallpaperVerdict(review) === 'pass' && !attempt.checks.length && wallpaperCompositionEligible(attempt)
    })
    if (!accepted.length) throw new CuratorError('constraint-conflict', 'direct-crop-export', 'There are no independently approved clean outputs to export.')
    const parent = resolve(directory), output = resolve(parent, 'visual-curator-direct-' + state.sourceRunId.slice(0, 12) + '-' + run.id.slice(0, 12))
    if (!output.startsWith(parent.endsWith(sep) ? parent : parent + sep)) throw new CuratorError('invalid-input', 'direct-crop-export', 'The export destination is invalid.')
    await mkdir(output, { recursive: true })
    const rows = []
    const save = async (path: string, bytes: Uint8Array) => {
      try { await writeFile(path, bytes, { flag: 'wx', signal }) }
      catch (error) {
        if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) throw error
        if (!Buffer.from(await readFile(path)).equals(Buffer.from(bytes))) throw new CuratorError('operation-conflict', 'direct-crop-export', 'The destination contains a different file; choose another folder.')
      }
    }
    for (const item of accepted) {
      signal.throwIfAborted()
      const { attempt, image, bytes } = await this.approvedFile(run.id, item.imageVersionId, actor, signal)
      const name = String(state.items.indexOf(item) + 1).padStart(3, '0') + '-' + image.id.slice(-12) + '.png'
      await save(join(output, name), bytes)
      const source = this.deps.domain.authorizedImage(item.originalId!, reader), original = item.download?.originalBlob ?? source.asset.originalBlob ?? source.image.blob
      rows.push({ name, imageVersionId: image.id, sourceImageVersionId: item.originalId!, sourceDigest: original.digest, outputDigest: image.blob.digest, width: settings.width, height: settings.height, reviewedImageVersionId: attempt.preResolutionReview?.nativeId ?? image.id, postProcessing: attempt.preResolutionReview ? attempt.backgroundResolution ? { kind: 'super-resolution', model: attempt.backgroundResolution.model, modelSha256: attempt.backgroundResolution.modelSha256, postResolutionModelReview: !!attempt.postResolutionReview } : { kind: 'layout-render-only', postResolutionModelReview: !!attempt.postResolutionReview } : { kind: 'legacy-output-review' }, ...(attempt.preResolutionReview?.placementCrop ? { placementCrop: attempt.preResolutionReview.placementCrop } : {}), review: wallpaperAttemptReview(attempt) })
    }
    await save(join(output, 'manifest.json'), Buffer.from(JSON.stringify({ version: 'direct-crop-export-v1', runId: run.id, sourceRunId: state.sourceRunId, policy: specOf(run).fixed.directPolicy, files: rows, excluded: state.items.length - accepted.length }, null, 2) + '\n', 'utf8'))
    return { directory: output, files: rows.length, excluded: state.items.length - accepted.length }
  }
}
