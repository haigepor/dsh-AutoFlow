/** Collection-scoped history reads use the authenticated human's existing Session authority. */
import { z } from 'zod'
import type { CuratorDomain } from '../domain/curator.ts'
import type { DomainRepository } from '../domain/repository.ts'
import { styleSchema, runSchema, modelProfileSchema, type DomainActor, type RunRecord, type RecordOf } from '../shared/model.ts'
import { effectiveReviewReferenceRole } from '../shared/reference-semantics.ts'
import { datasetRoleCounts } from '../shared/datasets.ts'
import type { SearchBatchPage } from '../shared/search-batches.ts'
import { CuratorError } from '../shared/errors.ts'
import { specOf, dataOf, readRunContinuation } from './runtime.ts'
import { wallpaperWorkImage, wallpaperProgress } from '../shared/wallpaper.ts'
import { wallpaperSearchRunId, wallpaperRunState, wallpaperExpansionPreviewCount } from './wallpaper-state.ts'
import { hiddenTaskIds, deleteTaskHistory } from './task-history.ts'
import { rankedRunSelections } from './projection.ts'
import { searchAgentStateSchema } from '../shared/search-agent.ts'

/** @param domain Owning profile records. @param actor Authenticated human. @param args Collection, terminal batch and idempotent deletion identity. @returns Existing history-hiding receipt without reading or granting Session images. */
export async function deleteSearchBatch(domain: CuratorDomain, actor: DomainActor, args: unknown) {
  if (actor.kind !== 'human') throw new CuratorError('owner-denied', 'search-batches-delete', 'Batch deletion requires the authenticated workbench owner.')
  domain.repository.assertProfile(actor.profileId)
  const input = z.strictObject({ styleId: styleSchema.shape.id, runId: runSchema.shape.id, operationId: z.string().min(1) }).parse(args)
  domain.require('style', input.styleId)
  const run = domain.require('run', input.runId), spec = specOf(run)
  const standard = z.object({ styleId: z.string() }).safeParse(spec.fixed.release)
  // 只授权当前素材集的历史隐藏；会话不存在时也不读取结果或创建新的资源授权。
  if (run.profileId !== actor.profileId || !['search', 'crop'].includes(spec.kind) || !standard.success || standard.data.styleId !== input.styleId) throw new CuratorError('owner-denied', 'search-batches-delete', 'This batch is unavailable in the selected collection.')
  return await deleteTaskHistory(domain.repository, run, input.operationId)
}

const inputSchema = z.strictObject({ styleId: styleSchema.shape.id, batchId: runSchema.shape.id.optional(), pageToken: z.string().optional() })
const cursorSchema = z.strictObject({ scope: z.string(), id: z.string() })
function offset(token: string | undefined, scope: string, ids: string[]): number {
  if (!token) return 0
  const cursor = cursorSchema.safeParse((() => { try { return JSON.parse(Buffer.from(token, 'base64url').toString('utf8')) } catch (error) { /* 无效游标统一返回可恢复的分页错误。 */ return null } })())
  const index = cursor.success ? ids.indexOf(cursor.data.id) : -1
  if (!cursor.success || cursor.data.scope !== scope || index < 0) throw new CuratorError('invalid-input', 'search-batches-page', 'Refresh the batch list before continuing.')
  return index + 1
}
const continuation = (scope: string, id: string) => Buffer.from(JSON.stringify({ scope, id }), 'utf8').toString('base64url')

/** The service supplies existing Session authority without changing the workbench's selected Session. */
export interface SearchBatchReader { actor: DomainActor; sessionToken?: string }

const previewIndexCache = new WeakMap<DomainRepository, { revisionDigest: string; previews: Map<string, { id: string; assetId: string }> }>()

/** @param domain Saved profile records. @param actor Authenticated human. @param args Collection and optional batch/cursor. @param pageSize Configured batch and image page bound. @param read Authorized reader and resource grant, or absent when the Session is unavailable. @returns Matching images grouped by their own Run, projecting only current-page metadata and preview links. */
export function readSearchBatches(domain: CuratorDomain, actor: DomainActor, args: unknown, pageSize: number, read: (run: RunRecord) => SearchBatchReader | undefined): SearchBatchPage {
  if (actor.kind !== 'human') throw new CuratorError('owner-denied', 'search-batches', 'Batch browsing requires the authenticated workbench owner.')
  domain.repository.assertProfile(actor.profileId)
  const input = inputSchema.parse(args)
  domain.require('style', input.styleId)
  return domain.repository.readSnapshot(() => {
    const hidden = hiddenTaskIds(domain.repository)
    const wallpaperRefs = new Map<string, { id: string; createdAt: string }>()
    const matchedIds: { id: string; createdAt: string }[] = []
    for (const id of domain.repository.recordIds('run')) {
      if (hidden.has(id)) continue
      const meta = domain.repository.project('run', id, run => {
        if (run.profileId !== actor.profileId) return null
        const source = wallpaperSearchRunId(run)
        if (source) return { role: 'wallpaper' as const, id: run.id, createdAt: run.createdAt, source }
        const spec = specOf(run)
        if ((spec.kind === 'search' || spec.kind === 'crop') && spec.input.workflow !== 'wallpaper-v1') {
          const standard = z.object({ styleId: z.string() }).safeParse(spec.fixed.release)
          if (standard.success && standard.data.styleId === input.styleId) return { role: 'source' as const, id: run.id, createdAt: run.createdAt }
        }
        return null
      })
      if (!meta) continue
      if (meta.role === 'wallpaper') {
        const previous = wallpaperRefs.get(meta.source)
        if (!previous || meta.createdAt > previous.createdAt || meta.createdAt === previous.createdAt && meta.id > previous.id) wallpaperRefs.set(meta.source, { id: meta.id, createdAt: meta.createdAt })
      } else {
        matchedIds.push({ id: meta.id, createdAt: meta.createdAt })
      }
    }
    matchedIds.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))
    const selectedIds = input.batchId ? matchedIds.filter(item => item.id === input.batchId) : matchedIds
    if (input.batchId && !selectedIds.length) throw new CuratorError('owner-denied', 'search-batches', 'This batch is unavailable in the selected collection.')
    const scope = JSON.stringify([actor.profileId, input.styleId, input.batchId ?? null])
    const selectedRunIds = selectedIds.map(item => item.id)
    const start = input.batchId ? 0 : offset(input.pageToken, scope, selectedRunIds)
    const pageIds = selectedIds.slice(start, start + pageSize)
    const pageIdSet = new Set(pageIds.map(item => item.id))
    const selectedRunIdSet = new Set(selectedRunIds)
    const page = pageIds.map(item => domain.require('run', item.id))
    const wallpaperRuns = new Map<string, RunRecord>()
    for (const run of page) {
      const ref = wallpaperRefs.get(run.id)
      if (ref) wallpaperRuns.set(run.id, domain.require('run', ref.id))
    }
    const matches = new Map<string, Set<string>>(), selections = new Map<string, RecordOf<'selection'>[]>()
    for (const selectionId of domain.repository.recordIds('selection')) {
      const projected = domain.repository.project('selection', selectionId, row =>
        selectedRunIdSet.has(row.runId) ? { runId: row.runId, imageVersionId: row.imageVersionId, qualification: row.qualification, needsFull: pageIdSet.has(row.runId) } : null
      )
      if (!projected) continue
      if (projected.qualification === 'auto-qualified') {
        const ids = matches.get(projected.runId) ?? new Set<string>(); ids.add(projected.imageVersionId); matches.set(projected.runId, ids)
      }
      if (projected.needsFull) {
        const full = domain.repository.get('selection', selectionId)
        if (full) {
          const rows = selections.get(full.runId) ?? []; rows.push(full); selections.set(full.runId, rows)
        }
      }
    }
    let previews: Map<string, { id: string; assetId: string }> | undefined
    const previewOf = (image: RecordOf<'imageVersion'>) => {
      if (!previews) {
        const revisionDigest = domain.repository.revisionDigest()
        const cached = previewIndexCache.get(domain.repository)
        if (cached && cached.revisionDigest === revisionDigest) {
          previews = cached.previews
        } else {
          previews = new Map()
          for (const id of domain.repository.recordIds('imageVersion')) {
            const hit = domain.repository.project('imageVersion', id, row => row.versionKind === 'preview' && row.parentImageVersionId && !row.processing?.requestedRect ? { id: row.id, assetId: row.assetId, parentId: row.parentImageVersionId } : null)
            if (hit) previews.set(hit.parentId, { id: hit.id, assetId: hit.assetId })
          }
          previewIndexCache.set(domain.repository, { revisionDigest, previews })
        }
      }
      const preview = previews.get(image.id)
      return preview?.assetId === image.assetId ? preview : undefined
    }
    const batches = page.map(run => {
      const reader = read(run), spec = specOf(run)
      const data = dataOf(run), child = reader ? wallpaperRuns.get(run.id) : undefined
      const childData = child ? dataOf(child) : undefined
      const childSpec = child ? specOf(child) : undefined
      const saved = child ? wallpaperRunState(domain, child) : undefined
      const wallpaper = child && saved ? { runId: child.id, status: child.status, total: saved.items.length,
        planned: saved.items.filter(item => item.attempts.at(-1) && !item.attempts.at(-1)!.checks.length).length,
        rendered: saved.items.filter(item => item.attempts.at(-1)?.outputId).length, reviewed: saved.items.filter(item => item.attempts.at(-1)?.review).length,
        passed: saved.items.filter(item => item.status === 'passed').length, attention: wallpaperProgress(saved, childSpec ? wallpaperWorkImage(childSpec.input) : undefined, child.status).attention ?? 0,
        ...(childSpec?.fixed.expansionTest === true ? { stopAfter: 'expansion-preview' as const, previewReady: wallpaperExpansionPreviewCount(domain, saved) } : {}),
        budgetStopped: saved.budgetStopped, counts: wallpaperProgress(saved, childSpec ? wallpaperWorkImage(childSpec.input) : undefined, child.status), ...(childData?.error ? { errorCode: childData.error.code } : {}) } : undefined
      const postProcessing = z.object({ code: z.string() }).safeParse(data.checkpoint.postProcessingFailure)
      const frozen = reader ? modelProfileSchema.safeParse(spec.fixed.release) : undefined
      const workflowSource = frozen?.success ? { modelProfileId: frozen.data.id, analysisRunId: frozen.data.analysisRunId, revision: frozen.data.revision, references: frozen.data.references.length,
        ...datasetRoleCounts(frozen.data.references.map(reference => ({ role: effectiveReviewReferenceRole(frozen.data, reference) }))) } : undefined
      const output = z.object({ kind: z.enum(['preview', 'original', 'usage']) }).safeParse(spec.fixed.output)
      const order = reader ? rankedRunSelections(run, selections.get(run.id) ?? [], id => domain.repository.get('assessment', id)) : []
      const imageIds = [...new Set(order.map(item => item.id))]
      const imageScope = `${scope}:images:${run.id}`, imageStart = input.batchId ? offset(input.pageToken, imageScope, imageIds) : 0
      const window = imageIds.slice(imageStart, imageStart + pageSize)
      const visible = window.flatMap(id => {
        try { return [domain.authorizedImage(id, reader!.actor)] }
        catch (error) { if (error instanceof CuratorError && error.code === 'owner-denied') return []; throw error }
      })
      return { runId: run.id, ...(run.owner.kind === 'session' ? { sessionId: run.owner.sessionId } : {}), kind: spec.kind === 'crop' ? 'crop' as const : 'search' as const, status: run.status, ...(reader && data.checkpoint.searchAgents !== undefined ? { agents: searchAgentStateSchema.parse(data.checkpoint.searchAgents) } : {}), ...(reader ? { progress: { stage: run.stage, counts: data.counts, requests: data.requestIds.length } } : {}), ...(reader ? { continuation: readRunContinuation(run, domain.repository) } : {}), createdAt: run.createdAt, taskBrief: typeof spec.input.taskBrief === 'string' ? spec.input.taskBrief : '', matched: matches.get(run.id)?.size ?? 0, unavailable: !reader,
        ...(workflowSource ? { workflowSource } : {}), ...(reader && typeof spec.input.datasetId === 'string' ? { datasetId: spec.input.datasetId } : {}),
        ...(typeof spec.input.targetCount === 'number' && spec.input.targetCount > 0 ? { targetCount: spec.input.targetCount } : {}), ...(output.success ? { previewOnly: output.data.kind === 'preview' } : {}),
        ...(typeof spec.fixed.searchLaunchId === 'string' ? { launchId: spec.fixed.searchLaunchId } : {}), wallpaperRequested: spec.fixed.wallpaperAuto === true || spec.fixed.directCropAuto === true,
        ...(wallpaper ? { wallpaper } : {}), ...(reader && postProcessing.success ? { postProcessingError: postProcessing.data.code } : {}), ...(reader && data.error ? { errorCode: data.error.code } : {}), ...(run.outcome ? { outcome: run.outcome } : {}),
        images: visible.map(({ image, asset }) => {
          const previewPath = `/api/visual-curator/resource?${new URLSearchParams({ imageVersionId: image.id, ...(reader?.sessionToken ? { sessionToken: reader.sessionToken } : {}) })}`
          const preview = image.blob.remoteSource ? undefined : previewOf(image)
          const thumbnailPath = image.blob.remoteSource ? `${previewPath}&preview=thumbnail` : preview ? `/api/visual-curator/resource?${new URLSearchParams({ imageVersionId: preview.id, ...(reader?.sessionToken ? { sessionToken: reader.sessionToken } : {}) })}` : undefined
          return { imageVersionId: image.id, name: asset.source.description || asset.id, width: image.geometry.width, height: image.geometry.height, previewPath,
            ...(thumbnailPath ? { thumbnailPath } : {}) }
        }),
        ...(imageStart + pageSize < imageIds.length ? { nextImagePageToken: continuation(imageScope, window.at(-1)!) } : {}) }
    })
    return { styleId: input.styleId, totalBatches: selectedIds.length, totalMatches: selectedIds.reduce((total, item) => total + (matches.get(item.id)?.size ?? 0), 0), batches,
      ...(!input.batchId && start + pageSize < selectedIds.length ? { nextPageToken: continuation(scope, page.at(-1)!.id) } : {}) }
  })
}
