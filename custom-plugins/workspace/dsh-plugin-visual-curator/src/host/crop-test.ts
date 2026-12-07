/** Source-only crop tests retain native evidence across historical Sessions and batch-agent execution. */
import { setTimeout as delay } from 'node:timers/promises'
import { randomUUID } from 'node:crypto'
import sharp from 'sharp'
import * as z from 'zod'
import { contentDigest } from '../domain/repository.ts'
import type { CuratorDomain } from '../domain/curator.ts'
import type { AssetFiles } from '../media/assets.ts'
import { cropTestBindingSchema, cropTestProposalSchema, type CropTestBinding, type CropTestProposal, type CropTestRect } from '../shared/crop-test.ts'
import { cropTestPromptsSchema, legacyCropTestPrompts } from '../shared/crop-test-prompts.ts'
import { CuratorError } from '../shared/errors.ts'
import { imageVersionSchema, type CuratorRecord, type ImageVersion } from '../shared/model.ts'
import { wallpaperProgress, wallpaperSettingsSchema, type WallpaperItem, type WallpaperSettings } from '../shared/wallpaper.ts'
import type { CropTestSessions } from './native-crop-test-session.ts'
import type { WallpaperBatchAgentBinding, WallpaperBatchAgents } from './native-wallpaper-batch-agent.ts'
import { wallpaperBatchEvidence } from './wallpaper-batch-task.ts'
import { dataOf, specOf, toJson, type WorkContext } from './runtime.ts'
import { wallpaperRunState } from './wallpaper-state.ts'
import { cropCanFit, cropEvidenceStrips, cropSafety, cropTestAspect, cropTestRect, maximumCropWidth } from './crop-test-geometry.ts'

const policy = 'crop-test-source-pixels-v1'
const receiptSchema = z.strictObject({
  sessionId: z.string(), runId: z.string(), imageId: z.string(), revision: z.number().int().positive(),
  phase: z.enum(['analyzing', 'checking']),
  expectedEdges: z.array(z.string()),
  decision: z.strictObject({ callId: z.string(), turn: z.number().int().nonnegative(), proposal: cropTestProposalSchema }).optional(),
})
type Receipt = z.infer<typeof receiptSchema>
type ModelImage = { name: string; mime: 'image/png'; bytes: Buffer }
type ModelRoute = { kind: 'legacy'; native: CropTestSessions; binding: CropTestBinding }
  | { kind: 'batch'; agents: WallpaperBatchAgents; binding: WallpaperBatchAgentBinding }
const receiptKey = (id: string) => `crop-test-request:${id}`

/** @param proposal Model-authored crop evidence. @param request Exact source, phase and listed edges. @returns After preserving all crop-window and safety checks for either native transport. */
function validateCropDecision(proposal: CropTestProposal, request: {
  source: ImageVersion['geometry']; settings: WallpaperSettings; phase: Receipt['phase']; expectedEdges: readonly string[];
  first: WallpaperItem['cropTest'];
}): void {
  const { source, settings, phase, expectedEdges, first } = request
  const edgeIds = proposal.edges?.map(edge => edge.id) ?? []
  if (edgeIds.length !== expectedEdges.length || new Set(edgeIds).size !== edgeIds.length || edgeIds.some(id => !expectedEdges.includes(id))) {
    throw new CuratorError('invalid-input', 'crop-test-tool', 'Return exactly one decision for each listed edge. The first turn has no edge IDs.')
  }
  if (phase === 'analyzing' && proposal.kind === 'crop') {
    const crop = cropTestRect(source, proposal)
    if (!crop) throw new CuratorError('invalid-input', 'crop-test-tool', `Choose a window inside the original with width a multiple of ${cropTestAspect.width}, at most ${maximumCropWidth(source)} pixels.`)
    const violations = cropSafety(source, settings, crop, proposal.subjectRegions).filter(region => !region.insideCrop || region.retained + 1e-7 < region.minimum)
    if (violations.length) throw new CuratorError('constraint-conflict', 'crop-test-tool', `Adjust this window or submit no-crop. Outside crop or safety area: ${violations.map(region => `${region.name} (${(region.retained * 100).toFixed(1)}%)`).join(', ')}.`)
  }
  if (phase === 'checking') {
    const evidence = first?.evidence
    if (!evidence || proposal.kind === 'crop' && (evidence.kind !== 'crop' || proposal.left !== evidence.left || proposal.top !== evidence.top || proposal.width !== evidence.width)) {
      throw new CuratorError('invalid-input', 'crop-test-tool', 'Confirm the proposed pixel window or submit no-crop. These edge attachments certify only the listed window.')
    }
  }
}

/** @param domain Owning image repository. @param files Crop evidence store. @param image Oriented original. @param bytes Its source pixels. @param crop Verified integer extraction. @param signal Run lifetime. @returns Exact crop with its source coordinate receipt. */
export async function saveExactWallpaperCrop(domain: CuratorDomain, files: AssetFiles, image: ImageVersion, bytes: Uint8Array, crop: CropTestRect, signal: AbortSignal): Promise<ImageVersion> {
  const id = `crop-test-preview:${contentDigest({ source: image.id, digest: image.blob.digest, crop, policy })}`
  const saved = domain.repository.get('imageVersion', id)
  if (saved) return saved
  const png = await sharp(bytes).extract(crop).png().toBuffer()
  const { blob } = await files.savePreviewEvidence(png, 'image/png', signal)
  return imageVersionSchema.parse({
    schemaVersion: 1, profileId: image.profileId, id, createdAt: new Date().toISOString(), kind: 'imageVersion', assetId: image.assetId,
    parentImageVersionId: image.id, versionKind: 'crop', blob,
    geometry: { width: crop.width, height: crop.height, colorSpace: image.geometry.colorSpace, processorVersion: policy },
    processing: { recipeDigest: contentDigest(crop), sourceDigest: image.blob.digest, processorVersion: policy, encoding: 'image/png', outputWidth: crop.width, outputHeight: crop.height,
      effectivePixelRect: { x: crop.left, y: crop.top, width: crop.width, height: crop.height } },
  })
}

/** Native tool acceptance is authorized by the committed request and its live batch item. */
export class CropTests {
  constructor(private readonly domain: CuratorDomain, private readonly files: AssetFiles, private readonly sessions: () => CropTestSessions | undefined) {}

  async accept({ sessionId, requestId, callId, turn, proposal, signal }: { sessionId: string; requestId: string; callId: string; turn: number; proposal: CropTestProposal; signal: AbortSignal }): Promise<void> {
    const aggregateId = receiptKey(requestId), manifest = this.domain.repository.manifest(aggregateId)
    const receipt = receiptSchema.safeParse(manifest?.state).data
    if (!manifest || !receipt || receipt.sessionId !== sessionId) throw new CuratorError('owner-denied', 'crop-test-tool', 'This Session has no matching crop request.')
    if (receipt.decision) {
      if (receipt.decision.callId === callId && contentDigest(receipt.decision.proposal) === contentDigest(proposal)) return
      throw new CuratorError('operation-conflict', 'crop-test-tool', 'The crop decision for this turn is already saved.')
    }
    const run = this.domain.require('run', receipt.runId)
    const item = wallpaperRunState(this.domain, run).items.find(row => row.imageVersionId === receipt.imageId)
    if (!item?.cropTest || item.cropTest.requestId !== requestId || item.cropTest.revision !== receipt.revision || item.cropTest.phase !== receipt.phase || ['completed', 'failed', 'cancelling', 'cancelled'].includes(run.status)) {
      throw new CuratorError('constraint-conflict', 'crop-test-tool', 'This crop request is no longer active.')
    }
    const source = this.domain.require('imageVersion', receipt.imageId).geometry, settings = wallpaperSettingsSchema.parse(specOf(run).fixed.wallpaper)
    validateCropDecision(proposal, { source, settings, phase: receipt.phase, expectedEdges: receipt.expectedEdges, first: item.cropTest })
    signal.throwIfAborted()
    await this.domain.repository.commit({ aggregateId, expectedRevision: manifest.revision, operationId: callId, request: toJson(proposal), records: [],
      state: toJson({ ...receipt, decision: { callId, turn, proposal } }) })
  }

  /** @param ctx Saved batch and physical request budget. @param batchAgents New native main service; omitted preserves the legacy crop Session path. @param batchBinding Frozen new main identity; absent retains sequential historical execution. @returns After every admitted image settles independently. */
  async run(ctx: WorkContext, batchAgents?: WallpaperBatchAgents, batchBinding?: WallpaperBatchAgentBinding): Promise<'target-met' | 'partial-failure'> {
    let route: ModelRoute
    if (batchBinding) {
      if (!batchAgents) throw new CuratorError('configuration-required', 'crop-test', 'The native batch agent is unavailable.')
      route = { kind: 'batch', agents: batchAgents, binding: batchBinding }
    } else {
      const native = this.sessions()
      if (!native) throw new CuratorError('configuration-required', 'crop-test', 'The native Session runtime is unavailable.')
      const binding = cropTestBindingSchema.parse(ctx.spec.fixed.cropTest)
      try { await native.ensure(binding, ctx.signal) }
      catch (error) {
        ctx.signal.throwIfAborted()
        if (error instanceof CuratorError) throw error
        throw new CuratorError('capability-unavailable', 'crop-test-session', 'The Session could not be opened. Continue the batch to reuse its saved Session.', { retryable: true, cause: error })
      }
      route = { kind: 'legacy', native, binding }
    }
    const state = wallpaperRunState(this.domain, ctx.current()), settings = wallpaperSettingsSchema.parse(ctx.spec.fixed.wallpaper)
    const prompts = cropTestPromptsSchema.optional().parse(ctx.spec.fixed.cropTestPrompts) ?? legacyCropTestPrompts
    const save = (stage: 'planning' | 'cropping', records: CuratorRecord[] = []) => ctx.save(stage, {
      checkpoint: { ...dataOf(ctx.current()).checkpoint, wallpaper: toJson(state) },
      counts: wallpaperProgress(state),
    }, records)
    const finish = async (item: WallpaperItem, phase: 'source-clipped' | 'needs-evidence' | 'needs-expansion' | 'failed', summary: string) => {
      const current = item.cropTest
      if (!current) throw new Error('Crop test item is missing its saved phase.')
      item.status = phase === 'failed' ? 'technical-failed' : 'needs-review'; item.failedStep = 'planning'
      item.cropTest = { ...current, phase, summary }
      await save('planning')
    }
    const processItem = async (item: WallpaperItem, index: number) => {
      ctx.checkAdmission()
      item.cropTest ??= { revision: 1, phase: 'queued' }
      const current = item.cropTest
      if (['ready', 'source-clipped', 'needs-expansion', 'needs-evidence', 'failed'].includes(current.phase)) return
      const image = this.domain.require('imageVersion', item.imageVersionId)
      const source = image.geometry
      const name = this.domain.require('asset', image.assetId).source.description
      item.originalId = image.id
      const bytes = await this.files.read(image.blob, ctx.signal)
      if (!maximumCropWidth(source)) {
        await finish(item, 'needs-evidence', `原图尺寸不足以取出 ${cropTestAspect.width} × ${cropTestAspect.height} 的整像素裁剪范围。`)
        return
      }
      const label = `第 ${index + 1} / ${state.items.length} 张 · ${name} · 第 ${current.revision} 次`
      const whole: ModelImage = { name: 'original.png', mime: 'image/png', bytes }
      if (!current.evidence) {
        const prompt = [
          label, prompts.observations,
          `原图 ${source.width} × ${source.height}。裁剪窗口的 left、top、width 使用原图整像素。宽度用 ${cropTestAspect.width} 的整数倍，最大 ${maximumCropWidth(source)}。高度自动为 width × ${cropTestAspect.height} / ${cropTestAspect.width}。`,
          `按 1845 × 3280 坐标投影，固定安全区 left=${settings.safe.left}, top=${settings.safe.top}, width=${settings.safe.width}, height=${settings.safe.height}。每个主体完整可见于裁剪内；汽车和关键部位 100% 进入安全区，其他主体各至少 97%。`,
          prompts.plan,
        ].join('\n')
        const requestId = current.requestId ?? `vc-crop:${ctx.runId}:${item.imageVersionId}:${current.revision}:plan`
        item.status = 'planning'; item.cropTest = { revision: current.revision, phase: 'analyzing', requestId }
        await save('planning')
        const decision = await this.modelDecision(ctx, route, item, index + 1, requestId, [], prompt, [whole], () => save('planning'))
        if (!decision) { await finish(item, 'failed', '视觉会话结束时没有保存有效的裁剪建议。'); return }
        item.cropTest = { ...item.cropTest, turn: decision.turn, evidence: decision.proposal, summary: decision.proposal.summary }
        await save('planning')
      }
      const plan = item.cropTest.evidence
      if (!plan) throw new Error('Crop test has no saved proposal.')
      const crop = plan.kind === 'crop' ? cropTestRect(source, plan) : undefined
      const strips = cropEvidenceStrips(source, crop)
      if (item.cropTest.phase !== 'cropping') {
        const prompt = [
          label, prompts.observations, `模型方案 ${JSON.stringify(plan)}`,
          ...prompts.edges,
          ...strips.map(({ id, rect }, i) => `附件 ${i + 2} · ${id} · ${JSON.stringify(rect)}`),
        ].join('\n')
        const requestId = item.cropTest.phase === 'checking' && item.cropTest.requestId
          ? item.cropTest.requestId : `vc-crop:${ctx.runId}:${item.imageVersionId}:${current.revision}:edges`
        const { turn: _plannedTurn, ...currentItem } = item.cropTest
        item.cropTest = { ...currentItem, phase: 'checking', requestId }
        await save('planning')
        const images = await Promise.all(strips.map(async ({ id, rect }): Promise<ModelImage> =>
          ({ name: `${id}.png`, mime: 'image/png', bytes: await sharp(bytes).extract(rect).png().toBuffer() })))
        const decision = await this.modelDecision(ctx, route, item, index + 1, requestId, strips.map(strip => strip.id), prompt, [whole, ...images], () => save('planning'))
        if (!decision) { await finish(item, 'failed', '视觉会话结束时没有保存有效的边界检查结果。'); return }
        const checked = decision.proposal
        item.cropTest = { ...item.cropTest, turn: decision.turn, summary: checked.summary, checked }
        if (checked.edges?.some(edge => edge.id.startsWith('original-') && edge.result === 'contains-subject')) {
          await finish(item, prompts.version === 'crop-test-source-pixels-v2' ? 'source-clipped' : 'needs-expansion', checked.summary); return
        }
        if (checked.edges?.some(edge => edge.result === 'unknown')) {
          await finish(item, 'needs-evidence', checked.summary); return
        }
        if (crop && (checked.kind === 'no-crop' || checked.edges?.some(edge => edge.result !== 'clear') ||
          cropSafety(source, settings, crop, checked.subjectRegions).some(region => !region.insideCrop || region.retained + 1e-7 < region.minimum))) {
          await finish(item, cropCanFit(source, settings, checked.subjectRegions) ? 'needs-evidence' : 'needs-expansion', checked.summary); return
        }
      }
      if (!crop) {
        const verified = item.cropTest.checked ?? plan
        await finish(item, cropCanFit(source, settings, verified.subjectRegions) ? 'needs-evidence' : 'needs-expansion', verified.summary)
        return
      }
      ctx.checkAdmission()
      item.status = 'rendering'; item.cropTest = { ...item.cropTest, crop, phase: 'cropping' }
      await save('cropping')
      const preview = await saveExactWallpaperCrop(this.domain, this.files, image, bytes, crop, ctx.signal)
      item.status = 'crop-ready'; item.cropTest = { ...item.cropTest, phase: 'ready', previewId: preview.id }
      await save('cropping', [preview])
    }
    if (route.kind === 'batch') {
      const results = await Promise.allSettled(state.items.map(async (item, index) => {
        try { await processItem(item, index) }
        catch (error) {
          ctx.signal.throwIfAborted()
          item.errorCode = error instanceof CuratorError ? error.code : 'capability-unavailable'
          await finish(item, 'failed', error instanceof CuratorError ? error.safeMessage : '本图裁剪检查失败，已保留进度；其他图片继续处理。')
        }
      }))
      const failure = results.find(result => result.status === 'rejected')
      if (failure) throw failure.reason
    } else {
      for (const [index, item] of state.items.entries()) await processItem(item, index)
    }
    return state.items.every(item => item.status === 'crop-ready') ? 'target-met' : 'partial-failure'
  }

  /** @param ctx Batch owner. @param route Frozen native transport. @param item Active source image. @param requestId Stable stage identity. @param expectedEdges Exact strip IDs. @param text Frozen stage instructions. @param images Real source evidence. @param save Persist phase and physical call accounting. @returns The committed native tool receipt, or absence when a legacy turn ended without a decision. */
  private async modelDecision(ctx: WorkContext, route: ModelRoute, item: WallpaperItem, imageIndex: number, requestId: string, expectedEdges: string[], text: string, images: ModelImage[], save: () => Promise<void>): Promise<Receipt['decision']> {
    const current = item.cropTest
    if (!current || (current.phase !== 'analyzing' && current.phase !== 'checking')) throw new Error('Crop test is missing an active model phase.')
    const phase = current.phase
    const aggregateId = receiptKey(requestId)
    const read = () => {
      const manifest = this.domain.repository.manifest(aggregateId)
      return manifest && receiptSchema.parse(manifest.state)
    }
    if (route.kind === 'batch') {
      const saved = read()
      if (saved?.decision) return saved.decision
      ctx.checkAdmission()
      const result = await wallpaperBatchEvidence(ctx, route.agents, route.binding, {
        requestId, imageVersionId: item.imageVersionId, imageIndex, stage: 'planning', label: current.phase === 'analyzing' ? 'Crop source observation' : 'Crop source edges',
        prompt: `${text.replaceAll('submit_wallpaper_crop', 'submit_wallpaper_evidence')}\n按领取后公布的当前提交工具填写参数，唯一顶层字段是 proposal，将本轮裁剪建议完整放入 proposal。任务与领取身份由工具绑定，不额外提交 taskId、claimId、requestId、stage 或 result。`,
        images, schema: cropTestProposalSchema, onRequest: save,
        validate: proposal => validateCropDecision(proposal, { source: this.domain.require('imageVersion', item.imageVersionId).geometry,
          settings: wallpaperSettingsSchema.parse(ctx.spec.fixed.wallpaper), phase, expectedEdges, first: item.cropTest }),
      })
      ctx.signal.throwIfAborted()
      const request: Receipt = { sessionId: result.childSessionId, runId: ctx.runId, imageId: item.imageVersionId, revision: current.revision,
        phase: current.phase, expectedEdges, decision: { callId: result.callId, turn: result.turn, proposal: result.proposal } }
      const manifest = this.domain.repository.manifest(aggregateId)
      await this.domain.repository.commit({ aggregateId, expectedRevision: manifest?.revision ?? 0, operationId: result.callId,
        request: toJson(result.proposal), records: [], state: toJson(request) })
      return request.decision
    }
    const { native, binding } = route
    const request: Receipt = { sessionId: binding.sessionId, runId: ctx.runId, imageId: item.imageVersionId, revision: current.revision, phase: current.phase, expectedEdges }
    if (!read()) await this.domain.repository.commit({ aggregateId, expectedRevision: 0, operationId: requestId, request: toJson(request), records: [], state: toJson(request) })
    ctx.checkAdmission()
    const existingState = await native.reconcile(binding, requestId, ctx.signal)
    const saved = read()?.decision
    if (saved && existingState !== 'running' && existingState !== 'pending') return saved
    if (existingState === 'interrupted') {
      const nextId = `vc-crop:${ctx.runId}:${item.imageVersionId}:${current.revision}:${randomUUID()}`
      const { turn: _interruptedTurn, ...currentItem } = current
      item.cropTest = { ...currentItem, requestId: nextId }
      await save()
      return await this.modelDecision(ctx, route, item, imageIndex, nextId, expectedEdges, text, images, save)
    }
    if (existingState === 'missing') {
      try { await native.submit(binding, requestId, text, images, ctx.signal) }
      catch (error) {
        ctx.signal.throwIfAborted()
        if (error instanceof CuratorError) throw error
        throw new CuratorError('capability-unavailable', 'crop-test-session', 'The image request could not be sent. Continue the batch to recover its Session state.', { retryable: true, cause: error })
      }
    }
    for (;;) {
      ctx.checkAdmission()
      const state = await native.reconcile(binding, requestId, ctx.signal)
      if (state === 'completed' || state === 'failed' || state === 'interrupted') return read()?.decision
      await delay(400, undefined, { signal: ctx.signal })
    }
  }

}
