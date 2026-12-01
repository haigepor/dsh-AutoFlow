/** Source-verified routing for the native wallpaper preparation workflow. */
import sharp from 'sharp'
import type { z } from 'zod'
import { contentDigest } from '../domain/repository.ts'
import type { CropTestProposal, CropTestRect } from '../shared/crop-test.ts'
import { CuratorError } from '../shared/errors.ts'
import type { ImageVersion } from '../shared/model.ts'
import {
  wallpaperPreparationBindingSchema, wallpaperPreparationCalibrationInstructions, wallpaperPreparationCriticalSafetyInstructions, wallpaperPreparationCriticalSafetyInstructionsV2,
  wallpaperPreparationEdgesSchema, wallpaperPreparationExpansionSchema,
  wallpaperPreparationInstructionsSchema, wallpaperPreparationObservationSchema,
  type WallpaperPreparationBinding, type WallpaperPreparationEdge, type WallpaperPreparationExpansion,
  type WallpaperPreparationItem, type WallpaperPreparationObservation, type WallpaperPreparationPriorCrop,
} from '../shared/wallpaper-preparation.ts'
import type { WallpaperItem, WallpaperPlan, WallpaperSettings } from '../shared/wallpaper.ts'
import { cropEvidenceStrips, cropSafety, cropTestAspect, findSafeWallpaperCrop } from './crop-test-geometry.ts'
import type { WallpaperPreparationSessions } from './native-wallpaper-preparation-session.ts'
import { wallpaperBatchAgentBindingSchema, type WallpaperBatchAgentBinding, type WallpaperBatchAgents } from './native-wallpaper-batch-agent.ts'
import { wallpaperBatchEvidence } from './wallpaper-batch-task.ts'
import type { WorkContext } from './runtime.ts'

type Stage = WallpaperPreparationItem['receipts'][number]['stage']
type Prompts = z.infer<typeof wallpaperPreparationInstructionsSchema>
type VisualInput = { name: string; mime: ImageVersion['blob']['mime']; bytes: Uint8Array }
type Geometry = ImageVersion['geometry']
type ObservedObject = WallpaperPreparationObservation['objectRoles'][number]
type NormalizedRect = ObservedObject['rect']
type CheckTarget = ReturnType<typeof cropEvidenceStrips>[number]
type CropCheck = WallpaperPreparationItem['cropChecks'][number]
type PreparationContext = Pick<WorkContext, 'runId' | 'signal' | 'spec' | 'checkAdmission'> & { ledger: Pick<WorkContext['ledger'], 'reserve'>; imageIndex?: number }
type Decision =
  | { kind: 'hold'; reason: string }
  | { kind: 'crop'; crop: CropTestRect; evidence: WallpaperPreparationItem }
  | { kind: 'expand'; observation: Omit<WallpaperPlan, 'placement'>; expansion: WallpaperPreparationExpansion; evidence: WallpaperPreparationItem }

/** Read only the transport frozen by this run; new batches never open the historical preparation workers. */
function preparationTransport(ctx: PreparationContext): Route['transport'] {
  const binding = wallpaperBatchAgentBindingSchema.optional().parse(ctx.spec.fixed.wallpaperBatchAgent)
  return binding ? { kind: 'batch', binding } : { kind: 'legacy', binding: wallpaperPreparationBindingSchema.parse(ctx.spec.fixed.wallpaperPreparation) }
}

export type { WallpaperPreparationPriorCrop } from '../shared/wallpaper-preparation.ts'

function protectedObject(object: ObservedObject): boolean {
  return object.role !== 'supporting'
}

function coveringRect(a: NormalizedRect, b: NormalizedRect): NormalizedRect {
  const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y)
  return { x, y, width: Math.max(a.x + a.width, b.x + b.width) - x, height: Math.max(a.y + a.height, b.y + b.height) - y }
}

function containsPixels(rect: NormalizedRect, strip: CropTestRect, source: Geometry): boolean {
  return rect.x * source.width < strip.left + strip.width && (rect.x + rect.width) * source.width > strip.left
    && rect.y * source.height < strip.top + strip.height && (rect.y + rect.height) * source.height > strip.top
}

function protectedRegions(observation: WallpaperPreparationObservation) {
  return observation.objectRoles.filter(protectedObject).map(object => ({
    name: object.name, entityId: object.entityId,
    role: object.role === 'critical-part' ? 'critical' as const : 'subject' as const,
    safetyClass: object.safetyClass,
    rect: object.rect,
  }))
}

function sourceHold(observation: WallpaperPreparationObservation): string | undefined {
  const unconfirmed = observation.objectRoles.find(row => protectedObject(row) && ['frame-cropped', 'uncertain'].includes(row.sourceIntent.visibility))
  if (unconfirmed) return `${unconfirmed.name}的原图可见轮廓仍需核实。`
  if (observation.mode === 'uncertain') return '全图观察与局部边缘证据不足以确认主体。'
}

function fitsCrop(source: Geometry, settings: WallpaperSettings, crop: CropTestRect, regions: CropTestProposal['subjectRegions']): boolean {
  return crop.width * cropTestAspect.height === crop.height * cropTestAspect.width
    && crop.left + crop.width <= source.width && crop.top + crop.height <= source.height
    && cropSafety(source, settings, crop, regions).every(region => region.insideCrop && region.retained + 1e-7 >= region.minimum)
}

function certifyStrips(
  findings: readonly WallpaperPreparationEdge[], targets: readonly CheckTarget[], observation: WallpaperPreparationObservation,
  source: Geometry, requireNamedEntity = false,
) {
  const requested = new Map(targets.map(target => [target.id, target.rect]))
  const known = new Map(observation.objectRoles.map(object => [object.entityId, object]))
  const seen = new Set<string>()
  const errors: string[] = []
  for (const finding of findings) {
    const target = requested.get(finding.id)
    if (!target) { errors.push(`Unexpected strip ID ${finding.id}.`); continue }
    if (seen.has(finding.id)) { errors.push(`Repeated strip ID ${finding.id}.`); continue }
    seen.add(finding.id)
    if (finding.entityId) {
      const object = known.get(finding.entityId)
      if (!object) errors.push(requireNamedEntity ? `${finding.id}: use one of the listed critical entity IDs, or omit entityId for clear.`
        : `${finding.id}: use an existing entityId, or name the newly found part without an ID.`)
      else if (object.role === 'supporting' && finding.result !== 'clear') {
        errors.push(`${finding.id}: Report clear for a strip that only contains a supporting object. Use the primary or critical part if it is also affected.`)
      }
    }
    if (!finding.entityId && requireNamedEntity && finding.result !== 'clear') {
      errors.push(`${finding.id}: name the affected car or critical part using a listed entityId.`)
    }
    if (finding.rect && !containsPixels(finding.rect, target, source)) {
      errors.push(`${finding.id}: a corrected rectangle must intersect the strip showing the missed part.`)
    }
  }
  const missing = targets.filter(row => !seen.has(row.id))
  if (missing.length) errors.push(`Missing strip IDs ${missing.map(row => row.id).join(', ')}.`)
  if (errors.length) {
    throw new CuratorError('invalid-input', 'wallpaper-preparation', `${errors.join(' ')} Return exactly one finding for each of: ${targets.map(row => row.id).join(', ')}.`)
  }
}

function includeMissedParts(observation: WallpaperPreparationObservation, findings: readonly WallpaperPreparationEdge[]): void {
  for (const finding of findings) {
    if (!finding.rect) continue
    const object = observation.objectRoles.find(row => row.entityId === finding.entityId)
    if (object) object.rect = coveringRect(object.rect, finding.rect)
  }
}

function makeExpansionObservation(source: ImageVersion, observation: WallpaperPreparationObservation, expansion: WallpaperPreparationExpansion): Omit<WallpaperPlan, 'placement'> {
  return {
    version: 1, imageVersionId: source.id, mode: observation.mode,
    subject: observation.subject, evidence: observation.evidence,
    sourceMedium: observation.sourceMedium, priorities: [], anchors: [], truncations: [], uncertainties: [],
    objectRoles: observation.objectRoles.map(object => ({ ...object, sourceEdges: [] })),
    regions: protectedRegions(observation),
    actionPartIds: observation.objectRoles.filter(object => object.role === 'critical-part').map(object => object.entityId),
    backgroundBrief: expansion.backgroundBrief,
    reason: expansion.summary,
  }
}

function sameCrop(left: CropTestRect, right: CropTestRect): boolean {
  return left.left === right.left && left.top === right.top && left.width === right.width && left.height === right.height
}

/** Confirms original evidence, then selects one route for each image. */
export class WallpaperPreparations {
  /** @param sessions Historical preparation worker; used only without a frozen batch-agent binding. @param batchAgents Shared native main service for new batches; omission keeps historical callers unchanged. */
  constructor(private readonly sessions: () => Pick<WallpaperPreparationSessions, 'ask'> | undefined, private readonly batchAgents?: () => WallpaperBatchAgents | undefined) {}

  /** Decide between direct crop, masked expansion and a hold.
   * @param ctx Live run with a frozen native binding, Skill and prompts.
   * @param item Saved image progress for this run.
   * @param source Admitted oriented original.
   * @param bytes Pixels of the admitted original.
   * @param settings Frozen output size and safe area.
   * @param save Persist the current item and every accepted native receipt.
   * @param priorCrop Find a verified preview of the same original and template to detect contradictory measurements.
   * @returns The route and reusable evidence. The caller publishes the preview.
   */
  async decide(
    ctx: PreparationContext, item: WallpaperItem, source: ImageVersion, bytes: Uint8Array, settings: WallpaperSettings,
    save: () => Promise<void>, priorCrop?: () => WallpaperPreparationPriorCrop | undefined,
  ): Promise<Decision> {
    const transport = preparationTransport(ctx)
    const prompts = wallpaperPreparationInstructionsSchema.parse(ctx.spec.fixed.wallpaperPreparationInstructions)
    const state = item.preparation ??= {
      version: 'wallpaper-preparation-v1', revision: 1, phase: 'queued', sourceImageVersionId: source.id,
      sourceDigest: source.blob.digest, originalEdges: [], cropChecks: [], receipts: [],
    }
    if (state.sourceImageVersionId !== source.id || state.sourceDigest !== source.blob.digest) {
      throw new CuratorError('operation-conflict', 'wallpaper-preparation', 'The saved preparation evidence belongs to different original pixels.')
    }
    if (state.phase === 'source-clipped' || state.phase === 'needs-evidence') return { kind: 'hold', reason: state.summary ?? state.phase }
    const whole: VisualInput = { name: 'original', mime: source.blob.mime, bytes }
    const briefing = [
      `原图 ${source.geometry.width} × ${source.geometry.height}。目标 ${settings.width} × ${settings.height}。`,
      `安全区 ${JSON.stringify(settings.safe)}。汽车与关键部位 100%，其他主角各至少 97%。`,
    ].join('\n')
    const hold = async (phase: 'source-clipped' | 'needs-evidence', summary: string): Promise<Decision> => {
      state.phase = phase; state.summary = summary.slice(0, 1200)
      delete state.requestId
      await save()
      return { kind: 'hold', reason: state.summary }
    }

    const route = { ctx, item, state, transport, prompts, save }
    let observation = state.observation ?? await this.ask(route,
      'observation', 'observing', wallpaperPreparationObservationSchema, `${briefing}\n${prompts.observation}`, [whole],
    )
    if (!state.observation) {
      state.observation = observation
      state.summary = observation.evidence
      await save()
    }
    const sourceSize = source.geometry
    if (ctx.spec.config.limits.maxReferenceImages < 2) return await hold('needs-evidence', '至少需要两个图像附件位置来核对原图和边缘。')
    const findCrop = () => {
      const historical = state.calibration?.completed ? state.calibration.prior : undefined
      const current = protectedRegions(observation)
      const regions = historical ? [...current, ...historical.subjectRegions] : current
      return historical && fitsCrop(sourceSize, settings, historical.crop, regions)
        ? historical.crop : findSafeWallpaperCrop(sourceSize, settings, regions)
    }
    let crop = findCrop()
    for (;;) {
      if (state.originalEdges.some(row => row.result === 'contains-subject')) {
        return await hold('source-clipped', state.summary ?? '原图边缘截断主体。')
      }
      const last = state.cropChecks.at(-1)
      if ((state.originalEdges.length === 4 && state.originalEdges.some(row => row.result === 'unknown'))
        || last?.findings.some(row => row.result === 'unknown' || row.result === 'contains-subject' && !row.rect)) {
        return await hold('needs-evidence', state.summary ?? '边缘证据不足。')
      }
      const candidate = crop
      const previous = candidate && state.cropChecks.find(check => sameCrop(check.crop, candidate))
      if (crop && !previous && state.cropChecks.length === (state.calibration?.completed ? 3 : 2)) {
        return await hold('needs-evidence', '已有裁剪候选的边缘仍涉及主体，需要补充原图局部证据。')
      }
      const checked: CropCheck | undefined = previous || (crop ? { crop, findings: [], summary: observation.evidence } : undefined)
      if (checked && !previous) state.cropChecks.push(checked)
      const targets = cropEvidenceStrips(sourceSize, crop).filter(target => {
        const received = target.id.startsWith('original-') ? state.originalEdges : checked?.findings ?? []
        return !received.some(row => row.id === target.id)
      }).sort((left, right) => Number(left.id.startsWith('discard-')) - Number(right.id.startsWith('discard-')))
        .slice(0, ctx.spec.config.limits.maxReferenceImages - 1)
      if (targets.length) {
        const evidence = await this.inspect(route, source, whole, observation, targets, briefing)
        state.originalEdges.push(...evidence.findings.filter(row => row.id.startsWith('original-')))
        includeMissedParts(observation, evidence.findings.filter(row => row.id.startsWith('original-')))
        if (checked) {
          checked.findings.push(...evidence.findings.filter(row => row.id.startsWith('discard-')))
          checked.summary = evidence.summary
        }
        state.summary = evidence.summary
        crop = findCrop()
        await save()
        continue
      }
      if (!checked?.findings.some(row => row.result === 'contains-subject')) {
        const unresolved = sourceHold(observation)
        if (unresolved) return await hold('needs-evidence', unresolved)
        if (!state.expansion && state.originalEdges.length === 4 && !state.calibration?.completed) {
          const prior = state.calibration?.prior ?? priorCrop?.()
          if (prior && fitsCrop(sourceSize, settings, prior.crop, prior.subjectRegions)
            && (!crop || !fitsCrop(sourceSize, settings, crop, prior.subjectRegions))) {
            observation = await this.calibrate(route, observation, prior, whole, briefing)
            crop = findCrop()
            continue
          }
        }
        if (!crop && state.calibration?.completed) {
          return await hold('needs-evidence', '重测后的主体框和已确认的历史证据仍无法找到共同的安全裁剪窗。')
        }
        break
      }
      includeMissedParts(observation, checked.findings)
      crop = findCrop()
      await save()
      if (crop && sameCrop(checked.crop, crop)) return await hold('needs-evidence', checked.summary)
    }
    if (crop) {
      const last = state.cropChecks.at(-1)
      state.crop = crop; state.phase = 'cropping'; state.summary = last?.summary ?? observation.evidence
      delete state.requestId
      await save()
      return { kind: 'crop', crop, evidence: state }
    }
    const expansion = state.expansion ?? await this.ask(route, 'expansion', 'planning-expansion', wallpaperPreparationExpansionSchema, [
      briefing, prompts.expansion, `已确认主体 ${JSON.stringify(observation.objectRoles)}`,
      `已确认的原图边缘 ${JSON.stringify(state.originalEdges)}`,
    ].join('\n'), [whole])
    state.expansion = expansion; state.summary = expansion.summary
    delete state.requestId
    await save()
    return { kind: 'expand', observation: makeExpansionObservation(source, observation, expansion), expansion, evidence: state }
  }

  private async calibrate(
    route: Route, observation: WallpaperPreparationObservation, prior: WallpaperPreparationPriorCrop, original: VisualInput, briefing: string,
  ): Promise<WallpaperPreparationObservation> {
    const { state, save } = route
    const calibration = state.calibration ??= {
      prior, originalObservation: observation, instructions: wallpaperPreparationCalibrationInstructions, completed: false,
    }
    const originalRoles = new Map(calibration.originalObservation.objectRoles.map(object => [object.entityId, object]))
    const measured = await this.ask(route, 'observation', 'observing', wallpaperPreparationObservationSchema, [
      briefing, calibration.instructions.text,
      `本次原图观察 ${JSON.stringify(calibration.originalObservation)}`,
      `历史验收裁剪及框 ${JSON.stringify(calibration.prior)}`,
    ].join('\n'), [original], next => {
      if (next.objectRoles.length !== originalRoles.size || next.objectRoles.some(object => {
        const known = originalRoles.get(object.entityId)
        return !known || known.role !== object.role || known.safetyClass !== object.safetyClass
      })) throw new CuratorError('invalid-input', 'wallpaper-preparation', 'Re-measure the same entity IDs without changing their roles or safety classes.')
    }, 'calibrate-observation')
    const originals = calibration.originalObservation
    const refinedRoles = new Map(measured.objectRoles.map(object => [object.entityId, object]))
    const updated = originals.objectRoles.map(object => {
      const refined = refinedRoles.get(object.entityId)
      if (!refined) throw new Error('Calibrated measurement is missing its original entity.')
      return {
        ...object, rect: refined.rect, evidence: refined.evidence,
        sourceIntent: { ...object.sourceIntent, visibility: refined.sourceIntent.visibility },
      }
    })
    state.observation = { ...originals, evidence: measured.evidence, objectRoles: updated }
    for (const trial of state.cropChecks) includeMissedParts(state.observation, trial.findings)
    state.summary = measured.evidence
    calibration.completed = true
    await save()
    return state.observation
  }

  /** Confirm any source strips that the final expansion placement would remove.
   * @param ctx Live run with an accepted source observation.
   * @param item Image checkpoint for the planned expansion.
   * @param source Admitted oriented original.
   * @param bytes Pixels of the admitted original.
   * @param rect Retained part of the original, in original integer pixels.
   * @param save Checkpoint each group of accepted findings.
   * @returns Whether the placement removes only confirmed background.
   */
  async confirmPlacement(ctx: PreparationContext, item: WallpaperItem, source: ImageVersion, bytes: Uint8Array, rect: CropTestRect, save: () => Promise<void>): Promise<boolean> {
    const state = item.preparation
    if (!state?.observation || state.sourceImageVersionId !== source.id || state.sourceDigest !== source.blob.digest) {
      throw new CuratorError('operation-conflict', 'wallpaper-preparation', 'The expansion placement has no matching original evidence.')
    }
    const { observation } = state
    const transport = preparationTransport(ctx)
    const prompts = wallpaperPreparationInstructionsSchema.parse(ctx.spec.fixed.wallpaperPreparationInstructions)
    const route = { ctx, item, state, transport, prompts, save }
    const checked: CropCheck = state.placementCheck && sameCrop(state.placementCheck.crop, rect)
      ? state.placementCheck : { crop: rect, findings: [], summary: observation.evidence }
    state.placementCheck = checked
    const prior = state.cropChecks.flatMap(trial => cropEvidenceStrips(source.geometry, trial.crop).flatMap(target => {
      const clear = trial.findings.find(row => row.id === target.id && row.result === 'clear')
      return clear ? [target] : []
    }))
    const targets = cropEvidenceStrips(source.geometry, rect).filter(target => target.id.startsWith('discard-')
      && !prior.some(row => row.id === target.id && sameCrop(row.rect, target.rect)))
    const whole: VisualInput = { name: 'original', mime: source.blob.mime, bytes }
    while (!checked.findings.some(row => row.result !== 'clear')) {
      const pending = targets.filter(target => !checked.findings.some(row => row.id === target.id)).slice(0, ctx.spec.config.limits.maxReferenceImages - 1)
      if (!pending.length) break
      const evidence = await this.inspect(route, source, whole, observation, pending, '这些裁片是按最终扩图摆位将从原图边缘移除的像素。', 'placement-edges')
      checked.findings.push(...evidence.findings)
      checked.summary = evidence.summary
      await save()
    }
    const accepted = !checked.findings.some(row => row.result !== 'clear')
    state.phase = accepted ? 'planning-expansion' : 'needs-evidence'
    if (!accepted) state.summary = checked.summary
    delete state.requestId
    await save()
    return accepted
  }

  /** Inspect original pixels beyond the final projected safety area for critical parts and cars.
   * @param ctx Live run with validated source evidence.
   * @param item Image checkpoint for the selected crop or placement.
   * @param source Admitted oriented original.
   * @param bytes Pixels of the admitted original.
   * @param settings Frozen category limits for this placement.
   * @param safeSourceRect The part of the source inside the final safety area, rounded inward in source pixels.
   * @param save Checkpoint each accepted strip decision before advancing.
   * @returns Whether the exact placement has no critical or vehicle pixels outside the safety area.
   */
  async confirmCriticalSafety(
    ctx: PreparationContext, item: WallpaperItem, source: ImageVersion, bytes: Uint8Array, settings: WallpaperSettings, safeSourceRect: CropTestRect,
    save: () => Promise<void>,
  ): Promise<boolean> {
    const state = item.preparation
    if (!state?.observation || state.sourceImageVersionId !== source.id || state.sourceDigest !== source.blob.digest) {
      throw new CuratorError('operation-conflict', 'wallpaper-preparation', 'The safety check has no matching original evidence.')
    }
    const critical = state.observation.objectRoles.filter(row => settings.compositionPolicy ? row.role !== 'supporting' : row.role === 'critical-part' || row.safetyClass === 'automobile')
    if (!critical.length) return true
    const targets = cropEvidenceStrips(source.geometry, safeSourceRect)
      .filter(target => target.id.startsWith('discard-'))
      .map(target => ({ ...target, id: `safe-${target.id.slice('discard-'.length)}` }))
    if (!targets.length) return true
    const transport = preparationTransport(ctx)
    const prompts = wallpaperPreparationInstructionsSchema.parse(ctx.spec.fixed.wallpaperPreparationInstructions)
    const route = { ctx, item, state, transport, prompts, save }
    const instructions = settings.compositionPolicy ? wallpaperPreparationCriticalSafetyInstructionsV2 : wallpaperPreparationCriticalSafetyInstructions
    const evidenceDigest = contentDigest({ sourceId: source.id, sourceDigest: source.blob.digest, critical, instructions })
    const prior = state.criticalSafetyCheck
    const check: NonNullable<WallpaperPreparationItem['criticalSafetyCheck']> = prior && sameCrop(prior.safeSourceRect, safeSourceRect) && prior.evidenceDigest === evidenceDigest
      ? prior : { safeSourceRect, evidenceDigest, instructions, findings: [], summary: state.observation.evidence }
    state.criticalSafetyCheck = check
    const original: VisualInput = { name: 'original', mime: source.blob.mime, bytes }
    const observation = { ...state.observation, objectRoles: critical }
    const slots = ctx.spec.config.limits.maxReferenceImages - 1
    if (slots < 1) throw new CuratorError('configuration-required', 'wallpaper-preparation', 'At least two image slots are required to inspect critical safety areas.')
    while (!check.findings.some(row => row.result !== 'clear')) {
      const missing = targets.filter(target => !check.findings.some(row => row.id === target.id)).slice(0, slots)
      if (!missing.length) break
      const evidence = await this.inspect(route, source, original, observation, missing, `原图像素安全区 ${JSON.stringify(safeSourceRect)}`, 'critical-safety-edges',
        { instructions: check.instructions.text, requireNamedEntity: true })
      check.findings.push(...evidence.findings)
      check.summary = evidence.summary
      await save()
    }
    const violation = check.findings.find(row => row.result !== 'clear')
    if (violation) {
      const side = new Map([['safe-left', '左侧'], ['safe-right', '右侧'], ['safe-top', '上侧'], ['safe-bottom', '底侧']]).get(violation.id)
      const summary = violation.result === 'contains-subject' ? `关键部位超出安全区${side ?? ''}` : `安全区${side ?? ''}的关键部位无法核实`
      state.phase = 'needs-evidence'
      state.summary = `${summary} · ${violation.part}`.slice(0, 1200)
    } else state.phase = state.crop ? 'cropping' : 'planning-expansion'
    delete state.requestId
    await save()
    return violation === undefined
  }

  private async inspect(
    route: Route, source: ImageVersion, original: VisualInput, observation: WallpaperPreparationObservation, targets: CheckTarget[],
    context: string, family = 'edges', rules?: { instructions: string; requireNamedEntity: true },
  ) {
    const stripImages = await Promise.all(targets.map(async ({ id, rect }): Promise<VisualInput> => ({
      name: `${id}.png`, mime: 'image/png', bytes: await sharp(original.bytes).extract(rect).png().toBuffer(),
    })))
    return await this.ask(route, 'edges', 'checking', wallpaperPreparationEdgesSchema, [
      context, rules?.instructions ?? route.prompts.edges, `主体 ${JSON.stringify(observation.objectRoles)}`,
      ...targets.map((target, index) => `附件 ${index + 2} · ${target.id} · ${JSON.stringify(target.rect)}`),
    ].join('\n'), [original, ...stripImages], result => certifyStrips(result.findings, targets, observation, source.geometry, rules?.requireNamedEntity), family)
  }

  /** @param route Saved source stage and frozen transport. @param stage Evidence category. @param phase Saved UI phase. @param schema Owning parser including custom refinements. @param prompt Exact stage instructions. @param images Real original and strip pixels. @param validate Additional source/strip checks. @param family Stable request family. @returns Validated evidence and a saved real child receipt. */
  private async ask<T>(
    { ctx, item, state, transport, prompts, save }: Route, stage: Stage, phase: WallpaperPreparationItem['phase'],
    schema: z.ZodType<T>, prompt: string, images: VisualInput[], validate?: (value: T) => void, family: string = stage,
  ) {
    const requestId = `vc-prepare:${ctx.runId}:${state.sourceImageVersionId}:${state.revision}:${family}:${state.receipts.length + 1}`
    if (transport.kind === 'batch') {
      const agents = this.batchAgents?.()
      if (!agents) throw new CuratorError('configuration-required', 'wallpaper-preparation', 'The native batch agent is unavailable.')
      ctx.checkAdmission()
      item.status = 'planning'; state.phase = phase; state.requestId = requestId
      await save()
      const role = stage === 'expansion' ? 'expansion' : 'crop'
      const result = await wallpaperBatchEvidence(ctx, agents, transport.binding, {
        requestId, imageVersionId: state.sourceImageVersionId, ...(ctx.imageIndex !== undefined ? { imageIndex: ctx.imageIndex } : {}), stage: 'planning', label: `Preparation ${stage}`,
        prompt: [prompts.roleSkills?.[role].content, prompts.skill, prompt,
          '按领取后公布的当前提交工具填写参数，唯一顶层字段是 proposal，将当前阶段结果完整放入 proposal。任务与领取身份由工具绑定，不额外提交 taskId、claimId、requestId、stage 或 result。'].filter(Boolean).join('\n'),
        images, schema, ...(validate ? { validate } : {}), onRequest: save,
      })
      state.receipts.push({ requestId, childSessionId: result.childSessionId, callId: result.callId, turn: result.turn, stage })
      await save()
      return result.proposal
    }
    const native = this.sessions()
    if (!native) throw new CuratorError('configuration-required', 'wallpaper-preparation', 'The native wallpaper preparation session is unavailable.')
    const binding = transport.binding
    ctx.checkAdmission()
    if (state.requestId !== requestId) await ctx.ledger.reserve('vision')
    item.status = 'planning'; state.phase = phase; state.requestId = requestId
    await save()
    const result = await native.ask(binding, { requestId, stage, prompt, skill: prompts.skill, ...(prompts.roleSkills ? { roleSkills: prompts.roleSkills } : {}), images,
      ...(validate ? { validateProposal: proposal => validate(schema.parse(proposal)) } : {}),
    }, ctx.signal)
    const parsed = schema.parse(result.proposal)
    validate?.(parsed)
    state.receipts.push({ requestId, childSessionId: result.childSessionId, callId: result.callId, turn: result.turn, stage })
    return parsed
  }
}

type Route = {
  ctx: PreparationContext; item: WallpaperItem; state: WallpaperPreparationItem;
  transport: { kind: 'legacy'; binding: WallpaperPreparationBinding } | { kind: 'batch'; binding: WallpaperBatchAgentBinding };
  prompts: Prompts; save: () => Promise<void>;
}
