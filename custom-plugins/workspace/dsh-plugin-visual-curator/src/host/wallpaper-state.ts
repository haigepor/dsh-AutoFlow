/** Wallpaper reads and execution share the same queue, including the interval before its first checkpoint. */
import * as z from 'zod'
import type { CuratorDomain } from '../domain/curator.ts'
import { contentDigest } from '../domain/repository.ts'
import type { DomainActor, ImageVersion, RunRecord } from '../shared/model.ts'
import { CuratorError } from '../shared/errors.ts'
import { wallpaperAttemptReview, wallpaperSettingsSchema, wallpaperStateSchema, wallpaperStoredSourceReviewV4Schema, type WallpaperItem, type WallpaperSettings, type WallpaperState } from '../shared/wallpaper.ts'
import { wallpaperProtectedBounds } from '../shared/wallpaper-geometry.ts'
import { wallpaperPracticalAcceptance } from '../shared/wallpaper-policy.ts'
import { dataOf, specOf } from './runtime.ts'
import { streamingIntakeSchema } from '../shared/direct-crop.ts'
import { hiddenTaskIds } from './task-history.ts'

/** @param run Wallpaper or direct-original task. @returns Its upstream search, retaining direct-original root identities. */
export function wallpaperSearchRunId(run: RunRecord): string | undefined {
  const spec = specOf(run)
  if (spec.input.workflow !== 'wallpaper-v1' && spec.input.workflow !== 'wallpaper-direct-v1') return undefined
  const id = spec.input.workflow === 'wallpaper-direct-v1' ? spec.input.searchSourceRunId : spec.input.sourceRunId
  return typeof id === 'string' ? id : undefined
}

/** Persisted workflow discriminator used to read detached delivery receipts. */
export const legacyWallpaperDelivery = 'wallpaper-node-v1'

/** Project a manual inspection from an older task's saved request when it predates inspection checkpoints.
 * @param domain Profile records. @param run Authorized manual inspection task. @param item Inspected source.
 * @returns The saved inspection result or the observed request state for display.
 */
export function legacyManualInspection(domain: CuratorDomain, run: RunRecord, item: WallpaperItem): WallpaperItem['detailInspection'] {
  const prior = item.attempts.find(attempt => attempt.detailAnalysis?.requestId === `${run.id}:${item.imageVersionId}:detail:${attempt.revision}`)
  const attempt = prior ?? item.attempts.at(-1)
  if (!attempt) return
  const requestId = `${run.id}:${item.imageVersionId}:detail:${attempt.revision}`
  const decisionRoundAtStart = item.decisions?.findLast(record => !record.id.startsWith(run.id + ':'))?.round ?? 0
  const inspection = { origin: 'manual' as const, planRevision: attempt.revision, requestId, decisionRoundAtStart }
  if (prior?.detailAnalysis) return { ...inspection, status: prior.detailAnalysis.outcome }
  const entries = domain.repository.manifest('run:' + run.id)?.records ?? []
  const descriptor = z.object({ requestId: z.literal(requestId) })
  const envelope = z.object({ bundle: descriptor, error: z.object({ code: z.string() }).optional() })
  const requests = entries.filter(entry => entry.kind === 'request')
    .map(entry => domain.repository.get('request', entry.id))
    .filter(request => request !== undefined)
    .filter(request => request.runId === run.id && (descriptor.safeParse(request.data).success || envelope.safeParse(request.data).success))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))
  const request = requests[0]
  if (request?.state === 'outcome-unknown') {
    const errorCode = envelope.parse(request.data).error?.code ?? item.errorCode
    return { ...inspection, status: 'failed', ...(errorCode ? { errorCode } : {}) }
  }
  if (run.status === 'created') return { ...inspection, status: 'queued' }
  if (run.status === 'running') return { ...inspection, status: request ? 'running' : 'queued' }
  return { ...inspection, status: 'unavailable', ...(item.errorCode ? { errorCode: item.errorCode } : {}) }
}

/** Read the current snapshot and execution blockers for one authorized wallpaper batch.
 * @param domain Profile records. @param run Any saved snapshot in the batch.
 * @returns Newest snapshot, all historical snapshots and whether list removal can proceed.
 */
export function wallpaperBatch(domain: CuratorDomain, run: RunRecord) {
  const spec = specOf(run), runs = domain.repository.filter('run', other => other.profileId === run.profileId
    && specOf(other).input.workflow === spec.input.workflow && specOf(other).input.sourceRunId === spec.input.sourceRunId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))
  const current = runs[0]!
  return { current, runs, stopped: ['completed', 'failed', 'cancelled'].includes(current.status) && !runs.some(other => ['created', 'running', 'pausing', 'cancelling'].includes(other.status)) }
}

/** @param domain Profile records. @param run Authorized wallpaper snapshot. @returns Whether explicit or automatic work may still use this snapshot. */
export function wallpaperAcceptsWork(domain: CuratorDomain, run: RunRecord): boolean {
  const batch = wallpaperBatch(domain, run)
  return batch.current.id === run.id && !['cancelled', 'cancelling'].includes(run.status) && !hiddenTaskIds(domain.repository).has(String(specOf(run).input.sourceRunId))
    && !batch.runs.some(other => other.id !== run.id && ['created', 'running', 'pausing', 'cancelling'].includes(other.status))
}

/** Permit an Agent to observe only the wallpaper child of its own search Session.
 * @param domain Profile-owned records. @param run Candidate child. @param actor Original Session reader.
 * @returns Whether the frozen child and search parent grant this read; control authority is unchanged.
 */
export function canReadWallpaperChild(domain: CuratorDomain, run: RunRecord, actor: DomainActor): boolean {
  if (actor.kind !== 'agent' || !actor.sessionId || actor.profileId !== domain.profileId || run.profileId !== actor.profileId || run.owner.kind !== 'profile') return false
  const spec = specOf(run)
  const sourceId = wallpaperSearchRunId(run)
  if (spec.kind !== 'crop' || spec.fixed.sourceSessionId !== actor.sessionId || !sourceId) return false
  const source = domain.repository.get('run', sourceId)
  return !!source && source.profileId === actor.profileId && source.owner.kind === 'session' && source.owner.sessionId === actor.sessionId && specOf(source).kind === 'search' && wallpaperRunState(domain, run).sourceRunId === (spec.input.workflow === 'wallpaper-direct-v1' ? spec.input.sourceRunId : source.id)
}

/** @param domain The task's profile records. @param run Frozen wallpaper task. @returns Its committed queue plus originals appended by live sourcing intake, or the exact initial queue before dispatch. */
export function wallpaperRunState(domain: CuratorDomain, run: RunRecord): WallpaperState {
  const spec = specOf(run), data = dataOf(run), saved = data.checkpoint.wallpaper ?? spec.fixed.initialWallpaperState
  const direct = spec.input.workflow === 'wallpaper-direct-v1' || spec.input.workflow === legacyWallpaperDelivery
  const intake = streamingIntakeSchema.optional().parse(data.checkpoint.streamingIntake)
  const withIntake = (state: WallpaperState): WallpaperState => {
    const appended = (intake?.appendedIds ?? []).filter(id => !state.items.some(item => item.imageVersionId === id))
    if (!appended.length) return state
    return { ...state, items: [...state.items, ...appended.map(id => ({ imageVersionId: id, familyId: domain.familyOf(domain.require('asset', domain.require('imageVersion', id).assetId).familyId), status: 'queued' as const, edits: 0, attempts: [] }))] }
  }
  if (saved !== undefined) {
    const state = wallpaperStateSchema.parse(saved)
    if ((state.version === 2) !== direct) throw new CuratorError('reference-unavailable', 'wallpaper-read', 'The saved checkpoint version does not match this workflow.')
    return withIntake(state)
  }
  const ids = z.array(z.string()).parse(spec.input.imageVersionIds), skill = z.object({ id: z.string() }).parse(spec.fixed.skill)
  return withIntake({ version: direct ? 2 : 1, sourceRunId: z.string().parse(spec.input.sourceRunId), skillVersion: skill.id, budgetStopped: false,
    items: ids.map(id => ({ imageVersionId: id, familyId: domain.familyOf(domain.require('asset', domain.require('imageVersion', id).assetId).familyId), status: 'queued', edits: 0, attempts: [],
      ...(spec.fixed.cropTest !== undefined ? { cropTest: { revision: 1, phase: 'queued' as const } } : {}) })) })
}

/** Resolve a ready preview only from its saved artifact reference.
 * @param domain Owning profile records. @param item Saved source and latest attempt.
 * @returns Existing expansion-preview artifact when the item is ready; otherwise no confirmed preview.
 */
export function wallpaperExpansionPreview(domain: CuratorDomain, item: WallpaperItem): ImageVersion | undefined {
  if (item.status !== 'expansion-ready') return
  const previewId = item.attempts.at(-1)?.expansionPreview?.imageVersionId
  if (!previewId) return
  const image = domain.repository.get('imageVersion', previewId)
  return image?.processing?.wallpaperArtifact === 'expansion-preview' ? image : undefined
}

/** Count confirmed previews over the complete saved queue, independently of the visible page.
 * @param domain Owning profile records. @param state Complete saved wallpaper queue.
 * @returns Ready items with existing expansion-preview artifacts, without final quality approval.
 */
export function wallpaperExpansionPreviewCount(domain: CuratorDomain, state: WallpaperState): number {
  return state.items.filter(item => wallpaperExpansionPreview(domain, item) !== undefined).length
}

/** Read legacy intake and per-image results without rewriting historical Runs.
 * @param domain Profile records. @param run Authorized wallpaper batch. @returns Saved canvas state and any detached receipts used to display it.
 */
export function wallpaperCanvasState(domain: CuratorDomain, run: RunRecord): {
  state: WallpaperState; status: RunRecord['status']; legacy?: ReadonlyMap<string, RunRecord>
} {
  const state = wallpaperRunState(domain, run), spec = specOf(run), data = dataOf(run)
  if (spec.input.workflow !== 'wallpaper-direct-v1' || spec.input.sourceRunId !== run.id || spec.fixed.wallpaperNodeIntake !== true
    || data.attempts !== 1 || data.checkpoint.wallpaper !== undefined || !['paused', 'completed', 'cancelled'].includes(run.status)) return { state, status: run.status }

  const slots = new Set(state.items.map(item => item.imageVersionId))
  const legacy = new Map<string, RunRecord>(), saved = new Map<string, WallpaperItem>()
  const rows = domain.repository.filter('run', row => {
    const input = specOf(row).input
    return input.workflow === legacyWallpaperDelivery && input.sourceRunId === run.id && input.wallpaperDelivery === true
      && input.archivedOutputId === undefined && input.wallpaperNode !== 'export' && dataOf(row).checkpoint.wallpaper !== undefined
  }).sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))
  for (const receipt of rows) {
    const [item] = wallpaperRunState(domain, receipt).items
    if (!item || !slots.has(item.imageVersionId) || legacy.has(item.imageVersionId)) continue
    legacy.set(item.imageVersionId, receipt)
    if (receipt.status === 'cancelled' && item.status !== 'passed') item.status = 'cancelled'
    if (item.reason === 'node-plan-ready') { item.status = 'queued'; delete item.reason }
    saved.set(item.imageVersionId, item)
  }
  const binding = domain.repository.manifest('wallpaper-batch-conversation:' + run.id)
  const cancelled = run.status === 'cancelled' || z.object({ state: z.literal('cancelled') }).safeParse(binding?.state).success
  state.items = state.items.map(item => saved.get(item.imageVersionId) ?? item)
  const pending = state.items.some(item => ['queued', 'downloading', 'planning', 'rendering', 'reviewing'].includes(item.status))
  return { state, status: cancelled ? 'cancelled' : pending ? 'paused' : 'completed', legacy }
}

/** Find a confirmed overflow for the same original, output bytes and safety template.
 * @param domain Profile records. @param source Original image. @param output Candidate image.
 * @param settings Current safety template. @param currentRunId Run making the decision. @returns Matching local boundary evidence.
 */
export function savedBoundaryEvidence(domain: CuratorDomain, source: ImageVersion, output: ImageVersion, settings: WallpaperSettings, currentRunId: string) {
  const safety = (policy: WallpaperSettings) => {
    const acceptance = wallpaperPracticalAcceptance(policy)
    if (acceptance?.version !== 'practical-v2') return
    return contentDigest({ safe: policy.safe, width: policy.width, height: policy.height, bounds: wallpaperProtectedBounds(policy), compositionPolicy: policy.compositionPolicy, minimumCoreInsideRatio: acceptance.minimumCoreInsideRatio })
  }
  const key = safety(settings)
  if (!key) return
  const repository = domain.repository
  return repository.readSnapshot(() => {
    const candidates = repository.filter('run', run => {
      if (run.id === currentRunId || run.profileId !== source.profileId) return false
      const { workflow } = specOf(run).input
      return workflow === 'wallpaper-direct-v1' || workflow === 'wallpaper-v1' || workflow === legacyWallpaperDelivery
    })
    for (const run of candidates) {
      const spec = specOf(run)
      for (const item of wallpaperRunState(domain, run).items) {
        if (!item.originalId || repository.get('imageVersion', item.originalId)?.blob.digest !== source.blob.digest) continue
        for (const attempt of item.attempts) {
          const boundary = attempt.boundaryReview
          if (boundary?.status !== 'completed' || !boundary.requestId.endsWith(':safety-crops') || !attempt.outputId
            || repository.get('imageVersion', attempt.outputId)?.blob.digest !== output.blob.digest) continue
          const saved = wallpaperStoredSourceReviewV4Schema.safeParse(wallpaperAttemptReview(attempt))
          if (!saved.success || saved.data.actualLayout.imageVersionId !== attempt.outputId || saved.data.practicalReview?.version !== 'practical-v2'
            || saved.data.criticalDetail?.requestId !== boundary.requestId || saved.data.checks.protection.result !== 'violated') continue
          const checks = saved.data.layoutChecks.filter(check => check.startsWith('automobile-outside:') || check.startsWith('subject-overflow:'))
          if (checks.length && safety(wallpaperSettingsSchema.parse(spec.fixed.wallpaper)) === key) return { requestId: boundary.requestId, checks, review: saved.data }
        }
      }
    }
  })
}
